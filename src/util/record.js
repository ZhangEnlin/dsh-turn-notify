/**
 * 通用形状判定。
 *
 * 这个插件读取的所有外部数据（会话事件的 data、模型给的 arguments、RPC 的
 * payload）都是未经校验的 unknown，判定集中在这里，避免每个模块各写一份。
 */

/**
 * 是否是普通对象（排除 null 与数组）。
 * @param value - 任意值。
 * @returns 是普通对象时为 true。
 */
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 取对象上的字符串字段，去掉首尾空白；不是非空字符串时返回空串。
 * @param value - 任意值。
 * @param key - 字段名。
 * @returns 修剪后的字符串，或空串。
 */
export function textField(value, key) {
  if (!isRecord(value)) return ''
  const field = value[key]
  return typeof field === 'string' ? field.trim() : ''
}
