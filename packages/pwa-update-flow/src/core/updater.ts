import { createBusy } from './busy'
import type { PwaUpdate, PwaUpdateEnv, PwaUpdateOptions, PwaUpdateState, UpdateResult } from './types'

/** How long `update()` waits for the new worker to take over before it can be tried again. */
const ACTIVATION_TIMEOUT = 10_000

const CHECK_EVERY = 60 * 60_000

/** Going back and forth between tabs must not ask the server every time. */
const MIN_BETWEEN_CHECKS = 5 * 60_000

/** Still on the page this long after asking for a reload: a `beforeunload` prompt cancelled it. */
const RELOAD_TIMEOUT = 3_000

const CHANNEL = 'pwa-update-flow'

/** In a sandboxed frame, just reading `navigator.serviceWorker` throws. */
function allowed<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

function browserEnv(): PwaUpdateEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const serviceWorker = allowed(() => nav?.serviceWorker)
  return {
    serviceWorker,
    // Node has locks too, but nothing to update: a server must not keep one.
    locks: serviceWorker && allowed(() => nav?.locks),
    openChannel: typeof BroadcastChannel === 'undefined' ? undefined : () => new BroadcastChannel(CHANNEL),
    document: typeof document === 'undefined' ? undefined : document,
    isOnline: () => nav?.onLine !== false,
    reload: () => window.location.reload(),
  }
}

/**
 * Follows the page's service worker and tells when a new version waits. It does not register
 * the service worker, and the page only reloads once someone accepts the new version.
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
  /** A new version took over this page's service worker without this page reloading. */
  let tookOver = false
  /** Someone accepted the current update, in this window or in another. */
  let accepted = false
  let acceptedScope: string | undefined
  let channel: BroadcastChannel | undefined
  let reloadPending = false
  let reloaded = false
  let attempt: Promise<UpdateResult> | undefined
  let finishUpdate = (): void => {}
  let reloadTimer: ReturnType<typeof setTimeout> | undefined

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
    reloadTimer = setTimeout(() => {
      reloaded = false
      set({ updating: false })
    }, RELOAD_TIMEOUT)
  }

  function onTookOver(): void {
    tookOver = true
    set({ available: true })
    // Without a controlled page a new worker does not wait, so taking over is no permission to reload.
    if (accepted) reload()
  }

  /** The message and the worker's events can arrive in any order. */
  function onAccepted(scope: string): void {
    acceptedScope = scope
    if (scope !== registration?.scope) return
    accepted = true
    if (tookOver) reload()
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
        set({ available: tookOver, blocked: busy.count() > 0 ? 'here' : false })
      } else if (worker.state === 'activated') {
        // Also reaches pages that no service worker controls yet, unlike `controllerchange`.
        if (waiting === worker) waiting = undefined
        finishUpdate()
        onTookOver()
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
    const { serviceWorker } = env
    let controlled = !!serviceWorker.controller
    const onControllerChange = (event: Event): void => {
      const isUpdate = controlled
      controlled = true
      if (!isUpdate) return
      // The PWA plugin reloads on this event without asking. This listener comes first.
      if (busy.count() > 0) event.stopImmediatePropagation()
      // Once the registration is known, its workers tell the same with more detail.
      if (!registration) tookOver = true
    }
    serviceWorker.addEventListener('controllerchange', onControllerChange)
    cleanups.push(() => serviceWorker.removeEventListener('controllerchange', onControllerChange))
    const opened = env.openChannel?.()
    if (opened) {
      channel = opened
      const onMessage = (event: MessageEvent<{ accepted?: string }>): void => {
        if (event.data?.accepted) onAccepted(event.data.accepted)
      }
      opened.addEventListener('message', onMessage)
      cleanups.push(() => {
        opened.removeEventListener('message', onMessage)
        opened.close()
      })
    }
    // `ready` needs an active worker, so any worker seen from here on is an update, never the first install.
    void serviceWorker.ready.then((ready) => {
      if (stopped) return
      registration = ready
      // The browser has just looked for a new version by itself, on loading the page.
      lastCheck = Date.now()
      if (checkEvery !== false) {
        const timer = setInterval(() => void check(), checkEvery)
        cleanups.push(() => clearInterval(timer))
      }
      if (acceptedScope) onAccepted(acceptedScope)
      if (tookOver) onTookOver()
      const onFound = (): void => {
        // Accepting one version does not accept the next.
        accepted = false
        track(ready.installing)
      }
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
    if (!waiting && !tookOver) return 'none'
    if (busy.count() > 0) return 'busy'
    if (!waiting) {
      // The new version already runs; only this window is behind.
      reload()
      return 'updating'
    }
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
    accepted = true
    if (registration) channel?.postMessage({ accepted: registration.scope })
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
    clearTimeout(reloadTimer)
    registration = undefined
    waiting = undefined
    channel = undefined
    acceptedScope = undefined
    tookOver = accepted = reloadPending = reloaded = false
    set({ available: false, updating: false, blocked: busy.count() > 0 ? 'here' : false })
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
