// The mod's tests: `claude plugin test inbox`. The store here is a file layer in memory that
// stands beneath the mod's `$.fs` calls and behaves as the real one does where the mod depends on
// it: a write creates the directories above it, and a read, a list, a stat or a remove of a
// missing path rejects.
import { expect, mock, test } from 'claude-code/testing'
import { dirname, serializeEntry } from '../core/index.mjs'
import type { Kind, Status } from '../core/index.mjs'

type On = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

const HOME = '/home'
const PREFS = `${HOME}/.claude/lonic/inbox.md`
const REPO = '/work/repo'
const PROJECT = 'github.com/acme/widgets'
const tool = (name: string) => `mcp__plugin_inbox_inbox__${name}`
const done = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' as const }

type Options = {
  cwd: string
  id: string
  /** The `store:` line. */
  store?: string
  /** Where a spelled path really is, for every lookup: two spellings of one directory. */
  canon?: (path: string) => string
  /** What `stat` with `resolve` answers as `realPath`; left out, each path's own spelling. */
  real?: (path: string) => string
  /** The environment variable that names the home directory; left out, HOME. */
  homeIn?: 'HOME' | 'USERPROFILE'
}

function world(on: On, options: Options) {
  const canon = options.canon ?? (path => path)
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/'])
  const missing = (call: string) => new Error(`${call} failed: ENOENT`)
  const mkdir = (dir: string) => {
    for (let d = canon(dir); !dirs.has(d); d = dirname(d)) dirs.add(d)
  }
  const file = (path: string, text: string) => {
    mkdir(dirname(path))
    files.set(canon(path), text)
  }
  const registry = (id: string): Record<string, unknown> | undefined => {
    const text = files.get(`/store/.sessions/${id}.json`)
    return text === undefined ? undefined : JSON.parse(text)
  }
  const w = {
    files,
    dirs,
    id: options.id,
    clock: mock.clock(on),
    box: '',
    writes: [] as string[],
    sends: [] as { to: string; text: string }[],
    gone: new Set<string>(),
    prompts: [] as string[],
    /** Why the next prompt does not enter, as another plugin's hook or the engine may refuse it. */
    refusal: undefined as string | undefined,
    status: undefined as string | undefined,
    reply: {} as Record<string, unknown>,
    cwds: [] as unknown[],
    mkdir,
    file,
    entry(id: string, kind: Kind, status: Status, dir = REPO, project = PROJECT) {
      const answered = status === 'answered'
      file(
        `/store/entries/${id}.md`,
        serializeEntry({ id, kind, status, project, dir, item: '', title: `entry ${id}`, created: '2026-12-01T10:00:00Z', answered: answered ? '2026-12-01T11:00:00Z' : '', ref: '', extra: [], body: 'body', answer: answered ? 'yes' : '' }),
      )
    },
    /** What the tools make at their first call. */
    makeStore() {
      for (const name of ['entries', 'done', 'projects', '.sessions', '.locks', '.tmp']) mkdir(`/store/${name}`)
    },
    registered(id: string, record: Record<string, unknown>) {
      file(`/store/.sessions/${id}.json`, `${JSON.stringify({ id, ...record })}\n`)
    },
    registry,
  }
  mock.env(on, { [options.homeIn ?? 'HOME']: HOME })
  file(PREFS, `inbox: on\nstore: ${options.store ?? '/store'}\n`)
  file(`${REPO}/.git/config`, '[remote "origin"]\n\turl = https://github.com/acme/widgets.git\n')

  on('fs.read', ($, e) => {
    const text = files.get(canon(e.path))
    if (text === undefined) throw missing('fs.read')
    return { value: text }
  })
  on('fs.list', ($, e) => {
    const dir = canon(e.path)
    if (!dirs.has(dir)) throw missing('fs.list')
    const under = (path: string) => dirname(path) === dir
    const value: { name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number }[] = [
      ...[...files.keys()].filter(under).map(path => ({ name: path.slice(dir.length + 1), kind: 'file' as const, size: 1, mtimeMs: 1 })),
      ...[...dirs].filter(d => d !== '/' && under(d)).map(path => ({ name: path.slice(dir.length + 1), kind: 'dir' as const, size: 0, mtimeMs: 0 })),
    ]
    return { value } as never
  })
  on('fs.stat', ($, e) => {
    const path = canon(e.path)
    const kind = files.has(path) ? ('file' as const) : dirs.has(path) ? ('dir' as const) : undefined
    if (kind === undefined) throw missing('fs.stat')
    return { value: { kind, size: 1, mtimeMs: 1, isLink: false, ...(e.resolve ? { realPath: (options.real ?? (p => p))(e.path) } : {}) } }
  })
  on('fs.write', ($, e) => {
    w.writes.push(e.path)
    file(e.path, e.text)
    return { value: undefined }
  })
  on('fs.remove', ($, e) => {
    if (!files.delete(canon(e.path))) throw missing('fs.remove')
    return { value: undefined }
  })
  on('session.id', () => ({ value: w.id }))
  on('session.cwd', () => ({ value: options.cwd }))
  on('session.start', ($, e) => ({ cwd: options.cwd }) as never)
  on('session.state', ($, e) => ({ status: e.status }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }) as never)
  on('classic.SessionStart', () => ({}))
  on('session.receive', ($, e) => ({ text: e.text }))
  on('session.send', ($, e) => {
    w.sends.push({ to: e.to, text: e.text })
    return w.gone.has(e.to) ? { isDelivered: false as const, reason: 'no live session has that id' } : { isDelivered: true as const }
  })
  on('turn.complete', () => ({ text: '' }))
  on('prompt.read', () => ({ value: { text: w.box, cursor: 0 } }))
  on('prompt.submit', ($, e) => {
    if (w.refusal !== undefined) return { drop: w.refusal }
    w.prompts.push(e.text)
    return { text: e.text }
  })
  on('ui.status', ($, e) => {
    w.status = e.text
    return { value: undefined }
  })
  on('tool.call', { tool: /^mcp__plugin_inbox_inbox__/ }, ($, e) => {
    w.cwds.push((e as { cwd?: unknown }).cwd)
    return { result: [], text: JSON.stringify(w.reply) } as never
  })
  return w
}

