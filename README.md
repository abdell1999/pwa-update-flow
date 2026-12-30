# pwa-update-flow

Update notices for PWAs that never reload a window with work in progress.

With `registerType: 'autoUpdate'`, a page can reload by itself a few seconds after you deploy, and whatever the person had in it is gone. With `'prompt'`, updating from one tab reloads the others too, even if one of them is halfway through a job. This library covers both:

- **You decide when.** The new version waits until someone accepts it or closes every tab.
- **Work comes first, in every tab.** While any window of the app is working, no window updates.
- **Every window ends up on the new version**, including pages opened before the first service worker took control.
- **It looks for new versions** every hour and when the page is shown again.

It has no texts and no components: the notice is yours. It does not register the service worker either; [`@vite-pwa/nuxt`](https://github.com/vite-pwa/nuxt), or your own code, still does that.

## Nuxt

```sh
npm install pwa-update-flow
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@vite-pwa/nuxt', 'pwa-update-flow/nuxt'],
  pwa: {
    registerType: 'prompt',
    // manifest, workbox...
  },
})
```

```vue
<script setup lang="ts">
const { available, blocked, updating, update } = usePwaUpdate()
</script>

<template>
  <div v-if="available" role="status">
    A new version is ready.
    <button :disabled="blocked === 'here' || updating" @click="update">Update</button>
    <span v-if="blocked === 'here'">It can be installed when the current job ends.</span>
    <span v-if="blocked === 'elsewhere'">Another tab is working. Try again when it ends.</span>
  </div>
</template>
```

Wherever there is something to lose, say so:

```ts
const converting = ref(false)
useUpdateBlock(converting)
useUpdateBlock(() => files.value.length > 0)
```

The block starts as soon as the value is true and ends when it is false or the component goes away.

The build warns if the `pwa` options would make pages reload by themselves.

### Moving from `autoUpdate`

1. Change `registerType` to `'prompt'`.
2. Remove `client.periodicSyncForUpdates`: this library already looks for new versions.
3. If you write your own service worker (`injectManifest`), remove any `self.skipWaiting()` that runs on install and call it only when the page asks. The build cannot check this:

   ```ts
   self.addEventListener('message', (event) => {
     if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
   })
   ```

4. Add the notice and the blocks.

Pages that are open with the old version do not reload. They get the new one after every tab of the app is closed.

### Options

Under `pwaUpdateFlow` in `nuxt.config`:

| Option | Default | |
|---|---|---|
| `checkEvery` | `3600000` | Milliseconds between checks, or `false` |
| `checkOnVisible` | `true` | Also check when the page is shown again, at most every 5 minutes |

## Vue without Nuxt

```ts
import { createPwaUpdate } from 'pwa-update-flow'
import { providePwaUpdate } from 'pwa-update-flow/vue'
import { registerSW } from 'virtual:pwa-register'

const updater = createPwaUpdate()
providePwaUpdate(app, updater)
updater.start() // before registerSW()
registerSW()
app.mount('#app')
```

Call `start()` before registering the service worker. `vite-plugin-pwa` reloads the page on its own when a new version takes over, and only code that listens earlier can hold that back while there is work.

`usePwaUpdate` and `useUpdateBlock` are exported from `pwa-update-flow/vue`.

## Without a framework

```ts
import { createPwaUpdate } from 'pwa-update-flow'

const updater = createPwaUpdate()
updater.subscribe(({ available }) => { notice.hidden = !available })
button.onclick = () => updater.update()
updater.start()

const release = updater.hold()
await convert(file).finally(release)
```

`update()` resolves to what happened:

| Result | |
|---|---|
| `'updating'` | The new version is taking over and every window will reload |
| `'busy'` | This window has work in progress |
| `'busy-elsewhere'` | Another window does |
| `'none'` | No version is waiting |

In Nuxt, the same updater is `useNuxtApp().$pwaUpdate`.

## Limits

- Use only `update()`. `$pwa.updateServiceWorker()` does not look at the work in other windows, and reloads the ones that have not declared any.
- On a first visit no service worker controls the page yet, and the browser may activate a new version without waiting. The page does not reload: the notice shows, and `update()` reloads that window.
- Other tabs are known through [Web Locks](https://developer.mozilla.org/docs/Web/API/Web_Locks_API). Without them, only the current window counts. Without `BroadcastChannel`, a window that no service worker controls shows the notice instead of reloading with the others.
- Locks belong to the origin. Two apps on the same origin, such as `example.com/a` and `example.com/b`, block each other's updates.
- The browser does not tell when another tab finishes, so `blocked` stays `'elsewhere'` until the page is shown again or `update()` is called.

Tested with `@vite-pwa/nuxt` 1.1 and Nuxt 4, in Chromium, Firefox and WebKit.

## Development

```sh
pnpm install
pnpm test
pnpm build
```

`pnpm browser-check` runs real updates in the three browsers. It needs the ones Playwright 1.66.0 installs and two builds of `examples/nuxt-app`: `pnpm generate`, and again with `EXAMPLE_AUTO_UPDATE=1`.

## License

MIT
