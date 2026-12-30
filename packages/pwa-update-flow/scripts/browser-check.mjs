// Real updates in real browsers, on the generated example (`nuxt generate` in examples/nuxt-app).
// A deploy is the same site with a different sw.js.
//   node scripts/browser-check.mjs                 every case in Chromium, Firefox and WebKit
//   node scripts/browser-check.mjs --auto-update   the autoUpdate build instead: it must FAIL
//   node scripts/browser-check.mjs chromium        one engine
import { existsSync, readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as playwright from 'playwright-core'

const example = fileURLToPath(new URL('../../../examples/nuxt-app/', import.meta.url))
const PROMPT = path.join(example, '.output/public')
const AUTO = path.join(example, '.output-auto/public')
const args = process.argv.slice(2)
const autoUpdate = args.includes('--auto-update')
const engines = args.filter((arg) => !arg.startsWith('--'))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }

for (const dir of [PROMPT, AUTO]) {
  if (!existsSync(path.join(dir, 'sw.js'))) {
    console.error(`Missing ${dir}: run "pnpm generate" in examples/nuxt-app, also with EXAMPLE_AUTO_UPDATE=1.`)
    process.exit(1)
  }
}

/** A worker that takes a second to take over, leaving time for another window to start working. */
const SLOW = 'const skip = self.skipWaiting.bind(self); self.skipWaiting = () => new Promise((r) => setTimeout(r, 1000)).then(skip);\n'

/** Like GitHub Pages: /404 comes from 404.html. Without it the precache fails and nothing installs. */
async function serve(dir) {
  const site = { dir, version: 1, slow: false }
  const server = http.createServer((request, response) => {
    if (request.url === '/sandbox-host') {
      return response.writeHead(200, { 'content-type': 'text/html' }).end('<iframe sandbox="allow-scripts" src="/"></iframe>')
    }
    let file = path.join(site.dir, decodeURIComponent(new URL(request.url, 'http://x').pathname))
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html')
    if (!existsSync(file) && existsSync(`${file}.html`)) file += '.html'
    if (!existsSync(file)) return response.writeHead(404).end()
    let body = readFileSync(file)
    if (path.basename(file) === 'sw.js') body = `${site.slow ? SLOW : ''}${body}\n// version ${site.version}\n`
    response
      .writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' })
      .end(body)
  })
  await new Promise((resolve) => server.listen(0, resolve))
  return Object.assign(site, { url: `http://localhost:${server.address().port}/`, close: () => server.close() })
}

const TEXT = 'unsaved work'
const settle = (page, ms = 2500) => page.waitForTimeout(ms)
const notice = (page) => page.getByTestId('notice')

/** Opens the app and waits until it is hydrated and a service worker is active. */
async function open(context, site) {
  const page = await context.newPage()
  page.problems = []
  page.on('console', (message) => { if (/hydration/i.test(message.text())) page.problems.push(message.text()) })
  page.on('pageerror', (error) => page.problems.push(error.message))
  await page.goto(site.url)
  await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__)
  await page.evaluate(() => navigator.serviceWorker.ready)
  return page
}

/** A visitor who already has the app installed: the page starts under a service worker. */
async function returning(context, site) {
  await (await open(context, site)).close()
  const page = await open(context, site)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  // Let the browser's own check for a new version, made on loading, go by.
  await settle(page, 1000)
  return page
}

async function work(page) {
  await page.locator('textarea').fill(TEXT)
  await page.evaluate(() => { window.__sameDocument = true })
}
const kept = async (page) =>
  (await page.locator('textarea').inputValue()) === TEXT && (await page.evaluate(() => window.__sameDocument === true))
const reloaded = (page) =>
  page.waitForFunction(() => window.__sameDocument === undefined && document.readyState === 'complete', null, { timeout: 8000 })
const lookForUpdate = (page) => page.evaluate(async () => { await (await navigator.serviceWorker.ready).update() })

function assert(ok, what) {
  if (!ok) throw new Error(what)
}