type Engine = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[0]
/** Lets a scan the timer started, or a prompt not awaited, finish. */
const settled = () => new Promise(resolve => setTimeout(resolve, 5))
const idle = ($: Engine) => $.session.state({ status: 'idle' })
const start = ($: Engine, cwd: string) => $.session.start({ cwd } as never)
const nudgeFor = (id: string) => ({ origin: { kind: 'peer' as const }, text: `<cross-session-message from="uds:/tmp/x.sock" from-name="work-1" from-mode="prompting">\ninbox ${id}\n</cross-session-message>` })
/** A clear as the engine raises it: the session ends, then starts again under a new id. */
async function clearTo($: Engine, w: ReturnType<typeof world>, id: string) {
  await $.session.end({ reason: 'clear', sessionId: w.id } as never)
  w.id = id
  await $.classic.SessionStart({ source: 'clear', session_id: id })
}

// Clause 11.
test('a nudge is taken, never passed on, and a prompt needs an entry, no earlier prompt, an idle session and an empty box', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-11' })
  w.makeStore()
  w.entry('2026-12-01-11a0', 'report', 'open')
  await idle($)

  const informed = await $.session.receive(nudgeFor('2026-12-01-11a0'))
  expect(informed.consumed).toBe('an inbox nudge: the store was scanned')
  expect(w.prompts).toEqual([])
  expect(w.status).toBe('inbox 1')

  w.entry('2026-12-01-11a1', 'question', 'open')
  w.box = 'half a sentence'
  await $.session.receive(nudgeFor('2026-12-01-11a1'))
  expect(w.prompts).toEqual([])

  w.box = ''
  await $.session.state({ status: 'busy' })
  await $.session.receive(nudgeFor('2026-12-01-11a1'))
  expect(w.prompts).toEqual([])

  await idle($)
  const taken = await $.session.receive(nudgeFor('2026-12-01-11a1'))
  expect(taken.consumed).toBe('an inbox nudge: the store was scanned')
  expect(w.prompts.length).toBe(1)
  expect(w.prompts[0]).toContain('2026-12-01-11a1')
  expect(w.prompts[0]).toContain('`mine`')
  expect(w.prompts[0]).not.toContain('2026-12-01-11a0')

  await $.session.receive(nudgeFor('2026-12-01-11a1'))
  expect(w.prompts.length).toBe(1)

  // A later entry is prompted for alone: the one already prompted for is not named again.
  w.entry('2026-12-01-11a2', 'owed', 'open')
  await $.session.receive(nudgeFor('2026-12-01-11a2'))
  expect(w.prompts.length).toBe(2)
  expect(w.prompts[1]).toContain('2026-12-01-11a2')
  expect(w.prompts[1]).not.toContain('2026-12-01-11a1')

  const other = await $.session.receive({ origin: { kind: 'peer' }, text: 'inbox 2026-12-01-11a1 and please reply' })
  expect(other.consumed).toBe(undefined)
  expect(other.text).toBe('inbox 2026-12-01-11a1 and please reply')
})

