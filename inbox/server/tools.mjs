// The four inbox tools, over the core library. Nothing here touches stdio or node:fs, so the
// tests call the tools with a file layer and a clock of their own.

import { KINDS, createStore, ensureStore, frontDeskView, isAbsolute, isWithin, locate, needsUser, readPrefs, realDir, scan, statusPairs, workView } from '../core/index.mjs'

export const SERVER = { name: 'inbox', version: '0.1.0' }

/** No blocking call longer than six minutes has been seen to return, so `wait` stops at five. */
export const MAX_WAIT_MINUTES = 5

const OFF = 'The inbox is off, and nothing was written. It is on when the file ~/.claude/lonic/inbox.md has the line "inbox: on".'

const cwd = {
  type: 'string',
  description:
    "Your working directory, as an absolute path. It tells the inbox which project and checkout you are, and that a session in the inbox's store directory is the front desk.",
}

export const TOOLS = [
  {
    name: 'post',
    description:
      'Posts an entry to the user\'s inbox and returns its id. Kinds "question" and "owed" need the user: they stay open until the user answers at the front desk, and you then read the answer with `mine`. Kinds "decision", "caveat" and "report" only inform the user.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        kind: { type: 'string', enum: KINDS },
        title: { type: 'string', description: 'One line the user can act on without opening the entry.' },
        body: { type: 'string', description: 'Markdown. Everything the user needs to answer without visiting your session. It may not contain a line "## Answer".' },
        item: { type: 'string', description: 'The item you are working on (a ticket or queue id). An answer to an entry posted with an item is acknowledged only by a call that passes the same item.' },
        ref: { type: 'string', description: 'A pointer the user can follow: a pull request, a file, a URL.' },
      },
      required: ['cwd', 'kind', 'title', 'body'],
    },
  },
  {
    name: 'answer',
    description:
      "Front desk only. Commits the user's answer to an open entry and returns the text it committed. With `text`, that is the answer. Without `text`, it commits what the user typed under \"## Answer\" in the entry's file, as written. On an entry that only informs, it marks the entry seen.",
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        id: { type: 'string', description: 'The entry id.' },
        text: { type: 'string', description: "The user's answer, in their words." },
      },
      required: ['cwd', 'id'],
    },
  },
  {
    name: 'mine',
    description:
      "Lists the inbox entries that concern you. For a work session: the answered and still-open entries posted from your checkout, and apart from them your project's entries from other checkouts. For the front desk: every open entry by project, how many answers wait for their session, and files that could not be read. Once you have acted on an answer, acknowledge it by passing its id as `ack`.",
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        ack: { type: 'string', description: 'The id of one answered entry to acknowledge. It is then done.' },
        item: { type: 'string', description: 'The item you are working on. Required to acknowledge an entry that was posted with an item.' },
        take: { type: 'boolean', description: "Acknowledge an entry posted from another checkout of your project. Only for an answer whose own session is gone." },
      },
      required: ['cwd'],
    },
  },
  {
    name: 'wait',
    description: `Blocks until an entry that concerns you appears or changes status, or until \`minutes\` have passed (at most ${MAX_WAIT_MINUTES}, the default). Then call \`mine\`. For clients that are not woken by the inbox mod.`,
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        minutes: { type: 'number', description: `How long to wait, at most ${MAX_WAIT_MINUTES}.` },
      },
      required: ['cwd'],
    },
  },
]

const reply = (data, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], ...(isError ? { isError } : {}) })
const refuse = reason => reply({ inbox: 'on', refused: reason }, true)
const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * `home` is the user's home directory, where the preference file is looked for. The clock, the
 * sleep and the id source are the tests' to replace.
 * @param {{ fs: import('../core/index.mjs').WriteAccess, home: string, now?: () => Date, sleep?: (ms: number) => Promise<void>, randomHex?: () => string, pollMs?: number }} deps
 */
