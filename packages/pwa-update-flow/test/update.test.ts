import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPwaUpdate } from '../src/index'
import { FakeChannels, FakeLocks, FakeRegistration, fakeWindow, flush } from './fakes'

/** Two windows of the same app: one registration, one set of locks. */
async function twoWindows(locks: FakeLocks | null = new FakeLocks(), channels: FakeChannels | null = new FakeChannels()) {
  const registration = new FakeRegistration()
  const winA = fakeWindow({ registration, locks, channels })
  const winB = fakeWindow({ registration, locks, channels })
  const a = createPwaUpdate({ env: winA.env, checkEvery: false })
  const b = createPwaUpdate({ env: winB.env, checkEvery: false })
  a.start()
  b.start()
  await flush()
  return { registration, winA, winB, a, b }
}

const SKIP = { type: 'SKIP_WAITING' }

afterEach(() => { vi.useRealTimers() })

describe('hold()', () => {
  it('is busy while any hold is open, and a release counts once', async () => {
    const { a } = await twoWindows()
    const first = a.hold()
    const second = a.hold()
    first()
    first()
    expect(a.state.busy).toBe(true)
    second()
    expect(a.state.busy).toBe(false)
  })

  it('frees the lock when released before the browser granted it', async () => {
    const locks = new FakeLocks()
    const { a } = await twoWindows(locks)
    a.hold()()
    await flush()
    expect(locks.held).toEqual([])
  })

  it('keeps the lock when held again right after a release', async () => {
    const { registration, a, b } = await twoWindows()
    registration.install()
    b.hold()()
    b.hold()
    await flush()
    expect(await a.update()).toBe('busy-elsewhere')
  })
})

describe('update()', () => {
  it('is "none" with nothing waiting', async () => {
    const { a } = await twoWindows()
    expect(await a.update()).toBe('none')
  })

  it('tells the waiting worker to take over when nobody works', async () => {
    const { registration, a } = await twoWindows()
    const worker = registration.install()
    expect(await a.update()).toBe('updating')
    expect(worker.posted).toEqual([SKIP])
    expect(a.state.updating).toBe(true)
  })

  it('is "busy" while this window works, and posts nothing', async () => {
    const { registration, a } = await twoWindows()
    const worker = registration.install()
    const release = a.hold()
    expect(a.state.blocked).toBe('here')
    expect(await a.update()).toBe('busy')
    expect(worker.posted).toEqual([])
    release()
    expect(a.state.blocked).toBe(false)
  })

  it('is "busy-elsewhere" while another window works, and posts nothing', async () => {
    const { registration, a, b } = await twoWindows()
    const worker = registration.install()
    const release = b.hold()
    await flush()
    expect(await a.update()).toBe('busy-elsewhere')
    expect(a.state).toMatchObject({ blocked: 'elsewhere', updating: false })
    expect(worker.posted).toEqual([])
    release()
    await flush()
    expect(await a.update()).toBe('updating')
    expect(a.state.blocked).toBe(false)
  })

  it('clears "elsewhere" when the page is shown again and the other window finished', async () => {
    const { registration, winA, a, b } = await twoWindows()
    registration.install()
    const release = b.hold()
    await flush()
    await a.update()
    winA.hide()
    winA.show()
    await flush()
    expect(a.state.blocked).toBe('elsewhere')
    release()
    await flush()
    winA.hide()
    winA.show()
    await flush()
    expect(a.state.blocked).toBe(false)
  })

  it('does not take its own lock, still being freed, for another window', async () => {
    const { registration, a } = await twoWindows()
    registration.install()
    const release = a.hold()
    await flush()
    release()
    expect(await a.update()).toBe('updating')
  })

  it('posts only once when called twice', async () => {
    const { registration, a } = await twoWindows()
    const worker = registration.install()
    expect(await Promise.all([a.update(), a.update()])).toEqual(['updating', 'updating'])
    expect(await a.update()).toBe('updating')
    expect(worker.posted).toEqual([SKIP])
  })

  it('does not post when work starts while the lock is being asked for', async () => {
    const { registration, a } = await twoWindows()
    const worker = registration.install()
    const result = a.update()
    a.hold()
    expect(await result).toBe('busy')
    expect(worker.posted).toEqual([])
    expect(a.state.updating).toBe(false)
  })

  it('gives up after 10 s without activation, and can be tried again', async () => {
    vi.useFakeTimers()
    const { registration, a } = await twoWindows()
    const worker = registration.install()
    await a.update()
    vi.advanceTimersByTime(9_999)
    await flush()
    expect(a.state.updating).toBe(true)
    vi.advanceTimersByTime(1)
    await flush()
    expect(a.state.updating).toBe(false)
    expect(await a.update()).toBe('updating')
    expect(worker.posted).toEqual([SKIP, SKIP])
  })

  it('without Web Locks only this window counts', async () => {
    const { registration, a, b } = await twoWindows(null)
    registration.install()
    const release = a.hold()
    expect(await a.update()).toBe('busy')
    release()
    b.hold()
    expect(await a.update()).toBe('updating')
  })
})

