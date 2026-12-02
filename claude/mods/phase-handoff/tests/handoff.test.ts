import { expect, mock, test } from 'claude-code/testing'

const TOOL = 'mcp__phase-handoff__handoff' as const
const done = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' as const }

function record(on: Parameters<Parameters<typeof test>[1] & ((...a: never[]) => unknown)>[1], surfaced = true) {
  const commands: string[] = []
  const prompts: string[] = []
  on('command.run', ($, e) => {
    commands.push(`/${e.command} ${e.args}`.trim())
    return { text: '' }
  })
  on('turn.complete', () => ({ text: '' }))
  if (surfaced) on('session.surfaces', (() => ({ value: ['terminal'] })) as never)
  on('prompt.submit', ($, e) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  return { commands, prompts }
}

test('handoff clears then submits the prompt after the countdown', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.tool.call({ tool: TOOL, prompt: 'Implement slice 2 from docs/plan.md', reason: 'design done' } as never)
  await $.turn.complete(done)
  await clock.advance(19_000)
  expect(seen.commands).toEqual([])
  await clock.advance(1_000)
  expect(seen.commands).toEqual(['/clear'])
  expect(seen.prompts).toEqual(['Implement slice 2 from docs/plan.md'])
})

test('a slash-command prompt runs as that command', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.tool.call({ tool: TOOL, prompt: '/powerup implement slice 2' } as never)
  await $.turn.complete(done)
  await clock.advance(20_000)
  expect(seen.commands).toEqual(['/clear', '/powerup implement slice 2'])
  expect(seen.prompts).toEqual([])
})

test('an interrupted turn cancels the handoff', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete({ ...done, reason: 'aborted', isAborted: true })
  await clock.advance(60_000)
  expect(seen.commands).toEqual([])
})

test('a subagent finishing does not start the countdown', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete({ ...done, agentId: 'a1' })
  await clock.advance(60_000)
  expect(seen.commands).toEqual([])
})

test('/handoff cancel stops a running countdown', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete(done)
  await clock.advance(5_000)
  await $.command.run({ command: 'handoff', args: 'cancel' })
  await clock.advance(60_000)
  expect(seen.commands.filter(c => c !== '/handoff cancel')).toEqual([])
})

test('an empty prompt is refused', async $ => {
  const ran = await $.tool.call({ tool: TOOL, prompt: '  ' } as never)
  expect(ran.deny).toContain('non-empty')
})

test('context reports C and the handoff break-even', async ($, on) => {
  on('session.usage', () => ({ value: {
    startedAt: 0,
    context: {
      tokens: 300_000,
      window: 1_000_000,
      breakdown: { categories: [], isAutoCompactEnabled: true, autoCompactThreshold: 250_000 },
    },
    rateLimits: [{ kind: 'five_hour', percentUsed: 31 }],
    cost: { usd: 12.5 },
  } }) as never)
  const ran = await $.tool.call({ tool: 'mcp__phase-handoff__context', next_phase_tokens: 60_000 } as never)
  const text = JSON.stringify(ran.result)
  expect(text).toContain('Context (C): 300k')
  expect(text).toContain('auto-compact at 250k')
  expect(text).toContain('break-even with R = 60k: 5 turns')
  expect(text).toContain('five_hour 31%')
})

test('context reports each rate limit against the elapsed share of its window', async ($, on) => {
  const clock = mock.clock(on)
  const now = clock.now()
  on('session.usage', () => ({ value: {
    startedAt: 0,
    context: { tokens: 100_000, window: 1_000_000 },
    rateLimits: [
      // 1h of 5h left: 80% elapsed, 40% used.
      { kind: 'five_hour', percentUsed: 40, resetsAt: new Date(now + 3600_000).toISOString() },
      // 6d of 7d left: 1/7 ≈ 14% elapsed, 30% used.
      { kind: 'seven_day', percentUsed: 30, resetsAt: new Date(now + 6 * 86400_000).toISOString() },
      { kind: 'spend_limit', percentUsed: 50 },
    ],
  } }) as never)
  const ran = await $.tool.call({ tool: 'mcp__phase-handoff__context' } as never)
  const text = JSON.stringify(ran.result)
  expect(text).toContain('Pace five_hour: 40% used vs 80% of the window elapsed (resets in 1h0m): under pace (0.50x); at this rate 50% by the reset.')
  expect(text).toContain('Pace seven_day: 30% used vs 14% of the window elapsed (resets in 6d0h): OVER pace (2.10x); at this rate 210% by the reset.')
  expect(text).not.toContain('Pace spend_limit')
})

