/** What `update()` did. */
export type UpdateResult =
  /** The new version is taking over; every window reloads. */
  | 'updating'
  /** This window has work in progress. */
  | 'busy'
  /** Another window of the app has work in progress. */
  | 'busy-elsewhere'
  /** There is no new version waiting. */
  | 'none'

export interface PwaUpdateState {
  /** A new version is installed and waiting. */
  available: boolean
  /** This window has work in progress. */
  busy: boolean
  /** Why `update()` would not run now. `elsewhere` is only known after an `update()` that found it. */
  blocked: false | 'here' | 'elsewhere'
  /** `update()` ran and the reload is coming. */
  updating: boolean
}

/** What the updater needs from the browser. Replaceable in tests. */
export interface PwaUpdateEnv {
  serviceWorker?: ServiceWorkerContainer
  locks?: LockManager
  document?: Document
  isOnline(): boolean
  reload(): void
}

export interface PwaUpdateOptions {
  /** Milliseconds between checks for a new version; `false` turns them off. One hour by default. */
  checkEvery?: number | false
  /** Also check when the page is shown again, at most every 5 minutes. `true` by default. */
  checkOnVisible?: boolean
  env?: PwaUpdateEnv
}

export interface PwaUpdate {
  /** Replaced by a new object on every change. */
  readonly state: Readonly<PwaUpdateState>
  subscribe(listener: (state: Readonly<PwaUpdateState>) => void): () => void
  /** Starts following the service worker. Safe to call twice. */
  start(): void
  stop(): void
  /** Looks for a new version now. Never rejects. */
  check(): Promise<void>
  /** Marks work in progress until the returned function is called. */
  hold(): () => void
  /** Switches to the waiting version, unless some window has work in progress. */
  update(): Promise<UpdateResult>
}