// Clause 12.
test('a work session is prompted for the answer to an entry it posted, once per conversation', async ($, on) => {
  const w = world(on, { cwd: REPO, id: 'work-12' })
  w.makeStore()
  w.entry('2026-12-01-12a0', 'question', 'answered')
  w.entry('2026-12-01-12b0', 'question', 'answered')
  await idle($)

  w.reply = { inbox: 'on', id: '2026-12-01-12a0', kind: 'question', status: 'open' }
  await $.tool.call({ tool: tool('post'), cwd: '/somewhere/else', kind: 'question', title: 't' } as never)
  expect(w.cwds).toEqual([REPO])
  expect(w.prompts).toEqual([])
  expect(w.status).toBe('inbox 2')

  await $.turn.complete(done)
  expect(w.prompts.length).toBe(1)
  expect(w.prompts[0]).toContain('2026-12-01-12a0')
  expect(w.prompts[0]).not.toContain('2026-12-01-12b0')

  await $.turn.complete(done)
  expect(w.prompts.length).toBe(1)

  // A handoff's clear: the end is all the mod is sure to see, so the end alone starts the next
  // conversation unprompted.
  await $.session.end({ reason: 'clear', sessionId: w.id } as never)
  w.id = 'work-12-cleared'
  expect(w.prompts.length).toBe(1)
  await $.turn.complete(done)
  expect(w.prompts.length).toBe(2)
  expect(w.prompts[1]).toContain('2026-12-01-12a0')
  expect(w.registry('work-12')).toBe(undefined)
  expect(w.registry('work-12-cleared')).toEqual({ id: 'work-12-cleared', role: 'work', project: PROJECT, dir: REPO })

  // A resume or a fork raises the classic event; it too starts a conversation unprompted.
  await $.classic.SessionStart({ source: 'fork', session_id: 'work-12-fork' })
  w.id = 'work-12-fork'
  expect(w.prompts.length).toBe(2)
  await $.turn.complete(done)
  expect(w.prompts.length).toBe(3)
})

// Clause 13.
test('a clear moves the registry file to the new id, and neither the start nor the clear prompts', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-13' })
  w.makeStore()
  w.entry('2026-12-01-13a0', 'question', 'open')
  await idle($)

  await start($, '/store')
  expect(w.registry('fd-13')).toEqual({ id: 'fd-13', role: 'front-desk' })
  expect(w.prompts).toEqual([])

  await clearTo($, w, 'fd-13-b')
  expect(w.registry('fd-13')).toBe(undefined)
  expect(w.registry('fd-13-b')).toEqual({ id: 'fd-13-b', role: 'front-desk' })
  expect(w.prompts).toEqual([])

  // The old file can be gone already: a sender removed it after a send that was not delivered.
  w.files.delete('/store/.sessions/fd-13-b.json')
  await clearTo($, w, 'fd-13-c')
  expect(w.registry('fd-13-c')).toEqual({ id: 'fd-13-c', role: 'front-desk' })
  expect(w.prompts).toEqual([])

  await $.turn.complete(done)
  expect(w.prompts.length).toBe(1)

  await $.session.end({ reason: 'other', sessionId: 'fd-13-c' } as never)
  expect(w.registry('fd-13-c')).toBe(undefined)
})

// Clause 14.
test('a post nudges the front desks, an answer the work sessions of the entry’s checkout, and a session that is gone loses its file', async ($, on) => {
  const w = world(on, { cwd: REPO, id: 'work-14' })
  w.makeStore()
  w.registered('fd-live', { role: 'front-desk' })
  w.registered('fd-gone', { role: 'front-desk' })
  w.registered('work-other', { role: 'work', project: PROJECT, dir: REPO })
  w.file('/store/.sessions/.DS_Store', 'not a registry file')
  w.gone.add('fd-gone')
  w.entry('2026-12-01-14a0', 'question', 'open')
  await idle($)

  w.reply = { inbox: 'on', id: '2026-12-01-14a0', kind: 'question', status: 'open' }
  await $.tool.call({ tool: tool('post'), kind: 'question', title: 't' } as never)
  expect(w.sends.map(send => send.text)).toEqual(['inbox 2026-12-01-14a0', 'inbox 2026-12-01-14a0'])
  expect(w.sends.map(send => send.to).sort()).toEqual(['fd-gone', 'fd-live'])
  expect(w.registry('fd-gone')).toBe(undefined)
  expect(w.registry('fd-live')).toEqual({ id: 'fd-live', role: 'front-desk' })
  expect(w.registry('work-14')).toEqual({ id: 'work-14', role: 'work', project: PROJECT, dir: REPO })

  // This session's own file is removed the same way by another sender; its next scan writes it again.
  w.files.delete('/store/.sessions/work-14.json')
  await $.turn.complete(done)
  expect(w.registry('work-14')).toEqual({ id: 'work-14', role: 'work', project: PROJECT, dir: REPO })
})

