// Manual channel check: show one real native notification for this platform and
// report the outcome. Unlike smoke-test.mjs this never dry-runs, so a visible
// toast proves the OS channel works, including its title emoji and whale logo.
// Pass a kind as the first argument (`question`, `error`, …) to preview that
// variant; the default is a completed turn. Exits non-zero when the platform has
// no notification channel.
import { EMOJI } from '../src/notify/emoji.js'
import { notify } from '../src/notify/index.js'

const kind = process.argv[2] ?? 'completed'
if (EMOJI[kind] === undefined) {
  console.warn(`unknown kind "${kind}"; known kinds: ${Object.keys(EMOJI).join(', ')}`)
}

const result = await notify({
  title: '[turn-notify] 通知通道自检',
  body: '看到这条说明系统通知可用',
  appId: 'DeepSeek Harness',
  kind,
})
console.log('channel:', JSON.stringify(result))
process.exitCode = result.ok ? 0 : 1
