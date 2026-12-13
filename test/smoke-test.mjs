// Offline self-test of the Host half: drives index.js with a stub ctx and fake
// sessions, so the real listener wiring, volatile Config reads, prompt prose,
// excerpt cleaning and the notify call path all execute. The platform channel is
// dry-run (`DSH_TURN_NOTIFY_DRY`) so this test can count what would be shown:
// a finished turn, an unanswered question, and a timed-out question that stays
// answerable, plus the two first-turn heading paths — plus every silent case.
// Run `node test/channel-test.mjs` for the one real toast.
// Host copy is evaluated once, from DSH_LANG/LC_*/LANG, when its module loads.
// Pin the language before importing the plugin so this self-test asserts the
// same strings on every machine, regardless of the caller's locale.
process.env.DSH_LANG = 'zh_CN.UTF-8'
const { apply } = await import('../index.js')
const { Config } = await import('../src/config/schema.js')
const { approvalBody, questionBody } = await import('../src/session/prompts.js')

const say = console.log.bind(console)
const shown = []
const DRY_PREFIX = '[turn-notify] dry run: '
process.env.DSH_TURN_NOTIFY_DRY = '1'
console.log = (...args) => {
  const line = String(args[0] ?? '')
  if (line.startsWith(DRY_PREFIX)) shown.push(line.slice(DRY_PREFIX.length))
  say(...args)
}

// Prompt prose is derived from the committed events: raw model arguments and
// approval payloads become one readable line.
const asked = questionBody(JSON.stringify({ questions: [
  { id: 'q1', question: '要先跑哪种模式的测试？', options: [{ label: '冒烟' }, { label: '全量' }] },
  { id: 'q2', question: '跑完要顺手更新 README 吗？' },
] }), 160)
say('question body:', asked)
if (!asked.includes('要先跑哪种模式的测试？')) throw new Error('question text missing from the prompt body')
if (!asked.includes('冒烟') || !asked.includes('全量')) throw new Error('option labels missing from the prompt body')
if (!asked.includes('跑完要顺手更新 README 吗？')) throw new Error('second question missing from the prompt body')
if (questionBody('{not json', 160) !== '') throw new Error('malformed arguments must produce no prompt body')
if (questionBody('{"questions":[]}', 160) !== '') throw new Error('an empty question batch must produce no prompt body')

const confirm = approvalBody({ toolName: 'Bash', reason: '这条命令会写到工作区之外' }, 160)
say('approval body:', confirm)
if (!confirm.includes('Bash')) throw new Error('tool name missing from the approval body')
if (!confirm.includes('这条命令会写到工作区之外')) throw new Error('reason missing from the approval body')
if (!approvalBody({ toolName: 'Bash' }, 160).includes('Bash')) throw new Error('a reasonless approval must still name the tool')

// The two Host services the heading reads: a workspace registry that owns one
// of the sessions, and a title service answering with the same immutable
// snapshot the shipped one returns (`{ title, source, … }`).
const workspaces = [
  { id: 'ws-demo', path: 'D:/Work/demo-workspace', title: 'demo-workspace', sessionIds: ['session-test'] },
]
const titles = new Map()
const listeners = []
// The Settings page's test channel: `apply` registers it through `ctx.inject`,
// so the stub answers both injected services and keeps the handler.
const rpcHandlers = new Map()
const ctx = {
  get: (name) => {
    if (name === 'workspaceRegistry') return { list: () => workspaces }
    if (name === 'sessionTitle') {
      return { get: (session) => titles.get(session && session.id) }
    }
    return undefined
  },
  on: (name, listener) => {
    if (name !== 'session/event') throw new Error(`unexpected event ${name}`)
    listeners.push(listener)
    return () => {}
  },
  effect: (factory, label) => {
    const dispose = factory()
    return () => {
      dispose()
      say(`disposed: ${label}`)
    }
  },
  inject: (names, callback) => {
    for (const name of names) {
      if (name !== 'connection' && name !== 'webServer') throw new Error(`unexpected injection ${name}`)
    }
    // The injected scope owns its own effects, exactly like a real fiber.
    callback({
      connection: {
        rpc: {
          handle: (channel, handler) => {
            rpcHandlers.set(channel, handler)
            return () => Promise.resolve()
          },
        },
      },
      effect: (factory, label) => {
        const dispose = factory()
        return () => {
          void dispose()
          say(`disposed: ${label}`)
        }
      },
    })
    return () => {}
  },
}

