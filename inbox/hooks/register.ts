import type { EngineInterface, Register } from 'claude-code'
import { ID_RE, join, layout, locate, needsUser, readPrefs, realDir, scan, workView } from '../core/index.mjs'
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

// Kept in memory, so a restart or a reload of the plugin starts them empty.
/** Entry ids a `post` call of this session returned. Kept across a clear. */
const posted = new Set<string>()
/** Entry ids this conversation has been prompted for. Emptied when the session ends, as at a clear. */
const prompted = new Set<string>()
let isIdle = true
let wasIdleAtLastTick = false
let ticking: { cancel(): void } | undefined
/** The registry file this process last wrote, so it can be removed when the preferences have changed since. */
let registered: string | undefined
/** Scans and removals run one at a time: two at once could prompt twice, or write a file back after its removal. */
let last: Promise<unknown> = Promise.resolve()
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
  const mine = last.then(run, run)
  last = mine.catch(() => {})
  return mine
}

type Where = { storeDir: string; at: string; sessions: string }
type Seen = { where: Where; who: Who; scanned: Scanned }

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

/** Null when the inbox is off. */
async function place($: EngineInterface, fs: ReadAccess): Promise<Where | null> {
  // As `os.homedir()` finds it for the server: HOME, and on Windows USERPROFILE.
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  if (!home) return null
  const prefs = await readPrefs(fs, home)
  if (!prefs.on) return null
  const storeDir = await realDir(fs, prefs.store)
  return { storeDir, at: await realDir(fs, await $.session.cwd()), sessions: layout(storeDir).sessions }
}

async function put($: EngineInterface, fs: ReadAccess, path: string, id: string, who: Who) {
  const text = `${JSON.stringify(who.role === 'work' ? { id, role: who.role, project: who.project, dir: who.dir } : { id, role: who.role })}\n`
  if ((await fs.read(path)) !== text) await $.fs.write(path, text)
  if (registered !== undefined && registered !== path) await $.fs.remove(registered).catch(() => {})
  registered = path
}

/**
 * Decides the session's role as the server does, and keeps its registry file where the store has
 * a `.sessions` directory. The tools make the store; `$.fs.write` would make it too, so nothing is
 * written until that directory is there.
 */
async function settle($: EngineInterface, fs: ReadAccess, where: Where, id: string): Promise<Who> {
  let who: Who = where.at === where.storeDir ? FRONT_DESK : { role: 'work', ...(await locate(fs, where.at)) }
  if (!(await isDir(fs, where.sessions))) return who
  const file = join(where.sessions, registryName(id))
  if (who.role === 'work') {
    // Two spellings of one directory can compare unequal: a path in another letter case keeps its
    // spelling here. So the file written through the store's path is looked for through this
    // session's own directory, and found there only when the two are one directory.
    const own = join(where.at, '.sessions', registryName(id))
    if (!(await isFile(fs, own))) await put($, fs, file, id, who)
    if (await isFile(fs, own)) who = FRONT_DESK
  }
  await put($, fs, file, id, who)
  return who
}

async function prompt($: EngineInterface, who: Who, scanned: Scanned) {
  const needing = scanned.entries.filter(entry =>
    who.role === 'front-desk' ? entry.status === 'open' && needsUser(entry.kind) : entry.status === 'answered' && posted.has(entry.id),
  )
  const fresh = needing.filter(entry => !prompted.has(entry.id))
  if (fresh.length === 0) return
  if ((await $.prompt.read()).text !== '') return
  for (const entry of fresh) prompted.add(entry.id)
  const forget = () => {
    for (const entry of fresh) prompted.delete(entry.id)
  }
  const ids = fresh.map(entry => entry.id).join(', ')
  const text =
    who.role === 'front-desk'
      ? `Inbox: ${fresh.length === 1 ? 'one entry needs' : `${fresh.length} entries need`} the user (${ids}). Call the inbox tool \`mine\` and show the user what is open.`
      : `Inbox: the user answered ${ids}. Call the inbox tool \`mine\`, act on each answer, then acknowledge it with \`mine\` (\`ack\`: its id, with its \`item\` if it has one, and \`take\` if a subagent of yours posted it from another checkout).`
  // Not awaited: the prompt waits for the session to be idle, which a hook still running holds off.
  // A prompt that did not enter was not seen, so a later scan may prompt for its entries again.
  void $.prompt.submit({ text }).then(entered => {
    if (entered.drop !== undefined) forget()
  }, forget)
}

/**
 * One scan: the registry file, the status-line count and, where `mayPrompt`, one prompt.
 * It fails nothing: a store that is missing or unreadable reads as no entries.
 */
function look($: EngineInterface, mayPrompt: boolean, boundId?: string): Promise<Seen | null> {
  return inTurn(() => lookNow($, mayPrompt, boundId))
}