test('an answer nudges only the work sessions of the entry’s checkout', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-14' })
  w.makeStore()
  w.registered('work-here', { role: 'work', project: PROJECT, dir: REPO })
  w.registered('work-elsewhere', { role: 'work', project: PROJECT, dir: '/work/other' })
  w.registered('fd-second', { role: 'front-desk' })
  w.entry('2026-12-01-14b0', 'question', 'answered')
  await idle($)

  w.reply = { inbox: 'on', id: '2026-12-01-14b0', status: 'answered', text: 'yes' }
  await $.tool.call({ tool: tool('answer'), id: '2026-12-01-14b0', text: 'yes' } as never)
  expect(w.sends).toEqual([{ to: 'work-here', text: 'inbox 2026-12-01-14b0' }])
})

// Clause 16.
test('the mod makes no store: nothing is written until the tools have made .sessions', async ($, on) => {
  const w = world(on, { cwd: REPO, id: 'work-16' })
  const clock = w.clock
  await idle($)
  const everyHook = async (round: number) => {
    await start($, REPO)
    await $.turn.complete(done)
    await clock.advance(60_000)
    await clock.advance(60_000)
    await clearTo($, w, `work-16-${round}`)
    w.reply = { inbox: 'on', role: 'work' }
    await $.tool.call({ tool: tool('mine') } as never)
    await $.session.receive(nudgeFor('2026-12-01-16a0'))
  }

  await everyHook(1)
  expect(w.writes).toEqual([])
  expect(w.dirs.has('/store')).toBe(false)

  w.mkdir('/store/entries')
  await everyHook(2)
  expect(w.writes).toEqual([])
  expect(w.dirs.has('/store/.sessions')).toBe(false)

  w.mkdir('/store/.sessions')
  await $.turn.complete(done)
  expect(w.writes).toEqual(['/store/.sessions/work-16-2.json'])
  await $.turn.complete(done)
  expect(w.writes).toEqual(['/store/.sessions/work-16-2.json'])
})

// Clause 17. The counts separate the roles: a front desk here shows 2, a work session 3 or 1.
function counted(w: ReturnType<typeof world>, dir: string) {
  w.makeStore()
  w.entry('2026-12-01-17a0', 'question', 'open')
  w.entry('2026-12-01-17a1', 'report', 'open')
  for (const n of [0, 1, 2]) w.entry(`2026-12-01-17b${n}`, 'question', 'answered', '/store', '/store')
  w.entry('2026-12-01-17c0', 'question', 'answered', dir, dir)
}

test('a store path in another letter case is the front desk, though each path resolves to its own spelling', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-17a', store: '/STORE', canon: path => path.replace(/^\/STORE(?=\/|$)/, '/store') })
  counted(w, '/nowhere')
  await idle($)
  await $.turn.complete(done)
  expect(w.registry('fd-17a')).toEqual({ id: 'fd-17a', role: 'front-desk' })
  expect(w.status).toBe('inbox 2')
})

test('a store path through a link is the front desk', async ($, on) => {
  const linked = (path: string) => path.replace(/^\/link(?=\/|$)/, '/store')
  const w = world(on, { cwd: '/store', id: 'fd-17b', store: '/link', canon: linked, real: linked })
  counted(w, '/nowhere')
  await idle($)
  await $.turn.complete(done)
  expect(w.registry('fd-17b')).toEqual({ id: 'fd-17b', role: 'front-desk' })
  expect(w.status).toBe('inbox 2')
})

test('a session below the store is a work session', async ($, on) => {
  const w = world(on, { cwd: '/store/sub', id: 'work-17c' })
  w.mkdir('/store/sub')
  counted(w, '/store/sub')
  await idle($)
  await $.turn.complete(done)
  expect(w.registry('work-17c')).toEqual({ id: 'work-17c', role: 'work', project: '/store/sub', dir: '/store/sub' })
  expect(w.status).toBe('inbox 1')
})

