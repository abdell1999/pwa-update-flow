import { defineNuxtPlugin } from '#app'
import { providePwaUpdate } from 'pwa-update-flow/vue'
import type { PwaUpdateOptions } from '../../core/types'
import { createPwaUpdate } from '../../core/updater'

export default defineNuxtPlugin({
  name: 'pwa-update-flow',
  setup(nuxtApp) {
    const updater = createPwaUpdate(nuxtApp.$config.public.pwaUpdateFlow as PwaUpdateOptions | undefined)
    nuxtApp.provide('pwaUpdate', updater)
    // Nuxt replaces import.meta.server at build time; elsewhere (tests) ssrContext tells.
    const server = typeof import.meta.server === 'boolean' ? import.meta.server : !!nuxtApp.ssrContext
    if (server) return providePwaUpdate(nuxtApp.vueApp, updater)
    providePwaUpdate(nuxtApp.vueApp, updater, (show) => { nuxtApp.hook('app:suspense:resolve', show) })
    // Now, not after hydration: the plugin of @vite-pwa/nuxt runs later (`enforce: 'post'`) and its
    // listeners must come after these.
    updater.start()
  },
})