type On = Parameters<Parameters<typeof test>[1] & ((...a: never[]) => unknown)>[1]

// A clock whose periods the test resolves one second at a time, and whose
// pending periods a dead process drops: the timer stops, the stored handoff stays.
function hostClock(on: On) {
  let waiting: Array<(r: unknown) => void> = []
  on('clock.every', (() => new Promise(r => waiting.push(r))) as never)
  const settle = () => new Promise(r => setTimeout(r, 0))
  return {
    async seconds(n: number) {
      for (let i = 0; i < n; i++) {
        const now = waiting; waiting = []
        now.forEach(r => r({ value: undefined }))
        await settle(); await settle()
      }
    },
    die() { waiting = [] },
  }
}

const surfaces = (on: On, list: string[]) => on('session.surfaces', (() => ({ value: list })) as never)
const host = (on: On) => {
  on('tool.register', (() => ({ value: undefined })) as never)
  on('command.register', (() => ({ value: undefined })) as never)
  on('session.start', (($: unknown, e: { cwd: string }) => ({ cwd: e.cwd })) as never)
  on('session.attach', (($: unknown, e: { clientId: string }) => ({ clientId: e.clientId })) as never)
}

test('a session restarted mid-countdown resumes it at start', async ($, on) => {
  const clock = hostClock(on)
  const seen = record(on as never, false)
  surfaces(on, ['terminal']); host(on)
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete(done)
  await clock.seconds(5)
  clock.die()
  await clock.seconds(60)
  expect(seen.commands).toEqual([])
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await clock.seconds(14)
  expect(seen.commands).toEqual([])
  await clock.seconds(1)
  expect(seen.commands).toEqual(['/clear'])
  expect(seen.prompts).toEqual(['next'])
})

test('a client attaching to a stalled countdown resumes it', async ($, on) => {
  const clock = hostClock(on)
  const seen = record(on as never, false)
  surfaces(on, ['terminal']); host(on)
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete(done)
  clock.die()
  await clock.seconds(60)
  expect(seen.commands).toEqual([])
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' } as never)
  await clock.seconds(20)
  expect(seen.commands).toEqual(['/clear'])
})

test('a restarted session nobody watches fires at once', async ($, on) => {
  const clock = hostClock(on)
  const seen = record(on as never, false)
  const list = ['terminal']
  surfaces(on, list); host(on)
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete(done)
  clock.die()
  list.length = 0
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  expect(seen.commands).toEqual(['/clear'])
})

test('with nothing drawing the session, the handoff fires at once', async ($, on) => {
  mock.clock(on)
  const seen = record(on as never, false)
  surfaces(on, [])
  await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  await $.turn.complete(done)
  expect(seen.commands).toEqual(['/clear'])
})

test('a start with no handoff pending does nothing', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never, false)
  surfaces(on, []); host(on)
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  await clock.advance(60_000)
  expect(seen.commands).toEqual([])
})

const user = { kind: 'composer' } as const

test('a handoff called while the user is talking is held, and /handoff now starts it', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.prompt.submit({ text: 'what did slice 2 change?', origin: user } as never)
  const ran = await $.tool.call({ tool: TOOL, prompt: '/powerup slice 3' } as never)
  expect(ran.deny).toContain('waiting for go')
  await $.turn.complete(done)
  await clock.advance(60_000)
  expect(seen.commands).toEqual([])
  await $.command.run({ command: 'handoff', args: 'now', origin: user } as never)
  await clock.advance(1_000)
  expect(seen.commands.filter(c => c !== '/handoff now')).toEqual(['/clear', '/powerup slice 3'])
})

test('a "go" from the user lets the next handoff through', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.prompt.submit({ text: 'looks good', origin: user } as never)
  expect((await $.tool.call({ tool: TOOL, prompt: 'next' } as never)).deny).toContain('Held')
  await $.prompt.submit({ text: 'go', origin: user } as never)
  const ran = await $.tool.call({ tool: TOOL, prompt: 'next' } as never)
  expect(ran.deny).toBeUndefined()
  await $.turn.complete(done)
  await clock.advance(20_000)
  expect(seen.commands).toEqual(['/clear'])
})