// Parsed Config: exactly what `apply` receives from the Loader, where every
// field is a live volatile reference.
const config = Config({ delayMs: 200, maxBodyChars: 30 })
if (typeof config.delayMs.get !== 'function') throw new Error('delayMs is not a volatile reference')
if (config.delayMs.get() !== 200) throw new Error(`unexpected delay: ${config.delayMs.get()}`)
if (config.notifyOn.get()[0] !== 'completed') throw new Error('notifyOn default is wrong')
// 0.3 added two more turn end reasons; both default to on so a fresh install
// hears about an interrupted or forked turn.
if (!config.notifyOn.get().includes('interrupted')) throw new Error('notifyOn must default to interrupted')
if (!config.notifyOn.get().includes('forked')) throw new Error('notifyOn must default to forked')
if (config.notifyOnQuestion.get() !== true) throw new Error('notifyOnQuestion default is wrong')
if (config.notifyOnApproval.get() !== true) throw new Error('notifyOnApproval default is wrong')
if (config.showWorkspace.get() !== true) throw new Error('showWorkspace default is wrong')
if (config.titleGraceMs.get() !== 3000) throw new Error(`unexpected title grace: ${config.titleGraceMs.get()}`)

apply(ctx, config)
const session = { id: 'session-test', header: {} }
const emit = (event) => listeners[0](session, event)
const questionCall = (callId, question) => ({
  type: 'tool/call',
  data: {
    callId,
    name: 'ask_user_question',
    arguments: JSON.stringify({ questions: [{ id: 'q1', question }] }),
  },
})
const answer = (text) => ({
  type: 'assistant/message',
  data: { message: { content: [{ type: 'text', text }] } },
})
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The finished turn runs in a workspace whose registry entry owns it, and it
// already carries a generated title: the heading reads `[workspace] title`.
titles.set('session-test', { title: '插件链路自检', source: { kind: 'provider' } })
emit({
  type: 'assistant/message',
  data: { message: { content: [
    { type: 'text', text: '## 结论' },
    { type: 'text', text: '插件链路已跑通，正文里的 [链接](https://example.com) 会被清洗，并且按 volatile 配置截断。' },
    { type: 'tool-call' },
  ] } },
})
emit({ type: 'turn/end', data: { reason: { kind: 'completed' } } })

// A prompt question that nobody answers must toast after the prompt delay, and
// its workspace name falls back to the session's own directory segment.
const asking = { id: 'session-asking', header: { cwd: 'D:/Work/fallback-name' } }
listeners[0](asking, questionCall('call-1', '要按方案 A 还是 B？'))

// Answered inside the delay: the settle event cancels the toast.
const answered = { id: 'session-answered', header: {} }
listeners[0](answered, questionCall('call-2', '这个问题会在延迟内被回答'))
listeners[0](answered, {
  type: 'tool/result',
  data: { message: { toolCallId: 'call-2', content: [{ type: 'text', text: '{"answers":[]}' }] } },
})

// A late client reply (timed question) also settles it.
const replied = { id: 'session-replied', header: {} }
listeners[0](replied, questionCall('call-3', '这个问题会被补答'))
listeners[0](replied, {
  type: 'user/message',
  data: { source: { kind: 'user-question-reply', callId: 'call-3', outcome: 'answered' }, content: [] },
})

// An approval decided inside the delay stays silent.
const approved = { id: 'session-approved', header: {} }
listeners[0](approved, { type: 'approval/asked', data: { id: 'approval-1', toolName: 'Bash', reason: '需要写入工作区外' } })
listeners[0](approved, { type: 'approval/decided', data: { id: 'approval-1', outcome: 'allowed-once' } })

