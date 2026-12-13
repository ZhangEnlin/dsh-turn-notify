/**
 * DSH `turn-notify` bundle —— 一个通知通道，两种时机。
 *
 * 在 DSH (a) 结束一轮回答时、(b) 停下来等人时（`ask_user_question` 提问或
 * 授权请求）弹一条当前操作系统原生的通知。
 *
 * 这里的 `apply` 只做组装：订阅已提交的会话日志，把事件交给按类型分派的处理器，
 * 由调度器决定何时发送，由 {@link notify} 决定怎么发。具体职责分别在：
 * - `src/config/`   配置默认值、schema 与读取
 * - `src/copy/`     Host 端文案
 * - `src/session/`  事件数据的解析与标题拼装
 * - `src/schedule/` 延迟、撤销与定时器
 * - `src/notify/`   平台通道
 * - `src/rpc/`      设置页测试通道
 *
 * 不写任何模型可见内容，也不落盘：状态全部从已提交事件推导。
 */
import process from 'node:process'
import { readCount, readFlag, readReasons, readText } from './src/config/values.js'
import { notify } from './src/notify/index.js'
import { registerTestChannel } from './src/rpc/test-channel.js'
import { createPromptScheduler } from './src/schedule/prompts.js'
import { createTimerRegistry } from './src/schedule/timers.js'
import { createTurnScheduler } from './src/schedule/turns.js'
import { sessionHeading, sessionTitleOf } from './src/session/labels.js'
import { isAskUserQuestionCall, isPendingResult, questionBody, approvalBody, resultCallId } from './src/session/prompts.js'
import { assistantText, excerpt } from './src/session/text.js'
import { isRecord } from './src/util/record.js'

export const name = 'turn-notify'

// Loader 在插件激活前就读取这个导出做配置校验；没有可用的 schemastery 时为 undefined。
export { Config } from './src/config/schema.js'

/**
 * 注册会话监听、两个调度器与设置页测试通道。
 * @param ctx - Host 插件上下文。
 * @param config - 已解析的 volatile Config；每个字段都是活引用。
 */
