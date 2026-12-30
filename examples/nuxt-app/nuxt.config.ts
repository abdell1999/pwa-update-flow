// Example for pwa-update-flow/nuxt. EXAMPLE_AUTO_UPDATE=1 builds the problem this library solves,
// so the browser check can prove that it would notice.
const auto = process.env.EXAMPLE_AUTO_UPDATE === '1'

export default defineNuxtConfig({
  modules: ['pwa-update-flow/nuxt', '@vite-pwa/nuxt'],
  pwa: {
    registerType: auto ? 'autoUpdate' : 'prompt',
    manifest: { name: 'Update example', short_name: 'Example', icons: [] },
    workbox: { globPatterns: ['**/*.{js,css,html}'], navigateFallback: '/' },
  },
  nitro: { output: { dir: auto ? '.output-auto' : '.output' } },
  compatibilityDate: '2026-12-01',
})
