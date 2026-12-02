// The server as a client meets it: a process speaking JSON-RPC over stdio.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const MAIN = join(here, '..', 'server', 'main.mjs')

// The run's own CLAUDE_CONFIG_DIR is not the test's: a test names one or has none.
function envFor(home, config) {
  const { CLAUDE_CONFIG_DIR: _own, ...inherited } = process.env
  return { ...inherited, HOME: home, USERPROFILE: home, ...(config === undefined ? {} : { CLAUDE_CONFIG_DIR: config }) }
}

function start(home, config) {
  const child = spawn(process.execPath, [MAIN], { env: envFor(home, config), stdio: ['pipe', 'pipe', 'inherit'] })
  const waiting = new Map()
  createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line)
    waiting.get(m.id)?.(m)
    waiting.delete(m.id)
  })
  let next = 1
  const request = (method, params) =>
    new Promise(resolve => {
      const id = next++
      waiting.set(id, resolve)
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  const call = async (name, args) => JSON.parse((await request('tools/call', { name, arguments: args })).result.content[0].text)
  const stop = () => new Promise(resolve => child.on('exit', resolve).stdin.end())
  return { request, call, stop }
}

test('the server lists four tools, each requiring cwd, and is off without the preference file', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-server-')))
  const server = start(home)
  try {
    const init = await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
    assert.deepEqual(init.result, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'inbox', version: '0.4.0' } })
    const { tools } = (await server.request('tools/list', {})).result
    assert.deepEqual(tools.map(t => t.name), ['post', 'answer', 'mine', 'wait'])
    for (const tool of tools) assert.ok(tool.inputSchema.required.includes('cwd'), `${tool.name} does not require cwd`)
    assert.deepEqual((await server.request('ping', {})).result, {})
    assert.equal((await server.request('resources/list', {})).error.code, -32601)

    const work = join(home, 'work')
    mkdirSync(work)
    assert.equal((await server.call('post', { cwd: work, kind: 'question', title: 't', body: 'b' })).inbox, 'off')
    assert.equal(existsSync(join(home, '.claude')), false)

    // The preference file is read at each call, so turning the inbox on needs no restart.
    mkdirSync(join(home, '.claude', 'lonic'), { recursive: true })
    writeFileSync(join(home, '.claude', 'lonic', 'inbox.md'), 'inbox: on\n')
    const posted = await server.call('post', { cwd: work, kind: 'question', title: 'Which region?', body: 'eu-west or us-east?' })
    assert.match(posted.id, /^\d{4}-\d{2}-\d{2}-[0-9a-f]{4}$/)
    const store = join(home, '.claude', 'lonic', 'inbox')
    assert.match(readFileSync(join(store, 'entries', `${posted.id}.md`), 'utf8'), /^status: open$/m)
    const answered = await server.call('answer', { cwd: store, id: posted.id, text: 'eu-west' })
    assert.deepEqual(answered, { inbox: 'on', id: posted.id, status: 'answered', text: 'eu-west' })
    const mine = await server.call('mine', { cwd: work, ack: posted.id })
    assert.equal(mine.acknowledged, posted.id)
    assert.equal(existsSync(join(store, 'done', `${posted.id}.md`)), true)
  } finally {
    await server.stop()
  }
})

test('a call in flight when the client goes away still finishes and is answered; a message with no id runs nothing', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-server-')))
  mkdirSync(join(home, '.claude', 'lonic'), { recursive: true })
  writeFileSync(join(home, '.claude', 'lonic', 'inbox.md'), 'inbox: on\n')
  const work = join(home, 'work')
  mkdirSync(work)
  const child = spawn(process.execPath, [MAIN], { env: envFor(home), stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = []
  createInterface({ input: child.stdout }).on('line', line => lines.push(JSON.parse(line)))
  const post = { name: 'post', arguments: { cwd: work, kind: 'report', title: 't', body: 'b' } }
  child.stdin.write('this is not JSON\n')
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: post }) + '\n')
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'wait', arguments: { cwd: work, minutes: 5 } } }) + '\n')
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: post }) + '\n')
  child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: post }) + '\n')
  const started = Date.now()
  await new Promise(resolve => child.on('exit', resolve))
  assert.ok(Date.now() - started < 5000, 'the pending wait kept the server alive')

  assert.deepEqual(lines[0], { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'the line is not JSON' } })
  assert.deepEqual(lines.map(m => m.id).sort(), [1, 1, 2, null])
  // The id of the wait still running is refused to a second call, which then posts nothing.
  assert.deepEqual(lines[1], { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'a call with this id is still running' } })
  const posted = JSON.parse(lines.find(m => m.id === 2).result.content[0].text)
  const entries = readdirSync(join(home, '.claude', 'lonic', 'inbox', 'entries'))
  assert.deepEqual(entries, [`${posted.id}.md`], 'the id-less call posted an entry, or the answered one did not')
})