export function apply(ctx, config) {
  /** 每个会话最新一条助手正文，`turn/end` 时取用。 */
  const lastAnswer = new WeakMap()
  /** 每个会话观察到的人工提问次数；自动标题只为第一次人工提问生成。 */
  const promptCounts = new WeakMap()
  /** 所有在途定时器，卸载时一次清空。 */
  const timers = createTimerRegistry()

  /**
   * 该会话是否不该打扰。
   * @param session - 会话。
   * @returns 跳过子 agent 且该会话是子 agent 时为 true。
   */
  const muted = (session) => readFlag(config, 'skipSubagents')
    && Boolean(session && session.header && session.header.origin === 'subagent')

  /**
   * 在发送那一刻拼出标题，因此标题服务与工作区注册表的最新值都会被用上。
   * @param session - 会话。
   * @returns 通知标题。
   */
  const heading = (session) => sessionHeading(ctx, session, {
    showWorkspace: readFlag(config, 'showWorkspace'),
    fallbackPrefix: readText(config, 'titlePrefix'),
  })

  /**
   * 发送一条通知，并把失败收敛成日志。
   *
   * 通知是尽力而为的旁路：平台没有通道、命令超时或进程异常都只记一条警告，
   * 绝不让它变成会话链路上的错误。
   * @param session - 通知所属会话。
   * @param body - 正文。
   * @param kind - 通知类型，决定标题 emoji。
   * @returns 通道结果。
   */
  const send = async (session, body, kind) => {
    try {
      const result = await notify({ title: heading(session), body, appId: readText(config, 'appId'), kind })
      if (!result.ok) {
        console.warn(`[turn-notify] native notification unavailable on ${result.platform}: ${result.detail ?? 'unknown reason'}`)
        // 通道给的可读提示单独一行：说明原因、可行的修法，以及 DSH 不受影响。
        if (typeof result.hint === 'string' && result.hint !== '') {
          console.warn(`[turn-notify] ${result.hint}`)
        }
      }
      return result
    } catch (error) {
      console.warn(`[turn-notify] notification failed: ${error?.message ?? String(error)}`)
      return { ok: false, platform: process.platform, detail: 'send failed' }
    }
  }

  /**
   * 发送某一轮的回答通知。
   * @param session - 结束的会话。
   * @param kind - 结束原因。
   */
  const deliverAnswer = async (session, kind) => {
    const text = lastAnswer.get(session) ?? ''
    lastAnswer.delete(session)
    const body = excerpt(text, readCount(config, 'maxBodyChars')) || readText(config, 'fallbackBody')
    await send(session, body, kind)
  }

  const turns = createTurnScheduler({
    config,
    timers,
    deliver: deliverAnswer,
    titleFallbackOf: (session) => sessionTitleOf(ctx, session).fallback,
    promptCountOf: (session) => promptCounts.get(session),
  })

  const prompts = createPromptScheduler({
    config,
    timers,
    deliver: (session, body, kind) => send(session, body, kind),
  })

  /**
   * 安排一条询问通知，先过三道开关。
   * @param session - 会话。
   * @param key - 询问身份，撤销时用同一个键。
   * @param body - 正文；为空表示没有可读内容。
   * @param switchKey - 控制这类询问的布尔字段。
   * @param kind - 通知类型。
   */
  const schedulePrompt = (session, key, body, switchKey, kind) => {
    if (!readFlag(config, 'enabled') || !readFlag(config, switchKey) || muted(session)) return
    prompts.schedule({ session, key, body, kind })
  }

  /** 按事件类型分派的处理器表；未列出的事件与本插件无关，直接忽略。 */
  const handlers = {
    'turn/start': (session) => {
      // 新一轮开始：上一轮还没发的回答通知作废，缓存的正文也过期。
      turns.cancel(session)
      lastAnswer.delete(session)
    },

    'assistant/message': (session, data) => {
      const text = assistantText(isRecord(data) ? data.message : undefined)
      if (text) lastAnswer.set(session, text)
    },

    // 标题落定时，仍在等待的回答通知立刻重排，带上真正生成的标题。
    'session/title': (session) => {
      turns.pump(session)
    },

    'tool/call': (session, data) => {
      if (!isAskUserQuestionCall(data)) return
      schedulePrompt(
        session,
        `question:${data.callId}`,
        questionBody(data.arguments, readCount(config, 'maxBodyChars')),
        'notifyOnQuestion',
        'question',
      )
    },

    'tool/result': (session, data) => {
      const callId = resultCallId(data)
      if (callId === undefined || callId === null) return
      // 限时提问只到点、问题仍可作答的结果不算结束。
      if (!isPendingResult(isRecord(data) ? data.message : undefined)) prompts.cancel(session, `question:${callId}`)
    },

    'user/message': (session, data) => {
      const source = isRecord(data) ? data.source : undefined
      if (!isRecord(source)) return
      if (source.kind === 'user') {
        promptCounts.set(session, (promptCounts.get(session) ?? 0) + 1)
        return
      }
      // 补答一条仍在等待的限时提问。
      if (source.kind === 'user-question-reply' && source.callId) prompts.cancel(session, `question:${source.callId}`)
    },

    'approval/asked': (session, data) => {
      if (!isRecord(data) || data.id === undefined || data.id === null) return
      schedulePrompt(
        session,
        `approval:${data.id}`,
        approvalBody(data, readCount(config, 'maxBodyChars')),
        'notifyOnApproval',
        'approval',
      )
    },

    'approval/decided': (session, data) => {
      if (isRecord(data) && data.id !== undefined && data.id !== null) prompts.cancel(session, `approval:${data.id}`)
    },

    'turn/end': (session, data) => {
      if (!readFlag(config, 'enabled')) return
      if (muted(session)) return
      const kind = isRecord(data) && isRecord(data.reason) ? data.reason.kind : undefined
      if (typeof kind !== 'string' || !readReasons(config).includes(kind)) return
      // 只产出代码块或工具调用、没有可见正文的一轮不弹。
      if (!lastAnswer.get(session)) return
      turns.schedule(session, kind)
    },
  }

  /**
   * 把一个已提交事件交给对应处理器。
   * @param session - 事件所属会话。
   * @param event - 已提交的会话事件。
   */
  const onEvent = (session, event) => {
    const type = isRecord(event) ? event.type : undefined
    const handler = typeof type === 'string' ? handlers[type] : undefined
    if (handler === undefined) return
    handler(session, isRecord(event) ? event.data : undefined)
  }

  ctx.effect(() => {
    const dispose = ctx.on('session/event', (session, event) => {
      // 观察者绝不把异常抛回日志推送路径。
      try {
        onEvent(session, event)
      } catch (error) {
        console.warn(`[turn-notify] listener error: ${error?.message ?? String(error)}`)
      }
    })
    return () => {
      dispose()
      timers.clearAll()
    }
  }, 'turn-notify: session events')

  registerTestChannel(ctx, { config, notify })
}
