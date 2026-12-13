/**
 * macOS 通道：优先用可选且能带图标的 `terminal-notifier`，
 * 否则退回 `osascript` 的 `display notification`。
 */
import process from 'node:process'
import { ICON_ON_DARK, ICON_ON_LIGHT } from './assets.js'
import { findExecutable, run } from './runner.js'

/** 只在 macOS 上解析一次：可选的辅助工具不会在进程运行中途出现。 */
const TERMINAL_NOTIFIER = process.platform === 'darwin' ? findExecutable('terminal-notifier') : undefined

/**
 * 读系统外观，好让通知带上与背景对比正确的鲸鱼版本。
 *
 * 浅色模式下 `AppleInterfaceStyle` 这个键根本不存在，所以读不到就算浅色。
 * @returns 偏好深色时为 'dark'，否则 'light'。
 */
async function macAppearance() {
  const result = await run('defaults', ['read', '-g', 'AppleInterfaceStyle'], {}, { timeoutMs: 1500 })
  return result.ok ? 'dark' : 'light'
}

/**
 * 发一条 macOS 通知。
 * @param title - 已加 emoji 的标题。
 * @param body - 正文。
 * @returns 通道结果。
 */
export async function notifyMac(title, body) {
  if (TERMINAL_NOTIFIER !== undefined) {
    const icon = (await macAppearance()) === 'dark' ? ICON_ON_DARK : ICON_ON_LIGHT
    const result = await run(TERMINAL_NOTIFIER, ['-title', title, '-message', body, '-appIcon', icon], {})
    if (result.ok) return { ok: true, platform: 'darwin', channel: 'terminal-notifier' }
    // 继续往下：辅助工具可能存在却不可用（隔离属性、没有 UI）。
  }
  const result = await run(
    'osascript',
    [
      '-e', 'on run argv',
      '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
      '-e', 'end run',
      title,
      body,
    ],
    {},
  )
  return result.ok
    ? { ok: true, platform: 'darwin', channel: 'osascript' }
    : { ok: false, platform: 'darwin', detail: result.detail }
}
