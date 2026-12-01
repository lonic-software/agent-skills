import type { ReadAccess } from './store.mjs'

export type Parked = 'inbox' | 'queue'
export interface Prefs {
  /** True only when the file says `inbox: on`. */
  on: boolean
  /** The store directory, absolute. */
  store: string
  parked: Parked
  /** Per-project overrides, by project key. */
  projects: Record<string, { parked?: Parked }>
}
export function prefsPath(home: string): string
export function defaultStore(home: string): string
export function parsePrefs(text: string | null, home: string): Prefs
export function readPrefs(fs: ReadAccess, home: string): Promise<Prefs>
/** Which place holds a parked question's single copy for this project. */
export function parkedFor(prefs: Prefs, project: string): Parked
