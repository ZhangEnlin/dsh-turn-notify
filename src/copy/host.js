/**
 * Host 端文案。
 *
 * Host 侧没有 locale 服务，所以语言跟随进程区域（`DSH_LANG`、`LC_ALL`、
 * `LC_MESSAGES`、`LANG`，都取不到时用 `Intl` 的区域）。文案只在模块加载时
 * 求值一次，因为进程生命周期内区域不会变。
 */
import process from 'node:process'
import { isNotificationKind } from '../notify/emoji.js'

/**
 * 进程区域是否以中文为首选。
 * @returns 使用中文文案时为 true。
 */
function prefersChinese() {
  const raw = process.env.DSH_LANG ?? process.env.LC_ALL ?? process.env.LC_MESSAGES ?? process.env.LANG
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

/** 两种询问提示的措辞，以及设置页测试按钮的样例句。 */
export const COPY = prefersChinese() ? {
  question: '需要你的回答',
  approval: '需要你的确认',
  colon: '：',
  separator: '；',
  options: (labels) => `（${labels.join(' / ')}）`,
  testTitle: '测试通知',
  // 每种类型一条样例句：测试按钮发的是这类通知真实的措辞，预览才像真事件。
  testBodies: {
    completed: '这是一条测试通知：DSH 正常结束一轮回答时会发出这样的提醒。',
    error: '这是一条测试通知：一轮回答出错时会发出这样的提醒。',
    'max-tokens': '这是一条测试通知：回答被截断时会发出这样的提醒。',
    blocked: '这是一条测试通知：一轮回答被阻塞时会发出这样的提醒。',
    aborted: '这是一条测试通知：一轮回答被取消时会发出这样的提醒。',
    interrupted: '这是一条测试通知：一轮回答被中断时会发出这样的提醒。',
    forked: '这是一条测试通知：会话分叉结束时会发出这样的提醒。',
    question: '这是一条测试通知：DSH 停下来等待你回答时会发出这样的提醒。',
    approval: '这是一条测试通知：DSH 停下来等待你确认时会发出这样的提醒。',
  },
} : {
  question: 'Waiting for your answer',
  approval: 'Approval needed',
  colon: ': ',
  separator: '; ',
  options: (labels) => ` (${labels.join(' / ')})`,
  testTitle: 'Test notification',
  testBodies: {
    completed: 'This is a test notification: this is how a finished turn looks.',
    error: 'This is a test notification: this is how a failed turn looks.',
    'max-tokens': 'This is a test notification: this is how a truncated answer looks.',
    blocked: 'This is a test notification: this is how a blocked turn looks.',
    aborted: 'This is a test notification: this is how an aborted turn looks.',
    interrupted: 'This is a test notification: this is how an interrupted turn looks.',
    forked: 'This is a test notification: this is how a turn ended by a fork looks.',
    question: 'This is a test notification: this is how a pending question looks.',
    approval: 'This is a test notification: this is how a pending approval looks.',
  },
}

/** 授权通知里工具名与原因之间的分隔符。 */
export const DETAIL_SEPARATOR = ' — '

/**
 * 取出某类型的测试样本。
 *
 * 可接受的类型就是通道自己的 emoji 键，因此设置页永远无法请求一个发送端
 * 不会装饰的类型。
 * @param kind - 设置页传来的通知类型。
 * @returns 标题后缀与正文，未知类型返回 undefined。
 */
export function testNotification(kind) {
  if (!isNotificationKind(kind)) return undefined
  const body = Object.prototype.hasOwnProperty.call(COPY.testBodies, kind) ? COPY.testBodies[kind] : undefined
  return body === undefined ? undefined : { title: COPY.testTitle, body }
}
