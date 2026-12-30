import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const kit = vi.hoisted(() => ({ addPlugin: vi.fn(), addImports: vi.fn(), addTypeTemplate: vi.fn() }))

vi.mock('@nuxt/kit', () => ({
  defineNuxtModule: (def: unknown) => def,
  createResolver: () => ({ resolve: (p: string) => `/pkg/dist/nuxt/${p.replace('./', '')}` }),
  ...kit,
}))

import module from '../../src/nuxt/module'

const def = module as unknown as {
  meta: { name: string; configKey: string }
  setup(options: Record<string, unknown>, nuxt: unknown): void
}

type Options = Record<string, any>

/** Runs setup and then `modules:done`, when every module has already changed the options. */
function run(options: Options, moduleOptions: Options = {}): Options {
  const nuxt = { options: { runtimeConfig: {}, vite: {}, ...options } as Options, hook: vi.fn() }
  def.setup(moduleOptions, nuxt)
  for (const [name, fn] of nuxt.hook.mock.calls) if (name === 'modules:done') fn()
  return nuxt.options
}

let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => warn.mockRestore())

describe('setup', () => {
  it('declares its name and config key', () => {
    expect(def.meta).toEqual({ name: 'pwa-update-flow', configKey: 'pwaUpdateFlow' })
  })

  it('adds the plugin, the auto-imports and the types', () => {
    const options = run({ build: { transpile: ['other'] }, vite: { optimizeDeps: { exclude: ['other'] } } })
    expect(kit.addPlugin).toHaveBeenCalledWith('/pkg/dist/nuxt/runtime/plugin')
    expect(kit.addImports).toHaveBeenCalledWith([
      { name: 'usePwaUpdate', from: 'pwa-update-flow/vue' },
      { name: 'useUpdateBlock', from: 'pwa-update-flow/vue' },
    ])
    expect(options.build.transpile).toEqual(['other', '/pkg/dist/nuxt/runtime'])
    expect(options.vite.optimizeDeps.exclude).toEqual(['other', 'pwa-update-flow', 'pwa-update-flow/vue'])
    const template = kit.addTypeTemplate.mock.calls[0]![0] as { filename: string; getContents(): string }
    expect(template.filename).toBe('types/pwa-update-flow.d.ts')
    expect(template.getContents()).toContain('$pwaUpdate: PwaUpdate')
  })

  it('passes the options to the runtime', () => {
    const options = run({ runtimeConfig: { public: { other: 1 } } }, { checkEvery: false })
    expect(options.runtimeConfig.public).toEqual({ other: 1, pwaUpdateFlow: { checkEvery: false } })
  })
})

describe('configuration warnings', () => {
  it('warns about registerType autoUpdate and says what to use', () => {
    run({ pwa: { registerType: 'autoUpdate' } })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain("registerType: 'prompt'")
  })

  it('warns about workbox.skipWaiting', () => {
    run({ pwa: { registerType: 'prompt', workbox: { skipWaiting: true } } })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('skipWaiting')
  })

  it('warns about a missing pwa configuration', () => {
    run({})
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('@vite-pwa/nuxt')
  })

  it.each([
    ['prompt', { registerType: 'prompt' }],
    ['the default type', { manifest: {} }],
    ['a self-destroying worker', { registerType: 'autoUpdate', selfDestroying: true }],
    ['a disabled PWA', { registerType: 'autoUpdate', disable: true }],
  ])('is quiet with %s', (_name, pwa) => {
    run({ pwa })
    expect(warn).not.toHaveBeenCalled()
  })
})
