import { defineNuxtPlugin } from '#app'
import { providePwaUpdate } from 'pwa-update-flow/vue'
import type { PwaUpdateOptions } from '../../core/types'
import { createPwaUpdate } from '../../core/updater'

export default defineNuxtPlugin({
  name: 'pwa-update-flow',
  setup(nuxtApp) {
    const updater = createPwaUpdate(nuxtApp.$config.public.pwaUpdateFlow as PwaUpdateOptions | undefined)
    providePwaUpdate(nuxtApp.vueApp, updater)
    nuxtApp.provide('pwaUpdate', updater)
    // Nuxt replaces import.meta.server at build time; elsewhere (tests) ssrContext tells.
    const server = typeof import.meta.server === 'boolean' ? import.meta.server : !!nuxtApp.ssrContext
    // Not before hydration ends: a version already waiting would change the page under it.
    if (!server) nuxtApp.hook('app:suspense:resolve', () => updater.start())
  },
})
