import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPwaUpdate, type PwaUpdateOptions } from '../src/index'
import { fakeWindow, flush } from './fakes'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

async function started(options: PwaUpdateOptions = {}) {
  const win = fakeWindow()
  const updater = createPwaUpdate({ env: win.env, ...options })
  updater.start()
  await flush()
  return { win, updater, calls: () => win.registration.update.mock.calls.length }
}

async function pass(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('timed checks', () => {
  it('looks every hour, not before', async () => {
    const { calls } = await started()
    await pass(HOUR - 1)
    expect(calls()).toBe(0)
    await pass(1)
    expect(calls()).toBe(1)
    await pass(HOUR)
    expect(calls()).toBe(2)
  })

  it('checkEvery changes the interval', async () => {
    const { calls } = await started({ checkEvery: 10 * MINUTE })
    await pass(30 * MINUTE)
    expect(calls()).toBe(3)
  })

  it('checkEvery: false schedules nothing', async () => {
    await started({ checkEvery: false })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps looking after a failed check', async () => {
    const { win, calls } = await started()
    win.registration.update.mockRejectedValueOnce(new TypeError('network'))
    await pass(2 * HOUR)
    expect(calls()).toBe(2)
  })

  it('stop() ends the checks', async () => {
    const { win, updater, calls } = await started()
    updater.stop()
    await pass(3 * HOUR)
    win.show()
    await updater.check()
    expect(calls()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('checks when the page is shown again', () => {
  it('looks only if the last check was 5 minutes ago or more', async () => {
    const { win, calls } = await started()
    // The browser itself looks when the page loads.
    await pass(5 * MINUTE - 1)
    win.show()
    expect(calls()).toBe(0)
    await pass(1)
    win.show()
    expect(calls()).toBe(1)
    win.show()
    expect(calls()).toBe(1)
  })

  it('does not look when the page is hidden', async () => {
    const { win, calls } = await started()
    await pass(10 * MINUTE)
    win.hide()
    expect(calls()).toBe(0)
  })

  it('checkOnVisible: false turns it off', async () => {
    const { win, calls } = await started({ checkOnVisible: false })
    await pass(10 * MINUTE)
    win.show()
    expect(calls()).toBe(0)
  })
})

describe('check()', () => {
  it('looks right away, whenever the last one was', async () => {
    const { updater, calls } = await started()
    await updater.check()
    await updater.check()
    expect(calls()).toBe(2)
  })

  it('does not look while offline', async () => {
    const { win, updater, calls } = await started()
    win.online = false
    await updater.check()
    await pass(HOUR)
    expect(calls()).toBe(0)
  })

  it('never rejects', async () => {
    const { win, updater } = await started()
    win.registration.update.mockRejectedValueOnce(new TypeError('network'))
    await expect(updater.check()).resolves.toBeUndefined()
  })
})
