// The four inbox tools, over the core library. Nothing here touches stdio or node:fs, so the
// tests call the tools with a file layer and a clock of their own.

import { KINDS, configDir, createStore, ensureStore, frontDeskView, isAbsolute, locate, needsUser, pairChanges, parkedFor, prefsPath, readPrefs, realDir, scan, statusPairs, workView } from '../core/index.mjs'

export const SERVER = { name: 'inbox', version: '0.4.1' }

/** No blocking call longer than six minutes has been seen to return, so `wait` stops at five. */
export const MAX_WAIT_MINUTES = 5

const off = config =>
  config === null
    ? 'The inbox is off, and nothing was written: CLAUDE_CONFIG_DIR is set to a path the inbox cannot use (a relative one, or a network path), so the preference file cannot be found.'
    : `The inbox is off, and nothing was written. It is on when the file ${prefsPath(config)} has the line "inbox: on".`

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
      "Lists the inbox entries that concern you. For a work session: the answered and still-open entries posted from your checkout, and apart from them your project's entries from other checkouts; `parked` says where this project's parked questions are kept, \"inbox\" or \"queue\". For the front desk: every open entry by project, how many answers wait for their session, and files that could not be read. Once you have acted on an answer, acknowledge it by passing its id as `ack`.",
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        ack: { type: 'string', description: 'The id of one answered entry to acknowledge. It is then done.' },
        item: { type: 'string', description: 'The item you are working on. Required to acknowledge an entry that was posted with an item.' },
        take: { type: 'boolean', description: "Acknowledge an entry posted from another checkout of your project: an answer whose own session is gone, or the answer to a queue run's parked question that you take up from another checkout." },
      },
      required: ['cwd'],
    },
  },
  {
    name: 'wait',
    description: `Blocks until an entry that concerns you appears or changes status, or until \`minutes\` have passed (at most ${MAX_WAIT_MINUTES}, the default). Then call \`mine\`. Nothing else starts a turn for an entry: a front desk left unwatched calls this in a loop.`,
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
 * `home` is the user's home directory and `config` Claude Code's configuration directory, where
 * the preference file is looked for (`.claude` under home when not given). The clock, the sleep
 * and the id source are the tests' to replace.
 * @param {{ fs: import('../core/index.mjs').WriteAccess, home: string, config?: string | null, now?: () => Date, sleep?: (ms: number) => Promise<void>, randomHex?: () => string, pollMs?: number }} deps
 */
export function createTools({ fs, home, config = configDir({}, home), now = () => new Date(), sleep = defaultSleep, randomHex, pollMs = 10_000 }) {
  // The (store, project, checkout) triples this process has already written to their project
  // file: the preference file can name another store while the server runs. The file is a record
  // of where the user's projects are, so failing to write it fails no call.
  const touched = new Set()
  async function touch(store, storeDir, who) {
    const key = `${storeDir}\0${who.project}\0${who.dir}`
    if (touched.has(key)) return
    try {
      if (await store.touchProject(who)) touched.add(key)
    } catch {
      // tried again at this process's next call
    }
  }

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

    async mine({ args, who, store, storeDir, prefs }) {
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
      return reply({ inbox: 'on', ...who, parked: parkedFor(prefs, who.project), ...(acknowledged ? { acknowledged } : {}), ...workView(await scan(fs, storeDir), who) })
    },

    async wait({ args, who, storeDir, signal }) {
      const asked = Number(args.minutes ?? MAX_WAIT_MINUTES)
      const minutes = Number.isFinite(asked) ? Math.min(Math.max(asked, 0), MAX_WAIT_MINUTES) : MAX_WAIT_MINUTES
      const started = now().getTime()
      const deadline = started + minutes * 60_000
      const cancelled = new Promise(resolve => signal?.addEventListener('abort', resolve, { once: true }))
      let known = statusPairs(await scan(fs, storeDir), who)
      for (;;) {
        const left = deadline - now().getTime()
        if (left <= 0 || signal?.aborted) break
        await Promise.race([sleep(Math.min(pollMs, left)), cancelled])
        if (signal?.aborted) break
        const { changes, pairs } = pairChanges(known, await scan(fs, storeDir), who)
        if (changes.length > 0) return reply({ inbox: 'on', changed: true, changes, next: 'call mine' })
        known = pairs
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
        const prefs = await readPrefs(fs, home, config)
        if (!prefs.on) return reply({ inbox: 'off', message: off(config) })
        if (typeof args.cwd !== 'string' || !isAbsolute(args.cwd)) {
          return refuse('cwd is required: pass your working directory as an absolute path. Nothing was read or written')
        }
        if ((await fs.stat(args.cwd))?.kind !== 'dir') return refuse(`cwd is required, and ${JSON.stringify(args.cwd)} is not a directory. Nothing was written`)
        await ensureStore(fs, prefs.store)
        const storeDir = await realDir(fs, prefs.store)
        const store = createStore({ fs, dir: storeDir, now, sleep, ...(randomHex ? { randomHex } : {}) })
        const at = await realDir(fs, args.cwd)
        // The front desk is the store directory itself. A directory below it is a work session.
        const who = at === storeDir ? { role: 'front-desk' } : { role: 'work', ...(await locate(fs, at)) }
        const result = await handlers[name]({ args, who, store, storeDir, prefs, signal })
        if (who.role === 'work' && !result.isError) await touch(store, storeDir, who)
        return result
      } catch (err) {
        return reply({ refused: `the inbox failed: ${err?.message ?? err}` }, true)
      }
    },
  }
}
