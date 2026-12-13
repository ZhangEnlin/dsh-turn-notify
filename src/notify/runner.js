/**
 * 子进程执行与可执行文件解析。
 *
 * 通知通道全靠短命的外部命令（PowerShell、osascript、notify-send、gsettings），
 * 这里统一收口三件事：不经过 shell 的参数数组、可取消的超时、以及只在 PATH
 * 里查找而不真的启动一次的方式探测可选命令。
 */
import { spawn } from 'node:child_process'
import { accessSync, constants as fsConstants } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

/** 一次辅助命令的默认上限：超过就杀掉，避免残留进程。 */
const DEFAULT_TIMEOUT_MS = 8000

/**
 * 启动一个短命辅助命令，按退出码收敛。
 *
 * 超时会主动终止子进程：通知链路上的一根卡死命令不该留下孤儿进程，
 * 也不该让下一次发送排在它后面。
 * @param command - 可执行文件。
 * @param args - 参数数组（从不经过 shell 插值）。
 * @param env - 追加的环境变量。
 * @param options.timeoutMs - 允许运行多久。
 * @param options.capture - 是否收集 stdout（主题探测需要）。
 * @param options.captureStderr - 是否收集 stderr（通道失败时用来给提示）。
 * @returns 是否成功退出，以及捕获到的 stdout、stderr 与失败时的错误码。
 */
export function run(command, args, env, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, capture = false, captureStderr = false } = options
  return new Promise((resolve) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    let code
    let child

    const settle = (ok, detail, errorCode) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok, detail, code: errorCode ?? code, stdout, stderr })
    }

    const timer = setTimeout(() => {
      try {
        child?.kill()
      } catch {
        // 已经退出或无法终止：超时的结论不变。
      }
      settle(false, 'timeout')
    }, timeoutMs)
    timer.unref?.()

    try {
      child = spawn(command, args, {
        env: { ...process.env, ...env },
        // 三个流分开决定：只有确实要诊断的通道才付 stderr 管道的代价。
        stdio: [
          'ignore',
          capture ? 'pipe' : 'ignore',
          captureStderr ? 'pipe' : 'ignore',
        ],
        windowsHide: true,
      })
    } catch (error) {
      settle(false, error?.message ?? String(error), error?.code)
      return
    }

    if (capture && child.stdout) {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => { stdout += chunk })
    }
    if (captureStderr && child.stderr) {
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => { stderr += chunk })
    }
    child.once('error', (error) => settle(false, error?.message ?? String(error), error?.code))
    child.once('exit', (exitCode) => {
      child.unref?.()
      code = exitCode ?? undefined
      settle(exitCode === 0, exitCode === 0 ? undefined : `exit code ${exitCode}`)
    })
  })
}

/**
 * 按 shell 的规则解析可执行文件，但不真的启动它。
 *
 * macOS 需要它在选择通道之前就知道 `terminal-notifier` 在不在：那个辅助工具
 * 是可选的，用"启动一次失败"来探测会让每条通知都付一次进程代价。
 * @param name - 可执行文件名。
 * @returns 绝对路径，或 PATH 里没有时为 undefined。
 */
export function findExecutable(name) {
  const searchPath = process.env.PATH ?? ''
  const separator = process.platform === 'win32' ? ';' : ':'
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter((ext) => ext !== '')
    : ['']
  for (const directory of searchPath.split(separator)) {
    if (!directory) continue
    for (const extension of extensions) {
      const candidate = join(directory, `${name}${extension}`)
      try {
        accessSync(candidate, fsConstants.X_OK)
        return candidate
      } catch {
        // 这里没有，继续找。
      }
    }
  }
  return undefined
}
