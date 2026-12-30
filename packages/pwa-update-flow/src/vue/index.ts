import {
  computed, inject, onScopeDispose, shallowRef, toValue, watch,
  type App, type ComputedRef, type InjectionKey, type MaybeRefOrGetter, type ShallowRef,
} from 'vue'
import type { PwaUpdate, PwaUpdateState, UpdateResult } from '../core/types'

interface Provided {
  updater: PwaUpdate
  state: Readonly<ShallowRef<Readonly<PwaUpdateState>>>
}

const KEY: InjectionKey<Provided | null> = Symbol('pwa-update-flow')

const INACTIVE: Readonly<PwaUpdateState> = { available: false, busy: false, blocked: false, updating: false }

/**
 * Makes `updater` available to `usePwaUpdate()` and `useUpdateBlock()` in the whole app.
 * On a server-rendered page, `whenHydrated` receives the function to call once hydration ends;
 * until then a new version is not shown, because the server's HTML has no notice.
 */
export function providePwaUpdate(app: App, updater: PwaUpdate, whenHydrated?: (show: () => void) => void): void {
  let hydrating = !!whenHydrated
  const visible = (state: Readonly<PwaUpdateState>): Readonly<PwaUpdateState> =>
    hydrating ? { ...state, available: false, updating: false } : state
  const state = shallowRef(visible(updater.state))
  updater.subscribe((next) => { state.value = visible(next) })
  whenHydrated?.(() => {
    hydrating = false
    state.value = updater.state
  })
  app.provide(KEY, { updater, state })
}

export interface UsePwaUpdate {
  /** A new version is ready: show the notice. */
  available: ComputedRef<boolean>
  /** This window has work in progress. */
  busy: ComputedRef<boolean>
  /** Why `update()` would not run now; `elsewhere` is known after an `update()` that found it. */
  blocked: ComputedRef<PwaUpdateState['blocked']>
  /** The reload is coming. */
  updating: ComputedRef<boolean>
  update(): Promise<UpdateResult>
  check(): Promise<void>
}

/** The update state of the app. Inactive where nothing was provided, as in component tests. */
export function usePwaUpdate(): UsePwaUpdate {
  const provided = inject(KEY, null)
  const state = (): Readonly<PwaUpdateState> => provided?.state.value ?? INACTIVE
  return {
    available: computed(() => state().available),
    busy: computed(() => state().busy),
    blocked: computed(() => state().blocked),
    updating: computed(() => state().updating),
    update: async () => provided?.updater.update() ?? 'none',
    check: async () => provided?.updater.check(),
  }
}

/** Keeps every window from updating while `working` is true. Ends with the component. */
export function useUpdateBlock(working: MaybeRefOrGetter<boolean>): void {
  const updater = inject(KEY, null)?.updater
  if (!updater) return
  let release: (() => void) | undefined
  const free = (): void => {
    release?.()
    release = undefined
  }
  // Sync: the block starts with the work, not on the next render.
  watch(
    () => toValue(working),
    (now) => {
      if (now) release ??= updater.hold()
      else free()
    },
    { immediate: true, flush: 'sync' },
  )
  onScopeDispose(free)
}
