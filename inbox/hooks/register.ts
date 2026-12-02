import type { EngineInterface, Register } from 'claude-code'
import { ID_RE, addresses, configDir, dirname, homeDir, join, layout, locate, parseEntry, readPrefs, realDir, registry, scan, waitingCount } from '../core/index.mjs'
import type { ReadAccess, Scanned, Who } from '../core/index.mjs'

const TOOLS = ['post', 'answer', 'mine', 'wait'] as const
const toolName = (name: (typeof TOOLS)[number]) => `mcp__plugin_inbox_inbox__${name}`
const TICK_MS = 60_000
const FRONT_DESK: Who = { role: 'front-desk' }

/**
 * A nudge is `inbox <entry id>` and nothing else. It arrives inside the engine's envelope for a
 * message from another session, so the envelope's two tags are allowed around it.
 */
const NUDGE = /^(?:<cross-session-message[^>]*>\s*)?inbox \d{4}-\d{2}-\d{2}-[0-9a-f]{4}(?:\s*<\/cross-session-message>)?$/

/**
 * What a front desk's mod sends the work sessions a request is addressed to. Unlike a nudge it is
 * meant to be read: the receiving mod passes it on as a prompt, which gives an idle session a
 * turn. It has no free text, and it is passed on only for an open request the store holds for the
 * receiving session, so these words from anyone start nothing by themselves.
 */
const wakeText = (id: string) =>
  `inbox ${id}: the user's front desk asks this session for a status report. Call the inbox tool \`mine\`, which lists the request, and reply with \`answer\`, passing this id and a short report as \`text\`. This does not change your task and does not resume it: report where things stand and do nothing else.`
const ID_SLOT = '0000-00-00-0000'
const WAKE = new RegExp(
  `^(?:<cross-session-message[^>]*>\\s*)?${wakeText(ID_SLOT)
    .replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')
    .replace(ID_SLOT, '(\\d{4}-\\d{2}-\\d{2}-[0-9a-f]{4})')}(?:\\s*<\\/cross-session-message>)?$`,
)

// The mod's whole memory. All three belong to this load of the module: they start empty at a
// restart or a reload, and no event moves one from a session id to another (design memo, C32).
let ticking: { cancel(): void } | undefined
/** The registry file this load last wrote. */
let registered: string | undefined
/** The session id of the last `session.end`. No registry file is written under it. */
let ended: string | undefined

/**
 * Registry writes and removals run one at a time, in the order they were asked for. A link touches
 * the registry file and never lists the store, so a session's end waits for no scan. It does wait
 * for the links before it: a registry write that never returns holds the end back.
 */
let line: Promise<unknown> = Promise.resolve()
const inLine = <T>(run: () => Promise<T>): Promise<T> => {
  const mine = line.then(run, run)
  line = mine.catch(() => {})
  return mine
}

/** Scans are numbered as they start; the status line keeps the count of the latest one to finish. */
let started = 0
let shown = 0
let isTickScanning = false

type Where = { storeDir: string; sessions: string }
type Seen = { where: Where; scanned: Scanned }

/** The library's file access over `$.fs`, which rejects where the library expects null or []. */
function access($: EngineInterface): ReadAccess {
  return {
    read: path => $.fs.read(path).catch(() => null),
    list: dir =>
      $.fs.list(dir).then(
        entries => entries.map(({ name, kind }) => ({ name, kind })),
        () => [],
      ),
    stat: path =>
      $.fs.stat(path).then(
        ({ kind, mtimeMs }) => ({ kind, mtimeMs }),
        () => null,
      ),
    realpath: path =>
      $.fs.stat(path, { resolve: true }).then(
        found => found.realPath ?? null,
        () => null,
      ),
  }
}

const isFile = async (fs: ReadAccess, path: string) => (await fs.stat(path))?.kind === 'file'
const isDir = async (fs: ReadAccess, path: string) => (await fs.stat(path))?.kind === 'dir'
const registryName = (id: string) => `${id}.json`

/**
 * The store, without the session's place in it: an end needs this much and no more. Null when the
 * inbox is off, or the home directory cannot be told.
 */
async function place($: EngineInterface, fs: ReadAccess): Promise<Where | null> {
  const { platform } = await $.session.info()
  const home = homeDir(
    { HOME: await $.env.get('HOME'), USERPROFILE: await $.env.get('USERPROFILE') },
    platform === 'windows' ? 'windows' : platform === 'macos' || platform === 'linux' || platform === 'wsl' ? 'posix' : undefined,
  )
  if (home === null) return null
  const prefs = await readPrefs(fs, home, configDir({ CLAUDE_CONFIG_DIR: await $.env.get('CLAUDE_CONFIG_DIR') }, home))
  if (!prefs.on) return null
  const storeDir = await realDir(fs, prefs.store)
  return { storeDir, sessions: layout(storeDir).sessions }
}

