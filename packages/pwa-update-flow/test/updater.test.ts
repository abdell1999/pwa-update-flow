import { describe, expect, it, vi } from 'vitest'
import { createPwaUpdate } from '../src/index'
import { FakeRegistration, FakeWorker, fakeWindow, flush } from './fakes'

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
  it('reloads once when the new worker activates', async () => {
    const { win } = await started()
    const worker = win.registration.install()
    worker.setState('activating')
    expect(win.reload).not.toHaveBeenCalled()
    worker.setState('activated')
    worker.setState('activated')
    expect(win.reload).toHaveBeenCalledTimes(1)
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
    expect([win.registration.listeners, worker.listeners, win.document.listeners]).toEqual([0, 0, 0])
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
