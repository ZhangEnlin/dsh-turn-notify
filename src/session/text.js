/**
 * 把一轮的助手消息变成一行可读的通知正文。
 */
import { isRecord } from '../util/record.js'

/**
 * 拼接一条助手消息里的文本块。
 * @param message - `assistant/message` 记录的消息对象。
 * @returns 纯文本；没有文本块时为空串。
 */
export function assistantText(message) {
  const blocks = isRecord(message) && Array.isArray(message.content) ? message.content : []
  let text = ''
  for (const block of blocks) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') text += block.text
  }
  return text
}

/**
 * 把回答正文压成一行。
 *
 * 去掉代码块、图片、链接语法与标记符号，把空白折叠成单空格，再按码点截断，
 * 这样 emoji 不会被切一半。
 * @param text - 原始 Markdown 正文。
 * @param maxChars - 上限。
 * @returns 单行摘要。
 */
export function excerpt(text, maxChars) {
  const cleaned = String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]+/g, '')
    .replace(/^[ \t]*[>#-]+[ \t]*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(cleaned)
  if (chars.length <= maxChars) return cleaned
  return `${chars.slice(0, maxChars).join('').trimEnd()}…`
}