const cases = {
  async 'coming back after a deploy keeps the work'(context, site) {
    await (await returning(context, site)).close()
    site.version = 2
    const page = await open(context, site)
    await work(page)
    await settle(page, 4000)
    assert(await kept(page), 'the page reloaded')
    await notice(page).waitFor()
    assert(page.problems.length === 0, page.problems.join(' | '))
  },

  async 'a second tab after a deploy keeps the work of the first'(context, site) {
    const first = await returning(context, site)
    await work(first)
    site.version = 2
    const second = await open(context, site)
    await settle(first, 4000)
    assert(await kept(first), 'the first tab reloaded')
    await notice(first).waitFor()
    await notice(second).waitFor()
  },

  async 'an open tab finds the version and updates on request'(context, site) {
    const page = await returning(context, site)
    await work(page)
    site.version = 2
    await lookForUpdate(page)
    await notice(page).waitFor()
    await settle(page)
    assert(await kept(page), 'the page reloaded without asking')
    await page.getByRole('button', { name: 'Update' }).click()
    await reloaded(page)
    await settle(page)
    assert(!(await notice(page).isVisible()), 'the notice is still there after updating')
    assert((await page.evaluate(async () => !(await navigator.serviceWorker.ready).waiting)), 'a worker still waits')
  },

  async 'nothing updates while another window works'(context, site) {
    const a = await returning(context, site)
    const b = await open(context, site)
    await work(a)
    await work(b)
    await b.getByLabel('Work in progress').check()
    site.version = 2
    await lookForUpdate(a)
    await a.getByRole('button', { name: 'Update' }).click()
    await a.getByTestId('elsewhere').waitFor()
    await settle(a)
    assert((await kept(a)) && (await kept(b)), 'a window reloaded')
    await b.getByLabel('Work in progress').uncheck()
    await a.getByRole('button', { name: 'Update' }).click()
    await Promise.all([reloaded(a), reloaded(b)])
  },

  async 'a window closed while working does not block'(context, site) {
    const a = await returning(context, site)
    const b = await open(context, site)
    await work(a)
    await b.getByLabel('Work in progress').check()
    site.version = 2
    await lookForUpdate(a)
    await notice(a).waitFor()
    await b.close()
    await settle(a, 500)
    await a.getByRole('button', { name: 'Update' }).click()
    await reloaded(a)
  },

  async 'a page no service worker controls yet reloads too'(context, site) {
    const first = await open(context, site)
    await work(first)
    assert(await first.evaluate(() => navigator.serviceWorker.controller === null), 'the page was controlled')
    const second = await open(context, site)
    await work(second)
    site.version = 2
    await lookForUpdate(second)
    await second.getByRole('button', { name: 'Update' }).click()
    await Promise.all([reloaded(first), reloaded(second)])
  },

  async 'a first visit does not reload when a version appears'(context, site) {
    const page = await open(context, site)
    await work(page)
    assert(await page.evaluate(() => navigator.serviceWorker.controller === null), 'the page was controlled')
    site.version = 2
    await lookForUpdate(page)
    await notice(page).waitFor()
    await settle(page)
    assert(await kept(page), 'the page reloaded without asking')
    await page.getByRole('button', { name: 'Update' }).click()
    await reloaded(page)
  },

  async 'closing the other tab does not reload a first visit'(context, site) {
    const first = await open(context, site)
    await work(first)
    const second = await open(context, site)
    await second.waitForFunction(() => navigator.serviceWorker.controller)
    site.version = 2
    await lookForUpdate(second)
    await notice(first).waitFor()
    await second.close()
    await settle(first)
    assert(await kept(first), 'the page reloaded without asking')
    assert(await notice(first).isVisible(), 'the notice went away')
  },

  async 'work that starts during the update is kept until it ends'(context, site) {
    const a = await returning(context, site)
    const b = await open(context, site)
    await work(a)
    await work(b)
    site.version = 2
    site.slow = true
    await lookForUpdate(a)
    await notice(b).waitFor()
    await a.getByRole('button', { name: 'Update' }).click()
    await b.getByLabel('Work in progress').check()
    await reloaded(a)
    await settle(b)
    assert(await kept(b), 'the working window reloaded')
    await b.getByLabel('Work in progress').uncheck()
    await reloaded(b)
  },

  async 'the app works inside a sandboxed frame'(context, site) {
    const page = await context.newPage()
    await page.goto(`${site.url}sandbox-host`)
    const frame = page.frameLocator('iframe')
    await frame.locator('textarea').waitFor()
    await settle(page, 1500)
    assert(await frame.locator('textarea').isVisible(), 'the app was replaced by an error page')
  },

  async 'a version already waiting shows the notice without hydration errors'(context, site) {
    const keeper = await returning(context, site)
    site.version = 2
    await lookForUpdate(keeper)
    await notice(keeper).waitFor()
    const page = await open(context, site)
    await notice(page).waitFor()
    assert(page.problems.length === 0, page.problems.join(' | '))
  },

  async 'moving from autoUpdate does not reload open pages'(context, site) {
    site.dir = AUTO
    const page = await returning(context, site)
    await work(page)
    site.dir = PROMPT
    await lookForUpdate(page)
    await settle(page, 4000)
    assert(await kept(page), 'the page reloaded')
    // Once every tab of the old version is closed, the new one is in.
    await page.close()
    const next = await open(context, site)
    await settle(next, 1000)
    assert(await next.evaluate(async () => !(await navigator.serviceWorker.ready).waiting), 'the new version still waits')
  },
}

async function run(engine) {
  const browser = await playwright[engine].launch()
  const results = await Promise.all(
    Object.entries(cases).map(async ([name, check]) => {
      const start = Date.now()
      const time = () => `${((Date.now() - start) / 1000).toFixed(0)} s`
      const site = await serve(autoUpdate ? AUTO : PROMPT)
      const context = await browser.newContext()
      context.setDefaultTimeout(8000)
      try {
        await check(context, site)
        return { engine, name, time: time(), ok: true }
      } catch (error) {
        return { engine, name, time: time(), ok: false, why: error.message.split('\n')[0] }
      } finally {
        await context.close()
        site.close()
      }
    }),
  )
  await browser.close()
  return results
}

setTimeout(() => {
  console.error('Took more than 90 s.')
  process.exit(1)
}, 90_000).unref()

const names = engines.length ? engines : ['chromium', 'firefox', 'webkit']
// One engine at a time: together they fight for the CPU and take twice as long.
const results = []
for (const name of names) results.push(...(await run(name)))
for (const { engine, name, time, ok, why } of results) console.log(`${ok ? 'ok  ' : 'FAIL'} ${engine.padEnd(8)} ${name} (${time})${why ? `: ${why}` : ''}`)
const failed = results.filter((result) => !result.ok).length
console.log(`${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