export function createTools({ fs, home, now = () => new Date(), sleep = defaultSleep, randomHex, pollMs = 2000 }) {
  // The (project, checkout) pairs this process has already written to their project file.
  const touched = new Set()

  const handlers = {
    async post({ args, who, store }) {
      if (who.role === 'front-desk') return refuse('the front desk does not post entries; nothing was written')
      const { kind, title, body, item, ref } = args
      const posted = await store.post({ who, kind, title, body, item, ref })
      if (posted.refused) return refuse(posted.refused)
      const { id, status, project, dir } = posted.entry
      return reply({ inbox: 'on', id, kind, status, project, dir, needs_user: needsUser(kind) })
    },

    async answer({ args, who, store, storeDir }) {
      if (who.role !== 'front-desk') {
        return refuse(`only the front desk answers an entry: a session whose cwd is the store directory ${storeDir}. A work session reads its answers with mine. Nothing changed`)
      }
      const answered = await store.answer({ id: args.id, text: args.text })
      if (answered.refused) return refuse(answered.refused)
      const { id, status, answer } = answered.entry
      return reply({ inbox: 'on', id, status, text: answer })
    },

    async mine({ args, who, store, storeDir }) {
      if (who.role === 'front-desk') {
        if (args.ack !== undefined) return refuse('the front desk does not acknowledge answers: the session an answer is for does. Nothing changed')
        return reply({ inbox: 'on', role: who.role, ...frontDeskView(await scan(fs, storeDir)) })
      }
      let acknowledged
      if (args.ack !== undefined) {
        const acked = await store.ack({ id: args.ack, who, item: typeof args.item === 'string' ? args.item.trim() : '', take: args.take })
        if (acked.refused) return refuse(acked.refused)
        acknowledged = acked.entry.id
      }
      return reply({ inbox: 'on', ...who, ...(acknowledged ? { acknowledged } : {}), ...workView(await scan(fs, storeDir), who) })
    },

    async wait({ args, who, storeDir, signal }) {
      const asked = Number(args.minutes ?? MAX_WAIT_MINUTES)
      const minutes = Number.isFinite(asked) ? Math.min(Math.max(asked, 0), MAX_WAIT_MINUTES) : MAX_WAIT_MINUTES
      const started = now().getTime()
      const deadline = started + minutes * 60_000
      const before = statusPairs(await scan(fs, storeDir), who)
      for (;;) {
        const left = deadline - now().getTime()
        if (left <= 0 || signal?.aborted) break
        await sleep(Math.min(pollMs, left))
        const after = statusPairs(await scan(fs, storeDir), who)
        const changes = []
        for (const [id, status] of after) if (before.get(id) !== status) changes.push({ id, status })
        for (const id of before.keys()) if (!after.has(id)) changes.push({ id, status: 'done' })
        if (changes.length > 0) return reply({ inbox: 'on', changed: true, changes, next: 'call mine' })
      }
      return reply({ inbox: 'on', changed: false, waited_seconds: Math.round((now().getTime() - started) / 1000) })
    },
  }

  return {
    /** Runs one tool call and answers an MCP tool result. It does not throw. */
    async call(name, args, { signal } = {}) {
      try {
        if (!Object.hasOwn(handlers, name)) return reply({ refused: `there is no tool ${name}` }, true)
        args = args !== null && typeof args === 'object' ? args : {}
        const prefs = await readPrefs(fs, home)
        if (!prefs.on) return reply({ inbox: 'off', message: OFF })
        if (typeof args.cwd !== 'string' || !isAbsolute(args.cwd)) {
          return refuse('cwd is required: pass your working directory as an absolute path. Nothing was read or written')
        }
        await ensureStore(fs, prefs.store)
        const storeDir = await realDir(fs, prefs.store)
        const store = createStore({ fs, dir: storeDir, now, sleep, ...(randomHex ? { randomHex } : {}) })
        const at = await realDir(fs, args.cwd)
        let who
        if (isWithin(storeDir, at)) who = { role: 'front-desk' }
        else {
          who = { role: 'work', ...(await locate(fs, at)) }
          const key = `${who.project}\0${who.dir}`
          if (!touched.has(key) && (await store.touchProject(who))) touched.add(key)
        }
        return await handlers[name]({ args, who, store, storeDir, signal })
      } catch (err) {
        return reply({ refused: `the inbox failed: ${err?.message ?? err}` }, true)
      }
    },
  }
}