test('a typed slash command counts as the user talking', async ($, on) => {
  mock.clock(on)
  record(on as never)
  await $.command.run({ command: 'powerup-fleet', args: 'slot-1', origin: user } as never)
  expect((await $.tool.call({ tool: TOOL, prompt: 'next' } as never)).deny).toContain('Held')
})

test('ten quiet minutes after the user spoke, a handoff is scheduled as usual', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never)
  await $.prompt.submit({ text: 'carry on', origin: user } as never)
  await clock.advance(10 * 60_000)
  expect((await $.tool.call({ tool: TOOL, prompt: 'next' } as never)).deny).toBeUndefined()
  await $.turn.complete(done)
  await clock.advance(20_000)
  expect(seen.commands).toEqual(['/clear'])
})

test('a prompt a plugin submitted is not the user talking', async ($, on) => {
  mock.clock(on)
  record(on as never)
  await $.prompt.submit({ text: '/powerup slice 3' } as never)
  expect((await $.tool.call({ tool: TOOL, prompt: 'next' } as never)).deny).toBeUndefined()
})

test('with nothing drawing the session, a recent prompt does not hold the handoff', async ($, on) => {
  const clock = mock.clock(on)
  const seen = record(on as never, false)
  surfaces(on, [])
  await $.prompt.submit({ text: 'hi', origin: user } as never)
  expect((await $.tool.call({ tool: TOOL, prompt: 'next' } as never)).deny).toBeUndefined()
  await $.turn.complete(done)
  await clock.advance(1_000)
  expect(seen.commands).toEqual(['/clear'])
})

// With the inbox on, a handoff no longer waits for the user: what they need to
// read is posted. The mod sees that only as an inbox tool call of the main
// session, started since their last typed message and answered on.
const inboxTool = (name: string) => `mcp__plugin_inbox_inbox__${name}`
const ON = JSON.stringify({ inbox: 'on', id: '2026-12-02-0a1b' })
const OFF = JSON.stringify({ inbox: 'off', message: 'The inbox is off.' })
const REFUSED = JSON.stringify({ inbox: 'on', refused: 'kind must be question, review or report' })

function later() {
  let resolve: (text: string) => void = () => {}
  const promise = new Promise<string>(r => { resolve = r })
  return { promise, resolve }
}

type Engine = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[0]

// Stands in for the inbox server. `call` runs one tool call to its answer;
// `start` returns once the call has reached the server, its answer still owed.
function inboxWorld($: Engine, on: On) {
  const clock = mock.clock(on)
  record(on as never)
  const replies: Array<string | Promise<string>> = []
  const arrived: Array<() => void> = []
  const inputs: unknown[] = []
  on('tool.call', { tool: /^mcp__plugin_inbox_inbox__/ }, (async (_: unknown, e: unknown) => {
    inputs.push(e)
    arrived.shift()?.()
    const text = await replies.shift()
    return { result: [{ type: 'text', text }], text }
  }) as never)
  const start = async (name: string, reply: string | Promise<string>, more: object = {}) => {
    replies.push(reply)
    const here = new Promise<void>(r => arrived.push(r))
    const done = $.tool.call({ tool: inboxTool(name), ...more } as never) as Promise<{ text?: string; result?: unknown }>
    await here
    return { done }
  }
  return {
    clock,
    inputs,
    start,
    call: async (name: string, reply: string, more: object = {}) => (await start(name, reply, more)).done,
    typed: () => $.prompt.submit({ text: 'what did slice 2 change?', origin: user } as never),
    handoff: () => $.tool.call({ tool: TOOL, prompt: 'next' } as never),
  }
}

type World = ReturnType<typeof inboxWorld>

