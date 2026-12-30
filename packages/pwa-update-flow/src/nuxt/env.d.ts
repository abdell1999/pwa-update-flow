// Just what the runtime plugin uses from Nuxt; the app's own generated types take over there.
declare module '#app' {
  /** Augmented by module.ts with `$pwaUpdate`, as in a real Nuxt app. */
  export interface NuxtApp {}
  export interface PwaUpdateNuxtPlugin {
    name: string
    setup(nuxtApp: {
      vueApp: import('vue').App
      $config: { public: Record<string, unknown> }
      ssrContext?: unknown
      hook(name: 'app:suspense:resolve', fn: () => void): unknown
      provide(name: string, value: unknown): unknown
    }): void
  }
  export function defineNuxtPlugin(plugin: PwaUpdateNuxtPlugin): PwaUpdateNuxtPlugin
}

interface ImportMeta {
  /** Replaced by Nuxt at build time; absent elsewhere. */
  readonly server?: boolean
}
