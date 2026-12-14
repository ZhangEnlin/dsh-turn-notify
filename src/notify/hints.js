/**
 * 平台通道失败时给人看的提示。
 *
 * 与 `detail` 分工：`detail` 保留系统原话（`spawn notify-send ENOENT`、
 * PowerShell 的报错），`hint` 用进程语言说明「为什么发不出去、可以怎么修、
 * 以及 DSH 不会因此受影响」。设置页与 Host 日志都展示 hint。
 *
 * 这里只放通道自身的解释；与具体通知内容无关，也不抛异常。
 */
import { prefersChinese } from '../util/locale.js'

/** 提示原因：每种都对应一条固定的中文/英文说明。 */
const COPY = {
  zh: {
    wsl1: 'WSL1 不支持从 Linux 侧调用 Windows 通知，请升级到 WSL2（wsl --set-version <发行版> 2）后再试。本次通知已跳过，DSH 与插件继续正常运行。',
    interopOff: 'WSL2 与 Windows 的互操作（interop）不可用，无法调用 Windows PowerShell。请检查 /etc/wsl.conf 的 [interop] 段（enabled=true），改完执行 wsl --shutdown 重启 WSL。本次通知已跳过，DSH 与插件继续正常运行。',
    noHost: 'WSL2 里找不到任何 Windows 宿主命令（pwsh / powershell / cmd）：PATH 中没有（appendWindowsPath 关闭时正常），也没有可用的 Windows 盘挂载。请确认 /etc/wsl.conf 没有关闭 [automount]，且系统盘挂载在 /mnt（如 /mnt/c）。本次通知已跳过，DSH 与插件继续正常运行。',
    cmdOnly: '只找到 cmd.exe：cmd 无法加载 WinRT 通知接口，弹不了原生通知。请确认 Windows 自带的 PowerShell 5.1（C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe）存在且未被策略禁用。本次通知已跳过，DSH 与插件继续正常运行。',
    noWinRT: '找到了 PowerShell，但都加载不了 WinRT 通知类型：PowerShell 7 不支持它，精简版 Windows 也可能缺少通知运行时。请改用 Windows 自带的 PowerShell 5.1。本次通知已跳过，DSH 与插件继续正常运行。',
    toastFailed: (detail) => `通过 Windows PowerShell 发送通知失败${detail ? `：${detail}` : ''}。请确认 Win10/11 自带的 Windows PowerShell 5.1 未被组策略或执行策略禁用，并确认系统通知未被关闭。本次通知已跳过，DSH 与插件继续正常运行。`,
    toastDisabled: 'Windows 已关闭本应用的通知：系统里的应用通知开关（或系统级通知总开关）处于关闭状态，所以通知不会弹出，但发送链路本身是正常的。请打开 设置 → 系统 → 通知 → 找到本插件对应的应用并开启；列表里若出现两条同名条目，请开启当前通道那条（Local.DeepSeekHarness.TurnNotify）。DSH 与插件继续正常运行。',
    noLocal: '当前 WSL 环境也没有可用的本地通知通道（默认不带 notify-send 之类的通知守护进程）。',
  },
  en: {
    wsl1: 'WSL1 cannot reach Windows notifications from the Linux side. Upgrade to WSL2 (wsl --set-version <distro> 2) and try again. This notification was skipped; DSH and the plugin keep running normally.',
    interopOff: 'WSL2 interop is not available, so Windows PowerShell cannot be started. Check the [interop] section of /etc/wsl.conf (enabled=true) and restart WSL with wsl --shutdown. This notification was skipped; DSH and the plugin keep running normally.',
    noHost: 'No Windows host command was found (pwsh / powershell / cmd): none is on PATH (normal when appendWindowsPath is off) and no Windows drive is mounted. Make sure [automount] is not disabled in /etc/wsl.conf and the system drive is mounted under /mnt (for example /mnt/c). This notification was skipped; DSH and the plugin keep running normally.',
    cmdOnly: 'Only cmd.exe was found, and cmd cannot load the WinRT notification interfaces, so a native toast is impossible. Make sure the Windows PowerShell 5.1 that ships with Windows (C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe) exists and is not blocked by policy. This notification was skipped; DSH and the plugin keep running normally.',
    noWinRT: 'PowerShell was found, but none of the candidates could load the WinRT notification types: PowerShell 7 does not support them, and trimmed Windows images may lack the notification runtime. Use Windows PowerShell 5.1 instead. This notification was skipped; DSH and the plugin keep running normally.',
    toastFailed: (detail) => `Sending through Windows PowerShell failed${detail ? `: ${detail}` : ''}. Make sure the Windows PowerShell 5.1 that ships with Windows 10/11 is not blocked by policy and that system notifications are enabled. This notification was skipped; DSH and the plugin keep running normally.`,
    toastDisabled: 'Windows has notifications turned off for this app (or for the whole system), so nothing pops up even though the sending path itself works. Open Settings → System → Notifications, find this plugin\'s entry and turn it on; if two entries share the same name, enable the one for the current channel (Local.DeepSeekHarness.TurnNotify). DSH and the plugin keep running normally.',
    noLocal: 'The WSL environment has no usable local notification channel either (it ships without a notification daemon such as notify-send).',
  },
}

/**
 * 取一条本地化的通道提示。
 * @param reason - 原因键：`wsl1` / `interopOff` / `noHost` / `cmdOnly` / `noWinRT` / `toastFailed` / `toastDisabled` / `noLocal`。
 * @param detail - 系统原话，会附在 `toastFailed` 说明里。
 * @returns 给人看的提示；未知原因返回空串。
 */
export function channelHint(reason, detail) {
  const table = prefersChinese() ? COPY.zh : COPY.en
  const entry = table[reason]
  if (entry === undefined) return ''
  return typeof entry === 'function' ? entry(detail) : entry
}
