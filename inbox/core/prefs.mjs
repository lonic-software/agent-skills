// The user's preference file, ~/.claude/lonic/inbox.md. Read here so the server, the mod and the
// skills agree on whether the inbox is on and where its store is.
//
//   inbox: on
//   store: ~/.claude/lonic/inbox
//   parked: inbox
//
//   github.com/acme/widgets:
//     parked: queue
//
// A `#` at the start of a line or after a space begins a comment.

import { isAbsolute, join, normalize } from './project.mjs'

export function prefsPath(home) {
  return join(home, '.claude', 'lonic', 'inbox.md')
}

export function defaultStore(home) {
  return join(home, '.claude', 'lonic', 'inbox')
}

const parkedValue = v => (v === 'inbox' || v === 'queue' ? v : null)

/**
 * @param {string | null} text the file's text; null or empty when there is no file
 * @param {string} home the user's home directory
 */
export function parsePrefs(text, home) {
  const prefs = { on: false, store: defaultStore(home), parked: 'inbox', projects: {} }
  let block = null
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/(^|\s+)#.*$/, '')
    if (line.trim() === '') continue
    if (/^\s/.test(line)) {
      const field = /^\s+([A-Za-z-]+):\s*(.*?)\s*$/.exec(line)
      if (block !== null && field && field[1] === 'parked' && parkedValue(field[2])) {
        prefs.projects[block].parked = field[2]
      }
      continue
    }
    block = null
    const blockStart = /^(\S.*?):\s*$/.exec(line)
    if (blockStart) {
      block = blockStart[1]
      prefs.projects[block] ??= {}
      continue
    }
    const field = /^([A-Za-z-]+):\s+(.*?)\s*$/.exec(line)
    if (!field) continue
    const [, key, value] = field
    if (key === 'inbox') prefs.on = value.toLowerCase() === 'on'
    else if (key === 'parked' && parkedValue(value)) prefs.parked = value
    else if (key === 'store') {
      const path = value === '~' ? home : /^~[\\/]/.test(value) ? join(home, value.slice(2)) : value
      if (isAbsolute(path)) prefs.store = normalize(path)
    }
  }
  return prefs
}

export async function readPrefs(fs, home) {
  return parsePrefs(await fs.read(prefsPath(home)), home)
}

/** Which place holds a parked question's single copy for this project. */
export function parkedFor(prefs, project) {
  return prefs.projects[project]?.parked ?? prefs.parked
}
