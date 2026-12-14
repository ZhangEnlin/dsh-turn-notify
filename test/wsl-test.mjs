// Offline WSL2 bridge self-test: no Windows process, no notification, no network.
// It drives the pure probing helpers with injected /proc contents and file probes,
// then the send path with fake capability/toast/local implementations, so every
// degraded branch (WSL1, interop off, no host command, cmd-only, PowerShell 7
// without WinRT, toast failure, local fallback) is asserted without touching the
// real desktop.
//
// Run `node test/channel-test.mjs` for the one real toast.
import { cleanPowerShellError, disabledDetail, parseToastFailure, toastScript } from '../src/notify/windows-toast.js'
import {
  alternateUncPath,
  detectWsl,
  notifyWsl,
  parseMountInfo,
  parseWslRelease,
  probeCapability,
  resetCapabilityCache,
  toWindowsPath,
} from '../src/notify/wsl.js'

const say = console.log.bind(console)

/** Release strings as they appear on the two WSL generations and on a plain kernel. */
if (parseWslRelease('5.15.153.1-microsoft-standard-WSL2') !== '2') throw new Error('WSL2 release not recognised')
if (parseWslRelease('4.4.0-19041-Microsoft') !== '1') throw new Error('WSL1 release not recognised')
if (parseWslRelease('6.8.0-45-generic') !== undefined) throw new Error('a plain Linux kernel must not be WSL')

// mountinfo: one WSL2 Windows drive (9p + octal-escaped `C:\`), one overlay root,
// one already-unrelated dev mount. Only the drive may become a host candidate.
const MOUNTINFO = [
  '1 0 0:1 / / rw,relatime - overlay overlay rw',
  '36 35 0:32 / /mnt/c rw,noatime - 9p C:\\134 rw,aname=drvfs;path=C:',
  '37 36 0:33 / /mnt/wslg rw,noatime - tmpfs tmpfs rw',
].join('\n')
const parsedMounts = parseMountInfo(MOUNTINFO)
if (parsedMounts.length !== 3) throw new Error(`mountinfo parsing dropped a line: ${JSON.stringify(parsedMounts)}`)
if (parsedMounts[1].mountPoint !== '/mnt/c' || parsedMounts[1].source !== 'C:\\') {
  throw new Error(`mountinfo octal unescape is wrong: ${JSON.stringify(parsedMounts[1])}`)
}
if (parsedMounts[1].fsType !== '9p') throw new Error('mountinfo fs type is wrong')

const WSL2_RELEASE = '6.18.58.1-microsoft-standard-WSL2'
const WSL2_VERSION = `Linux version ${WSL2_RELEASE} (root@build) #1 SMP`
const POWERSHELL_51 = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
const PWSH_7 = '/mnt/c/Program Files/PowerShell/7/pwsh.exe'
const CMD = '/mnt/c/Windows/System32/cmd.exe'
const STORE_PWSH = '/mnt/c/Users/pc/AppData/Local/Microsoft/WindowsApps/pwsh.exe'

/**
 * Build a detectWsl() dependency set.
 * @param options.files - path → file contents; every other read raises.
 * @param options.existing - paths that exist.
 * @param options.pathLookup - PATH lookup answer.
 * @param options.directories - directory → entries.
 * @param options.pathValue - PATH value to report.
 * @param options.env - extra environment.
 * @returns Dependency object for detectWsl.
 */
function probeDeps(options = {}) {
  const files = options.files ?? {}
  const existing = new Set(options.existing ?? [])
  const directories = options.directories ?? {}
  return {
    readText: (path) => {
      // Unlisted /proc files behave like "missing", exactly as on a real host.
      return Object.prototype.hasOwnProperty.call(files, path) ? files[path] : undefined
    },
    exists: (path) => existing.has(path),
    pathLookup: (name) => (options.pathLookups ?? {})[name],
    readDirectory: (path) => directories[path] ?? [],
    env: { PATH: options.pathValue ?? '/usr/local/bin:/usr/bin:/bin', ...(options.env ?? {}) },
  }
}

