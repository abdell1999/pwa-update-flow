import { vi } from 'vitest'
import type { PwaUpdateEnv } from '../src/index'

/** EventTarget that also tells how many listeners are attached. */
class CountingTarget extends EventTarget {
  listeners = 0
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
    this.listeners++
    super.addEventListener(...args)
  }
  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>): void {
    this.listeners--
    super.removeEventListener(...args)
  }
}

export class FakeWorker extends CountingTarget {
  state: ServiceWorkerState
  posted: unknown[] = []
  constructor(state: ServiceWorkerState = 'installing') {
    super()
    this.state = state
  }
  postMessage(message: unknown): void {
    this.posted.push(message)
  }
  setState(state: ServiceWorkerState): void {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

/** BroadcastChannel between the windows of a test: everyone but the sender hears it, a moment later. */
export class FakeChannels {
  private open = new Set<CountingTarget>()
  /** Messages wait here while true, as when they arrive after the service worker's events. */
  paused = false
  private pending: (() => void)[] = []

  channel(): BroadcastChannel & CountingTarget {
    const port = new CountingTarget()
    this.open.add(port)
    return Object.assign(port, {
      postMessage: (data: unknown) => {
        const deliver = (): void => {
          for (const other of this.open) if (other !== port) other.dispatchEvent(new MessageEvent('message', { data }))
        }
        if (this.paused) this.pending.push(deliver)
        else void Promise.resolve().then(deliver)
      },
      close: () => { this.open.delete(port) },
    }) as unknown as BroadcastChannel & CountingTarget
  }

  resume(): void {
    this.paused = false
    for (const deliver of this.pending.splice(0)) deliver()
  }

  get size(): number {
    return this.open.size
  }
}

/** One per origin: every window of the origin sees the same registration. */
export class FakeRegistration extends CountingTarget {
  scope = 'https://app.test/'
  installing: FakeWorker | null = null
  waiting: FakeWorker | null = null
  update = vi.fn(async () => {})
  /** A new worker starts installing, as after `registration.update()` finds a different file. */
  found(worker = new FakeWorker()): FakeWorker {
    this.installing = worker
    this.dispatchEvent(new Event('updatefound'))
    return worker
  }
  /** Same, all the way to waiting. */
  install(worker = this.found()): FakeWorker {
    this.installing = null
    this.waiting = worker
    worker.setState('installed')
    return worker
  }
}

type Held = { mode: LockMode; owner: string }
type Request = Held & { grant: () => void }

/** Web Locks for a single name, shared by the windows of a test through `manager(owner)`. */
export class FakeLocks {
  held: Held[] = []
  queue: Request[] = []

  private compatible(mode: LockMode): boolean {
    return mode === 'shared' ? this.held.every((h) => h.mode === 'shared') : this.held.length === 0
  }

  private pump(): void {
    while (this.queue[0] && this.compatible(this.queue[0].mode)) this.queue.shift()!.grant()
  }

  manager(owner: string): LockManager {
    return {
      query: async () => ({
        held: this.held.map((h) => ({ name: 'pwa-update-flow:busy', mode: h.mode, clientId: h.owner })),
        pending: this.queue.map((q) => ({ name: 'pwa-update-flow:busy', mode: q.mode, clientId: q.owner })),
      }),
      request: async (name: string, options: LockOptions, callback: (lock: Lock | null) => unknown) => {
        const mode = options.mode ?? 'exclusive'
        // Real locks are never granted synchronously.
        await Promise.resolve()
        if (options.ifAvailable && (this.queue.length > 0 || !this.compatible(mode))) return callback(null)
        const entry: Held = { mode, owner }
        await new Promise<void>((grant) => {
          this.queue.push({ ...entry, grant: () => { this.held.push(entry); grant() } })
          this.pump()
        })
        const own = this.held[this.held.length - 1]!
        try {
          return await callback({ name, mode } as Lock)
        } finally {
          this.held.splice(this.held.indexOf(own), 1)
          this.pump()
        }
      },
    } as unknown as LockManager
  }
}

export interface FakeWindow {
  env: PwaUpdateEnv
  reload: ReturnType<typeof vi.fn>
  registration: FakeRegistration
  /** `navigator.serviceWorker`. */
  container: CountingTarget & { controller: unknown }
  document: CountingTarget & { visibilityState: DocumentVisibilityState }
  /** Resolves `navigator.serviceWorker.ready`; pending until the first worker is active. */
  activate(): void
  show(): void
  hide(): void
  online: boolean
}

let windows = 0

export function fakeWindow(
  options: { registration?: FakeRegistration; locks?: FakeLocks | null; channels?: FakeChannels | null; ready?: boolean } = {},
): FakeWindow {
  const registration = options.registration ?? new FakeRegistration()
  let activate = (): void => {}
  const ready = new Promise<FakeRegistration>((resolve) => { activate = () => resolve(registration) })
  if (options.ready !== false) activate()
  const document = Object.assign(new CountingTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
  const container = Object.assign(new CountingTarget(), { ready, controller: {} as unknown })
  const channels = options.channels === null ? undefined : (options.channels ?? new FakeChannels())
  const reload = vi.fn()
  const setVisibility = (state: DocumentVisibilityState): void => {
    document.visibilityState = state
    document.dispatchEvent(new Event('visibilitychange'))
  }
  const locks = options.locks === null ? undefined : (options.locks ?? new FakeLocks()).manager(`w${++windows}`)
  const win: FakeWindow = {
    reload,
    registration,
    container,
    document,
    activate,
    online: true,
    show: () => setVisibility('visible'),
    hide: () => setVisibility('hidden'),
    env: {
      serviceWorker: container as unknown as ServiceWorkerContainer,
      openChannel: channels && (() => channels.channel()),
      locks,
      document: document as unknown as Document,
      isOnline: () => win.online,
      reload,
    },
  }
  return win
}

/** Lets pending promises settle; works with fake timers too. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