describe('reload with several windows', () => {
  it('the other window reloads even if it hears about the update after the worker took over', async () => {
    const channels = new FakeChannels()
    const { registration, winB, a, b } = await twoWindows(undefined, channels)
    const worker = registration.install()
    channels.paused = true
    await a.update()
    worker.setState('activated')
    expect(winB.reload).not.toHaveBeenCalled()
    expect(b.state.available).toBe(true)
    channels.resume()
    expect(winB.reload).toHaveBeenCalledTimes(1)
  })

  it('without BroadcastChannel the other window offers the version instead', async () => {
    const { registration, winA, winB, a, b } = await twoWindows(undefined, null)
    const worker = registration.install()
    await a.update()
    worker.setState('activated')
    expect(winA.reload).toHaveBeenCalledTimes(1)
    expect(winB.reload).not.toHaveBeenCalled()
    expect(await b.update()).toBe('updating')
    expect(winB.reload).toHaveBeenCalledTimes(1)
  })

  it('ignores another app of the same origin', async () => {
    const channels = new FakeChannels()
    const { registration, a } = await twoWindows(undefined, channels)
    const other = fakeWindow({ channels })
    other.registration.scope = 'https://app.test/other/'
    const updater = createPwaUpdate({ env: other.env, checkEvery: false })
    updater.start()
    await flush()
    const otherWorker = other.registration.install()
    registration.install()
    await a.update()
    await flush()
    otherWorker.setState('activated')
    expect(other.reload).not.toHaveBeenCalled()
  })

  it('accepting one version does not accept the next', async () => {
    const { registration, winB, a, b } = await twoWindows()
    const second = registration.install()
    await a.update()
    await flush()
    second.setState('redundant')
    const third = registration.install()
    third.setState('activated')
    expect(winB.reload).not.toHaveBeenCalled()
    expect(b.state.available).toBe(true)
  })

  it('reloads every window', async () => {
    const { registration, winA, winB, a, b } = await twoWindows()
    const worker = registration.install()
    await a.update()
    worker.setState('activated')
    expect(winA.reload).toHaveBeenCalledTimes(1)
    expect(winB.reload).toHaveBeenCalledTimes(1)
    // Still updating until the page goes away, so a notice does not flicker.
    expect([a.state.updating, b.state.updating]).toEqual([true, true])
  })

  it('a window that started working meanwhile reloads once it finishes', async () => {
    const { registration, winA, winB, a, b } = await twoWindows()
    const worker = registration.install()
    await a.update()
    const one = b.hold()
    const two = b.hold()
    worker.setState('activated')
    expect(winA.reload).toHaveBeenCalledTimes(1)
    one()
    expect(winB.reload).not.toHaveBeenCalled()
    two()
    expect(winB.reload).toHaveBeenCalledTimes(1)
  })
})
