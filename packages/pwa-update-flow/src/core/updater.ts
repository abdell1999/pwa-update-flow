import type { PwaUpdate, PwaUpdateEnv, PwaUpdateOptions, PwaUpdateState, UpdateResult } from './types'

function browserEnv(): PwaUpdateEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  return {
    serviceWorker: nav?.serviceWorker,
    locks: nav?.locks,
    document: typeof document === 'undefined' ? undefined : document,
    isOnline: () => nav?.onLine !== false,
    reload: () => window.location.reload(),
  }
}

/**
 * Follows the page's service worker and tells when a new version waits. It does not register
 * the service worker, and the page only reloads once a new one takes over.
 */
export function createPwaUpdate(options: PwaUpdateOptions = {}): PwaUpdate {
  const env = options.env ?? browserEnv()
  const listeners = new Set<(state: Readonly<PwaUpdateState>) => void>()
  let state: Readonly<PwaUpdateState> = { available: false, busy: false, blocked: false, updating: false }
  let cleanups: (() => void)[] = []
  let started = false
  let registration: ServiceWorkerRegistration | undefined
  let waiting: ServiceWorker | undefined
  let reloading = false

  function set(change: Partial<PwaUpdateState>): void {
    const next = { ...state, ...change }
    if ((Object.keys(next) as (keyof PwaUpdateState)[]).every((key) => next[key] === state[key])) return
    state = next
    for (const listener of [...listeners]) listener(state)
  }

  function reload(): void {
    if (reloading) return
    reloading = true
    env.reload()
  }

  function track(worker: ServiceWorker | null): void {
    if (!worker) return
    const onState = (): void => {
      if (worker.state === 'installed') {
        waiting = worker
        set({ available: true })
      } else if (worker.state === 'redundant' && waiting === worker) {
        waiting = undefined
        set({ available: false })
      } else if (worker.state === 'activated') {
        // Also reaches pages that no service worker controls yet, unlike `controllerchange`.
        reload()
      }
    }
    worker.addEventListener('statechange', onState)
    cleanups.push(() => worker.removeEventListener('statechange', onState))
    onState()
  }

  function start(): void {
    if (started || !env.serviceWorker) return
    started = true
    let stopped = false
    cleanups.push(() => { stopped = true })
    // `ready` needs an active worker, so any worker seen from here on is an update, never the first install.
    void env.serviceWorker.ready.then((ready) => {
      if (stopped) return
      registration = ready
      const onFound = (): void => track(ready.installing)
      ready.addEventListener('updatefound', onFound)
      cleanups.push(() => ready.removeEventListener('updatefound', onFound))
      track(ready.waiting)
      track(ready.installing)
    })
  }

  function stop(): void {
    for (const cleanup of cleanups) cleanup()
    cleanups = []
    started = false
    registration = undefined
    waiting = undefined
  }

  return {
    get state() { return state },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start,
    stop,
    async check(): Promise<void> {},
    hold: () => () => {},
    async update(): Promise<UpdateResult> { return 'none' },
  }
}