test('with the inbox off the mod reads no store and shows no count', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-off' })
  w.makeStore()
  w.entry('2026-12-01-0ff0', 'question', 'open')
  w.file(PREFS, 'inbox: off\nstore: /store\n')
  await idle($)
  await $.turn.complete(done)
  expect(w.status).toBe(undefined)
  expect(w.writes).toEqual([])
  expect(w.prompts).toEqual([])
})

// What the review of this slice found, each pinned where it would have shown.
test('the timer prompts only when the session was idle at the tick before too', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-timer' })
  w.makeStore()
  w.entry('2026-12-01-71a0', 'question', 'open')
  await idle($)
  await start($, '/store')
  const tick = async () => {
    await w.clock.advance(60_000)
    await settled()
  }

  await tick()
  expect(w.prompts).toEqual([])
  await tick()
  expect(w.prompts.length).toBe(1)

  w.entry('2026-12-01-71a1', 'question', 'open')
  await $.session.state({ status: 'busy' })
  await tick()
  await idle($)
  await tick()
  expect(w.prompts.length).toBe(1)
  await tick()
  expect(w.prompts.length).toBe(2)
  expect(w.prompts[1]).toContain('2026-12-01-71a1')

  // The timer stops with the session, and a clear is not its end.
  w.entry('2026-12-01-71a2', 'question', 'open')
  await $.session.end({ reason: 'clear', sessionId: w.id } as never)
  await tick()
  await tick()
  expect(w.prompts.length).toBe(3)
  w.entry('2026-12-01-71a3', 'question', 'open')
  await $.session.end({ reason: 'logout', sessionId: w.id } as never)
  await tick()
  await tick()
  expect(w.prompts.length).toBe(3)
  expect(w.registry('fd-timer')).toBe(undefined)
})

test('a turn that was stopped or failed does not prompt, and a prompt that did not enter is tried again', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-turn' })
  w.makeStore()
  w.entry('2026-12-01-72a0', 'question', 'open')
  await idle($)

  await $.turn.complete({ ...done, isAborted: true, reason: 'aborted' })
  await $.turn.complete({ ...done, reason: 'error' } as never)
  expect(w.prompts).toEqual([])
  expect(w.status).toBe('inbox 1')

  w.refusal = 'another plugin said no'
  await $.turn.complete(done)
  await settled()
  expect(w.prompts).toEqual([])
  w.refusal = undefined
  await $.turn.complete(done)
  expect(w.prompts.length).toBe(1)
})

test('two scans at once prompt once', async ($, on) => {
  const w = world(on, { cwd: '/store', id: 'fd-twice' })
  w.makeStore()
  w.entry('2026-12-01-73a0', 'question', 'open')
  await idle($)
  await Promise.all([$.session.receive(nudgeFor('2026-12-01-73a0')), $.turn.complete(done), $.session.receive(nudgeFor('2026-12-01-73a0'))])
  expect(w.prompts.length).toBe(1)
})

test('a subagent’s post is nudged for and registers nothing; a resumed conversation is not prompted for another’s question', async ($, on) => {
  const w = world(on, { cwd: REPO, id: 'work-sub' })
  w.makeStore()
  w.registered('fd-live', { role: 'front-desk' })
  w.entry('2026-12-01-74a0', 'question', 'answered')
  await idle($)

  w.reply = { inbox: 'on', id: '2026-12-01-74a0', kind: 'question', status: 'open' }
  await $.tool.call({ tool: tool('post'), agentId: 'agent-1', kind: 'question', title: 't' } as never)
  expect(w.sends).toEqual([{ to: 'fd-live', text: 'inbox 2026-12-01-74a0' }])
  expect(w.writes).toEqual([])

  await $.session.end({ reason: 'resume', sessionId: w.id } as never)
  w.id = 'work-other-conversation'
  await $.turn.complete(done)
  expect(w.prompts).toEqual([])
  expect(w.status).toBe('inbox 1')
})

test('the home directory is found as the server finds it, and the file written is the file removed', async ($, on) => {
  const w = world(on, { cwd: REPO, id: 'work-home', homeIn: 'USERPROFILE' })
  w.makeStore()
  await idle($)
  await $.turn.complete(done)
  expect(w.registry('work-home')).toEqual({ id: 'work-home', role: 'work', project: PROJECT, dir: REPO })

  // The inbox is turned off while the session runs: its file still goes when it ends.
  w.file(PREFS, 'inbox: off\n')
  await $.session.end({ reason: 'logout', sessionId: w.id } as never)
  expect(w.registry('work-home')).toBe(undefined)
})
