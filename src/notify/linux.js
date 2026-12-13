/**
 * Linux 通道：libnotify 的 `notify-send`，用鲸鱼图标替换默认图标。
 */
import process from 'node:process'
import { ICON_ON_DARK, ICON_ON_LIGHT } from './assets.js'
import { run } from './runner.js'

/**
 * 读桌面配色，让图标与气泡背景匹配。
 * @returns 偏好深色时为 'dark'，否则 'light'。
 */
async function linuxAppearance() {
  // GNOME 用 `color-scheme` 表达偏好（'prefer-dark' / 'prefer-light' / 'default'）；
  // 没有 gsettings 的桌面直接落到下面的环境变量判断。
  const result = await run(
    'gsettings',
    ['get', 'org.gnome.desktop.interface', 'color-scheme'],
    {},
    { timeoutMs: 1500, capture: true },
  )
  if (result.ok && /prefer-dark|dark/i.test(result.stdout)) return 'dark'
  return /dark/i.test(process.env.GTK_THEME ?? '') ? 'dark' : 'light'
}

/**
 * 发一条 Linux 桌面通知。
 * @param title - 已加 emoji 的标题。
 * @param body - 正文。
 * @param appId - 通知归属的应用名。
 * @returns 通道结果。
 */
export async function notifyLinux(title, body, appId) {
  const icon = (await linuxAppearance()) === 'dark' ? ICON_ON_DARK : ICON_ON_LIGHT
  const result = await run(
    'notify-send',
    ['--app-name', appId, '--urgency', 'normal', '--icon', icon, title, body],
    {},
  )
  return result.ok
    ? { ok: true, platform: 'linux' }
    : { ok: false, platform: 'linux', detail: result.detail ?? 'notify-send unavailable' }
}
