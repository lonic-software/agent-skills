#!/usr/bin/env node
// The inbox MCP server: newline-delimited JSON-RPC on stdin and stdout, no dependencies, Node 20.
// Claude Code starts it from the plugin's manifest; another client points its MCP configuration
// at this file.

import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { nodeFs } from './node-fs.mjs'
import { SERVER, TOOLS, createTools } from './tools.mjs'

const tools = createTools({ fs: nodeFs, home: homedir() })
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')

// Calls in flight, by request id, so a cancelled `wait` stops polling.
const running = new Map()

async function handle(m) {
  const isRequest = m.id !== undefined && m.id !== null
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

createInterface({ input: process.stdin }).on('line', line => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message === null || typeof message !== 'object') return
  handle(message).catch(err => {
    if (message.id !== undefined && message.id !== null) send({ id: message.id, error: { code: -32603, message: String(err?.message ?? err) } })
  })
})

process.stdin.on('end', () => process.exit(0))
