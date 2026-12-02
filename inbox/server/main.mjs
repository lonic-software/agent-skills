#!/usr/bin/env node
// The inbox MCP server: newline-delimited JSON-RPC on stdin and stdout, no dependencies, Node 20.
// Claude Code starts it from the plugin's manifest; another client points its MCP configuration
// at this file.

import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { configDir, homeDir } from '../core/index.mjs'
import { nodeFs } from './node-fs.mjs'
import { SERVER, TOOLS, createTools } from './tools.mjs'

// The mod finds the home and configuration directories with the same functions, so both read one
// preference file.
const home = homeDir({ HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }, process.platform === 'win32' ? 'windows' : 'posix') ?? homedir()
const tools = createTools({ fs: nodeFs, home, config: configDir({ CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }, home) })
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')

// Calls in flight, by request id, so a cancelled `wait` stops polling.
const running = new Map()
const inFlight = new Set()
const REQUESTS = ['initialize', 'ping', 'tools/list', 'tools/call']

async function handle(m) {
  const isRequest = m.id !== undefined && m.id !== null
  // A message with no id is a notification: it gets no response, so it runs no tool either.
  if (!isRequest && REQUESTS.includes(m.method)) return
  // An id names one call at a time, or a cancellation could not say which call it means.
  if (isRequest && running.has(m.id)) return send({ id: m.id, error: { code: -32600, message: 'a call with this id is still running' } })
  if (m.method === 'initialize') {
    const protocolVersion = typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18'
    send({ id: m.id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER } })
  } else if (m.method === 'ping') {
    send({ id: m.id, result: {} })
  } else if (m.method === 'tools/list') {
    send({ id: m.id, result: { tools: TOOLS } })
  } else if (m.method === 'tools/call') {
    const abort = new AbortController()
    running.set(m.id, abort)
    try {
      send({ id: m.id, result: await tools.call(m.params?.name, m.params?.arguments, { signal: abort.signal }) })
    } finally {
      running.delete(m.id)
    }
  } else if (m.method === 'notifications/cancelled') {
    running.get(m.params?.requestId)?.abort()
  } else if (isRequest && typeof m.method === 'string') {
    send({ id: m.id, error: { code: -32601, message: `no method ${m.method}` } })
  }
}

const invalid = message => send({ id: null, error: { code: -32600, message } })

createInterface({ input: process.stdin }).on('line', line => {
  if (line.trim() === '') return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    send({ id: null, error: { code: -32700, message: 'the line is not JSON' } })
    return
  }
  // One message a line, and it is an object: MCP has no batches.
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return invalid('a message is one JSON object')
  const { id, method } = message
  if (id !== undefined && id !== null && typeof id !== 'string' && typeof id !== 'number') return invalid('an id is a string or a number')
  if (method === undefined) return // a response to something this server never asked
  if (typeof method !== 'string') return send({ id: id ?? null, error: { code: -32600, message: 'a method is a string' } })
  const done = handle(message)
    .catch(err => {
      if (message.id !== undefined && message.id !== null) send({ id: message.id, error: { code: -32603, message: String(err?.message ?? err) } })
    })
    .finally(() => inFlight.delete(done))
  inFlight.add(done)
})

// When the client goes away, a call that is changing an entry finishes first; a `wait` is told to stop.
process.stdin.on('end', async () => {
  for (const abort of running.values()) abort.abort()
  await Promise.allSettled([...inFlight])
  process.stdout.write('', () => process.exit(0))
})