/** The /proc files every WSL2 detection reads, with interop enabled by default. */
function wsl2Files(overrides = {}) {
  return {
    '/proc/sys/kernel/osrelease': WSL2_RELEASE,
    '/proc/version': WSL2_VERSION,
    '/proc/self/mountinfo': MOUNTINFO,
    '/proc/sys/fs/binfmt_misc/WSLInterop': 'enabled\n',
    ...overrides,
  }
}

// 1. No WSL at all: the facade keeps using notify-send on a normal Linux box.
const plain = detectWsl(probeDeps({ files: {
  '/proc/sys/kernel/osrelease': '6.8.0-45-generic',
  '/proc/version': 'Linux version 6.8.0-45-generic',
} }))
if (plain.isWsl !== false) throw new Error('a plain Linux kernel must not be detected as WSL')

// 2. WSL2 with the default mount and no Windows PATH appended: PowerShell 5.1 is
//    reached through its absolute path under /mnt/c, and envForwarded is false.
const standard = detectWsl(probeDeps({ files: wsl2Files(), existing: [POWERSHELL_51] }))
if (standard.isWsl !== true || standard.version !== '2') throw new Error('WSL2 detection failed')
if (standard.interop !== true) throw new Error('interop enabled must be reported as true')
if (standard.shells.length !== 1 || standard.shells[0].path !== POWERSHELL_51
  || standard.shells[0].kind !== 'powershell') {
  throw new Error(`PowerShell 5.1 was not resolved from the mount: ${JSON.stringify(standard.shells)}`)
}
if (standard.envForwarded !== false) throw new Error('envForwarded must be false without Windows PATH entries')
if (standard.drives.length !== 1 || standard.drives[0].mountPoint !== '/mnt/c') {
  throw new Error(`Windows drive detection is wrong: ${JSON.stringify(standard.drives)}`)
}
say('probe: WSL2 + mounted PowerShell 5.1 ok')

// 3. Let Windows PATH be forwarded: the same executable is found through PATH and
//    reported as envForwarded. A Linux-side pwsh must never be a host candidate.
const forwarded = detectWsl(probeDeps({
  files: wsl2Files(),
  existing: [POWERSHELL_51],
  pathLookups: { 'powershell.exe': POWERSHELL_51 },
  pathValue: '/mnt/c/Windows/System32:/usr/bin',
}))
if (forwarded.envForwarded !== true) throw new Error('envForwarded must be true when PATH carries Windows entries')
if (forwarded.shells.length !== 1 || forwarded.shells[0].source !== 'PATH') {
  throw new Error(`PATH-resolved host command is wrong: ${JSON.stringify(forwarded.shells)}`)
}
const linuxPwsh = detectWsl(probeDeps({
  files: wsl2Files(),
  existing: ['/usr/bin/pwsh'],
  pathLookups: { 'pwsh.exe': '/usr/bin/pwsh' },
}))
if (linuxPwsh.shells.length !== 0) throw new Error('a Linux pwsh must not be used as a Windows host command')

// 4. PowerShell 7 wins over 5.1, and the Store execution alias is a candidate too.
const withPwsh = detectWsl(probeDeps({ files: wsl2Files(), existing: [POWERSHELL_51, PWSH_7] }))
if (withPwsh.shells.map((shell) => shell.kind).join(',') !== 'pwsh,powershell') {
  throw new Error(`PowerShell 7 must come first: ${JSON.stringify(withPwsh.shells)}`)
}
const storeOnly = detectWsl(probeDeps({
  files: wsl2Files(),
  existing: [STORE_PWSH],
  directories: { '/mnt/c/Users': ['pc', 'Public'] },
}))
if (storeOnly.shells.length !== 1 || storeOnly.shells[0].source !== 'store') {
  throw new Error(`Store alias resolution is wrong: ${JSON.stringify(storeOnly.shells)}`)
}

