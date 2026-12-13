/**
 * 通知门面：按宿主平台选通道，把各平台的差异收在一个返回值里。
 *
 * 约定：`ok: false` 只表示"这台机器上没有可用的原生通道"，不是抛异常；
 * 调用方据此写一条 Host 日志，而不是让会话链路失败。
 *
 * `DSH_TURN_NOTIFY_DRY=1` 会把通知打印出来而不真的弹出，离线测试与 CI 靠它
 * 验证"将要发送什么"。
 */
import process from 'node:process'
import { decorateTitle } from './emoji.js'
import { notifyLinux } from './linux.js'
import { notifyMac } from './macos.js'
import { notifyWindows } from './windows.js'

/**
 * 补齐空值。
 * @param value - 任意值。
 * @param fallback - 空值时的替代文本。
 * @returns 非空字符串。
 */
function clean(value, fallback = '') {
  const text = typeof value === 'string' ? value : ''
  return text || fallback
}

/**
 * 调用方是否要求"只记录不弹出"。
 * @returns 设置了非空且非 `0` 的 `DSH_TURN_NOTIFY_DRY` 时为 true。
 */
function dryRun() {
  const raw = process.env.DSH_TURN_NOTIFY_DRY
  return raw !== undefined && raw.trim() !== '' && raw.trim() !== '0'
}

/**
 * 在宿主平台上弹一条桌面通知（或按需只记录）。
 * @param options.title - 通知标题。
 * @param options.body - 通知正文。
 * @param options.appId - 系统归属的应用名。
 * @param options.kind - 通知类型，决定标题 emoji。
 * @returns 投递结果；`ok: false` 表示这台机器没有可用的通道。
 */
export async function notify({ title, body, appId, kind }) {
  const safeTitle = decorateTitle(clean(title, 'DeepSeek Harness'), kind)
  const safeBody = clean(body)
  // 应用名会进 Windows 注册表值与命令行，去掉引号类字符更稳。
  const safeAppId = clean(appId, 'DeepSeek Harness').replace(/["'<>&]/g, ' ').trim() || 'DeepSeek Harness'

  if (dryRun()) {
    console.log(`[turn-notify] dry run: ${safeTitle} | ${safeBody}`)
    return { ok: true, platform: 'dry-run' }
  }

  try {
    switch (process.platform) {
      case 'win32':
        return await notifyWindows(safeTitle, safeBody, safeAppId)
      case 'darwin':
        return await notifyMac(safeTitle, safeBody)
      case 'linux':
        return await notifyLinux(safeTitle, safeBody, safeAppId)
      default:
        return { ok: false, platform: process.platform, detail: 'no native notification channel' }
    }
  } catch (error) {
    return { ok: false, platform: process.platform, detail: error?.message ?? String(error) }
  }
}
