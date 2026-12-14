/**
 * WSL2 桥接通道：从 Linux 侧调用 Windows 宿主自己的 toast 实现。
 *
 * 背景：WSL2 里没有桌面通知守护进程（默认连 `notify-send` 都没装），而
 * Windows 的通知栈又只在 Windows 侧。WSL2 的 interop 允许直接执行 `.exe`，
 * 所以这里定位宿主的 PowerShell，把标题、正文与图标交给
 * {@link module:windows-toast} 的同一份脚本——不复制一套 toast 逻辑。
 *
 * 宿主命令按 Windows 侧 DSH 的同一顺序解析（`%ProgramFiles%\PowerShell\7\pwsh.exe`
 * → PATH 里的 `pwsh.exe`（含 Store 执行别名）→ 系统自带 PowerShell 5.1），
 * 再补上 `cmd.exe` 作为「宿主可达但弹不了 toast」的最后一档：
 * - `appendWindowsPath=false` 时 PATH 里没有任何 `.exe`，所以每种命令都要
 *   从 Windows 盘的挂载点拼出绝对路径再判断存在性，不依赖环境变量。
 * - PowerShell 7 无法加载 WinRT 的 toast 类型，`cmd.exe` 更不行；因此发送前
 *   先做一次轻量能力探测（只加载类型、不弹通知），结果按可执行文件缓存，
 *   避免每条通知都为同一个不支持的命令付启动代价。
 * - interop 也不会把 Linux 环境变量带进 Windows 进程，所以参数走
 *   `-EncodedCommand`（见 windows-toast.js），与 PATH 是否导入无关。
 *
 * 任何一步失败都只是返回 `ok: false` 与本地化 `hint`，绝不抛异常；调用方
 * （会话链路）照常结束。
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { ICON_ON_DARK, ICON_ON_LIGHT } from './assets.js'
import { channelHint } from './hints.js'
import { notifyLinux } from './linux.js'
import { findExecutable, run } from './runner.js'
import { AUMID, cleanPowerShellError, showToast, TEMP_ICON_DARK, TEMP_ICON_LIGHT } from './windows-toast.js'

/** Windows 系统里 PowerShell 5.1 与 cmd 相对系统盘的位置。 */
const POWERSHELL_RELATIVE = 'Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
const CMD_RELATIVE = 'Windows/System32/cmd.exe'
/** PowerShell 7 的常规安装位置（与 DSH 的 `dsh-pwsh-local` 一致）。 */
const PWSH_RELATIVE = 'Program Files/PowerShell/7/pwsh.exe'
/** 同一条候选链上的预览版位置，存在时才用。 */
const PWSH_PREVIEW_RELATIVE = 'Program Files/PowerShell/7-preview/pwsh.exe'
/** Microsoft Store 版 PowerShell 的执行别名，位于每个用户目录下。 */
const STORE_PWSH_RELATIVE = 'AppData/Local/Microsoft/WindowsApps/pwsh.exe'
const STORE_POWERSHELL_RELATIVE = 'AppData/Local/Microsoft/WindowsApps/powershell.exe'

/** interop 由 binfmt_misc 注册；较新的 WSL 用 `-late` 这个别名。 */
const INTEROP_MARKERS = [
  '/proc/sys/fs/binfmt_misc/WSLInterop',
  '/proc/sys/fs/binfmt_misc/WSLInterop-late',
]

/** 探测命令的上限：wslpath 只做路径转换，卡住就该放弃。 */
const PROBE_TIMEOUT_MS = 2000

/** WSL 挂载 Windows 盘时用过的文件系统类型；未来多一种就在这里补。 */
const HOST_FS_TYPES = new Set(['9p', 'drvfs', 'virtiofs'])

/** 能力探测要加载 WinRT 类型；首次启动 PowerShell 可能较慢。 */
const CAPABILITY_TIMEOUT_MS = 8000

/** 能力探测成功后的信任时长：成功后一直可用，直到进程结束。 */
const CAPABILITY_OK_TTL_MS = 10 * 60 * 1000

/** 能力探测失败后的重试间隔：避免每条通知都为一个不支持的命令付启动代价。 */
const CAPABILITY_FAIL_TTL_MS = 60 * 1000

