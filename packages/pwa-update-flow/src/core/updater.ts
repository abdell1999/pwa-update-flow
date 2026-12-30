import { createBusy } from './busy'
import type { PwaUpdate, PwaUpdateEnv, PwaUpdateOptions, PwaUpdateState, UpdateResult } from './types'

/** How long `update()` waits for the new worker to take over before it can be tried again. */
const ACTIVATION_TIMEOUT = 10_000

const CHECK_EVERY = 60 * 60_000

/** Going back and forth between tabs must not ask the server every time. */
const MIN_BETWEEN_CHECKS = 5 * 60_000

function browserEnv(): PwaUpdateEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  return {
    serviceWorker: nav?.serviceWorker,
    // Node has locks too, but nothing to update: a server must not keep one.
    locks: nav?.serviceWorker && nav.locks,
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
  const { checkEvery = CHECK_EVERY, checkOnVisible = true } = options
  const listeners = new Set<(state: Readonly<PwaUpdateState>) => void>()
  let state: Readonly<PwaUpdateState> = { available: false, busy: false, blocked: false, updating: false }
  let cleanups: (() => void)[] = []
  let started = false
  let registration: ServiceWorkerRegistration | undefined
  let waiting: ServiceWorker | undefined
  let lastCheck = 0
  let reloadPending = false
  let reloaded = false
  let attempt: Promise<UpdateResult> | undefined
  let finishUpdate = (): void => {}

  const busy = createBusy(env.locks, () => {
    const working = busy.count() > 0
    set({ busy: working, blocked: working ? 'here' : false })
    if (!working && reloadPending) reload()
  })

  function set(change: Partial<PwaUpdateState>): void {
    const next = { ...state, ...change }
    if ((Object.keys(next) as (keyof PwaUpdateState)[]).every((key) => next[key] === state[key])) return
    state = next
    for (const listener of [...listeners]) listener(state)
  }

  function reload(): void {
    if (reloaded) return
    set({ updating: true })
    if (busy.count() > 0) {
      // The files of this version are gone, but the work comes first.
      reloadPending = true
      return
    }
    reloaded = true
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
        finishUpdate()
        set({ available: false, blocked: busy.count() > 0 ? 'here' : false })
      } else if (worker.state === 'activated') {
        // Also reaches pages that no service worker controls yet, unlike `controllerchange`.
        finishUpdate()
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
      // The browser has just looked for a new version by itself, on loading the page.
      lastCheck = Date.now()
      if (checkEvery !== false) {
        const timer = setInterval(() => void check(), checkEvery)
        cleanups.push(() => clearInterval(timer))
      }
      const onFound = (): void => track(ready.installing)
      ready.addEventListener('updatefound', onFound)
      cleanups.push(() => ready.removeEventListener('updatefound', onFound))
      track(ready.waiting)
      track(ready.installing)
    })
    const { document } = env
    if (!document) return
    const onVisibility = (): void => {
      if (document.visibilityState !== 'visible') return
      void refreshBlocked()
      if (checkOnVisible && Date.now() - lastCheck >= MIN_BETWEEN_CHECKS) void check()
    }
    document.addEventListener('visibilitychange', onVisibility)
    cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility))
  }

  async function check(): Promise<void> {
    if (!registration || !env.isOnline()) return
    lastCheck = Date.now()
    try {
      await registration.update()
    } catch {
      // Offline or a failed download: the next check tries again.
    }
  }

  /** The browser does not tell when other windows finish, so look when the person comes back. */
  async function refreshBlocked(): Promise<void> {
    if (state.blocked !== 'elsewhere' || (await busy.elsewhere())) return
    if (state.blocked === 'elsewhere') set({ blocked: false })
  }

  async function tryUpdate(): Promise<UpdateResult> {
    if (!waiting) return 'none'
    if (busy.count() > 0) return 'busy'
    const release = await busy.acquire()
    if (!release) {
      if (busy.count() > 0) return 'busy'
      set({ blocked: 'elsewhere' })
      return 'busy-elsewhere'
    }
    // Things may have changed while the browser granted the lock.
    if (!waiting || busy.count() > 0) {
      release()
      return waiting ? 'busy' : 'none'
    }
    const timer = setTimeout(() => finishUpdate(), ACTIVATION_TIMEOUT)
    // The lock stays until the new worker is in, so no other window starts working in between.
    finishUpdate = () => {
      finishUpdate = () => {}
      clearTimeout(timer)
      release()
      set({ updating: false })
    }
    set({ updating: true, blocked: false })
    waiting.postMessage({ type: 'SKIP_WAITING' })
    return 'updating'
  }

  function update(): Promise<UpdateResult> {
    if (state.updating) return Promise.resolve('updating')
    attempt ??= tryUpdate().finally(() => { attempt = undefined })
    return attempt
  }

  function stop(): void {
    for (const cleanup of cleanups) cleanup()
    cleanups = []
    finishUpdate()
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
    check,
    hold: busy.hold,
    update,
  }
}