async function lookNow($: EngineInterface, mayPrompt: boolean, boundId?: string): Promise<Seen | null> {
  try {
    const fs = access($)
    const where = await place($, fs)
    if (where === null) {
      $.ui.status(undefined)
      return null
    }
    const who = await settle($, fs, where, boundId ?? (await $.session.id()))
    const scanned = await scan(fs, where.storeDir)
    const count = who.role === 'front-desk' ? scanned.entries.filter(entry => entry.status === 'open').length : workView(scanned, who).answered.length
    $.ui.status(count > 0 ? `inbox ${count}` : undefined)
    if (mayPrompt) await prompt($, who, scanned)
    return { where, who, scanned }
  } catch {
    return null
  }
}

/** The store as a call that is not this session's own sees it: nothing registered, nothing shown. */
async function peek($: EngineInterface): Promise<Pick<Seen, 'where' | 'scanned'> | null> {
  try {
    const fs = access($)
    const where = await place($, fs)
    return where === null ? null : { where, scanned: await scan(fs, where.storeDir) }
  } catch {
    return null
  }
}

function unregister($: EngineInterface, id: string) {
  return inTurn(async () => {
    const written = registered
    registered = undefined
    if (written !== undefined) await $.fs.remove(written).catch(() => {})
    try {
      const where = await place($, access($))
      if (where !== null) await $.fs.remove(join(where.sessions, registryName(id)))
    } catch {
      // already gone
    }
  })
}

function parse(text: string | null | undefined): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Sends `inbox <id>` to every registered session `wants` picks. One that is gone loses its file. */
async function nudge($: EngineInterface, where: Where, id: string, wants: (record: Record<string, unknown>) => boolean) {
  const fs = access($)
  const me = await $.session.id()
  for (const { name } of await fs.list(where.sessions)) {
    const path = join(where.sessions, name)
    const record = name.endsWith('.json') ? parse(await fs.read(path)) : null
    if (record === null || typeof record.id !== 'string' || registryName(record.id) !== name) continue
    if (record.id === me || !wants(record)) continue
    const sent = await $.session.send({ to: { sessionId: record.id }, text: `inbox ${id}` }).catch(() => null)
    if (sent?.isDelivered === false) await $.fs.remove(path).catch(() => {})
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    ticking?.cancel()
    ticking = $.clock.every(TICK_MS, () => {
      const isIdleNow = isIdle
      const mayPrompt = isIdleNow && wasIdleAtLastTick
      wasIdleAtLastTick = isIdleNow
      if (isIdleNow) void look($, mayPrompt)
    })
    await look($, false)
    return next(e)
  })

  on('session.state', ($, e, next) => {
    isIdle = e.status === 'idle'
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    // A turn the user stopped is theirs to follow, and after one that failed the prompt's own turn
    // would fail too; the timer's scan prompts later.
    if (e.agentId === undefined) await look($, e.reason === 'answer')
    return done
  })

  // A clear or a resume ends the session and goes on under a new id, with no `session.start`. The
  // end is where the old conversation is known to be over: the registry file goes, and the next
  // conversation has been prompted for nothing. A clear a mod runs was seen to raise the end; the
  // classic SessionStart event after it carries the new id and only makes the new file earlier than
  // the next scan would. Neither prompts, so a handoff's own prompt comes first.
  // What this session posted goes on past a clear alone: a handoff continues the same work, and
  // any other end leaves this conversation, whose answers are not the next one's to act on.
  on('session.end', async ($, e, next) => {
    prompted.clear()
    if (e.reason !== 'clear') posted.clear()
    if (e.reason !== 'clear' && e.reason !== 'resume') ticking?.cancel()
    await unregister($, e.sessionId)
    return next(e)
  })

  on('classic.SessionStart', async ($, e, next) => {
    if (e.source !== 'startup' && e.source !== 'compact') {
      prompted.clear()
      await look($, false, e.session_id)
    }
    return next(e)
  })

  on('session.receive', async ($, e, next) => {
    if (e.origin.kind !== 'peer' || !NUDGE.test(e.text.trim())) return next(e)
    await look($, isIdle)
    return { consumed: 'an inbox nudge: the store was scanned' }
  })

  for (const tool of TOOLS) {
    on('tool.call', { tool: new RegExp(`^${toolName(tool)}$`) }, async ($, e, next) => {
      const cwd = await realDir(access($), await $.session.cwd()).catch(() => undefined)
      const ran = await next(cwd === undefined ? e : ({ ...e, cwd } as typeof e))
      try {
        const reply = parse(ran.text)
        const id = reply?.inbox === 'on' && typeof reply.id === 'string' && ID_RE.test(reply.id) ? reply.id : null
        if (tool === 'post' && id !== null) posted.add(id)
        // A subagent's call may run in a directory of its own, which is not the session's to
        // register; its entry is nudged for like any other.
        const seen = e.agentId === undefined ? await look($, false) : await peek($)
        if (seen !== null && id !== null) {
          if (tool === 'post') await nudge($, seen.where, id, record => record.role === 'front-desk')
          const dir = tool === 'answer' ? seen.scanned.entries.find(entry => entry.id === id)?.dir : undefined
          if (dir !== undefined) await nudge($, seen.where, id, record => record.role === 'work' && record.dir === dir)
        }
      } catch {
        // the call's own result stands
      }
      return ran
    })
  }
}