test('each kind of line gets the reply the protocol gives it, or none', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-server-')))
  const child = spawn(process.execPath, [MAIN], { env: envFor(home), stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = []
  createInterface({ input: child.stdout }).on('line', line => lines.push(JSON.parse(line)))
  const error = (id, code) => ({ id, code })
  const ROWS = [
    // a line, and the reply's id and error code (null: no reply)
    ['', null],
    ['   ', null],
    ['not JSON', error(null, -32700)],
    ['7', error(null, -32600)],
    ['"text"', error(null, -32600)],
    ['null', error(null, -32600)],
    ['[{"jsonrpc":"2.0","id":90,"method":"ping"}]', error(null, -32600)],
    ['{"jsonrpc":"2.0","id":{"a":1},"method":"ping"}', error(null, -32600)],
    ['{"jsonrpc":"2.0","id":91,"method":5}', error(91, -32600)],
    ['{"jsonrpc":"2.0","id":92,"result":{}}', null],
    ['{"jsonrpc":"2.0","method":"ping"}', null],
    ['{"jsonrpc":"2.0","method":"notifications/initialized"}', null],
    ['{"jsonrpc":"2.0","id":93,"method":"no/such"}', error(93, -32601)],
    ['{"jsonrpc":"2.0","id":"s","method":"ping"}', { id: 's', code: undefined }],
  ]
  for (const [line] of ROWS) child.stdin.write(line + '\n')
  child.stdin.end()
  await new Promise(resolve => child.on('exit', resolve))
  assert.deepEqual(
    lines.map(m => ({ id: m.id, code: m.error?.code })),
    ROWS.map(([, reply]) => reply).filter(reply => reply !== null),
  )
  assert.deepEqual(lines.at(-1), { jsonrpc: '2.0', id: 's', result: {} })
})

test('the server reads the preference file of the configuration directory CLAUDE_CONFIG_DIR names', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-server-')))
  const config = join(home, '.claude-work')
  mkdirSync(join(home, '.claude', 'lonic'), { recursive: true })
  writeFileSync(join(home, '.claude', 'lonic', 'inbox.md'), 'inbox: on\n')
  const work = join(home, 'work')
  mkdirSync(work)
  const server = start(home, config)
  try {
    assert.equal((await server.call('post', { cwd: work, kind: 'question', title: 't', body: 'b' })).inbox, 'off')
    mkdirSync(join(config, 'lonic'), { recursive: true })
    writeFileSync(join(config, 'lonic', 'inbox.md'), 'inbox: on\n')
    const posted = await server.call('post', { cwd: work, kind: 'question', title: 't', body: 'b' })
    assert.equal(existsSync(join(config, 'lonic', 'inbox', 'entries', `${posted.id}.md`)), true)
    assert.equal(existsSync(join(home, '.claude', 'lonic', 'inbox')), false)
  } finally {
    await server.stop()
  }
})

test('with a CLAUDE_CONFIG_DIR that is not absolute the server is off and does not fall back to ~/.claude', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-server-')))
  mkdirSync(join(home, '.claude', 'lonic'), { recursive: true })
  writeFileSync(join(home, '.claude', 'lonic', 'inbox.md'), 'inbox: on\n')
  const work = join(home, 'work')
  mkdirSync(work)
  const server = start(home, '.claude-work')
  try {
    const reply = await server.call('post', { cwd: work, kind: 'question', title: 't', body: 'b' })
    assert.equal(reply.inbox, 'off')
    assert.match(reply.message, /not absolute/)
    assert.equal(existsSync(join(home, '.claude', 'lonic', 'inbox')), false)
  } finally {
    await server.stop()
  }
})
