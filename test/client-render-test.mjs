/**
 * Offline render check for the browser half: loads `client.js` with a stub
 * module loader, React hooks, and config form, then renders the registered
 * Settings section in its loading, ready, read-only, and error states.
 *
 * It proves the module registers, the component runs without reference errors,
 * and every control is wired to a form write. It does not prove visual output.
 *
 * The page copy follows the Client locale service when one exists and otherwise
 * falls back to the browser language; this harness pins that fallback to Chinese
 * so the assertions do not depend on the machine's locale.
 */
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'zh-CN' },
  configurable: true,
  writable: true,
})

const loaded = []
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded.push(definition)
    },
  },
}

/**
 * One hook slot per `useState` call. The stand-in keeps the setter functional so
 * a click's state transition can be read back after it settles, while the
 * component itself is rendered once per call like the real test always did.
 */
const hookSlots = []

/** Minimal React stand-in: elements are plain objects, hooks run synchronously. */
const react = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useState(initial) {
    const slot = { value: typeof initial === 'function' ? initial() : initial }
    slot.set = (next) => {
      slot.value = typeof next === 'function' ? next(slot.value) : next
    }
    hookSlots.push(slot)
    return [slot.value, slot.set]
  },
  useEffect: () => {},
  useCallback: (fn) => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
}

await import('../client.js')

if (loaded.length !== 1) throw new Error(`expected one module load, got ${loaded.length}`)
const definition = loaded[0]
if (definition.id !== '@forforio/dsh-turn-notify') throw new Error(`bad id: ${definition.id}`)

const registrations = []
const writes = []
// Requests the section sends to the Host's test channel.
const calls = []
const connection = {
  rpc: {
    call(channel, method, payload) {
      calls.push([channel, method, payload])
      return Promise.resolve({ ok: true, value: { ok: true, platform: 'dry-run' } })
    },
  },
}
const form = {
  dispose: async () => {},
  subscribe: () => () => {},
  set(field, value) {
    writes.push(['set', field, value])
    return Promise.resolve(true)
  },
  unset(field) {
    writes.push(['unset', field])
    return Promise.resolve(true)
  },
  getSnapshot() {
    return {
      status: 'ready',
      writable: true,
      revision: 3,
      value: {
        enabled: true,
        delayMs: 600,
        maxBodyChars: 160,
        titlePrefix: 'DSH',
        showWorkspace: true,
        titleGraceMs: 3000,
        notifyOn: ['completed'],
        skipSubagents: true,
        appId: 'DeepSeek Harness',
        fallbackBody: '回答已完成',
        notifyOnQuestion: true,
        notifyOnApproval: true,
      },
      user: { delayMs: 900 },
      base: {},
    }
  },
}

const ctx = {
  get: (name) => (name === 'connection' ? connection : undefined),
  configForms: { get: (namespace) => {
    if (namespace !== 'turn-notify') throw new Error(`unexpected namespace ${namespace}`)
    return form
  } },
  slots: {
    inject: (_name, register) => register(),
    register: (options, component) => {
      registrations.push({ options, component })
      return () => {}
    },
  },
  effect: (factory) => factory(),
}

const api = definition.factory((name) => {
  if (name !== 'react') throw new Error(`unexpected require: ${name}`)
  return react
})
if (typeof api.apply !== 'function') throw new Error('factory returned no apply')
if (!api.inject.includes('configForms') || !api.inject.includes('slots')) throw new Error('missing injections')

api.apply(ctx)

const section = registrations.find((entry) => entry.options.name === 'settings.section')
if (section === undefined) throw new Error('settings.section was not registered')
if (section.options.id !== 'turn-notify') throw new Error(`bad section id ${section.options.id}`)
if (section.options.order !== 25) throw new Error(`bad order ${section.options.order}`)
if (typeof section.options.label !== 'function') throw new Error('label must be a resolver function')
console.log('nav label:', section.options.label(), '| order:', section.options.order)

const icon = registrations.find((entry) => entry.options.name === 'settings.section.icon')
if (icon === undefined || icon.options.id !== 'turn-notify') throw new Error('settings icon was not registered')
console.log('icon node:', icon.component({ size: 16, active: true }).type)

/** Expand function components and collect every host element of one type. */
function collect(node, type, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, type, found)
    return found
  }
  if (node === null || typeof node !== 'object') return found
  if (typeof node.type === 'function') {
    collect(node.type(node.props), type, found)
    return found
  }
  if (node.type === type) found.push(node)
  collect(node.props && node.props.children, type, found)
  collect(node.children, type, found)
  return found
}

/** Expand function components so the whole tree becomes plain host elements. */
function expand(node) {
  if (Array.isArray(node)) return node.map(expand)
  if (node === null || typeof node !== 'object') return node
  if (typeof node.type === 'function') return expand(node.type(node.props))
  const props = node.props && node.props.children !== undefined
    ? { ...node.props, children: expand(node.props.children) }
    : node.props
  return { type: node.type, props, children: expand(node.children) }
}

