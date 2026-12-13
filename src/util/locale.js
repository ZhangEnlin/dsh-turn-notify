/**
 * 进程区域判断。
 *
 * Host 侧没有 locale 服务，语言只能跟随进程环境；这里把「是否首选中文」
 * 收成一处，供 Host 文案与平台提示共用，避免两套判断漂移。
 */
import process from 'node:process'

/**
 * 进程区域是否以中文为首选。
 *
 * 依次看 `DSH_LANG`、`LC_ALL`、`LC_MESSAGES`、`LANG`；都取不到时用 `Intl`
 * 的区域，再取不到就按非中文处理。
 * @param env - 环境变量表，默认当前进程。
 * @returns 使用中文文案时为 true。
 */
export function prefersChinese(env = process.env) {
  const raw = env.DSH_LANG ?? env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG
  let tag = typeof raw === 'string' ? raw.trim() : ''
  if (!tag) {
    try {
      tag = Intl.DateTimeFormat().resolvedOptions().locale
    } catch {
      tag = ''
    }
  }
  return /^zh([-_]|$)/i.test(tag)
}