const holdRows: Array<[string, 'scheduled' | 'held', (w: World) => Promise<unknown>]> = [
  ['(a) an inbox call answered on since the typed message', 'scheduled', async w => {
    await w.typed()
    expect((await w.call('mine', ON)).text).toBe(ON)
  }],
  ['(b) the answered call came before the typed message', 'held', async w => {
    await w.call('mine', ON)
    await w.clock.advance(1_000)
    await w.typed()
  }],
  ['(c) a call started before the typed message and answered on after it', 'held', async w => {
    const reply = later()
    const running = await w.start('post', reply.promise)
    await w.clock.advance(1_000)
    await w.typed()
    await w.clock.advance(1_000)
    reply.resolve(ON)
    expect((await running.done).text).toBe(ON)
  }],
  ['(d) a call answered on, then a call answered refused', 'held', async w => {
    await w.typed()
    await w.call('post', ON)
    await w.clock.advance(1_000)
    await w.call('post', REFUSED)
  }],
  ['(d) a call answered on, then a call whose answer is not JSON', 'held', async w => {
    await w.typed()
    await w.call('post', ON)
    await w.clock.advance(1_000)
    await w.call('mine', 'the server fell over')
  }],
  ['(d) a call answered on, then one answered refused in the same millisecond', 'held', async w => {
    await w.typed()
    await w.call('post', ON)
    await w.call('post', REFUSED)
  }],
  ['(d) a call answered on, then a call that fails', 'held', async w => {
    await w.typed()
    await w.call('post', ON)
    await w.clock.advance(1_000)
    const failed = await w.call('post', Promise.reject(new Error('the server is gone')) as never).then(() => 'answered', () => 'failed')
    expect(failed).toBe('failed')
    expect(w.inputs.length).toBe(2)
  }],
  ['(e) a call answered off', 'held', async w => {
    await w.typed()
    await w.call('mine', OFF)
  }],
  ['(e) a call answered refused', 'held', async w => {
    await w.typed()
    await w.call('post', REFUSED)
  }],
  ['(e) a call whose answer is not JSON', 'held', async w => {
    await w.typed()
    await w.call('mine', 'the server fell over')
  }],
  ['(e) a subagent’s call answered on', 'held', async w => {
    await w.typed()
    expect((await w.call('mine', ON, { agentId: 'agent-1' })).text).toBe(ON)
  }],
  ['(e) a tool of another name answered on', 'held', async w => {
    await w.typed()
    expect((await w.call('list', ON)).text).toBe(ON)
  }],
  ['(f) two overlapping calls: the later-started answered refused, then the earlier-started answered on', 'held', async w => {
    await w.typed()
    const first = later()
    const second = later()
    const early = await w.start('post', first.promise)
    await w.clock.advance(1_000)
    const late = await w.start('post', second.promise)
    await w.clock.advance(1_000)
    second.resolve(REFUSED)
    await late.done
    first.resolve(ON)
    expect((await early.done).text).toBe(ON)
  }],
]

for (const [name, outcome, steps] of holdRows) {
  test(`after a typed message, ${name}: the handoff is ${outcome}`, async ($, on) => {
    const w = inboxWorld($, on)
    await steps(w)
    const ran = await w.handoff()
    if (outcome === 'held') expect(ran.deny).toContain('Held')
    else {
      expect(ran.deny).toBeUndefined()
      expect(JSON.stringify(ran.result)).toContain('Handoff scheduled')
    }
  })
}

test('an inbox tool’s answer comes back unchanged, also one the mod cannot read', async ($, on) => {
  const w = inboxWorld($, on)
  const same = async (reply: string) => {
    const ran = await w.call('post', reply, { kind: 'report', title: 't' })
    expect(ran.text).toBe(reply)
    expect(ran.result).toEqual([{ type: 'text', text: reply }])
  }
  await same(ON)
  expect(w.inputs.map(e => { const { tool, kind, title } = e as Record<string, unknown>; return { tool, kind, title } }))
    .toEqual([{ tool: inboxTool('post'), kind: 'report', title: 't' }])
  await same('the server fell over')
  expect(w.inputs.length).toBe(2)
})

test('an inbox tool’s answer comes back unchanged when the clock fails', async ($, on) => {
  record(on as never)
  let asked = 0
  on('clock.now', (() => { asked++; throw new Error('no clock') }) as never)
  let reached = 0
  on('tool.call', { tool: /^mcp__plugin_inbox_inbox__/ }, (() => { reached++; return { result: [{ type: 'text', text: ON }], text: ON } }) as never)
  const ran = await $.tool.call({ tool: inboxTool('mine') } as never) as { text?: string; result?: unknown }
  expect(asked).toBe(1)
  expect(reached).toBe(1)
  expect(ran.text).toBe(ON)
  expect(ran.result).toEqual([{ type: 'text', text: ON }])
})

test('the denial of a held handoff says what to do with the inbox on and with it off', async ($, on) => {
  const w = inboxWorld($, on)
  await w.typed()
  const ran = await w.handoff()
  expect(ran.deny).toContain('`report`')
  expect(ran.deny).toContain('`mine`')
  expect(ran.deny).toContain('cannot be corrected')
})
