/**
 * 插件配置的默认值与读取器。
 *
 * Config 的每个字段都是 volatile 字段：`apply` 收到的是活引用（`{ get() }`），
 * 设置页的改动会在下一次读取时生效。这里把"活引用 → 可信值"的转换收成一份，
 * 并让 schema 的默认值和运行期兜底共用 {@link DEFAULTS}，避免两处漂移。
 *
 * 读取器一律容错：字段缺失、类型不符、引用已失效都退回默认值，
 * 因为一条坏配置不该让通知链路整体失效。
 */

/** 所有配置字段的默认值，是 schema 默认值与运行期兜底的唯一来源。 */
export const DEFAULTS = Object.freeze({
  enabled: true,
  delayMs: 600,
  maxBodyChars: 160,
  titlePrefix: 'DSH',
  showWorkspace: true,
  titleGraceMs: 3000,
  // DSH 能结束一轮的全部原因，所以全新安装会听到第一次回答、一次中断和一次分叉。
  notifyOn: Object.freeze(['completed', 'interrupted', 'forked']),
  skipSubagents: true,
  appId: 'DeepSeek Harness',
  fallbackBody: '回答已完成',
  notifyOnQuestion: true,
  notifyOnApproval: true,
})

/**
 * 读取一个字段的原始值：volatile 引用取其当前值，普通值原样返回。
 * @param config - Loader 传入的 Config 实例，可能为 undefined。
 * @param key - 字段名。
 * @returns 字段值，或 undefined。
 */
function rawValue(config, key) {
  const holder = config === undefined || config === null ? undefined : config[key]
  if (holder === undefined || holder === null) return undefined
  if (typeof holder.get !== 'function') return holder
  try {
    return holder.get()
  } catch {
    // 引用在重载窗口内可能已经失效；当作未设置。
    return undefined
  }
}

/**
 * 读一个布尔开关。
 * @param config - Config 实例。
 * @param key - 布尔字段名。
 * @returns 布尔值，非法值退回默认值。
 */
export function readFlag(config, key) {
  const value = rawValue(config, key)
  return typeof value === 'boolean' ? value : DEFAULTS[key]
}

/**
 * 读一个非负整数（毫秒、字数上限等）。
 * @param config - Config 实例。
 * @param key - 数字字段名。
 * @returns 取整后的非负整数，非法值退回默认值。
 */
export function readCount(config, key) {
  const value = Number(rawValue(config, key))
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : DEFAULTS[key]
}

/**
 * 读一个非空文本字段。
 * @param config - Config 实例。
 * @param key - 文本字段名。
 * @returns 修剪后的文本，空值退回默认值。
 */
export function readText(config, key) {
  const value = rawValue(config, key)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULTS[key]
}

/**
 * 读"通知时机"清单里的回答结束原因。
 *
 * 合法数组即使为空也是权威值：设置页会就地提示，而"一条都不通知"必须能做到。
 * 只有形状不合法时才退回默认集。
 * @param config - Config 实例。
 * @returns 非空的结束原因字符串数组（可能为空数组）。
 */
export function readReasons(config) {
  const value = rawValue(config, 'notifyOn')
  if (!Array.isArray(value)) return DEFAULTS.notifyOn
  return value.filter((kind) => typeof kind === 'string' && kind !== '')
}
