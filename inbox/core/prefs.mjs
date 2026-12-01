// The user's preference file, ~/.claude/lonic/inbox.md. Read here so the server and the mod agree
// on whether the inbox is on and where its store is.
//
//   inbox: on
//   store: ~/.claude/lonic/inbox
//   parked: inbox
//
//   github.com/acme/widgets:
//     parked: queue
//
// The line grammar is the design memo's (docs/design/2026-12-01-inbox.md, claim C16, rules a to i),
// and the table in tests/core.test.mjs has a row for each rule.

import { isAbsolute, join, normalize } from './project.mjs'

export function prefsPath(home) {
  return join(home, '.claude', 'lonic', 'inbox.md')
}

export function defaultStore(home) {
  return join(home, '.claude', 'lonic', 'inbox')
}

const parkedValue = v => (v === 'inbox' || v === 'queue' ? v : null)

const FIELD = /^(inbox|store|parked):(.*)$/

/**
 * @param {string | null} text the file's text; null or empty when there is no file
 * @param {string} home the user's home directory
 */
export function parsePrefs(text, home) {
  // Block keys are whatever the user wrote, so the blocks are held where no key means anything.
  const prefs = { on: false, store: defaultStore(home), parked: 'inbox', projects: Object.create(null) }
  let block = null
  for (const raw of (text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.replace(/(^|\s+)#.*$/, '').trimEnd()
    if (line === '') continue
    if (/^[ \t]/.test(line)) {
      const field = FIELD.exec(line.trimStart())
      const value = field?.[2].trim()
      if (block !== null && field?.[1] === 'parked' && parkedValue(value)) prefs.projects[block].parked = value
      continue
    }
    block = null
    const field = FIELD.exec(line)
    if (field) {
      const value = field[2].trim()
      if (field[1] === 'inbox') prefs.on = value.toLowerCase() === 'on'
      else if (field[1] === 'parked') prefs.parked = parkedValue(value) ?? prefs.parked
      else {
        const path = value === '~' ? home : value.startsWith('~/') ? join(home, value.slice(2)) : value
        if (isAbsolute(path)) prefs.store = normalize(path)
      }
    } else if (line.endsWith(':')) {
      block = line.slice(0, -1).trim()
      prefs.projects[block] ??= {}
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