/**
 * 只加载 toast 类型的能力探测脚本：不弹窗、不写注册表。
 *
 * 必须显式 `Stop`：PowerShell 7 里「找不到 WinRT 类型」是**非终止**错误，
 * 不设这一句时脚本会继续执行并输出 OK，把 pwsh 7 误判成可用。
 */
const CAPABILITY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  "Write-Output 'OK'",
].join('\n')

/** 可执行文件路径 → `{ ok, at }`；模块级缓存，跨通知复用。 */
const capabilityCache = new Map()

/**
 * 清空能力探测缓存。
 *
 * 只有测试需要：生产里缓存随进程生命周期结束，而设置页重装宿主命令后
 * 用户重启 DSH 即可。
 */
export function resetCapabilityCache() {
  capabilityCache.clear()
}

/**
 * 读一个文件，读不到就当作不存在。
 * @param path - 文件路径。
 * @returns 文本，或 undefined。
 */
function readTextFile(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * 还原 mountinfo 字段里的八进制转义（`\040` 空格、`\134` 反斜杠等）。
 * @param value - 原始字段。
 * @returns 还原后的字段。
 */
function unescapeMountField(value) {
  return value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(Number.parseInt(octal, 8)))
}

/**
 * 判断候选路径是否属于 Windows 宿主。
 *
 * 必须排除 Linux 自己的 `pwsh`（`/usr/bin/pwsh` 等）：它能跑 PowerShell 脚本，
 * 但没有 Windows 的 WinRT 通知栈，混进候选链只会多一次启动失败。
 * @param path - 候选可执行文件路径。
 * @returns 位于挂载的 Windows 盘上时为 true。
 */
function isWindowsHostPath(path) {
  return typeof path === 'string' && (path.startsWith('/mnt/') || path.startsWith('\\\\'))
}

/**
 * 判断候选是否存在。
 *
 * 用 `lstat` 而不是 `access(X_OK)`：Microsoft Store 的执行别名是重解析点，
 * 跟随到目标可能因 ACL 返回 EACCES，而 interop 直接按别名启动是可行的。
 * @param path - 候选路径。
 * @returns 存在且不是目录时为 true。
 */
