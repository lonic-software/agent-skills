import type { ReadAccess } from './store.mjs'

export function isAbsolute(p: string): boolean
/** Resolves `.` and `..` segments and drops trailing separators. */
export function normalize(p: string): string
export function join(dir: string, ...names: string[]): string
export function dirname(p: string): string
export function basename(p: string): string
/** Whether `p` is `dir` or lies below it. Both are expected normalized. */
export function isWithin(dir: string, p: string): boolean
/** The path a directory really has, where the file access can tell; else its normalized spelling. */
export function realDir(fs: ReadAccess, p: string): Promise<string>
/** A remote URL as `host/owner/repo`; null for a remote that names no host. */
export function normalizeRemote(url: string | null | undefined): string | null
/** The `url` of `[remote "origin"]` in a git config file's text, or null. */
export function originUrl(configText: string | null | undefined): string | null
/** A file name for a project key: readable, and distinct for distinct keys. */
export function projectSlug(key: string): string
/** A caller's checkout (the git work tree's top level) and its project key. */
export interface Place {
  dir: string
  project: string
}
export function locate(fs: ReadAccess, cwd: string): Promise<Place>
