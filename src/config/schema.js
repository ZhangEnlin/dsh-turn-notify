/**
 * 插件 Config 的 schema。
 *
 * 本地目录安装的 bundle 会被软链进 profile，Node 因此从插件真实目录解析裸导入，
 * 而那里没有 DSH 自带的 `@deepseek-ai/schemastery`。所以这里从 CLI 入口、
 * profile 目录或宿主安装位置反查宿主自己的那一份——schemastery 的 schema 是
 * 鸭子类型（`~standard.vendor`），Loader 与设置服务照收，不需要是同一个模块实例。
 *
 * 找不到宿主副本时 `Config` 为 undefined：插件仍按 profile patch 与
 * {@link DEFAULTS} 工作，只是没有 schema 驱动的设置页。
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve as resolvePath } from 'node:path'
import process from 'node:process'
import { DEFAULTS } from './values.js'

/**
 * 候选的模块解析基准，按"最可能命中"排序。
 * @returns 供 `createRequire` 使用的文件路径列表。
 */
function schemaBases() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const bases = []
  // 运行中的 CLI 入口（`<dsh>/lib/bin.js`）能解析到随包发布的依赖。
  if (process.argv[1]) bases.push(process.argv[1])
  bases.push(join(home, 'profiles', 'web', 'package.json'))
  bases.push(join(home, 'profiles', 'package.json'))
  bases.push(join(process.cwd(), 'noop.js'))
  return bases
}

/**
 * 尝试用一份候选基准加载 schemastery。
 * @param base - 文件路径或目录。
 * @returns 可用的 schemastery 工厂，或 undefined。
 */
function tryLoad(base) {
  try {
    const candidate = existsSync(base) ? base : join(base, 'noop.js')
    const loaded = createRequire(candidate)('@deepseek-ai/schemastery')
    return loaded && typeof loaded.object === 'function' ? loaded : undefined
  } catch {
    // 这个基准没有那份包；换下一个。
    return undefined
  }
}

/**
 * 从 CLI 入口向上查找随包发布的 schemastery。
 * @returns 可用的 schemastery 工厂，或 undefined。
 */
function walkUpSchemaFactory() {
  let directory = process.argv[1] ? dirname(resolvePath(process.argv[1])) : undefined
  while (directory !== undefined) {
    const marker = join(directory, 'node_modules', '@deepseek-ai', 'schemastery', 'package.json')
    if (existsSync(marker)) {
      const loaded = tryLoad(marker)
      if (loaded !== undefined) return loaded
    }
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return undefined
}

/**
 * 定位宿主的 schemastery：先试固定基准，再沿 CLI 入口向上走。
 * @returns 可用的 schemastery 工厂，或 undefined。
 */
function loadSchemaFactory() {
  for (const base of schemaBases()) {
    const loaded = tryLoad(base)
    if (loaded !== undefined) return loaded
  }
  return walkUpSchemaFactory()
}

/** 宿主的 schemastery 工厂；探测失败时为 undefined。 */
const z = loadSchemaFactory()

/**
 * Volatile 字段：设置文档只投影这些字段，且改动无需重启就能进入运行中的插件。
 * `null` 表示宿主没有可用的 schemastery。
 */
export const Config = z === undefined ? undefined : z.object({
  enabled: z.boolean().default(DEFAULTS.enabled).volatile()
    .description('Send a desktop notification when a turn finishes answering, when DSH asks a question, and when a tool needs approval.'),
  delayMs: z.natural().min(0).max(60000).default(DEFAULTS.delayMs).volatile()
    .description('Milliseconds to wait before a toast; a turn that starts, an answer, or a decision in the meantime cancels it.'),
  maxBodyChars: z.natural().min(20).max(1000).default(DEFAULTS.maxBodyChars).volatile()
    .description('Maximum characters of the answer excerpt or question shown in the notification body.'),
  titlePrefix: z.string().default(DEFAULTS.titlePrefix).volatile()
    .description('Fallback notification title when neither the workspace name nor a session title is known.'),
  showWorkspace: z.boolean().default(DEFAULTS.showWorkspace).volatile()
    .description('Lead the notification title with the workspace name in square brackets, followed by the session title.'),
  titleGraceMs: z.natural().min(0).max(30000).default(DEFAULTS.titleGraceMs).volatile()
    .description('Extra milliseconds a first-turn toast may wait for the generated session title instead of announcing the fallback title.'),
  notifyOn: z.array(z.string()).default([...DEFAULTS.notifyOn]).volatile()
    .description('Turn end reasons that notify: completed, error, max-tokens, blocked, aborted, interrupted, forked.'),
  skipSubagents: z.boolean().default(DEFAULTS.skipSubagents).volatile()
    .description('Skip sessions created as subagent children.'),
  appId: z.string().default(DEFAULTS.appId).volatile()
    .description('Application name the OS attributes the notification to.'),
  fallbackBody: z.string().default(DEFAULTS.fallbackBody).volatile()
    .description('Body used when the answer has no prose, such as a code-only reply.'),
  notifyOnQuestion: z.boolean().default(DEFAULTS.notifyOnQuestion).volatile()
    .description('Notify when ask_user_question stops the turn to wait for your answer.'),
  notifyOnApproval: z.boolean().default(DEFAULTS.notifyOnApproval).volatile()
    .description('Notify when a tool call asks you to approve it.'),
})