function candidateExists(path) {
  try {
    const stat = lstatSync(path)
    return stat.isFile() || stat.isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * 解析 `/proc/self/mountinfo`。
 *
 * 只关心 `mountPoint`、文件系统类型与设备来源：WSL2 的 Windows 盘是 `9p`
 * （`aname=drvfs;path=C:\`），WSL1 是 `drvfs`，来源字段都是盘符。
 * @param text - mountinfo 全文。
 * @returns 挂载记录数组；格式不对的行直接跳过。
 */
export function parseMountInfo(text) {
  if (typeof text !== 'string' || text === '') return []
  const mounts = []
  for (const line of text.split('\n')) {
    const fields = line.trim().split(' ')
    if (fields.length < 7) continue
    const separator = fields.indexOf('-')
    if (separator < 0 || separator + 2 >= fields.length) continue
    mounts.push({
      mountPoint: unescapeMountField(fields[4]),
      fsType: fields[separator + 1],
      source: unescapeMountField(fields[separator + 2]),
    })
  }
  return mounts
}

/**
 * 判断内核标识属于哪一代 WSL。
 * @param marker - `/proc/version` 与 `/proc/sys/kernel/osrelease` 的拼接。
 * @returns `2`、`1`，不是 WSL 时为 undefined。
 */
export function parseWslRelease(marker) {
  if (typeof marker !== 'string' || !/microsoft/i.test(marker)) return undefined
  return /wsl2|microsoft-standard/i.test(marker) ? '2' : '1'
}

/**
 * 从挂载记录里挑出 Windows 盘。
 * @param mounts - {@link parseMountInfo} 的结果。
 * @returns 形如 `{ mountPoint, drive }` 的列表。
 */
function windowsDrives(mounts) {
  const drives = []
  for (const mount of mounts) {
    if (!HOST_FS_TYPES.has(mount.fsType)) continue
    if (!/^[A-Za-z]:[\\/]?$/.test(mount.source)) continue
    drives.push({ mountPoint: mount.mountPoint, drive: mount.source })
  }
  return drives
}

/**
 * PATH 里是否已经包含 Windows 路径。
 *
 * `appendWindowsPath=true` 时 PATH 会带 `/mnt/c/...` 或 `C:\...` 形式的项；
 * 关掉之后不会。探测结果只用于诊断与提示，不决定能否发送——挂载点绝对路径
 * 始终是主路径。
 * @param pathValue - PATH 值。
 * @returns 含 Windows 路径项时为 true。
 */
function forwardedWindowsPath(pathValue) {
  if (typeof pathValue !== 'string' || pathValue === '') return false
  return pathValue.split(':').some((entry) => entry !== '' && isWindowsHostPath(entry.trim()))
}

/**
 * 按优先级收集宿主命令候选。
 *
 * 顺序与 Windows 侧 DSH 一致：PowerShell 7（安装目录、PATH 里的 Store 别名）
 * → Windows PowerShell 5.1（系统目录、Store 别名）→ cmd.exe。同一命令出现在
 * 多处时按大小写不敏感去重，先命中的优先。
 * @param options.mounts - 已解析的挂载记录。
 * @param options.exists - 判断文件存在。
 * @param options.pathLookup - 按名字在 PATH 里查找。
 * @param options.readDirectory - 列目录，用于找 Store 执行别名。
 * @returns `{ kind, path, source }` 列表，按解析顺序排列。
 */
function hostShellCandidates(options) {
  const groups = { pwsh: [], powershell: [], cmd: [] }
  const add = (group, path, source) => {
    if (isWindowsHostPath(path)) groups[group].push({ kind: group, path, source })
  }

  // PATH 优先：只有 appendWindowsPath=true（或用户手工加了挂载路径）才会命中。
  const fromPath = options.pathLookup('pwsh.exe')
  if (fromPath !== undefined) add('pwsh', fromPath, 'PATH')
  const powershellFromPath = options.pathLookup('powershell.exe')
  if (powershellFromPath !== undefined) add('powershell', powershellFromPath, 'PATH')
  const cmdFromPath = options.pathLookup('cmd.exe')
  if (cmdFromPath !== undefined) add('cmd', cmdFromPath, 'PATH')

  for (const drive of windowsDrives(options.mounts)) {
    add('pwsh', join(drive.mountPoint, PWSH_RELATIVE), 'install')
    add('pwsh', join(drive.mountPoint, PWSH_PREVIEW_RELATIVE), 'preview')
    add('powershell', join(drive.mountPoint, POWERSHELL_RELATIVE), 'system')
    add('cmd', join(drive.mountPoint, CMD_RELATIVE), 'system')

    // Store 版 PowerShell 的别名在用户目录里，必须逐用户找。
    const users = options.readDirectory(join(drive.mountPoint, 'Users'))
    for (const user of users) {
      if (user === 'Public' || user === 'Default' || user === 'Default User' || user === 'All Users') continue
      add('pwsh', join(drive.mountPoint, 'Users', user, STORE_PWSH_RELATIVE), 'store')
      add('powershell', join(drive.mountPoint, 'Users', user, STORE_POWERSHELL_RELATIVE), 'store')
    }
  }

  const seen = new Set()
  const shells = []
  for (const candidate of [...groups.pwsh, ...groups.powershell, ...groups.cmd]) {
    if (!options.exists(candidate.path)) continue
    const key = candidate.path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    shells.push(candidate)
  }
  return shells
}

/**
 * 探测当前是否运行在 WSL 里，以及桥接是否可用。
 *
 * 只读 `/proc` 与文件系统，不启动任何进程，因此每次通知前调用都很便宜。
 * 判定 WSL2 使用内核标识，不依赖 `WSL_DISTRO_NAME` / `WSL_INTEROP` 这类
 * 环境变量——它们可能被清理掉，而 `/proc` 始终在。
 * @param options.readText - 读文件，默认 {@link readTextFile}；测试可注入。
 * @param options.exists - 判断文件存在，默认 {@link candidateExists}。
 * @param options.pathLookup - PATH 查找，默认 {@link findExecutable}。
 * @param options.readDirectory - 列目录，默认 `readdirSync`。
 * @param options.env - 环境变量表，默认当前进程。
 * @returns 探测结果；非 WSL 时只有 `{ isWsl: false }`。
 */
export function detectWsl(options = {}) {
  const readText = options.readText ?? readTextFile
  const exists = options.exists ?? candidateExists
  const pathLookup = options.pathLookup ?? findExecutable
  const readDirectory = options.readDirectory ?? ((path) => {
    try {
      return readdirSync(path)
    } catch {
      return []
    }
  })
  const env = options.env ?? process.env

  const release = readText('/proc/sys/kernel/osrelease') ?? ''
  const version = readText('/proc/version') ?? ''
  const marker = `${release}\n${version}`
  const wslVersion = parseWslRelease(marker)
  if (wslVersion === undefined) return { isWsl: false }

  const mounts = parseMountInfo(readText('/proc/self/mountinfo') ?? '')
  // 内核标识没写 standard 的老镜像也可能跑在 WSL2 上：/mnt/wsl 与 vsock 是 WSL2 的特征。
  const isWsl2 = wslVersion === '2' || exists('/mnt/wsl') || exists('/dev/vsock')
  const interopText = INTEROP_MARKERS
    .map((markerPath) => readText(markerPath))
    .find((text) => typeof text === 'string' && text.trim() !== '')
  const interop = interopText === undefined ? undefined : /enabled/i.test(interopText)
  const shells = isWsl2
    ? hostShellCandidates({ mounts, exists, pathLookup, readDirectory })
    : []

  return {
    isWsl: true,
    version: isWsl2 ? '2' : '1',
    distro: typeof env.WSL_DISTRO_NAME === 'string' ? env.WSL_DISTRO_NAME : undefined,
    mounts,
    drives: windowsDrives(mounts),
    shells,
    /** PATH 里是否带上了 Windows 路径；关掉 appendWindowsPath 时为 false，属正常。 */
    envForwarded: forwardedWindowsPath(env.PATH),
    interop,
  }
}

/**
 * 探测一个宿主命令能否加载 WinRT toast 类型。
 *
 * PowerShell 7 与 cmd 都会在这一步失败：前者没有 WinRT 投影，后者没有
 * PowerShell 运行时。探测成功才值得真正发送，避免每条通知都先失败一次。
 * @param shell - 候选命令。
 * @param options.exec - 执行器，默认 {@link run}。
 * @returns 能力结果；`ok: false` 时带原因。
 */
export async function probeCapability(shell, options = {}) {
  const now = Date.now()
  const cached = capabilityCache.get(shell.path)
  if (cached !== undefined) {
    const ttl = cached.ok ? CAPABILITY_OK_TTL_MS : CAPABILITY_FAIL_TTL_MS
    if (now - cached.at < ttl) return cached
  }
  const exec = options.exec ?? run
  const encoded = Buffer.from(CAPABILITY_SCRIPT, 'utf16le').toString('base64')
  const result = await exec(
    shell.path,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {},
    { timeoutMs: CAPABILITY_TIMEOUT_MS, capture: true, captureStderr: true },
  )
  const ok = result.ok && /OK/.test(result.stdout)
  const entry = {
    ok,
    at: now,
    detail: ok ? undefined : (cleanPowerShellError(result.stderr) ?? result.detail ?? 'cannot load WinRT toast types'),
  }
  capabilityCache.set(shell.path, entry)
  return entry
}

/**
 * 把 Linux 路径翻译成 Windows 能读的路径。
 *
 * 先问 `wslpath`（发行版自带，结果最准），没有它时手工拼 `\\wsl.localhost\`
 * 的 UNC 路径。两种失败都只是让通知少一个图标，不影响发送。
 * @param linuxPath - 绝对路径。
 * @param options.exec - 执行器，默认 {@link run}。
 * @param options.distro - 发行版名，默认 `WSL_DISTRO_NAME`。
 * @returns Windows 路径，或 undefined。
 */
export async function toWindowsPath(linuxPath, options = {}) {
  const exec = options.exec ?? run
  // 显式传入的发行版名（含空串）优先于环境变量：空串表示"确实不知道"。
  const distro = options.distro === undefined ? process.env.WSL_DISTRO_NAME : options.distro
  const result = await exec('wslpath', ['-w', linuxPath], {}, { timeoutMs: PROBE_TIMEOUT_MS, capture: true })
  if (result.ok) {
    const translated = result.stdout.split('\n').map((line) => line.trim()).find((line) => line !== '')
    if (translated !== undefined) return translated
  }
  if (typeof distro !== 'string' || distro === '') return undefined
  return `\\\\wsl.localhost\\${distro}${linuxPath.replace(/\//g, '\\')}`
}

/** 两种等价的 WSL UNC 前缀：Win11 推 `wsl.localhost`，旧的 `wsl$` 仍可用。 */
const WSL_LOCALHOST_PREFIX = '\\\\wsl.localhost\\'
const WSL_DOLLAR_PREFIX = '\\\\wsl$\\'

/**
 * 给出同一个 UNC 路径的另一种方言。
 *
 * `\\wsl.localhost\<发行版>\…` 与 `\\wsl$\<发行版>\…` 指向同一处，但个别
 * Windows 版本或安全软件只允许其中一种；图标复制时两者都试，能显著减少
 * “有通知、没图标”的情况。
 * @param path - Windows/UNC 路径。
 * @returns 另一种形式的 UNC 路径；不是这两种前缀时为 undefined。
 */
export function alternateUncPath(path) {
  if (typeof path !== 'string') return undefined
  if (path.startsWith(WSL_LOCALHOST_PREFIX)) {
    return `${WSL_DOLLAR_PREFIX}${path.slice(WSL_LOCALHOST_PREFIX.length)}`
  }
  if (path.startsWith(WSL_DOLLAR_PREFIX)) {
    return `${WSL_LOCALHOST_PREFIX}${path.slice(WSL_DOLLAR_PREFIX.length)}`
  }
  return undefined
}

/**
 * 组装失败结果，并附上一条本地化提示。
 * @param reason - 提示原因键。
 * @param detail - 系统原话或技术诊断。
 * @param extraReason - 额外追加的原因键（例如本地通道也不可用）。
 * @returns 通道结果。
 */
function unavailable(reason, detail, extraReason) {
  const hints = [channelHint(reason)]
  if (extraReason !== undefined) hints.push(channelHint(extraReason))
  return {
    ok: false,
    platform: 'linux',
    channel: 'windows-toast',
    detail,
    hint: hints.filter((hint) => hint !== '').join(' '),
  }
}

/**
 * 先在 WSL2 内试本地通道，失败时保留宿主通道的失败原因。
 * @param options.local - 本地发送函数。
 * @param options.localAvailable - 本地通道是否存在（没有就不必再花时间尝试）。
 * @param options.failure - 宿主通道的失败结果。
 * @returns 本地成功则成功；否则返回带上本地不可用说明的失败结果。
 */
async function fallbackToLocal(options) {
  if (!options.localAvailable) {
    return unavailable(options.failure.reason, options.failure.detail, 'noLocal')
  }
  const result = await options.local(options.title, options.body, options.appId)
  if (result.ok) {
    return { ok: true, platform: 'linux', channel: result.channel ?? 'notify-send', via: options.via ?? 'wsl2' }
  }
  return unavailable(options.failure.reason, options.failure.detail, 'noLocal')
}

/**
 * 从 WSL2 发一条通知：优先 Windows 宿主 toast，失败再试 WSL 内的本地通道。
 *
 * 宿主命令逐个探测能力、逐个尝试：PowerShell 7 能力不足时自动落到
 * PowerShell 5.1，只有 cmd 时直接给出「不可实现」的提示。
 * @param title - 已加 emoji 的标题。
 * @param body - 正文。
 * @param appId - 系统里显示的应用名。
 * @param options.probe - 已完成的探测结果；省略时现场探测。
 * @param options.show - toast 执行器，默认 {@link showToast}。
 * @param options.probeCapability - 能力探测器，默认内部实现。
 * @param options.local - 本地通道，默认 {@link notifyLinux}。
 * @param options.localAvailable - 本地通道是否存在；省略时按 PATH 判断。
 * @param options.exec - 子进程执行器，测试可替换。
 * @param options.toWindowsPath - 路径翻译器，测试可替换。
 * @returns 通道结果；`ok: false` 时带 `detail` 与 `hint`。
 */
export async function notifyWsl(title, body, appId, options = {}) {
  const probe = options.probe ?? detectWsl(options.detect)
  const local = options.local ?? notifyLinux
  const localAvailable = options.localAvailable ?? (findExecutable('notify-send') !== undefined)
  const fallbackBase = { local, localAvailable, title, body, appId }

  // WSL1 不在本次支持范围：保持原来的本地尝试，失败时明确提示升级。
  if (probe.version === '1') {
    return fallbackToLocal({
      ...fallbackBase,
      via: 'wsl1',
      failure: { reason: 'wsl1', detail: 'WSL1 is not supported' },
    })
  }

  if (probe.interop === false) {
    return fallbackToLocal({
      ...fallbackBase,
      failure: { reason: 'interopOff', detail: 'WSL interop is disabled' },
    })
  }

  const shells = Array.isArray(probe.shells) ? probe.shells : []
  if (shells.length === 0) {
    return fallbackToLocal({
      ...fallbackBase,
      failure: {
        reason: 'noHost',
        detail: `no pwsh.exe, powershell.exe or cmd.exe under the Windows mounts; envForwarded=${probe.envForwarded === true}`,
      },
    })
  }

  // 先确认每个候选真的能加载 WinRT 类型；cmd 与 PowerShell 7 会在这里被筛掉。
  const capable = []
  let unsupported = 0
  let unsupportedDetail
  for (const shell of shells) {
    if (shell.kind === 'cmd') continue
    const capability = await (options.probeCapability ?? probeCapability)(shell, { exec: options.exec })
    if (capability.ok) {
      capable.push(shell)
    } else {
      unsupported += 1
      unsupportedDetail = capability.detail
    }
  }

  if (capable.length === 0) {
    // 有 PowerShell 但都加载不了 WinRT，与「只有 cmd」要分开提示。
    const reason = unsupported > 0 ? 'noWinRT' : 'cmdOnly'
    return fallbackToLocal({
      ...fallbackBase,
      failure: {
        reason,
        detail: `tried ${shells.map((shell) => `${shell.kind}:${shell.path}`).join(', ')}${unsupportedDetail === undefined ? '' : `; ${unsupportedDetail}`}`,
      },
    })
  }

  const translate = options.toWindowsPath
    ?? ((linuxPath) => toWindowsPath(linuxPath, { exec: options.exec, distro: probe.distro }))
  const show = options.show ?? showToast
  const [iconSrcLight, iconSrcDark] = await Promise.all([
    translate(ICON_ON_LIGHT),
    translate(ICON_ON_DARK),
  ])
  // 两种 UNC 方言都给一份；复制脚本会依次尝试。
  const iconSrcLightAlt = alternateUncPath(iconSrcLight)
  const iconSrcDarkAlt = alternateUncPath(iconSrcDark)

  let lastDetail
  // 失败原因默认是泛化的发送失败；系统开关关闭时换成专用原因，提示才对得上。
  let lastReason = 'toastFailed'
  for (const shell of capable) {
    const result = await show({
      powershell: shell.path,
      payload: {
        title,
        body,
        appId,
        aumid: AUMID,
        iconSrcLight,
        iconSrcDark,
        iconSrcLightAlt,
        iconSrcDarkAlt,
        iconNameLight: TEMP_ICON_LIGHT,
        iconNameDark: TEMP_ICON_DARK,
      },
        exec: options.exec,
    })
    if (result.ok) {
      return { ok: true, platform: 'linux', channel: 'windows-toast', via: 'wsl2', shell: shell.kind, distro: probe.distro }
    }
    if (result.reason === 'toastDisabled') lastReason = 'toastDisabled'
    lastDetail = result.detail ?? lastDetail
  }

  return fallbackToLocal({
    ...fallbackBase,
    failure: { reason: lastReason, detail: lastDetail ?? 'PowerShell failed' },
  })
}
