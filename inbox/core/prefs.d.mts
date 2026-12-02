import type { ReadAccess } from './store.mjs'

export type Parked = 'inbox' | 'queue'
export interface Prefs {
  /** True only when the file's last `inbox:` line says `on`. */
  on: boolean
  /** The store directory, absolute. */
  store: string
  parked: Parked
  /** Per-project overrides, by project key. An object with no prototype: a key is only data. */
  projects: Record<string, { parked?: Parked }>
}
/** The home directory both the server and the mod look under; null where it cannot be told. */
export function homeDir(env: { HOME?: string | null; USERPROFILE?: string | null }, platform: 'windows' | 'posix' | undefined): string | null
/** Claude Code's configuration directory: CLAUDE_CONFIG_DIR, else `.claude` under home; null where it is set and not absolute. */
export function configDir(env: { CLAUDE_CONFIG_DIR?: string | null }, home: string): string | null
export function prefsPath(config: string): string
export function defaultStore(config: string): string
export function parsePrefs(text: string | null, home: string, config?: string): Prefs
export function readPrefs(fs: ReadAccess, home: string, config?: string | null): Promise<Prefs>
/** Which place holds a parked question's single copy for this project. */
export function parkedFor(prefs: Prefs, project: string): Parked
