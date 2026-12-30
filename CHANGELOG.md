# Changelog

## 0.1.0 - 2026-12-30

First release.

- `createPwaUpdate`: follows the service worker, tells when a new version waits, looks for new versions, and reloads every window once the update is accepted.
- `hold()`: work in progress, shared between the windows of the app with Web Locks. No window updates while another one works.
- `pwa-update-flow/vue`: `providePwaUpdate`, `usePwaUpdate` and `useUpdateBlock`.
- `pwa-update-flow/nuxt`: Nuxt module with auto-imports, `$pwaUpdate` and a build warning when the `pwa` options would reload pages by themselves.
