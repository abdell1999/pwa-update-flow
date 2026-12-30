import { addImports, addPlugin, addTypeTemplate, createResolver, defineNuxtModule } from '@nuxt/kit'
// Types only; @nuxt/schema comes with nuxt and is declared as an optional peer for strict installs.
import type { NuxtModule } from '@nuxt/schema'
import type { PwaUpdate, PwaUpdateOptions } from '../core/types'

/** Options under `pwaUpdateFlow` in `nuxt.config`. */
export interface ModuleOptions extends Pick<PwaUpdateOptions, 'checkEvery' | 'checkOnVisible'> {}

/** Types the app sees; the augmentation below only reaches the config program. */
const typeTemplate = `import type { PwaUpdate } from 'pwa-update-flow'
declare module '#app' { interface NuxtApp { $pwaUpdate: PwaUpdate } }
declare module 'vue' { interface ComponentCustomProperties { $pwaUpdate: PwaUpdate } }
export {}
`

declare module '#app' {
  interface NuxtApp {
    /** The updater behind `usePwaUpdate()`, for code outside components. */
    $pwaUpdate: PwaUpdate
  }
}

/** The part of the @vite-pwa/nuxt options that can break the notice. */
interface PwaOptions {
  registerType?: string
  disable?: boolean
  selfDestroying?: boolean
  workbox?: { skipWaiting?: boolean }
}

function configProblem(pwa: PwaOptions | undefined): string | undefined {
  if (!pwa) return 'no `pwa` key in nuxt.config. The service worker comes from @vite-pwa/nuxt, and only options under that key can be checked: make sure registerType is \'prompt\'.'
  if (pwa.disable || pwa.selfDestroying) return undefined
  if (pwa.registerType === 'autoUpdate') {
    return "pwa.registerType is 'autoUpdate', so pages reload by themselves and lose work in progress. Use registerType: 'prompt'."
  }
  if (pwa.workbox?.skipWaiting) {
    return 'pwa.workbox.skipWaiting is true, so new versions take over without asking. Remove it.'
  }
  return undefined
}

const nuxtModule: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: { name: 'pwa-update-flow', configKey: 'pwaUpdateFlow' },
  setup(options, nuxt) {
    const publicConfig = (nuxt.options.runtimeConfig.public ||= {})
    publicConfig.pwaUpdateFlow = options

    const { resolve } = createResolver(import.meta.url)
    // Universal: on the server the composables return the inactive state.
    addPlugin(resolve('./runtime/plugin'))
    addImports([
      { name: 'usePwaUpdate', from: 'pwa-update-flow/vue' },
      { name: 'useUpdateBlock', from: 'pwa-update-flow/vue' },
    ])
    addTypeTemplate({ filename: 'types/pwa-update-flow.d.ts', getContents: () => typeTemplate })
    // The runtime plugin imports #app, so Nuxt must transform it.
    const build = (nuxt.options.build ||= {} as typeof nuxt.options.build)
    build.transpile = [...(build.transpile ?? []), resolve('./runtime')]
    // Pre-bundled in dev, the auto-imports and the plugin could get two copies of the injection key.
    const vite = (nuxt.options.vite ||= {})
    const optimizeDeps = (vite.optimizeDeps ||= {})
    optimizeDeps.exclude = [...(optimizeDeps.exclude ?? []), 'pwa-update-flow', 'pwa-update-flow/vue']

    // Once every module has run, whatever their order.
    nuxt.hook('modules:done', () => {
      const problem = configProblem((nuxt.options as { pwa?: PwaOptions }).pwa)
      if (problem) console.warn(`[pwa-update-flow] ${problem}`)
    })
  },
})

export default nuxtModule
