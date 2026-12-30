import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type App, type Ref } from 'vue'
import { createPwaUpdate } from '../src/index'
import { providePwaUpdate, usePwaUpdate, useUpdateBlock } from '../src/vue/index'
import { fakeWindow, flush } from './fakes'

async function setup() {
  const win = fakeWindow()
  const updater = createPwaUpdate({ env: win.env, checkEvery: false })
  updater.start()
  await flush()
  const plugin = { install: (app: App) => providePwaUpdate(app, updater) }
  return { win, updater, global: { plugins: [plugin] } }
}

const Notice = defineComponent({
  setup() {
    const { available, busy, blocked, updating, update, check } = usePwaUpdate()
    return () => h('button', { onClick: update, onDblclick: check }, JSON.stringify([available.value, busy.value, blocked.value, updating.value]))
  },
})

const Worker = defineComponent({
  props: { working: { type: Object as () => Ref<boolean>, required: true } },
  setup(props) {
    useUpdateBlock(props.working)
    return () => null
  },
})

describe('usePwaUpdate', () => {
  it('follows the state and updates', async () => {
    const { win, updater, global } = await setup()
    const wrapper = mount(Notice, { global })
    expect(wrapper.text()).toBe('[false,false,false,false]')
    const worker = win.registration.install()
    await nextTick()
    expect(wrapper.text()).toBe('[true,false,false,false]')
    const release = updater.hold()
    await nextTick()
    expect(wrapper.text()).toBe('[true,true,"here",false]')
    release()
    await wrapper.trigger('click')
    await flush()
    await nextTick()
    expect(wrapper.text()).toBe('[true,false,false,true]')
    expect(worker.posted).toEqual([{ type: 'SKIP_WAITING' }])
  })

  it('check() looks for a new version', async () => {
    const { win, global } = await setup()
    await mount(Notice, { global }).trigger('dblclick')
    expect(win.registration.update).toHaveBeenCalledTimes(1)
  })

  it('is inactive and quiet when nothing was provided', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = mount(Notice)
    await wrapper.trigger('click')
    mount(Worker, { props: { working: ref(true) } }).unmount()
    expect(wrapper.text()).toBe('[false,false,false,false]')
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('providePwaUpdate during hydration', () => {
  it('shows a waiting version only when told, but the work at once', async () => {
    const { win, updater } = await setup()
    win.registration.install()
    let show = (): void => {}
    const plugin = { install: (app: App) => providePwaUpdate(app, updater, (ready) => { show = ready }) }
    const wrapper = mount(Notice, { global: { plugins: [plugin] } })
    updater.hold()
    await nextTick()
    expect(wrapper.text()).toBe('[false,true,"here",false]')
    show()
    await nextTick()
    expect(wrapper.text()).toBe('[true,true,"here",false]')
  })
})

describe('useUpdateBlock', () => {
  it('blocks at once while the source is true, not a tick later', async () => {
    const { updater, global } = await setup()
    const working = ref(false)
    mount(Worker, { props: { working }, global })
    expect(updater.state.busy).toBe(false)
    working.value = true
    expect(updater.state.busy).toBe(true)
    working.value = false
    expect(updater.state.busy).toBe(false)
  })

  it('blocks from the start and frees when the component goes away', async () => {
    const { updater, global } = await setup()
    const wrapper = mount(Worker, { props: { working: ref(true) }, global })
    expect(updater.state.busy).toBe(true)
    wrapper.unmount()
    expect(updater.state.busy).toBe(false)
  })

  it('two blocks do not step on each other', async () => {
    const { updater, global } = await setup()
    const one = ref(true)
    const two = ref(true)
    mount(Worker, { props: { working: one }, global })
    mount(Worker, { props: { working: two }, global })
    one.value = false
    expect(updater.state.busy).toBe(true)
    two.value = false
    expect(updater.state.busy).toBe(false)
  })

  it('accepts a getter', async () => {
    const { updater, global } = await setup()
    const jobs = ref(0)
    mount(defineComponent({ setup() { useUpdateBlock(() => jobs.value > 0); return () => null } }), { global })
    jobs.value = 2
    jobs.value = 1
    expect(updater.state.busy).toBe(true)
    jobs.value = 0
    expect(updater.state.busy).toBe(false)
  })
})