// 5. cmd is the last resort, and interop off is reported rather than guessed.
const cmdOnly = detectWsl(probeDeps({ files: wsl2Files(), existing: [CMD] }))
if (cmdOnly.shells.length !== 1 || cmdOnly.shells[0].kind !== 'cmd') {
  throw new Error('cmd.exe must be the last candidate')
}
const interopOff = detectWsl(probeDeps({
  files: wsl2Files({ '/proc/sys/fs/binfmt_misc/WSLInterop': 'disabled\n' }),
  existing: [POWERSHELL_51],
}))
if (interopOff.interop !== false) throw new Error('interop disabled must be reported as false')

// 6. Path translation: wslpath wins; the UNC fallback needs a distro name.
const translated = await toWindowsPath('/root/x.png', {
  exec: async () => ({ ok: true, stdout: '\\\\wsl.localhost\\Ubuntu-24.04\\root\\x.png\n' }),
})
if (translated !== '\\\\wsl.localhost\\Ubuntu-24.04\\root\\x.png') {
  throw new Error(`wslpath result must be used as-is: ${translated}`)
}
const unc = await toWindowsPath('/root/x.png', { exec: async () => ({ ok: false }), distro: 'Ubuntu-24.04' })
if (unc !== '\\\\wsl.localhost\\Ubuntu-24.04\\root\\x.png') throw new Error(`UNC fallback is wrong: ${unc}`)
const noDistro = await toWindowsPath('/root/x.png', { exec: async () => ({ ok: false }), distro: '' })
if (noDistro !== undefined) throw new Error('without a distro name there is no usable UNC path')
// Both UNC dialects point at the same place; a host may accept only one of them.
if (alternateUncPath('\\\\wsl.localhost\\Ubuntu-24.04\\root\\x.png') !== '\\\\wsl$\\Ubuntu-24.04\\root\\x.png') {
  throw new Error('wsl.localhost must translate to the wsl$ dialect')
}
if (alternateUncPath('\\\\wsl$\\Ubuntu-24.04\\root\\x.png') !== '\\\\wsl.localhost\\Ubuntu-24.04\\root\\x.png') {
  throw new Error('wsl$ must translate back to the wsl.localhost dialect')
}
if (alternateUncPath('C:\\Windows\\x.png') !== undefined) throw new Error('a local Windows path has no UNC alternative')

// 7. The send path: capability probing, ordering, fallback and hints.
const shell = { kind: 'powershell', path: POWERSHELL_51, source: 'system' }
const pwshShell = { kind: 'pwsh', path: PWSH_7, source: 'install' }

/** Call notifyWsl with the given probe and fakes, returning every call it made. */
async function send(options = {}) {
  const shown = []
  const capabilityCalls = []
  const localCalls = []
  const result = await notifyWsl('[ws] session', 'body', 'DeepSeek Harness', {
    probe: options.probe,
    localAvailable: options.localAvailable ?? false,
    local: async () => {
      localCalls.push(true)
      return options.localResult ?? { ok: false, platform: 'linux', detail: 'no notify-send' }
    },
    probeCapability: async (candidate) => {
      capabilityCalls.push(candidate.path)
      return options.capability?.(candidate) ?? { ok: true }
    },
    show: async (request) => {
      shown.push(request)
      return options.showResult?.(request) ?? { ok: true }
    },
    toWindowsPath: async (linuxPath) => options.iconSource?.(linuxPath) ?? `\\\\wsl.localhost\\Ubuntu-24.04${linuxPath.replace(/\//g, '\\')}`,
  })
  return { result, shown, capabilityCalls, localCalls }
}

const wsl2Probe = { isWsl: true, version: '2', distro: 'Ubuntu-24.04', shells: [shell], interop: true, envForwarded: false }

// WSL1 is out of scope: try the local channel, then say so.
const wsl1 = await send({ probe: { isWsl: true, version: '1' }, localAvailable: false })
if (wsl1.result.ok !== false || !wsl1.result.hint.includes('WSL1')) {
  throw new Error(`WSL1 must be rejected with a readable hint: ${JSON.stringify(wsl1.result)}`)
}
if (wsl1.capabilityCalls.length !== 0) throw new Error('WSL1 must not probe Windows host commands')

