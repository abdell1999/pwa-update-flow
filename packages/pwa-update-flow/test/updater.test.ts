import { describe, expect, it, vi } from 'vitest'
import { createPwaUpdate } from '../src/index'
import { FakeChannels, FakeRegistration, FakeWorker, fakeWindow, flush } from './fakes'

async function started(win = fakeWindow()) {
  const updater = createPwaUpdate({ env: win.env, checkEvery: false })
  updater.start()
  await flush()
  return { win, updater }
}

describe('detection', () => {
  it('announces a worker already waiting', async () => {
    const registration = new FakeRegistration()
    registration.waiting = new FakeWorker('installed')
    const { updater } = await started(fakeWindow({ registration }))
    expect(updater.state.available).toBe(true)
  })

  it('announces a worker that was already installing, once installed', async () => {
    const registration = new FakeRegistration()
    const worker = (registration.installing = new FakeWorker())
    const { updater } = await started(fakeWindow({ registration }))
    expect(updater.state.available).toBe(false)
    registration.install(worker)
    expect(updater.state.available).toBe(true)
  })

  it('announces a worker found later, once installed', async () => {
    const { win, updater } = await started()
    const worker = win.registration.found()
    expect(updater.state.available).toBe(false)
    win.registration.install(worker)
    expect(updater.state.available).toBe(true)
  })

  it('ignores the first install', async () => {
    const { win, updater } = await started(fakeWindow({ ready: false }))
    const first = win.registration.install()
    first.setState('activating')
    win.registration.waiting = null
    win.activate()
    await flush()
    first.setState('activated')
    expect(updater.state.available).toBe(false)
    expect(win.reload).not.toHaveBeenCalled()
  })

  it('drops a redundant worker and follows the next one', async () => {
    const { win, updater } = await started()
    const a = win.registration.install()
    win.registration.waiting = null
    a.setState('redundant')
    expect(updater.state.available).toBe(false)
    win.registration.install()
    expect(updater.state.available).toBe(true)
  })

  it('stays available when a newer worker replaces the waiting one', async () => {
    const { win, updater } = await started()
    const a = win.registration.install()
    win.registration.install()
    a.setState('redundant')
    expect(updater.state.available).toBe(true)
  })
})

describe('reload', () => {
  it('reloads once when the accepted worker activates', async () => {
    const { win, updater } = await started()
    const worker = win.registration.install()
    await updater.update()
    worker.setState('activating')
    expect(win.reload).not.toHaveBeenCalled()
    worker.setState('activated')
    worker.setState('activated')
    expect(win.reload).toHaveBeenCalledTimes(1)
  })
})

describe('a version nobody accepted', () => {
  // A page that no worker controls (first visit, hard reload) does not make new workers wait.
  it('does not reload the page when it activates, and stays on offer', async () => {
    const { win, updater } = await started()
    const worker = win.registration.install()
    win.registration.waiting = null
    worker.setState('activated')
    expect(win.reload).not.toHaveBeenCalled()
    expect(updater.state).toMatchObject({ available: true, updating: false })
  })

  it('update() then just reloads this window, once its work ends', async () => {
    const { win, updater } = await started()
    const worker = win.registration.install()
    worker.setState('activated')
    const release = updater.hold()
    expect(await updater.update()).toBe('busy')
    release()
    expect(win.reload).not.toHaveBeenCalled()
    expect(await updater.update()).toBe('updating')
    expect(win.reload).toHaveBeenCalledTimes(1)
    expect(worker.posted).toEqual([])
  })

  it('is noticed even if it took over before the registration was known', async () => {
    const { win, updater } = await started(fakeWindow({ ready: false }))
    win.container.dispatchEvent(new Event('controllerchange'))
    win.activate()
    await flush()
    expect(updater.state.available).toBe(true)
    expect(win.reload).not.toHaveBeenCalled()
  })

  it('a first service worker that claims the page is not an update', async () => {
    const win = fakeWindow({ ready: false })
    win.container.controller = null
    const { updater } = await started(win)
    win.container.controller = {}
    win.container.dispatchEvent(new Event('controllerchange'))
    win.activate()
    await flush()
    expect(updater.state.available).toBe(false)
  })
})

