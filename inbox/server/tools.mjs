// The four inbox tools, over the core library. Nothing here touches stdio or node:fs, so the
// tests call the tools with a file layer and a clock of their own.

import { DESK_KINDS, KINDS, addresses, configDir, createStore, ensureStore, frontDeskView, isAbsolute, isDeskKind, locate, needsUser, pairChanges, parkedFor, prefsPath, readPrefs, realDir, scan, sentPrompt, sessionStates, startable, statusPairs, workSessions, workView } from '../core/index.mjs'

export const SERVER = { name: 'inbox', version: '0.10.1' }

/**
 * How the front desk reads a session's `state`, given with `mine` whenever a listed session has
 * one. The same sense is in the tool's description; a store's note is written once, so it is here.
 */
export const SESSIONS_NOTE =
  'A session\'s `state` is what Claude Code reported for it when its mod last wrote, and `for_seconds` how long it has been so. `idle` means that its turn ended, not that its work is done: what it did is asked with a request. `busy` covers a background agent still running. A session that is `waiting` needs the user at its own prompt: tell the user which session waits and on what (`waiting_for`); a background session is opened with `claude attach <id>`. A session that died without ending keeps the state it had.'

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
      'Posts an entry to the user\'s inbox and returns its id. Kinds "question" and "owed" need the user: they stay open until the user answers at the front desk, and you then read the answer with `mine`. Kinds "decision", "caveat" and "report" only inform the user. Each of these needs a `title` and a `body`. The front desk posts none of them. It posts two kinds of its own, each to a project: pick the project, and a checkout if one is meant, from `sessions` in `mine`, and pass them as `to` and `to_dir`. With no work session registered for the project the post is refused; tell the user so. Kind "request" learns how a project is doing. It carries no text, so pass no title, body, item or ref: it asks that project\'s work sessions for a status report and nothing else. Kind "message" passes on what the user said for a session. Its `body` must be one whole prompt the user sent at the front desk, exactly as they sent it, and it is refused otherwise; pass no title, item or ref. The front desk never writes, shortens or joins that text: when the user\'s words were spread over several prompts, ask them to say it in one. With several sessions registered for the project, name one checkout as `to_dir`, and ask the user which when that is not clear. After either post, call `mine`, and then `wait` and `mine` again, until the entry shows under `replies`; tell the user the reply and close the entry by passing its id to `mine` as `ack`. Give up only when its `age_seconds` under `asked` has reached 600 with no reply, when its `registered` there is 0, or when the user says so: tell the user plainly that no reply came, or that no session took the message, and close the open entry the same way.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        kind: { type: 'string', enum: KINDS },
        title: { type: 'string', description: 'One line the user can act on without opening the entry.' },
        body: { type: 'string', description: 'Markdown. Everything the user needs to answer without visiting your session. It may not contain a line "## Answer". For a message from the front desk: one whole prompt the user sent there, exactly as sent. For a request: left out.' },
        item: { type: 'string', description: 'The item you are working on (a ticket or queue id). An answer to an entry posted with an item is acknowledged only by a call that passes the same item.' },
        ref: { type: 'string', description: 'A pointer the user can follow: a pull request, a file, a URL.' },
        to: { type: 'string', description: 'For a request or a message only: the project it is for, as `sessions` in `mine` spells it.' },
        to_dir: { type: 'string', description: 'For a request or a message only: one checkout of that project, as `sessions` in `mine` spells it. Left out, any work session of the project may reply.' },
      },
      // A request must carry neither a title nor a body, and a message no title, so the schema
      // cannot require them.
      required: ['cwd', 'kind'],
    },
  },
  {
    name: 'answer',
    description:
      "It has two callers. The front desk, for every kind but a request or a message: it commits the user's answer to an open entry and returns the text it committed. With `text`, that is the answer. Without `text`, it commits what the user typed under \"## Answer\" in the entry's file, as written. On an entry that only informs, it marks the entry seen. And a work session, for a request or a message addressed to it and nothing else: it replies with `text`, which is required. For a request that is a short status report. For a message it is what the session will do about the user's words, or the answer to what they ask; the accepted reply repeats the user's words as `said`, and only then is the message that session's to act on. The first reply stands and a later one is refused.",
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        id: { type: 'string', description: 'The entry id.' },
        text: { type: 'string', description: "The user's answer, in their words. For a request, the work session's short status report. For a message, what the work session will do about the user's words, or the answer to what they ask." },
      },
      required: ['cwd', 'id'],
    },
  },
  {
    name: 'mine',
    description:
      "Lists the inbox entries that concern you. For a work session: the answered and still-open entries posted from your checkout, and apart from them your project's entries from other checkouts; `parked` says where this project's parked questions are kept, \"inbox\" or \"queue\". Once you have acted on an answer, acknowledge it by passing its id as `ack`. `requests` lists what the front desk asks of you: a request is the front desk asking, for the user, how your session is doing. Reply by calling `answer` with the request's id and a short status report as `text`. The report changes nothing about your task. `messages` lists what the user said to your session at the front desk, each with their words as its body: follow `message_note`, which says to reply with `answer` first and to act on the words only once that reply was accepted. A work session never acknowledges a request or a message. For the front desk: every open entry by project, how many answers wait for their session, and files that could not be read; `sessions`, the registered work sessions a request or a message can be addressed to, each with `id`, the first eight characters of its session's id, and where its mod recorded one with `state`, what Claude Code reports for the session (`idle` means that its turn ended, not that its work is done, and what it did is asked with a request; `busy` covers a background agent still running; a session that is `waiting` needs the user at its own prompt, so tell the user which session waits and on what, and that a background session is opened with `claude attach <id>`); `projects`, every project the inbox knows with those of its checkouts that are directories now, which is where `to` and `to_dir` of a `start` come from (`start` is a tool of Claude Code's mod, at a front desk only: call it only when the user asked, in this conversation, for a session to be started there, and after it look for the `id` its result gave under `sessions`); `asked`, its requests and messages still open, each with `age_seconds` and with `registered`, how many registered sessions it is addressed to; and `replies`, those a session has answered. The front desk closes a request or a message, and nothing else, by passing its id as `ack`; closing a message that is still open withdraws it.",
    inputSchema: {
      type: 'object',
      properties: {
        cwd,
        ack: { type: 'string', description: 'The id of one answered entry to acknowledge. It is then done. From the front desk: the id of one request or message to close, answered or still open.' },
        item: { type: 'string', description: 'The item you are working on. Required to acknowledge an entry that was posted with an item.' },
        take: { type: 'boolean', description: "Acknowledge an entry posted from another checkout of your project: an answer whose own session is gone, or the answer to a queue run's parked question that you take up from another checkout." },
      },
      required: ['cwd'],
    },
  },
  {
    name: 'wait',
    description: `Blocks until an entry that concerns you appears or changes status, or until \`minutes\` have passed (at most ${MAX_WAIT_MINUTES}, the default). Then call \`mine\`. A change may name an entry \`mine\` no longer lists: a request or a message another session has answered (\`answered\`), or an entry that was closed (\`done\`). Where Claude Code's mod runs in the posting session and in the receiving one, a front desk that is running is given a turn (or is told inside the turn it is in) for a posted question or owed action, and a work session for a request or a message addressed to it. Nothing else starts a turn for an entry, and a post from a session without the mod starts none: a front desk left unwatched calls this in a loop.`,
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
    async post({ args, who, store, storeDir }) {
      const { kind, title, body, item, ref } = args
      if (!isDeskKind(kind)) {
        if (who.role === 'front-desk') {
          return refuse(`the front desk does not post ${KINDS.includes(kind) ? `an entry of kind "${kind}"` : 'a kind like that'}: it posts only a request or a message, with \`to\`; nothing was written`)
        }
        const posted = await store.post({ who, kind, title, body, item, ref })
        if (posted.refused) return refuse(posted.refused)
        const { id, status, project, dir } = posted.entry
        return reply({ inbox: 'on', id, kind, status, project, dir, needs_user: needsUser(kind) })
      }
      const desk = DESK_KINDS[kind]
      if (who.role !== 'front-desk') return refuse(`only the front desk posts a ${kind}: a session whose cwd is the store directory ${storeDir}; nothing was written`)
      const to = { project: args.to, dir: args.to_dir ?? '' }
      if (typeof to.project !== 'string' || to.project === '' || typeof to.dir !== 'string') {
        return refuse(`a ${kind} needs \`to\`, the project it is for, and may name one checkout as \`to_dir\`: take both from \`sessions\` in \`mine\`; nothing was written`)
      }
      // Registry files, not live sessions: a session that died without ending is still counted.
      const registered = (await workSessions(fs, storeDir)).filter(session => addresses(to, session)).length
      if (registered === 0) {
        return refuse(`no work session of ${JSON.stringify(to.project)}${to.dir === '' ? '' : ` in ${JSON.stringify(to.dir)}`} is registered, so there is nobody to send it to; nothing was written. \`sessions\` in \`mine\` lists the sessions that are`)
      }
      // The words a kind carries are the user's by this check and not by the caller's word: the
      // caller is the front desk only because its `cwd` says so. What goes on to the store, to be
      // checked and written, is the prompt as the front desk's mod recorded it, never the body
      // that was passed. A body that is no text at all is left for the store to refuse.
      let said = body
      if (desk.hasBody && typeof body === 'string' && body.trim() !== '') {
        said = await sentPrompt(fs, storeDir, body)
        if (said === null) {
          return refuse(`a ${kind}'s \`body\` must be one whole prompt the user sent at the front desk, exactly as sent: this text is none of the prompts recorded there. Never write, shorten or join the user's words; when they were spread over several prompts, ask the user to say it in one. Nothing was written. A prompt is recorded a moment after it is sent, and a front desk without Claude Code's mod records none: if this body is exact, post it once more, and if that is refused too, tell the user that the front desk has no record of their prompts`)
        }
      }
      const posted = await store.post({ who: to, kind, title, body: said, item, ref })
      if (posted.refused) return refuse(posted.refused)
      const { id, status, project, dir } = posted.entry
      return reply({ inbox: 'on', id, kind, status, project, dir, needs_user: false, registered, next: desk.next })
    },

    // Whose move it is depends on the entry's kind, which only the store knows under the lock.
    async answer({ args, who, store }) {
      const answered = await store.answer({ id: args.id, text: args.text, who })
      if (answered.refused) return refuse(answered.refused)
      const { id, kind, status, answer } = answered.entry
      return reply({ inbox: 'on', id, ...(isDeskKind(kind) ? { kind } : {}), status, text: answer, ...(isDeskKind(kind) ? DESK_KINDS[kind].accepted(answered.entry) : {}) })
    },

    async mine({ args, who, store, storeDir, prefs }) {
      let acknowledged
      if (args.ack !== undefined) {
        const acked = await store.ack({ id: args.ack, who, item: typeof args.item === 'string' ? args.item.trim() : '', take: args.take })
        if (acked.refused) return refuse(acked.refused)
        acknowledged = acked.entry.id
      }
      if (who.role === 'front-desk') {
        const view = frontDeskView(await scan(fs, storeDir), { now: now(), sessions: await sessionStates(fs, storeDir) })
        return reply({ inbox: 'on', role: who.role, ...(acknowledged ? { acknowledged } : {}), ...view, ...(view.sessions.some(session => session.state) ? { sessions_note: SESSIONS_NOTE } : {}), projects: await startable(fs, storeDir) })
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
