// The user's preference file, lonic/inbox.md in Claude Code's configuration directory. Read here so
// the server and the mod agree on whether the inbox is on and where its store is. The directory is
// CLAUDE_CONFIG_DIR where that is set, else ~/.claude, so each profile has its own inbox.
//
//   inbox: on
//   store: ~/.claude/lonic/inbox      (the default is lonic/inbox in the configuration directory)
//   parked: inbox
//
//   github.com/acme/widgets:
//     parked: queue
//
// The line grammar is the design memo's (docs/design/2026-12-01-inbox.md, claim C16, rules a to i),
// and the table in tests/core.test.mjs has a row for each rule.

import { isAbsolute, join, normalize } from './project.mjs'

/**
 * The user's home directory, where the preference file is looked for. The server and the mod both
 * call this, so they read the same file. An empty value counts as unset. With the platform not
 * known, the answer is the one value the two variables give, and null where they give two.
 * @param {{ HOME?: string | null, USERPROFILE?: string | null }} env
 * @param {'windows' | 'posix' | undefined} platform
 * @returns {string | null}
 */
export function homeDir(env, platform) {
  const home = env.HOME || null
  const profile = env.USERPROFILE || null
  if (platform === 'windows') return profile
  if (platform === 'posix') return home
  if (home !== null && profile !== null && home !== profile) return null
  return home ?? profile
}

/**
 * Claude Code's configuration directory: CLAUDE_CONFIG_DIR where it is set, else `.claude` under
 * the home directory. The server and the mod both call this. An empty value counts as unset. A
 * value that is set and not absolute gives null, and the inbox is then off: the server and a
 * session can run in different directories and would read a relative path as two places, and
 * `~/.claude` would be another profile's file.
 * @param {{ CLAUDE_CONFIG_DIR?: string | null }} env
 * @param {string} home
 * @returns {string | null}
 */
export function configDir(env, home) {
  const set = env.CLAUDE_CONFIG_DIR || null
  if (set === null) return join(home, '.claude')
  return isAbsolute(set) ? normalize(set) : null
}

export function prefsPath(config) {
  return join(config, 'lonic', 'inbox.md')
}

export function defaultStore(config) {
  return join(config, 'lonic', 'inbox')
}

const parkedValue = v => (v === 'inbox' || v === 'queue' ? v : null)

const FIELD = /^(inbox|store|parked):(.*)$/

/**
 * @param {string | null} text the file's text; null or empty when there is no file
 * @param {string} home the user's home directory, which `~/` in a `store:` line stands for
 * @param {string} [config] the configuration directory, where the default store is
 */
export function parsePrefs(text, home, config = configDir({}, home)) {
  // Block keys are whatever the user wrote, so the blocks are held where no key means anything.
  const prefs = { on: false, store: defaultStore(config), parked: 'inbox', projects: Object.create(null) }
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

/** With `config` null (a configuration directory that cannot be told) no file is read and the inbox is off. */
export async function readPrefs(fs, home, config = configDir({}, home)) {
  if (config === null) return parsePrefs(null, home)
  return parsePrefs(await fs.read(prefsPath(config)), home, config)
}

/** Which place holds a parked question's single copy for this project. */
export function parkedFor(prefs, project) {
  return prefs.projects[project]?.parked ?? prefs.parked
}
