const LOCK = 'pwa-update-flow:busy'

export interface Busy {
  /** Pieces of work in progress in this window. */
  count(): number
  hold(): () => void
  /** The right to update, or `null` while another window works. Work elsewhere waits until it is released. */
  acquire(): Promise<(() => void) | null>
  /** Whether another window works right now. */
  elsewhere(): Promise<boolean>
}

/**
 * Work in progress across the windows of an origin. A working window keeps a shared Web Lock and
 * an update needs it exclusive, so the browser itself frees a window that closes or crashes.
 */
export function createBusy(locks: LockManager | undefined, onChange: () => void): Busy {
  let count = 0
  let granted = 0
  let freeLock = (): void => {}
  /** Settles once the browser has taken back every lock this window let go. */
  let freed: Promise<unknown> = Promise.resolve()

  function takeLock(): void {
    const done = new Promise<void>((resolve) => { freeLock = resolve })
    const request = locks
      ?.request(LOCK, { mode: 'shared' }, async () => {
        granted++
        await done
        granted--
      })
      // Locks can be denied, as in a sandboxed frame; then only this window counts.
      .catch(() => {})
    freed = Promise.all([freed, request])
  }

  return {
    count: () => count,
    hold() {
      if (++count === 1) takeLock()
      onChange()
      let held = true
      return () => {
        if (!held) return
        held = false
        if (--count === 0) freeLock()
        onChange()
      }
    },
    async acquire() {
      const nothingToRelease = (): void => {}
      if (!locks) return nothingToRelease
      if (count > 0) return null
      await freed
      return new Promise((resolve) => {
        locks
          .request(LOCK, { mode: 'exclusive', ifAvailable: true }, (lock) => {
            if (!lock) return resolve(null)
            return new Promise<void>((release) => resolve(release))
          })
          .catch(() => resolve(nothingToRelease))
      })
    },
    async elsewhere() {
      try {
        const { held = [] } = (await locks?.query()) ?? {}
        return held.filter((lock) => lock.name === LOCK && lock.mode === 'shared').length > granted
      } catch {
        return false
      }
    },
  }
}