// Interop disabled: same treatment, with the interop explanation.
const noInterop = await send({ probe: { ...wsl2Probe, interop: false } })
if (noInterop.result.ok !== false || !noInterop.result.hint.includes('interop')) {
  throw new Error(`interop-off must be explained: ${JSON.stringify(noInterop.result)}`)
}

// No host command at all.
const noHost = await send({ probe: { ...wsl2Probe, shells: [] } })
if (noHost.result.ok !== false || !noHost.result.hint.includes('pwsh')) {
  throw new Error(`missing host commands must be explained: ${JSON.stringify(noHost.result)}`)
}

// Only cmd.exe: reachable but unable to raise a toast.
const onlyCmd = await send({ probe: { ...wsl2Probe, shells: [{ kind: 'cmd', path: CMD, source: 'system' }] } })
if (onlyCmd.result.ok !== false || !onlyCmd.result.hint.includes('cmd')) {
  throw new Error(`cmd-only must be explained: ${JSON.stringify(onlyCmd.result)}`)
}
if (onlyCmd.shown.length !== 0) throw new Error('cmd must never be asked to show a toast')

// PowerShell 7 without WinRT is skipped; PowerShell 5.1 receives the toast.
const skipPwsh = await send({
  probe: { ...wsl2Probe, shells: [pwshShell, shell] },
  capability: (candidate) => (candidate.kind === 'pwsh' ? { ok: false, detail: 'Unable to find type' } : { ok: true }),
})
if (skipPwsh.shown.length !== 1 || skipPwsh.shown[0].powershell !== POWERSHELL_51) {
  throw new Error(`PowerShell 7 without WinRT must fall through to 5.1: ${JSON.stringify(skipPwsh.shown)}`)
}
if (skipPwsh.result.ok !== true || skipPwsh.result.channel !== 'windows-toast' || skipPwsh.result.shell !== 'powershell') {
  throw new Error(`successful bridge result is wrong: ${JSON.stringify(skipPwsh.result)}`)
}
if (skipPwsh.shown[0].payload.iconSrcLight !== '\\\\wsl.localhost\\Ubuntu-24.04\\root\\workspace\\AI\\dsh-plugins\\dsh-turn-notify\\assets\\logo-black.png') {
  throw new Error(`icon source was not translated to a Windows path: ${JSON.stringify(skipPwsh.shown[0].payload)}`)
}
if (skipPwsh.shown[0].payload.iconSrcLightAlt !== '\\\\wsl$\\Ubuntu-24.04\\root\\workspace\\AI\\dsh-plugins\\dsh-turn-notify\\assets\\logo-black.png') {
  throw new Error(`icon source lost its alternative UNC dialect: ${JSON.stringify(skipPwsh.shown[0].payload)}`)
}

// Every PowerShell candidate fails the capability probe: name WinRT, not "missing".
const noWinRT = await send({
  probe: { ...wsl2Probe, shells: [pwshShell, shell] },
  capability: () => ({ ok: false, detail: 'Unable to find type' }),
})
if (noWinRT.result.ok !== false || !noWinRT.result.hint.includes('PowerShell')) {
  throw new Error(`WinRT-unavailable must be explained: ${JSON.stringify(noWinRT.result)}`)
}

// Toast fails but the WSL-local channel works: still a delivered notification.
const localFallback = await send({
  probe: wsl2Probe,
  localAvailable: true,
  localResult: { ok: true, platform: 'linux', channel: 'notify-send' },
  showResult: () => ({ ok: false, detail: 'access denied' }),
})
if (localFallback.result.ok !== true || localFallback.result.channel !== 'notify-send'
  || localFallback.result.via !== 'wsl2') {
  throw new Error(`local fallback result is wrong: ${JSON.stringify(localFallback.result)}`)
}

