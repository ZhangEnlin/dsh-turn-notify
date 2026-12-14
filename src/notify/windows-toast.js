/**
 * Windows toast 的共享实现：本机 Windows 与 WSL2 桥接都走这一份。
 *
 * 两条路径的差别只有两处，所以都收进 payload：
 * - 可执行文件不同：本机用 `%SystemRoot%` 下的 PowerShell，WSL2 用从挂载点
 *   找到的 `powershell.exe`。
 * - 图标来源不同：本机是 Windows 路径，WSL2 是 `\\wsl.localhost\…` 的 UNC 路径，
 *   需要先复制到 Windows 临时目录，toast 的 `src` 才认得了。
 *
 * 参数为什么不用环境变量：Windows 原生进程能继承 Node 的环境，但 WSL 的
 * interop **不会**把 Linux 环境变量传给 Windows 进程（实测连 ASCII 变量都读不到），
 * 所以标题、正文与图标一起装进 `-EncodedCommand` 里的 base64(UTF-8 JSON)。
 * 编码链路只在 Node 侧完成，PowerShell 只负责解码，中文与 emoji 不会经过
 * 控制台代码页。
 *
 * 另一个容易踩的点保留在这里：Win10/11 会静默丢弃「AUMID 没有任何已安装应用
 * 认领」的 toast，而 PowerShell 仍返回成功。所以每条 toast 之前先幂等注册
 * AUMID（写 HKCU，不需要管理员权限）。
 */
import { run } from './runner.js'

/**
 * Windows 通知通道的固定身份。
 *
 * 刻意与 `appId` 分开：这个 id 标识通道，`appId` 只是给人看的名字。
 */
export const AUMID = 'Local.DeepSeekHarness.TurnNotify'

/** 首次发送要加载 WinRT 类型，给足时间；超时只影响这一条通知。 */
const TOAST_TIMEOUT_MS = 12000

/** Windows 临时目录里缓存图标的文件名：固定名字让第二次发送不再复制。 */
export const TEMP_ICON_LIGHT = 'dsh-turn-notify-light.png'
export const TEMP_ICON_DARK = 'dsh-turn-notify-dark.png'

/**
 * 生成一段 PowerShell 脚本：解码 payload、准备图标、注册 AUMID、弹出 toast。
 * @param payload - 通知参数；`iconPath*` 是 Windows 可直接读取的路径，
 * `iconSrc*` / `iconSrc*Alt` 是需要复制到临时目录的源路径（WSL 的 UNC，
 * 主选与 `\\wsl$` 方言各一份），两者只用一个。
 * @returns 可直接交给 `-EncodedCommand` 的脚本文本。
 */