/** Render one snapshot by re-stubbing the form, then report the tree shape. */
function render(label, patch, expect) {
  const original = form.getSnapshot
  form.getSnapshot = () => ({ ...original(), ...patch })
  const tree = section.component({ close: () => {} })
  form.getSnapshot = original
  const text = JSON.stringify(expand(tree))
  if (!text.includes(expect)) throw new Error(`${label}: expected "${expect}" in the rendered tree`)
  const inputs = collect(tree, 'input')
  const buttons = collect(tree, 'button').filter((node) => node.props.role === 'switch')
  const testButtons = collect(tree, 'button').filter((node) => node.props['data-test-kind'] !== undefined)
  const checks = inputs.filter((node) => node.props.type === 'checkbox')
  console.log(`${label}: inputs=${inputs.length} switches=${buttons.length} checkboxes=${checks.length} tests=${testButtons.length}`)
  return { tree, inputs, buttons, testButtons, checks }
}

const ready = render('ready', {}, '回答与询问通知')
if (ready.buttons.length !== 3) throw new Error(`expected 3 switches, got ${ready.buttons.length}`)
if (ready.checks.length !== 9) throw new Error(`expected 9 timing checkboxes, got ${ready.checks.length}`)
if (ready.testButtons.length !== 9) throw new Error(`expected 9 test buttons, got ${ready.testButtons.length}`)
if (ready.buttons.some((node) => node.props['data-test-kind'] !== undefined)) throw new Error('a switch must not be mistaken for a test button')
// Every type carries its own button, and no switch state gates it.
if (ready.testButtons[0].props['data-test-kind'] !== 'completed') throw new Error('the first test button must be the completed turn')
if (ready.testButtons.some((node) => node.props.disabled === true)) throw new Error('ready test buttons must all be enabled')

// Drive the switches and the timing list through the same handlers the page uses.
ready.buttons[0].props.onClick()
ready.buttons[1].props.onClick()
const timing = ready.checks
timing[1].props.onChange({ target: { checked: true } })
// The first seven boxes are turn end reasons; the last two are the prompts.
timing[7].props.onChange({ target: { checked: false } })
timing[8].props.onChange({ target: { checked: false } })
await Promise.resolve()
console.log('writes:', JSON.stringify(writes))
if (!writes.some(([op, field]) => op === 'set' && field === 'enabled')) throw new Error('switch did not write enabled')
if (!writes.some(([op, field, value]) => op === 'set' && field === 'showWorkspace' && value === false)) throw new Error('workspace switch did not write showWorkspace')
if (!writes.some(([op, field]) => op === 'set' && field === 'notifyOn')) throw new Error('timing checkbox did not write notifyOn')
if (!writes.some(([op, field, value]) => op === 'set' && field === 'notifyOnQuestion' && value === false)) throw new Error('prompt checkbox did not write notifyOnQuestion')
if (!writes.some(([op, field, value]) => op === 'set' && field === 'notifyOnApproval' && value === false)) throw new Error('approval checkbox did not write notifyOnApproval')

// Clearing every trigger is allowed but warned about.
const empty = render('nothing-selected', {
  value: { enabled: true, delayMs: 600, maxBodyChars: 160, titlePrefix: 'DSH', showWorkspace: true, titleGraceMs: 3000, notifyOn: [], skipSubagents: true, appId: 'DeepSeek Harness', fallbackBody: '回答已完成', notifyOnQuestion: false, notifyOnApproval: false },
}, '不会收到任何通知')
if (empty.checks.some((node) => node.props.checked)) throw new Error('nothing-selected must render every box unchecked')
// The point of a test is showing the effect, so a switched-off type stays testable.
if (empty.testButtons.some((node) => node.props.disabled === true)) {
  throw new Error('test buttons must stay enabled when no type is selected')
}

render('loading', { status: 'loading' }, '正在读取配置')
render('read-only', { writable: false }, '设置不可写')
render('conflict', { status: 'ready', writable: true, revision: undefined }, '回答与询问通知')

/** Find the state slot that recorded one kind's test outcome after a click. */
function testStateOf(kind) {
  for (const slot of hookSlots) {
    if (slot.value !== null && typeof slot.value === 'object' && slot.value[kind] !== undefined) return slot.value[kind]
  }
  return undefined
}

// Clicking one type's button asks the Host for exactly that kind, and the answer
// becomes that button's caption state.
hookSlots.length = 0
const clicked = render('ready', {}, '回答与询问通知')
clicked.testButtons[0].props.onClick()
await new Promise((resolve) => setTimeout(resolve, 0))
if (calls.length !== 1) throw new Error(`expected one test request, got ${calls.length}`)
const [channel, method, payload] = calls[0]
if (channel !== '/turn-notify' || method !== 'test' || payload.kind !== 'completed') {
  throw new Error(`unexpected test request: ${JSON.stringify(calls[0])}`)
}
const sentState = testStateOf('completed')
if (sentState === undefined || sentState.status !== 'sent') {
  throw new Error(`a successful test must report "sent": ${JSON.stringify(sentState)}`)
}

