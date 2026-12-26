// The shapes of the marketplace auto-update answer (install/marketplace-autoupdate-command.mts).
export type Json = Record<string, unknown>;
export type FileRead = { state: 'absent' } | { state: 'unreadable' } | { state: 'ok'; data: Json; text: string };
export type MapOf = { spelling: string; map: Json; bad?: undefined } | { spelling: string; map: null; bad: true };
export interface Layer { kind: 'managed' | 'project' | 'user'; label: string; file: string; read: FileRead }
export interface Layers { layers: Layer[]; user: Layer; userFile: string; knownFile: string }
export interface StateOptions { projectRoot?: string; env?: NodeJS.ProcessEnv; managedFile?: string | undefined }
export interface NotAsked { state: 'not-asked'; why: string }
interface Known { key: string; userFile: string; knownSource: Json | null }
export interface Declared extends Known { state: 'on' | 'off'; where: string; writable?: boolean }
interface Ask extends Known { state: 'ask'; writable: true }
export type AutoUpdateState = NotAsked | Declared | Ask;
