import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('#app', () => ({ defineNuxtPlugin: (def: unknown) => def }))

import type { PwaUpdate } from '../../src/index'
import plugin from '../../src/nuxt/runtime/plugin'
import { fakeWindow, flush } from '../fakes'

const def = plugin as unknown as { name: string; setup(app: unknown): void }

function setup(extra: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  const hooks: Record<string, () => void> = {}
  const provided: Record<string, unknown> = {}
  def.setup({
    vueApp: createApp({}),
    $config: { public: { pwaUpdateFlow: options } },
    hook: (name: string, fn: () => void) => { hooks[name] = fn },
    provide: (name: string, value: unknown) => { provided[name] = value },
    ...extra,
  })
  return { hooks, updater: provided.pwaUpdate as PwaUpdate }
}

describe('runtime plugin', () => {
  let win: ReturnType<typeof fakeWindow>
  beforeEach(() => {
    win = fakeWindow()
    vi.stubGlobal('navigator', { serviceWorker: win.env.serviceWorker, locks: win.env.locks, onLine: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('provides $pwaUpdate and starts only after hydration', async () => {
    const { hooks, updater } = setup()
    win.registration.install()
    await flush()
    // A notice shown before hydration ends would not match the server's HTML.
    expect(updater.state.available).toBe(false)
    hooks['app:suspense:resolve']!()
    await flush()
    expect(updater.state.available).toBe(true)
    updater.stop()
  })

  it('uses the module options', async () => {
    vi.useFakeTimers()
    const { hooks, updater } = setup({}, { checkEvery: 1000 })
    hooks['app:suspense:resolve']!()
    await flush()
    await vi.advanceTimersByTimeAsync(1000)
    expect(win.registration.update).toHaveBeenCalledTimes(1)
    updater.stop()
  })

  it('never starts on the server', () => {
    const { hooks, updater } = setup({ ssrContext: {} })
    expect(hooks).toEqual({})
    expect(updater.state.available).toBe(false)
  })
})
