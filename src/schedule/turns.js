/**
 * 回答结束通知的调度。
 *
 * 一条通知要等两个期限里更晚的那个：
 * - 配置的延迟（让紧随其后的新一轮能撤销它）；
 * - 首轮的标题宽限——`turn/end` 时会话标题往往还是「首条提问前几个字」的
 *   兜底值，真正生成的标题要等标题模型返回。
 *
 * 标题事件会让等待中的通知立刻重排，于是它带的是真正生成的那个标题；
 * 宽限用尽就用当时的标题照发，所以标题服务出问题最多只多花一个宽限周期。
 */
import { readCount } from '../config/values.js'

/**
 * 创建回答通知调度器。
 * @param options.config - Config 实例。
 * @param options.timers - 定时器登记表。
 * @param options.deliver - 真正发送通知 `(session, kind) => Promise<void>`。
 * @param options.titleFallbackOf - `(session) => boolean`，标题是否仍是兜底值。
 * @param options.promptCountOf - `(session) => number`，该会话观察到的人工提问次数。
 * @returns 调度器：schedule 安排一条，pump 重排一条，cancel 撤销一条。
 */
export function createTurnScheduler(options) {
  const { config, timers, deliver, titleFallbackOf, promptCountOf } = options

  /** 每个会话在途的回答通知及其正在等待的期限。 */
  const pending = new WeakMap()

  /**
   * 撤销该会话在途的回答通知。
   * @param session - 会话。
   */
  function cancel(session) {
    const state = pending.get(session)
    if (state === undefined) return
    pending.delete(session)
    timers.cancel(state.timer)
  }

  /**
   * 按两个期限重排一次；都不必再等时立即发送。
   * @param session - 会话。
   */
  function pump(session) {
    const state = pending.get(session)
    if (state === undefined) return
    timers.cancel(state.timer)
    state.timer = undefined

    const now = Date.now()
    const delayLeft = Math.max(0, state.fireAt - now)
    const titleLeft = state.holdUntil > now && titleFallbackOf(session)
      ? state.holdUntil - now
      : 0
    const wait = Math.max(delayLeft, titleLeft)
    if (wait === 0) {
      pending.delete(session)
      // 发送是异步的，调度器不等它；失败由 deliver 自己记日志。
      void deliver(session, state.kind)
      return
    }
    state.timer = timers.arm(() => {
      if (state.timer !== undefined) state.timer = undefined
      pump(session)
    }, wait)
  }

  /**
   * 为刚结束的一轮安排一条回答通知。
   * @param session - 会话。
   * @param kind - 结束原因，决定最终通知的 emoji。
   */
  function schedule(session, kind) {
    cancel(session)
    const now = Date.now()
    const delay = readCount(config, 'delayMs')
    const grace = readCount(config, 'titleGraceMs')
    // 只有「首轮 + 标题仍是兜底值 + 不是种子会话」才值得等标题；
    // 分叉出来的会话继承父会话标题，自己不再生成。
    const held = grace > 0
      && promptCountOf(session) === 1
      && !(session.header && session.header.isSeeded)
      && titleFallbackOf(session)
    pending.set(session, {
      timer: undefined,
      fireAt: now + delay,
      holdUntil: held ? now + delay + grace : 0,
      kind,
    })
    pump(session)
  }

  return { schedule, pump, cancel }
}