export function toastScript(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
  return [
    "$ErrorActionPreference = 'Stop'",
    // 失败原因走 stderr 返回给 Node；进度流在非交互模式下没有意义。
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    `$payload = '${encoded}'`,
    '$o = ([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($payload))) | ConvertFrom-Json',
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    "$regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'",
    '$light = 1',
    'try {',
    "  $personalize = Get-ItemProperty -Path $regPath -Name AppsUseLightTheme -ErrorAction Stop",
    '  $light = [int]$personalize.AppsUseLightTheme',
    '} catch {',
    '  $light = 1',
    '}',
    // 直连路径与 UNC 源二选一；复制失败只丢图标，不影响通知本身。
    "$iconPath = ''",
    'try {',
    '  $direct = if ($light -eq 1) { $o.iconPathLight } else { $o.iconPathDark }',
    '  $src = if ($light -eq 1) { $o.iconSrcLight } else { $o.iconSrcDark }',
    '  $srcAlt = if ($light -eq 1) { $o.iconSrcLightAlt } else { $o.iconSrcDarkAlt }',
    '  $name = if ($light -eq 1) { $o.iconNameLight } else { $o.iconNameDark }',
    '  if ($direct -and (Test-Path -LiteralPath $direct)) {',
    '    $iconPath = $direct',
    '  } elseif (($src -or $srcAlt) -and $name) {',
    '    $temp = $env:TEMP',
    '    if (-not $temp) { $temp = [System.IO.Path]::GetTempPath() }',
    '    if ($temp) {',
    '      $dst = Join-Path $temp $name',
    '      if (-not (Test-Path -LiteralPath $dst)) {',
    '        foreach ($candidate in @($src, $srcAlt)) {',
    '          if (-not $candidate) { continue }',
    '          if (Test-Path -LiteralPath $dst) { break }',
    '          try { Copy-Item -LiteralPath $candidate -Destination $dst -Force } catch { }',
    '        }',
    '      }',
    '      if (Test-Path -LiteralPath $dst) { $iconPath = $dst }',
    '    }',
    '  }',
    '} catch {',
    "  $iconPath = ''",
    '}',
    '$aumidPath = "HKCU:\\Software\\Classes\\AppUserModelId\\$($o.aumid)"',
    'if (-not (Test-Path -LiteralPath $aumidPath)) { New-Item -Path $aumidPath -Force | Out-Null }',
    "Set-ItemProperty -LiteralPath $aumidPath -Name 'DisplayName' -Value $o.appId -Type String",
    "if ($iconPath) { Set-ItemProperty -LiteralPath $aumidPath -Name 'IconUri' -Value $iconPath -Type ExpandString }",
    "Set-ItemProperty -LiteralPath $aumidPath -Name 'ShowInSettings' -Value 1 -Type DWord",
    // Win10/11 在「该应用的通知开关」关闭时会静默丢弃 toast，Show() 也不报错；
    // 发送前先读开关，命中就用退出码 2 + stdout 标记告诉 Node，避免把假成功当真。
    "$settingsRoot = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings'",
    '$globalEnabled = $null',
    'try {',
    "  $globalEnabled = (Get-ItemProperty -LiteralPath $settingsRoot -Name 'NOC_GLOBAL_SETTING_TOASTS_ENABLED' -ErrorAction Stop).NOC_GLOBAL_SETTING_TOASTS_ENABLED",
    '} catch { }',
    '$appEnabled = $null',
    'try {',
    '  $appKey = Join-Path $settingsRoot $o.aumid',
    "  $appEnabled = (Get-ItemProperty -LiteralPath $appKey -Name 'Enabled' -ErrorAction Stop).Enabled",
    '} catch { }',
    'if ($globalEnabled -eq 0) {',
    "  Write-Output 'TURN_NOTIFY_DISABLED:global'",
    '  exit 2',
    '}',
    'if ($appEnabled -eq 0) {',
    "  Write-Output 'TURN_NOTIFY_DISABLED:app'",
    '  exit 2',
    '}',
    "$iconSrc = ''",
    'if ($iconPath) { $iconSrc = ([System.Uri]$iconPath).AbsoluteUri }',
    '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    "if ($iconSrc -ne '') {",
    '  $xml.LoadXml(\'<toast><visual><binding template="ToastGeneric"><text></text><text></text><image placement="appLogoOverride" hint-crop="none"/></binding></visual></toast>\')',
    '} else {',
    '  $xml.LoadXml(\'<toast><visual><binding template="ToastGeneric"><text></text><text></text></binding></visual></toast>\')',
    '}',
    "$nodes = $xml.GetElementsByTagName('text')",
    '$nodes.Item(0).AppendChild($xml.CreateTextNode([string]$o.title)) | Out-Null',
    '$nodes.Item(1).AppendChild($xml.CreateTextNode([string]$o.body)) | Out-Null',
    "if ($iconSrc -ne '') { $xml.GetElementsByTagName('image').Item(0).SetAttribute('src', $iconSrc) | Out-Null }",
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    // Show() 对「被系统策略丢弃」同样不抛错：发送后短暂等待，按 AppId 找 3150
    // 失败事件并把 PolicyReason 带回 Node。日志读不到时保持成功语义（旧行为）。
    '$shownAt = Get-Date',
    '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($o.aumid).Show($toast)',
    'Start-Sleep -Milliseconds 350',
    '$denied = $null',
    'try {',
    "  $events = Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-PushNotification-Platform/Operational'; StartTime = $shownAt.AddSeconds(-1) } -MaxEvents 40 -ErrorAction SilentlyContinue",
    '  $mine = @($events | Where-Object { $_.Id -eq 3150 -and $_.Message -like "*$($o.aumid)*" } | Sort-Object TimeCreated -Descending)',
    '  if ($mine.Count -gt 0) {',
    "    $denied = 'unknown'",
    "    if ($mine[0].Message -match 'PolicyReason \\[([^\\]]+)\\]') { $denied = $Matches[1] }",
    '  }',
    '} catch { }',
    'if ($denied) {',
    '  Write-Output "TURN_NOTIFY_DISABLED:$denied"',
    '  exit 2',
    '}',
    "Write-Output 'OK'",
  ].join('\n')
}