// Both channels fail: keep the technical detail and append the human hint.
const bothFail = await send({
  probe: wsl2Probe,
  localAvailable: true,
  showResult: () => ({ ok: false, detail: 'access denied' }),
  localResult: { ok: false, platform: 'linux', detail: 'dbus missing' },
})
if (bothFail.result.ok !== false) throw new Error('both channels failing must not report success')
if (!bothFail.result.detail.includes('access denied')) throw new Error(`technical detail was lost: ${JSON.stringify(bothFail.result)}`)
if (!bothFail.result.hint.includes('PowerShell') || !bothFail.result.hint.includes('notify-send')) {
  throw new Error(`failure hint must name both channels: ${JSON.stringify(bothFail.result)}`)
}

// The OS switch is off: the link works, the platform refuses, and that must be a
// failure with the switch-specific hint — never "sent". A usable WSL-local
// channel still counts as a delivered notification.
const osDisabled = await send({
  probe: wsl2Probe,
  showResult: () => ({ ok: false, reason: 'toastDisabled', detail: 'Windows notifications are turned off' }),
})
if (osDisabled.result.ok !== false) throw new Error('a disabled toast switch must not report success')
if (!osDisabled.result.hint.includes('Local.DeepSeekHarness.TurnNotify')) {
  throw new Error(`the disabled hint must name the channel: ${JSON.stringify(osDisabled.result)}`)
}
const osDisabledWithLocal = await send({
  probe: wsl2Probe,
  localAvailable: true,
  localResult: { ok: true, platform: 'linux', channel: 'notify-send' },
  showResult: () => ({ ok: false, reason: 'toastDisabled', detail: 'Windows notifications are turned off' }),
})
if (osDisabledWithLocal.result.ok !== true || osDisabledWithLocal.result.channel !== 'notify-send') {
  throw new Error(`a working local channel must still deliver: ${JSON.stringify(osDisabledWithLocal.result)}`)
}

// 8. Capability probing is cached per executable: repeated notifications must not
//    pay a PowerShell start-up for the same unsupported command.
resetCapabilityCache()
let probeRuns = 0
let capturedProbe
const fakeExec = async (command, args) => {
  probeRuns += 1
  capturedProbe = Buffer.from(args[args.length - 1], 'base64').toString('utf16le')
  return { ok: true, stdout: 'OK' }
}
const firstCapability = await probeCapability(shell, { exec: fakeExec })
const secondCapability = await probeCapability(shell, { exec: fakeExec })
if (!firstCapability.ok || !secondCapability.ok) throw new Error('capability probe must succeed on OK output')
if (probeRuns !== 1) throw new Error(`capability result was not cached: ran ${probeRuns} time(s)`)
// PowerShell 7 reports a missing WinRT type as a NON-terminating error and keeps
// going, so the probe must stop on the first error instead of trusting "OK".
if (!capturedProbe.includes("$ErrorActionPreference = 'Stop'")) {
  throw new Error('the capability probe must stop on the first error')
}
resetCapabilityCache()
let failRuns = 0
const failingExec = async () => {
  failRuns += 1
  return { ok: false, detail: 'exit code 1', stdout: '' }
}
await probeCapability(shell, { exec: failingExec })
await probeCapability(shell, { exec: failingExec })
if (failRuns !== 1) throw new Error(`failed capability was not cached: ran ${failRuns} time(s)`)

