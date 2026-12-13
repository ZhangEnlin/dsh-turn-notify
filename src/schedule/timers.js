/**
 * 定时器登记表。
 *
 * 这个插件所有延迟都要能被两件事撤销：后续事件（新一轮开始、已回答、已了结）
 * 和插件卸载。把登记与撤销收在一处，卸载时只需一次 {@link TimerRegistry.clearAll}，
 * 不会出现某个分支漏清而让回调在插件已经卸载后还发通知。
 */

/**
 * 创建一张定时器登记表。
 * @returns 登记表：arm 登记并返回句柄，cancel 撤销一个，clearAll 撤销全部。
 */
export function createTimerRegistry() {
  /** 所有在途定时器，供卸载时统一清理。 */
  const timers = new Set()

  /**
   * 登记一个延迟回调。
   *
   * 句柄本身也 `unref`：一个还没到点的通知不该拖住进程退出。
   * @param callback - 到点执行的回调。
   * @param delay - 毫秒。
   * @returns 定时器句柄，可直接交给 {@link cancel}。
   */
  function arm(callback, delay) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      callback()
    }, delay)
    timer.unref?.()
    timers.add(timer)
    return timer
  }

  /**
   * 撤销一个已登记的定时器。
   * @param timer - {@link arm} 返回的句柄；空值时不动。
   */
  function cancel(timer) {
    if (timer === undefined || timer === null) return
    clearTimeout(timer)
    timers.delete(timer)
  }

  /** 撤销全部在途定时器（插件卸载时调用）。 */
  function clearAll() {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }

  return { arm, cancel, clearAll }
}
