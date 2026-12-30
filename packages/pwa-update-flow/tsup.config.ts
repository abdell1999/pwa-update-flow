import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'vue/index': 'src/vue/index.ts',
    'nuxt/module': 'src/nuxt/module.ts',
    'nuxt/runtime/index': 'src/nuxt/runtime/index.ts',
    'nuxt/runtime/plugin': 'src/nuxt/runtime/plugin.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
  // `pwa-update-flow/vue` stays a bare import so the auto-imports and the plugin share one injection key.
  external: ['vue', '#app', '@nuxt/kit', 'nuxt', 'pwa-update-flow/vue'],
})
