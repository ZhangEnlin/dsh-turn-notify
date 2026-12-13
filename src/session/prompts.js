/**
 * 把已提交的询问事件翻译成通知正文，并判断一个询问是否仍然悬着。
 *
 * 两类来源：
 * - `ask_user_question` 的 `tool/call`：模型给的原始 arguments（与问题卡片同一份 JSON）。
 * - `approval/asked`：工具名加原因。
 */
import { COPY, DETAIL_SEPARATOR } from '../copy/host.js'
import { isRecord, textField } from '../util/record.js'
import { excerpt } from './text.js'

/** 需要人工回答的工具名。 */
export const ASK_USER_QUESTION_TOOL = 'ask_user_question'

/**
 * 这个 `tool/call` 是否是一次等待人工回答的提问。
 * @param data - `tool/call` 事件的 data。
 * @returns 是提问且带 callId 时为 true。
 */
export function isAskUserQuestionCall(data) {
  if (!isRecord(data) || data.name !== ASK_USER_QUESTION_TOOL) return false
  return data.callId !== undefined && data.callId !== null
}

/**
 * 把一次提问的原始参数转成提示正文。
 *
 * 每题一行，有选项就把标签附在括号里。参数读不出来就没有正文：没有卡片
 * 可提示，也就不该弹通知。
 * @param argumentsText - `tool/call` 上记录的原始参数字符串。
 * @param maxChars - 摘要上限。
 * @returns 通知正文；没有可读内容时为空串。
 */
export function questionBody(argumentsText, maxChars) {
  let parsed
  try {
    parsed = JSON.parse(argumentsText)
  } catch {
    return ''
  }
  const questions = isRecord(parsed) && Array.isArray(parsed.questions) ? parsed.questions : []
  const parts = []
  for (const question of questions) {
    if (!isRecord(question) || typeof question.question !== 'string') continue
    const asked = question.question.trim()
    if (!asked) continue
    const labels = Array.isArray(question.options)
      ? question.options
        .map((option) => textField(option, 'label'))
        .filter((label) => label !== '')
      : []
    parts.push(labels.length === 0 ? asked : `${asked}${COPY.options(labels)}`)
  }
  if (parts.length === 0) return ''
  const prose = excerpt(parts.join(COPY.separator), maxChars)
  return prose ? `${COPY.question}${COPY.colon}${prose}` : ''
}

/**
 * 把一次授权请求转成提示正文。
 * @param data - `approval/asked` 的 data：工具名加可选原因。
 * @param maxChars - 原因部分的摘要上限。
 * @returns 通知正文。
 */
export function approvalBody(data, maxChars) {
  const tool = textField(data, 'toolName')
  const reason = isRecord(data) && typeof data.reason === 'string' ? excerpt(data.reason, maxChars) : ''
  const detail = [tool, reason].filter((part) => part !== '').join(DETAIL_SEPARATOR)
  return detail ? `${COPY.approval}${COPY.colon}${detail}` : COPY.approval
}

/**
 * 一条 `tool/result` 是否是限时提问的「仍然待答」回执。
 *
 * 这个结果结束的是前台等待，不是问题本身：用户之后仍然可以补答，
 * 所以它不能取消那条提示。
 * @param message - `tool/result` 的消息体。
 * @returns 回执声明问题仍可作答时为 true。
 */
export function isPendingResult(message) {
  const blocks = isRecord(message) && Array.isArray(message.content) ? message.content : []
  const text = blocks.find((block) => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
  if (text === undefined) return false
  try {
    const parsed = JSON.parse(text.text)
    return isRecord(parsed) && parsed.pending === true
  } catch {
    // 非 JSON 的结果文本是失败信息，不会是待答回执。
    return false
  }
}

/**
 * 取一条 `tool/result` 对应的 callId。
 * @param data - `tool/result` 的 data。
 * @returns callId；缺失时为 undefined。
 */
export function resultCallId(data) {
  const message = isRecord(data) ? data.message : undefined
  return isRecord(message) ? message.toolCallId : undefined
}