// 9. The toast script carries its parameters in the encoded payload, never in
//    environment variables (WSL interop does not forward them), and keeps the
//    title/body JSON safe across the base64 round trip.
const payload = {
  title: '✅ [工作区] 会话 & <tag> 🐳',
  body: '中文正文，含 "引号" 与 emoji 🎉',
  appId: 'DeepSeek Harness',
  aumid: 'Local.DeepSeekHarness.TurnNotify',
  iconSrcLight: '\\\\wsl.localhost\\Ubuntu-24.04\\root\\a.png',
  iconNameLight: 'dsh-turn-notify-light.png',
}
const script = toastScript(payload)
if (/DSH_NOTIFY_/.test(script)) throw new Error('the toast script must not depend on forwarded environment variables')
const encodedPayload = script.match(/\$payload = '([^']+)'/)?.[1]
if (encodedPayload === undefined) throw new Error('the toast script lost its payload assignment')
const roundTrip = JSON.parse(Buffer.from(encodedPayload, 'base64').toString('utf8'))
if (roundTrip.title !== payload.title || roundTrip.body !== payload.body) {
  throw new Error(`payload round trip changed the text: ${JSON.stringify(roundTrip)}`)
}
if (!script.includes('$srcAlt')) throw new Error('the toast script must try the alternative UNC dialect')
// The silent-failure guard: read the per-app/global switch before showing, and
// verify delivery against the platform event log afterwards.
if (!script.includes('NOC_GLOBAL_SETTING_TOASTS_ENABLED')) {
  throw new Error('the toast script must check the global notification switch')
}
if (!script.includes('TURN_NOTIFY_DISABLED:app') || !script.includes('TURN_NOTIFY_DISABLED:global')) {
  throw new Error('the toast script must report a disabled switch')
}
if (!script.includes('Microsoft-Windows-PushNotification-Platform/Operational')) {
  throw new Error('the toast script must verify delivery through the event log')
}

// The marker parser turns the script's stdout into a reason the upper layers can
// map to a hint, and leaves ordinary failures alone.
if (parseToastFailure('TURN_NOTIFY_DISABLED:app') !== 'app') throw new Error('the app-scope marker was lost')
if (parseToastFailure('TURN_NOTIFY_DISABLED:global') !== 'global') throw new Error('the global-scope marker was lost')
if (parseToastFailure('TURN_NOTIFY_DISABLED:ToastSettingDisabled') !== 'ToastSettingDisabled') {
  throw new Error('a PolicyReason marker was lost')
}
if (parseToastFailure('OK') !== undefined) throw new Error('a successful run must not look disabled')
if (parseToastFailure('') !== undefined) throw new Error('empty output must not look disabled')
if (!disabledDetail('app', 'Local.DeepSeekHarness.TurnNotify').includes('Enabled=0')) {
  throw new Error('the app-scope detail must point at the registry value')
}
if (!disabledDetail('global', 'X').includes('NOC_GLOBAL_SETTING_TOASTS_ENABLED')) {
  throw new Error('the global-scope detail must name the global switch')
}
if (!disabledDetail('ToastSettingDisabled', 'X').includes('ToastSettingDisabled')) {
  throw new Error('a PolicyReason must be carried into the detail')
}

// 10. CLIXML stderr from -EncodedCommand becomes one readable line; plain stderr
//     still passes through, and empty input is not an error message.
const clixml = '#< CLIXML\n<Objs Version="1.1.0.1"><S S="Error">Access is denied._x000D__x000A_</S></Objs>'
if (cleanPowerShellError(clixml) !== 'Access is denied.') {
  throw new Error(`CLIXML cleaning failed: ${JSON.stringify(cleanPowerShellError(clixml))}`)
}
const ansi = '#< CLIXML\n<Objs><S S="Error">_x001B_[31;1mInvalidOperation: _x001B_[0m unable to find type</S></Objs>'
if (cleanPowerShellError(ansi) !== 'InvalidOperation: unable to find type') {
  throw new Error(`ANSI escapes were not stripped: ${JSON.stringify(cleanPowerShellError(ansi))}`)
}
// A missing WinRT type arrives as a multi-line parser error; keep only the sentence.
const missingType = '#< CLIXML\n<Objs><S S="Error">Line |_x000D__x000A_  2 | [Windows.UI.Notifications.ToastNotificationManager] | Out-Null_x000D__x000A_Unable to find type [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime].</S></Objs>'
if (cleanPowerShellError(missingType) !== 'Unable to find type [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]') {
  throw new Error(`a missing type must be compressed: ${JSON.stringify(cleanPowerShellError(missingType))}`)
}
if (cleanPowerShellError('plain failure') !== 'plain failure') throw new Error('plain stderr must pass through')
if (cleanPowerShellError('') !== undefined) throw new Error('empty stderr must yield no detail')

say('wsl bridge test ok')
