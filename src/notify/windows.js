/**
 * Windows 通道：WinRT `ToastGeneric` 通知，走系统自带的 Windows PowerShell 5.1。
 *
 * toast 的脚本、参数编码与 AUMID 注册都在 {@link module:windows-toast} 里，
 * WSL2 桥接复用同一份实现；这里只负责本机路径（`%SystemRoot%` 下的
 * `powershell.exe`）与图标直连。
 */
import process from 'node:process'
import { ICON_ON_DARK, ICON_ON_LIGHT } from './assets.js'
import { AUMID, showToast, TEMP_ICON_DARK, TEMP_ICON_LIGHT } from './windows-toast.js'

/**
 * 用 WinRT toast 发一条通知。
 * @param title - 已加 emoji 的标题。
 * @param body - 正文。
 * @param appId - 系统里显示的应用名。
 * @param options.exec - 执行器，默认真实子进程；测试可替换。
 * @returns 通道结果。
 */
export async function notifyWindows(title, body, appId, options = {}) {
  const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
  const powershell = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  const result = await showToast({
    powershell,
    payload: {
      title,
      body,
      appId,
      aumid: AUMID,
      // 本机的图标就在 Windows 文件系统里，PowerShell 直接读得到。
      iconPathLight: ICON_ON_LIGHT,
      iconPathDark: ICON_ON_DARK,
      iconNameLight: TEMP_ICON_LIGHT,
      iconNameDark: TEMP_ICON_DARK,
    },
    exec: options.exec,
  })
  if (result.ok) return { ok: true, platform: 'win32', channel: 'windows-toast' }
  // `reason` 原样往上带：系统开关关闭时上层要换成专用提示，而不是泛化的发送失败。
  return {
    ok: false,
    platform: 'win32',
    channel: 'windows-toast',
    detail: result.detail,
    reason: result.reason,
  }
}
