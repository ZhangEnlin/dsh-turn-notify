/**
 * Windows 通道：WinRT `ToastGeneric` 通知，走系统自带的 Windows PowerShell 5.1。
 *
 * 两个容易踩的点都在这里解决：
 * - 文本经环境变量传入，并用 `CreateTextNode` 写入，标题里的 `&`／`<` 破坏不了 XML。
 * - Windows 10/11 会静默丢弃「AUMID 没有任何已安装应用认领」的 toast，而
 *   PowerShell 仍返回成功。所以每条 toast 之前先幂等注册 AUMID（写 HKCU，
 *   不需要管理员权限）。
 */
import process from 'node:process'
import { ICON_ON_DARK, ICON_ON_LIGHT } from './assets.js'
import { run } from './runner.js'

/**
 * Windows 通知通道的固定身份。
 *
 * 刻意与 `appId` 分开：这个 id 标识通道，`appId` 只是给人看的名字。
 */
const AUMID = 'Local.DeepSeekHarness.TurnNotify'

/**
 * 显示一条两行 toast 并带上鲸鱼图标的 PowerShell 脚本。
 *
 * 主题决定图标版本：`AppsUseLightTheme` 为 1 表示系统偏好浅色，
 * 要用黑色鲸鱼。
 */
const TOAST_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  '$regPath = "HKCU:\\Software\\Classes\\AppUserModelId\\$env:DSH_NOTIFY_AUMID"',
  'if (-not (Test-Path -LiteralPath $regPath)) { New-Item -Path $regPath -Force | Out-Null }',
  "Set-ItemProperty -LiteralPath $regPath -Name 'DisplayName' -Value $env:DSH_NOTIFY_APPID -Type String",
  "Set-ItemProperty -LiteralPath $regPath -Name 'IconUri' -Value $env:DSH_NOTIFY_ICON_REG -Type ExpandString",
  "Set-ItemProperty -LiteralPath $regPath -Name 'ShowInSettings' -Value 1 -Type DWord",
  '$light = 1',
  'try {',
  "  $personalize = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name AppsUseLightTheme -ErrorAction Stop",
  '  $light = [int]$personalize.AppsUseLightTheme',
  '} catch {',
  '  $light = 1',
  '}',
  "$iconPath = if ($light -eq 1) { $env:DSH_NOTIFY_ICON_LIGHT } else { $env:DSH_NOTIFY_ICON_DARK }",
  "$iconSrc = ''",
  "if ($iconPath -and (Test-Path -LiteralPath $iconPath)) { $iconSrc = ([System.Uri]$iconPath).AbsoluteUri }",
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  "if ($iconSrc -ne '') {",
  "  $xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text></text><text></text><image placement=\"appLogoOverride\" hint-crop=\"none\"/></binding></visual></toast>')",
  '} else {',
  "  $xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text></text><text></text></binding></visual></toast>')",
  '}',
  "$nodes = $xml.GetElementsByTagName('text')",
  '$nodes.Item(0).AppendChild($xml.CreateTextNode($env:DSH_NOTIFY_TITLE)) | Out-Null',
  '$nodes.Item(1).AppendChild($xml.CreateTextNode($env:DSH_NOTIFY_BODY)) | Out-Null',
  "if ($iconSrc -ne '') { $xml.GetElementsByTagName('image').Item(0).SetAttribute('src', $iconSrc) | Out-Null }",
  '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:DSH_NOTIFY_AUMID).Show($toast)',
].join('\n')

/**
 * 用 WinRT toast 发一条通知。
 * @param title - 已加 emoji 的标题。
 * @param body - 正文。
 * @param appId - 系统里显示的应用名。
 * @returns 通道结果。
 */
export async function notifyWindows(title, body, appId) {
  // PowerShell 的 -EncodedCommand 要 UTF-16LE + base64，脚本因此不经过命令行引号规则。
  const script = Buffer.from(TOAST_SCRIPT, 'utf16le').toString('base64')
  const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
  const powershell = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  const result = await run(
    powershell,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', script],
    {
      DSH_NOTIFY_TITLE: title,
      DSH_NOTIFY_BODY: body,
      DSH_NOTIFY_APPID: appId,
      DSH_NOTIFY_AUMID: AUMID,
      DSH_NOTIFY_ICON_REG: ICON_ON_DARK,
      DSH_NOTIFY_ICON_LIGHT: ICON_ON_LIGHT,
      DSH_NOTIFY_ICON_DARK: ICON_ON_DARK,
    },
  )
  if (result.ok) return { ok: true, platform: 'win32' }
  // PowerShell 7-only 的主机还是同一条脚本路径；把失败原因带回去。
  return { ok: false, platform: 'win32', detail: result.detail }
}