// A timed question that only hit its foreground window is still answerable, so
// its pending result must not cancel the toast.
const timed = { id: 'session-timed', header: {} }
listeners[0](timed, questionCall('call-7', '超时了但还等你回答的问题'))
listeners[0](timed, {
  type: 'tool/result',
  data: { message: { toolCallId: 'call-7', content: [{ type: 'text', text: '{"pending":true,"callId":"call-7"}' }] } },
})

// A subagent turn must stay silent, and so must a question asked in one.
const child = { id: 'child', header: { origin: 'subagent' } }
listeners[0](child, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'child answer' }] } } })
listeners[0](child, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
listeners[0](child, questionCall('call-4', '子 agent 里不该弹这条'))

// A turn whose reason is not selected must stay silent.
const skipped = { id: 'skipped', header: {} }
listeners[0](skipped, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'aborted answer' }] } } })
listeners[0](skipped, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })

// A volatile update in place must be visible to the next event: a field
// reference is any object with `get()`, so the switches below stand in for the
// loader's `updateVolatile`.
let questionOn = false
config.notifyOnQuestion = { get: () => questionOn }
const mutedQuestion = { id: 'session-muted-question', header: {} }
listeners[0](mutedQuestion, questionCall('call-5', '关掉询问提示后不该弹'))
questionOn = true