async function put($: EngineInterface, fs: ReadAccess, path: string, id: string, who: Who) {
  const text = `${JSON.stringify(who.role === 'work' ? { id, role: who.role, project: who.project, dir: who.dir } : { id, role: who.role })}\n`
  if ((await fs.read(path)) !== text) await $.fs.write(path, text)
  if (registered !== undefined && registered !== path) await $.fs.remove(registered).catch(() => {})
  registered = path
}

/**
 * Asks that the session's registry file exist, where the store has a `.sessions` directory. The
 * tools make the store; `$.fs.write` would make it too, so nothing is written until that directory
 * is there. No scan waits for this, and a write that fails stops nothing.
 *
 * The session id is read here, in the link, and not when the scan started: a scan can be under
 * way when the session ends or a clear changes the id.
 */
function keep($: EngineInterface, fs: ReadAccess, where: Where, who: Who) {
  void inLine(async () => {
    if (!(await isDir(fs, where.sessions))) return
    const id = await $.session.id()
    if (id !== ended) await put($, fs, join(where.sessions, registryName(id)), id, who)
  }).catch(() => {})
}

/**
 * One scan: the store as read now and, for the session's own scans, the status-line count. The
 * role is the server's, the two paths compared. The registry file is asked for and not waited for.
 *
 * A call that is not the session's own (a subagent's) registers nothing and shows nothing, and
 * neither does a session whose directory cannot be had; the store is read for both, since a post's
 * nudges need it. A scan fails nothing: a store that is missing or unreadable reads as no entries,
 * and a scan that throws clears the count, so a count shown always comes from a store that was read.
 * No hook waits for one.
 */
async function look($: EngineInterface, isOwn: boolean): Promise<Seen | null> {
  const turn = ++started
  const show = (text: string | undefined) => {
    if (!isOwn || turn < shown) return
    shown = turn
    $.ui.status(text)
  }
  try {
    const fs = access($)
    const where = await place($, fs)
    if (where === null) {
      show(undefined)
      return null
    }
    const at = isOwn ? await sessionDir($) : undefined
    const who: Who | null = at === undefined ? null : at === where.storeDir ? FRONT_DESK : { role: 'work', ...(await locate(fs, at)) }
    if (who !== null) keep($, fs, where, who)
    const scanned = await scan(fs, where.storeDir)
    const count = who === null ? 0 : waitingCount(scanned, who)
    show(count > 0 ? `inbox ${count}` : undefined)
    return { where, scanned }
  } catch {
    show(undefined)
    return null
  }
}

/**
 * Removes the registry file the ending id names, never the file this load last wrote: a write
 * queued before the end can have run under the next id already (a clear changes the id while a
 * scan is under way), and that file is the next session's. The ending id's file is looked for
 * where this load last wrote one, or else, as after a reload, in the store the preference names.
 */
function unregister($: EngineInterface, id: string) {
  return inLine(async () => {
    try {
      const dir = registered !== undefined ? dirname(registered) : (await place($, access($)))?.sessions
      if (dir === undefined) return
      const path = join(dir, registryName(id))
      if (registered === path) registered = undefined
      await $.fs.remove(path)
    } catch {
      // already gone
    }
  })
}

/** The session's directory as the server would spell it, or nothing where it cannot be had. */
async function sessionDir($: EngineInterface): Promise<string | undefined> {
  try {
    return await realDir(access($), await $.session.cwd())
  } catch {
    return undefined
  }
}

/**
 * Whether the store holds an open request addressed to this session under `id`. The store and the
 * session's project and checkout are found as a scan finds them, and the one file is read. Any
 * step that fails answers no.
 */
async function isAsked($: EngineInterface, id: string): Promise<boolean> {
  try {
    const fs = access($)
    const where = await place($, fs)
    const at = where === null ? undefined : await sessionDir($)
    if (where === null || at === undefined || at === where.storeDir) return false
    const who: Who = { role: 'work', ...(await locate(fs, at)) }
    const parsed = parseEntry((await fs.read(join(layout(where.storeDir).entries, `${id}.md`))) ?? '')
    return parsed.ok && parsed.entry.id === id && parsed.entry.kind === 'request' && parsed.entry.status === 'open' && addresses(parsed.entry, who)
  } catch {
    return false
  }
}