// The OS channel's own refusal is kept on that row instead of being lost.
connection.rpc.call = () => Promise.resolve({ ok: true, value: { ok: false, platform: 'win32', detail: 'timeout' } })
hookSlots.length = 0
const refused = render('ready', {}, '回答与询问通知')
refused.testButtons.find((node) => node.props['data-test-kind'] === 'approval').props.onClick()
await new Promise((resolve) => setTimeout(resolve, 0))
const refusedState = testStateOf('approval')
if (refusedState === undefined || refusedState.status !== 'failed') {
  throw new Error(`a refused test must report "failed": ${JSON.stringify(refusedState)}`)
}
if (refusedState.message !== 'timeout') {
  throw new Error(`a refused test must keep the platform reason: ${JSON.stringify(refusedState)}`)
}

// A channel result that carries a readable hint shows it first and keeps the raw
// system detail in parentheses, so "spawn notify-send ENOENT" is still traceable.
connection.rpc.call = () => Promise.resolve({
  ok: true,
  value: { ok: false, hint: 'WSL2 需要 Windows 侧 PowerShell', detail: 'spawn notify-send ENOENT' },
})
hookSlots.length = 0
const hinted = render('ready', {}, '回答与询问通知')
hinted.testButtons.find((node) => node.props['data-test-kind'] === 'question').props.onClick()
await new Promise((resolve) => setTimeout(resolve, 0))
const hintedState = testStateOf('question')
if (hintedState === undefined || hintedState.status !== 'failed') {
  throw new Error(`a hinted failure must report "failed": ${JSON.stringify(hintedState)}`)
}
if (!hintedState.message.startsWith('WSL2 需要 Windows 侧 PowerShell')) {
  throw new Error(`the readable hint must come first: ${JSON.stringify(hintedState)}`)
}
if (!hintedState.message.includes('spawn notify-send ENOENT')) {
  throw new Error(`the raw detail must be kept behind the hint: ${JSON.stringify(hintedState)}`)
}

// A page without a Host connection reports that instead of throwing.
const connected = ctx.get
ctx.get = () => undefined
hookSlots.length = 0
const disconnected = render('ready', {}, '回答与询问通知')
disconnected.testButtons[0].props.onClick()
await new Promise((resolve) => setTimeout(resolve, 0))
ctx.get = connected
const detachedState = testStateOf('completed')
if (detachedState === undefined || detachedState.status !== 'failed') {
  throw new Error('a page without a connection must report a failed test')
}
if (!String(detachedState.message).includes('没有连上')) {
  throw new Error(`the missing-connection message is missing: ${JSON.stringify(detachedState)}`)
}

// --- Client locale 服务的接入路径 ---
// 上面验证的是「没有 locale 服务时退回内置字典」；这里验证真接过服务时，
// 字典确实注册进了该服务，页面文案也确实来自它（而不是内置字典）。
const localeRegistrations = []
let boundNamespace
const localeService = {
  register(namespace, locale, dict) {
    localeRegistrations.push([namespace, locale, Object.keys(dict).length])
    return () => {}
  },
  bind(namespace) {
    boundNamespace = namespace
    // 每个键都回显成 `[key]`，与内置字典的措辞不同，便于断言来源。
    return (key) => `[${key}]`
  },
  getSnapshot: () => ({ revision: 7, active: 'en', locales: [] }),
  subscribe: () => () => {},
}

const before = loaded.length
await import('../client.js?locale-service=1')
if (loaded.length !== before + 1) throw new Error('the second load did not register a factory')
const localized = loaded[loaded.length - 1].factory((name) => {
  if (name !== 'react') throw new Error(`unexpected require: ${name}`)
  return react
})

const localizedRegistrations = []
const localizedCtx = {
  get: (name) => (name === 'locale' ? localeService : undefined),
  configForms: { get: () => form },
  slots: {
    inject: (_name, register) => register(),
    register: (options, component) => {
      localizedRegistrations.push({ options, component })
      return () => {}
    },
  },
  effect: (factory) => factory(),
}
localized.apply(localizedCtx)

if (localeRegistrations.length !== 2) {
  throw new Error(`expected two dictionary registrations, got ${JSON.stringify(localeRegistrations)}`)
}
if (localeRegistrations.some(([namespace]) => namespace !== 'turn-notify.settings')) {
  throw new Error(`unexpected locale namespace: ${JSON.stringify(localeRegistrations)}`)
}
if (localeRegistrations.map(([, locale]) => locale).sort().join(',') !== 'en,zh') {
  throw new Error(`both baseline locales must register: ${JSON.stringify(localeRegistrations)}`)
}
if (boundNamespace !== 'turn-notify.settings') {
  throw new Error(`the section must bind its own namespace, got ${boundNamespace}`)
}

const localizedSection = localizedRegistrations.find((entry) => entry.options.name === 'settings.section')
if (localizedSection === undefined) throw new Error('the localized section was not registered')
if (localizedSection.options.label() !== '[nav]') {
  throw new Error(`the nav label must come from the locale service: ${localizedSection.options.label()}`)
}
const localizedText = JSON.stringify(expand(localizedSection.component({ close: () => {} })))
if (!localizedText.includes('[heading]')) {
  throw new Error('the rendered heading must come from the locale service')
}
console.log('locale service: dictionaries registered, copy bound')

console.log('client render check ok')
