/**
 * 通知类型与标题 emoji。
 *
 * 纯文字通道唯一能表达的视觉就是标题前的这个字符，所以它集中在这里，
 * 同时充当"哪些 kind 是合法的"这一事实来源：设置页的测试按钮只能请求
 * 这里出现过的类型。
 */

/**
 * 每个通知类型的标题 emoji。
 *
 * `kind` 是一轮的结束原因（`completed`、`error` 等），或 DSH 停下来等待的
 * 两种询问（`question`、`approval`）。未知类型不加 emoji，但仍然正常通知——
 * 这样 DSH 以后新增结束原因也不会静默丢通知。
 */
export const EMOJI = Object.freeze({
  completed: '✅',
  error: '❌',
  'max-tokens': '⚠️',
  blocked: '⛔',
  aborted: '🚫',
  interrupted: '⏸️',
  forked: '🔀',
  question: '❓',
  approval: '🔐',
})

/**
 * 标题前加类型 emoji。
 * @param title - 通知标题。
 * @param kind - 通知类型；未知类型原样返回。
 * @returns 加好 emoji 的标题。
 */
export function decorateTitle(title, kind) {
  const emoji = typeof kind === 'string' ? EMOJI[kind] : undefined
  return emoji === undefined ? title : `${emoji} ${title}`
}

/**
 * 是否是本插件认识的类型。
 * @param kind - 任意值。
 * @returns 是已定义类型时为 true。
 */
export function isNotificationKind(kind) {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(EMOJI, kind)
}
