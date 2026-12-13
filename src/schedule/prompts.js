/**
 * 「DSH 停下来等你」通知的调度。
 *
 * 询问一旦被提交就排一条延迟通知；在延迟内你已经作答（`tool/result`、
 * 补答的 `user/message`）或该请求已经了结（`approval/decided`），
 * 这一条就撤销——手快、或部署里根本没有作答端时都不会空响。
 *
 * 是否该通知（总开关、该类型开关、子 agent）由调用方判定，这里只负责延迟与撤销，
 * 因此本模块不需要知道任何配置字段名。
 */
import { readCount } from '../config/values.js'

/**
 * 创建询问通知调度器。
 * @param options.config - Config 实例。
 * @param options.timers - 定时器登记表。
 * @param options.deliver - `(session, body, kind) => Promise<void>`。
 * @returns 调度器：schedule 安排一条，cancel 撤销一条。
 */
export function createPromptScheduler(options) {
  const { config, timers, deliver } = options

  /** 每个会话正在等待的询问，键是询问身份（`question:<callId>`、`approval:<id>`）。 */
  const waits = new WeakMap()

  /**
   * 撤销一个询问的等待。
   * @param session - 会话。
   * @param key - 询问身份。
   */
  function cancel(session, key) {
    const timersOfSession = waits.get(session)
    const timer = timersOfSession === undefined ? undefined : timersOfSession.get(key)
    if (timer === undefined) return
    timers.cancel(timer)
    timersOfSession.delete(key)
    if (timersOfSession.size === 0) waits.delete(session)
  }

  /**
   * 安排一条询问通知。
   * @param request.session - 会话。
   * @param request.key - 询问身份，撤销时用同一个键。
   * @param request.body - 通知正文；为空表示没有可读内容，不排。
   * @param request.kind - 通知类型。
   */
  function schedule({ session, key, body, kind }) {
    if (!body) return
    cancel(session, key)
    const timer = timers.arm(() => {
      const timersOfSession = waits.get(session)
      if (timersOfSession !== undefined) {
        timersOfSession.delete(key)
        if (timersOfSession.size === 0) waits.delete(session)
      }
      void deliver(session, body, kind)
    }, readCount(config, 'delayMs'))
    const timersOfSession = waits.get(session) ?? new Map()
    timersOfSession.set(key, timer)
    waits.set(session, timersOfSession)
  }

  return { schedule, cancel }
}