/**
 * 从 PowerShell 的失败输出里取出可读文字。
 *
 * `-EncodedCommand` 下 PowerShell 把错误序列化成 CLIXML（stderr 以 `#< CLIXML`
 * 开头），直接展示给用户只是一坨 XML；这里只留 Error 记录，并还原换行转义。
 * 新版 PowerShell（尤其 7）还会把 ANSI 颜色码写进错误文本，也一并去掉。
 * 没有 CLIXML 结构时退回原文，仍然截断到一个提示行放得下的长度。
 * @param text - stderr 原文。
 * @returns 可读错误，取不到时为 undefined。
 */
export function cleanPowerShellError(text) {
  if (typeof text !== 'string' || text.trim() === '') return undefined
  const records = [...text.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((match) => match[1])
  const raw = records.length > 0 ? records.join(' ') : text
  const decoded = raw
    .replace(/_x000D__x000A_/g, ' ')
    // CLIXML 把 ESC 写成 `_x001B_`，还原后再按 ANSI 序列去掉颜色。
    .replace(/_x001B_/g, '\u001B')
    .replace(/\u001B\[[0-9;]*m/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
  if (decoded === '') return undefined
  // WinRT 类型缺失是 PowerShell 7 最常见的失败：把整段带行号和波浪线的
  // 多行报错压成一句，设置页才有地方显示。
  const missingType = decoded.match(/Unable to find type \[([^\]]+)\]/)
  if (missingType !== null) return `Unable to find type [${missingType[1]}]`
  return decoded.slice(0, 400)
}

/**
 * 从 toast 脚本的 stdout 里解析「系统拒绝通知」标记。
 *
 * 脚本在通知开关关闭（`app` / `global`）或事件日志里出现 3150 时，会输出
 * `TURN_NOTIFY_DISABLED:<作用域或 PolicyReason>` 并以退出码 2 结束。退出码
 * 本身只说明「没成功」，这个标记才能把「链路正常但系统关了开关」单独识别出来。
 * @param text - 子进程 stdout。
 * @returns 作用域（`app` / `global`）或 PolicyReason；未命中时为 undefined。
 */
export function parseToastFailure(text) {
  if (typeof text !== 'string') return undefined
  const match = text.match(/TURN_NOTIFY_DISABLED:([^\r\n]+)/)
  if (match === null) return undefined
  const scope = match[1].trim()
  return scope === '' ? undefined : scope
}

/**
 * 把系统拒绝的作用域翻成一句技术原因，放进通道结果的 `detail`。
 * @param scope - {@link parseToastFailure} 的返回值。
 * @param aumid - 通知通道身份，写进说明便于在注册表里定位。
 * @returns 一句可读的英文技术细节。
 */
export function disabledDetail(scope, aumid) {
  if (scope === 'app') {
    return `Windows notifications are turned off for ${aumid} (HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\${aumid}\\Enabled=0)`
  }
  if (scope === 'global') {
    return 'Windows notifications are turned off for the whole system (NOC_GLOBAL_SETTING_TOASTS_ENABLED=0)'
  }
  return `Windows rejected the toast (PolicyReason=${scope})`
}

/**
 * 执行一次 toast。
 * @param options.powershell - PowerShell 可执行文件路径。
 * @param options.payload - 已组好的通知参数。
 * @param options.timeoutMs - 覆盖默认上限。
 * @param options.exec - 执行器，默认 {@link run}；测试用它替换真实进程。
 * @returns 成功标志；失败时带回可读原因、错误码，以及 `toastDisabled` 专用原因。
 */
export async function showToast({ powershell, payload, timeoutMs = TOAST_TIMEOUT_MS, exec = run }) {
  const encoded = Buffer.from(toastScript(payload), 'utf16le').toString('base64')
  const result = await exec(
    powershell,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {},
    // 需要 stdout：脚本用 `TURN_NOTIFY_DISABLED:` 标记区分「系统关了开关」。
    { timeoutMs, capture: true, captureStderr: true },
  )
  if (result.ok) return { ok: true }
  const denied = parseToastFailure(result.stdout)
  if (denied !== undefined) {
    return {
      ok: false,
      reason: 'toastDisabled',
      detail: disabledDetail(denied, payload.aumid),
      code: result.code,
    }
  }
  return {
    ok: false,
    detail: cleanPowerShellError(result.stderr) ?? result.detail ?? 'PowerShell failed',
    code: result.code,
  }
}
