/**
 * 设置页的测试通道。
 *
 * 页面每点一次「测试」发一个请求，Host 弹一条真实通知并把系统答复回传，
 * 页面据此显示「已发送／失败＋原因」。
 *
 * 这个请求不写配置、不带其它权力，因此**不论总开关和该类型开关怎么设都放行**：
 * 按钮的用途就是先看效果，包括在通知还没打开之前。
 */
import { readText } from '../config/values.js'
import { testNotification } from '../copy/host.js'
import { isRecord } from '../util/record.js'

/** 设置页用的 RPC 通道。 */
export const TEST_CHANNEL = '/turn-notify'

/** 该通道唯一服务的方法。 */
export const TEST_METHOD = 'test'

/**
 * 构造一个 RPC 失败结果。
 * @param code - 稳定的错误码。
 * @param message - 给人看的原因。
 * @returns RPC 结果。
 */
function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * 在 Host 上注册测试通道。
 * @param ctx - Host 插件上下文。
 * @param options.config - Config 实例。
 * @param options.notify - 发送函数，与真实通知走同一个通道。
 */
export function registerTestChannel(ctx, options) {
  const { config, notify } = options

  // 通道需要连接层与 Web 服务；`tui` / `headless` 部署没有它们，也就没有设置页。
  ctx.inject(['connection', 'webServer'], (scope) => {
    scope.effect(() => scope.connection.rpc.handle(
      TEST_CHANNEL,
      async (endpoint, payload, signal, peer) => {
        // 测试通知会弹到人的桌面上，所以只允许本机 owner 页面发起。
        if (!peer || !peer.principal || peer.principal.kind !== 'owner') {
          return failure('turn-notify/forbidden', 'Test notifications require owner access.')
        }
        if (endpoint !== TEST_METHOD) {
          return failure('turn-notify/unknown-method', `Unknown method ${JSON.stringify(endpoint)}.`)
        }
        const kind = isRecord(payload) && typeof payload.kind === 'string' ? payload.kind : ''
        const sample = testNotification(kind)
        if (sample === undefined) {
          return failure('turn-notify/unknown-kind', `Unknown notification kind ${JSON.stringify(kind)}.`)
        }
        if (signal.aborted) {
          return failure('turn-notify/cancelled', 'The test request was cancelled.')
        }
        const result = await notify({
          title: `${readText(config, 'titlePrefix')} · ${sample.title}`,
          body: sample.body,
          appId: readText(config, 'appId'),
          kind,
        })
        // 平台没有可用通道是一个值，不是 RPC 失败：页面要把它显示出来。
        return { ok: true, value: result }
      },
    ), 'turn-notify: test channel')
  })
}