function parse(text: string | null | undefined): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

type Told = Record<string, unknown>
const isFrontDesk = (record: Told) => record.role === 'front-desk'

/** Sends `text` to every registered session `wants` picks. One that is gone loses its file. */
async function tell($: EngineInterface, where: Where, text: string, wants: (record: Told) => boolean) {
  // With no id of its own to leave out, the session may nudge itself: one scan.
  const me = await $.session.id().catch(() => undefined)
  for (const { path, record } of await registry(access($), where.storeDir)) {
    if (record.id === me || !wants(record)) continue
    const sent = await $.session.send({ to: { sessionId: record.id }, text }).catch(() => null)
    if (sent?.isDelivered === false) await $.fs.remove(path).catch(() => {})
  }
}

/**
 * After a call returned: a scan, and for a new or answered entry the messages, from that scan's
 * read. Who is told depends on who has to act next. A posted request: the work sessions it is
 * addressed to, with the sentence that wakes them. Any other post, and a reply to a request: the
 * front desks, with a nudge. An answer to any other entry: the work sessions of its checkout,
 * with a nudge.
 */
async function follow($: EngineInterface, tool: (typeof TOOLS)[number], text: string | null | undefined, isOwn: boolean) {
  try {
    const reply = parse(text)
    const id = reply?.inbox === 'on' && typeof reply.id === 'string' && ID_RE.test(reply.id) ? reply.id : null
    // A subagent's call may run in a directory of its own, which is not the session's to
    // register; its entry is nudged for like any other.
    const seen = await look($, isOwn)
    if (seen === null || id === null) return
    const entry = seen.scanned.entries.find(entry => entry.id === id)
    const nudge = (wants: (record: Told) => boolean) => tell($, seen.where, `inbox ${id}`, wants)
    if (tool === 'post') {
      // The reply says what was posted, so a scan that could not read the new file loses no wake.
      const asked = entry ?? (typeof reply?.project === 'string' && typeof reply.dir === 'string' ? { kind: reply.kind, project: reply.project, dir: reply.dir } : undefined)
      if (asked?.kind === 'request') await tell($, seen.where, wakeText(id), record => addresses(asked, record))
      else await nudge(isFrontDesk)
    } else if (tool === 'answer' && entry !== undefined) {
      if (entry.kind === 'request') await nudge(isFrontDesk)
      else await nudge(record => record.role === 'work' && record.dir === entry.dir)
    }
  } catch {
    // the call's own result stands
  }
}

export const register: Register = on => {
  on('session.start', ($, e, next) => {
    ticking?.cancel()
    ticking = $.clock.every(TICK_MS, () => {
      if (isTickScanning) return
      isTickScanning = true
      void look($, true).finally(() => {
        isTickScanning = false
      })
    })
    ended = undefined
    void look($, true)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) void look($, true)
    return done
  })

  // The timer goes only when this plugin is unloaded. After any other end the process either exits,
  // and takes the timer along, or goes on, and still needs its scans. Nothing that comes after an
  // end but a start event writes the ended id's file again: a clear or a resume gives the session
  // another id, which the next scan registers.
  on('session.end', async ($, e, next) => {
    ended = e.sessionId
    if (e.reason === 'unload') ticking?.cancel()
    await unregister($, e.sessionId)
    return next(e)
  })

  on('classic.SessionStart', ($, e, next) => {
    ended = undefined
    void look($, true)
    return next(e)
  })

  // The one event at which the mod lets a turn start: the wake sentence for a request the store
  // holds, open, for this session. The store decides it each time; the mod remembers nothing.
  on('session.receive', ($, e, next) => {
    if (e.origin.kind !== 'peer') return next(e)
    const text = e.text.trim()
    if (NUDGE.test(text)) {
      void look($, true)
      return { consumed: 'an inbox nudge: the store was scanned' }
    }
    const id = WAKE.exec(text)?.[1]
    if (id === undefined) return next(e)
    return isAsked($, id).then(isOpenForMe => {
      void look($, true)
      return isOpenForMe ? next(e) : { consumed: 'an inbox request that is not open for this session: the store was scanned' }
    })
  })

  for (const tool of TOOLS) {
    on('tool.call', { tool: new RegExp(`^${toolName(tool)}$`) }, async ($, e, next) => {
      const cwd = await sessionDir($)
      const ran = await next(cwd === undefined ? e : ({ ...e, cwd } as typeof e))
      void follow($, tool, ran.text, e.agentId === undefined)
      return ran
    })
  }
}