let enabled = true
config.enabled = { get: () => enabled }
enabled = false
const disabled = { id: 'disabled', header: {} }
listeners[0](disabled, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'muted answer' }] } } })
listeners[0](disabled, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
listeners[0](disabled, questionCall('call-6', '总开关关掉后不该弹'))
enabled = true

// First turn whose only committed title is the deterministic fallback: the toast
// waits for the generated title instead of announcing the prompt text.
const firstTurn = { id: 'session-first', header: { cwd: 'D:/Work/first-turn' } }
listeners[0](firstTurn, { type: 'user/message', data: { source: { kind: 'user' }, content: [] } })
titles.set('session-first', { title: '帮我看下日志', source: { kind: 'fallback' } })
listeners[0](firstTurn, answer('第一轮回答正文'))
listeners[0](firstTurn, { type: 'turn/end', data: { reason: { kind: 'completed' } } })

await sleep(400)
if (shown.some((line) => line.includes('第一轮回答正文'))) {
  throw new Error('a first-turn toast must wait for the generated title')
}

// The title event releases it, and the toast carries the generated title.
titles.set('session-first', { title: '日志排查', source: { kind: 'provider' } })
listeners[0](firstTurn, {
  type: 'session/title',
  data: { title: '日志排查', messageSeqs: [1], source: { kind: 'provider', provider: 'test' } },
})
await sleep(150)

// A title that never arrives must not hold the toast past its grace.
config.titleGraceMs = { get: () => 250 }
const staleTurn = { id: 'session-stale-title', header: { cwd: 'D:/Work/stale' } }
listeners[0](staleTurn, { type: 'user/message', data: { source: { kind: 'user' }, content: [] } })
titles.set('session-stale-title', { title: '迟到标题', source: { kind: 'fallback' } })
listeners[0](staleTurn, answer('标题没生成出来的回答'))
listeners[0](staleTurn, { type: 'turn/end', data: { reason: { kind: 'completed' } } })

// An interrupted turn is one of the two reasons 0.3 added, and it ships with its
// own title emoji like every other kind.
const interruptedTurn = { id: 'session-interrupted', header: { cwd: 'D:/Work/interrupted' } }
titles.set('session-interrupted', { title: '被打断的一轮', source: { kind: 'provider' } })
listeners[0](interruptedTurn, answer('被打断的回答正文'))
listeners[0](interruptedTurn, { type: 'turn/end', data: { reason: { kind: 'interrupted' } } })

await sleep(800)
console.log = say

// Six prompts may reach the channel: the finished turn, one unanswered
// question, one timed-out question that stays answerable, the first-turn toast
// released by its generated title, the one that outlived its grace, and the
// interrupted turn. Every settled, muted, or disabled case above must not.
const lineFor = (needle) => shown.find((line) => line.includes(needle))
say(`delivered ${shown.length} toast(s):`)
for (const line of shown) say(`  - ${line}`)
if (shown.length !== 6) throw new Error(`expected 6 delivered toasts, got ${shown.length}`)

const finished = lineFor('插件链路已跑通')
if (finished === undefined) throw new Error('the finished turn was not delivered')
if (!finished.startsWith('✅ [demo-workspace] 插件链路自检 | ')) {
  throw new Error(`the finished turn lost its workspace/title heading: ${finished}`)
}
if (!finished.includes('…')) throw new Error('the volatile body limit did not truncate the answer')

const question = lineFor('要按方案 A 还是 B？')
if (question === undefined) throw new Error('the unanswered question was not delivered')
if (!question.startsWith('❓ [fallback-name] | ')) {
  throw new Error(`the prompt heading must fall back to the cwd segment: ${question}`)
}

const timedOut = lineFor('超时了但还等你回答的问题')
if (timedOut === undefined) throw new Error('the timed-out but answerable question was not delivered')
if (!timedOut.startsWith('❓ DSH | ')) throw new Error(`the prefix fallback is missing: ${timedOut}`)

const held = lineFor('第一轮回答正文')
if (held === undefined) throw new Error('the held first-turn toast was never released')
if (!held.startsWith('✅ [first-turn] 日志排查 | ')) {
  throw new Error(`the held toast did not switch to the generated title: ${held}`)
}

const stale = lineFor('标题没生成出来的回答')
if (stale === undefined) throw new Error('the grace-expired toast was never delivered')
if (!stale.startsWith('✅ [stale] 迟到标题 | ')) {
  throw new Error(`the grace-expired toast lost its fallback heading: ${stale}`)
}

const interrupted = lineFor('被打断的回答正文')
if (interrupted === undefined) throw new Error('the interrupted turn was not delivered')
if (!interrupted.startsWith('⏸️ [interrupted] 被打断的一轮 | ')) {
  throw new Error(`the interrupted turn lost its emoji or heading: ${interrupted}`)
}

// The Settings page's test button: the channel refuses every caller that is not
// the owner page, refuses methods and kinds it does not serve, and otherwise
// sends one real notification through the same channel a turn uses. The
// switches deliberately play no part — the button shows the effect on purpose.
const testChannel = rpcHandlers.get('/turn-notify')
if (testChannel === undefined) throw new Error('the test channel was not registered')
const owner = { principal: { kind: 'owner' } }
const sendTest = (payload, peer = owner) => testChannel('test', payload, new AbortController().signal, peer)

const forbidden = await sendTest({ kind: 'completed' }, { principal: { kind: 'api' } })
if (forbidden.ok !== false || forbidden.error.code !== 'turn-notify/forbidden') {
  throw new Error(`a non-owner test request must be refused: ${JSON.stringify(forbidden)}`)
}
const wrongMethod = await testChannel('nope', { kind: 'completed' }, new AbortController().signal, owner)
if (wrongMethod.ok !== false || wrongMethod.error.code !== 'turn-notify/unknown-method') {
  throw new Error(`an unknown method must be refused: ${JSON.stringify(wrongMethod)}`)
}
const wrongKind = await sendTest({ kind: 'nope' })
if (wrongKind.ok !== false || wrongKind.error.code !== 'turn-notify/unknown-kind') {
  throw new Error(`an unknown kind must be refused: ${JSON.stringify(wrongKind)}`)
}

// Capture the dry-run line this one request produces; the six turn toasts above
// were already asserted, so this capture is scoped to the test call.
const testShown = []
console.log = (...args) => {
  const line = String(args[0] ?? '')
  if (line.startsWith(DRY_PREFIX)) testShown.push(line.slice(DRY_PREFIX.length))
}
const tested = await sendTest({ kind: 'approval' })
console.log = say
if (tested.ok !== true || tested.value.ok !== true || tested.value.platform !== 'dry-run') {
  throw new Error(`the test notification did not reach the channel: ${JSON.stringify(tested)}`)
}
if (testShown.length !== 1) throw new Error(`expected one test toast, got ${testShown.length}`)
if (!testShown[0].startsWith('🔐 DSH · 测试通知 | 这是一条测试通知：')) {
  throw new Error(`the test toast lost its heading or sample body: ${testShown[0]}`)
}
say('test channel ok')
say('smoke test ok')
