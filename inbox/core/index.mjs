// The inbox store library. No dependencies: the caller passes the file access in, so the same
// code runs in the Node server and inside the Claude Code mod.

export const CORE_VERSION = '0.1.0'

export * from './entry.mjs'
export * from './prefs.mjs'
export * from './project.mjs'
export * from './store.mjs'