describe('other reloads of the page', () => {
  // vite-plugin-pwa reloads on `controllerchange` without asking; workbox listens after this library.
  it.each([[true, 0], [false, 1]])('with work in progress = %s, later listeners run %i times', async (working, runs) => {
    const { win, updater } = await started()
    const pluginReload = vi.fn()
    win.container.addEventListener('controllerchange', pluginReload)
    if (working) updater.hold()
    win.container.dispatchEvent(new Event('controllerchange'))
    expect(pluginReload).toHaveBeenCalledTimes(runs)
  })

  it('start() listens at once, before the service worker is ready', () => {
    const win = fakeWindow({ ready: false })
    createPwaUpdate({ env: win.env }).start()
    expect(win.container.listeners).toBe(1)
  })
})

describe('a reload the person cancels', () => {
  it('can be asked for again', async () => {
    vi.useFakeTimers()
    const { win, updater } = await started()
    const worker = win.registration.install()
    await updater.update()
    worker.setState('activated')
    expect(updater.state.updating).toBe(true)
    // Still here: a `beforeunload` prompt kept the page.
    vi.advanceTimersByTime(3000)
    expect(updater.state).toMatchObject({ available: true, updating: false })
    expect(await updater.update()).toBe('updating')
    expect(win.reload).toHaveBeenCalledTimes(2)
    updater.stop()
    vi.useRealTimers()
  })
})

describe('lifecycle', () => {
  it('does nothing without service workers', async () => {
    const updater = createPwaUpdate({ env: { isOnline: () => true, reload: vi.fn() } })
    updater.start()
    await updater.check()
    expect(await updater.update()).toBe('none')
    expect(updater.state).toEqual({ available: false, busy: false, blocked: false, updating: false })
    updater.stop()
  })

  it('works out of the browser with the default environment', async () => {
    vi.stubGlobal('navigator', undefined)
    vi.stubGlobal('document', undefined)
    const updater = createPwaUpdate()
    updater.start()
    expect(await updater.update()).toBe('none')
    updater.stop()
    vi.unstubAllGlobals()
  })

  it('takes no lock where there are no service workers, as in Node', async () => {
    const request = vi.fn(async () => {})
    vi.stubGlobal('navigator', { locks: { request } })
    createPwaUpdate().hold()
    expect(request).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('start() twice tracks once and stop() removes every listener', async () => {
    const { win, updater } = await started()
    const worker = win.registration.install()
    const count = win.registration.listeners
    updater.start()
    await flush()
    expect(win.registration.listeners).toBe(count)
    updater.stop()
    expect([win.registration.listeners, worker.listeners, win.document.listeners, win.container.listeners]).toEqual([0, 0, 0, 0])
  })

  it('stop() closes the channel and leaves nothing on offer or pending', async () => {
    const channels = new FakeChannels()
    const { win, updater } = await started(fakeWindow({ channels }))
    const worker = win.registration.install()
    await updater.update()
    const release = updater.hold()
    worker.setState('activated')
    updater.stop()
    release()
    expect(channels.size).toBe(0)
    expect(win.reload).not.toHaveBeenCalled()
    expect(updater.state).toEqual({ available: false, busy: false, blocked: false, updating: false })
  })

  it('works in a sandboxed frame, where reading navigator.serviceWorker throws', async () => {
    const denied = { get() { throw new DOMException('sandboxed', 'SecurityError') } }
    vi.stubGlobal('navigator', Object.defineProperties({ onLine: true }, { serviceWorker: denied, locks: denied }))
    const updater = createPwaUpdate()
    updater.start()
    expect(await updater.update()).toBe('none')
    vi.unstubAllGlobals()
  })

  it('stop() before the service worker is ready attaches nothing', async () => {
    const { win, updater } = await started(fakeWindow({ ready: false }))
    updater.stop()
    win.activate()
    await flush()
    expect(win.registration.listeners).toBe(0)
  })

  it('tells subscribers only about real changes, with a new object', async () => {
    const { win, updater } = await started()
    const before = updater.state
    const seen = vi.fn()
    const off = updater.subscribe(seen)
    const worker = win.registration.install()
    worker.setState('installed')
    expect(seen).toHaveBeenCalledTimes(1)
    expect(updater.state).not.toBe(before)
    off()
    win.registration.waiting = null
    worker.setState('redundant')
    expect(seen).toHaveBeenCalledTimes(1)
  })
})
