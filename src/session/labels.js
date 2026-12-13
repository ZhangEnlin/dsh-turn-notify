/**
 * 通知标题：`[工作区名] 会话标题`。
 *
 * 标题在**发送那一刻**才读，所以 agent 在首轮生成的标题、或之后手动重命名的
 * 标题，都会用在这一条通知上。所有 Host 服务都是可选依赖：服务缺失、正在关闭
 * 或抛错时退回下一个候选，绝不让一次标题查询挡住通知。
 */
import { basename, resolve as resolvePath } from 'node:path'
import process from 'node:process'

/**
 * 解析一个可选的 Host 服务。
 * @param ctx - Host 插件上下文。
 * @param name - 服务名。
 * @returns 服务实例，或 undefined。
 */
export function serviceOf(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/**
 * 读一个会话已提交的标题值。
 *
 * 标题服务返回不可变快照（`{ title, source, … }`）；更老的宿主返回裸字符串，
 * 所以两种形状都接受。
 * @param ctx - Host 插件上下文。
 * @param session - 拥有该标题的会话。
 * @returns 快照、旧式字符串，或 undefined。
 */
export function sessionTitleSnapshot(ctx, session) {
  try {
    const service = serviceOf(ctx, 'sessionTitle')
    return service && typeof service.get === 'function' ? service.get(session) : undefined
  } catch {
    return undefined
  }
}

/**
 * 读会话标题文本，以及「标题是否还是兜底值」。
 * @param ctx - Host 插件上下文。
 * @param session - 会话。
 * @returns 标题文本（未知时为空串）与兜底标记。
 */
export function sessionTitleOf(ctx, session) {
  const value = sessionTitleSnapshot(ctx, session)
  if (typeof value === 'string') return { title: value, fallback: false }
  if (value && typeof value.title === 'string') {
    return { title: value.title, fallback: Boolean(value.source && value.source.kind === 'fallback') }
  }
  return { title: '', fallback: false }
}

/**
 * 按宿主文件系统的习惯比较两个目录。
 * @param left - 目录路径。
 * @param right - 目录路径。
 * @returns 指向同一目录时为 true。
 */
export function sameDirectory(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left || !right) return false
  const normalize = (value) => {
    let resolved = resolvePath(value)
    while (resolved.length > 1 && /[\\/]$/u.test(resolved)) resolved = resolved.slice(0, -1)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  try {
    return normalize(left) === normalize(right)
  } catch {
    return false
  }
}

/**
 * 会话所属工作区的名字：优先用持久注册表的显示名（面板里改过名也跟得上），
 * 其次用会话工作目录的最后一段，都没有时为空串。
 * @param ctx - Host 插件上下文。
 * @param session - 待定位的会话。
 * @returns 工作区名或空串。
 */
export function workspaceNameOf(ctx, session) {
  const cwd = session && session.header ? session.header.cwd : undefined
  const registry = serviceOf(ctx, 'workspaceRegistry')
  try {
    if (registry && typeof registry.list === 'function') {
      const workspaces = registry.list()
      if (Array.isArray(workspaces)) {
        const member = workspaces.find((workspace) => workspace && Array.isArray(workspace.sessionIds)
          && workspace.sessionIds.includes(session.id))
        const located = member ?? (typeof cwd === 'string' && cwd
          ? workspaces.find((workspace) => workspace && sameDirectory(workspace.path, cwd))
          : undefined)
        const title = located && typeof located.title === 'string' ? located.title.trim() : ''
        if (title) return title
      }
    }
  } catch {
    // 正在关闭的注册表不该让通知失败。
  }
  return typeof cwd === 'string' && cwd ? basename(cwd) : ''
}

/**
 * 拼出所有通知共用的标题。
 * @param ctx - Host 插件上下文。
 * @param session - 通知所属会话。
 * @param options.showWorkspace - 是否带工作区名。
 * @param options.fallbackPrefix - 两个名字都取不到时的兜底标题。
 * @returns 通知标题。
 */
export function sessionHeading(ctx, session, options) {
  const parts = []
  if (options.showWorkspace) {
    const workspace = workspaceNameOf(ctx, session)
    if (workspace) parts.push(`[${workspace}]`)
  }
  const title = sessionTitleOf(ctx, session).title
  if (title) parts.push(title)
  return parts.length === 0 ? options.fallbackPrefix : parts.join(' ')
}
