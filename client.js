/**
 * Browser half of `@forforio/dsh-turn-notify`: one Settings section for the
 * plugin's volatile configuration.
 *
 * The section registers into `settings.section` with `order: 25`, which sorts
 * directly below the Agent presets section (`order: 20`): sections are ordered
 * ascending by `order` with the plugin's registration order breaking ties.
 * Every control writes through `ctx.configForms`, the shared settings mirror, so
 * a change lands in the Host settings document and reaches the running plugin
 * without a restart.
 *
 * Each notification type also carries a test button: it calls the Host's
 * `/turn-notify` RPC channel, which shows one real platform notification of
 * that kind and returns the OS outcome the page reports back. It works whatever
 * the switches say, because showing the effect is the point.
 *
 * 文件结构（浏览器侧只能是一个 bundle，所以分层在文件内完成）：
 *   1. 常量            2. 文案字典与取词     3. 样式
 *   4. 基础控件        5. 时机清单行          6. 设置区
 *   7. 图标            8. 模块注册
 *
 * 文案优先走 DSH 的 Client locale 服务（跟随「设置 → 通用 → 语言」），
 * 服务缺失时退回按 navigator 选出的内置字典——`tui` / `headless` 或裁剪过的
 * 部署因此仍然可用。
 */
window.__ModuleLoader__.load({
  id: '@forforio/dsh-turn-notify',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // ---------------------------------------------------------------------
    // 1. 常量
    // ---------------------------------------------------------------------

    /** Settings namespace: the profile entry id of this plugin's row. */
    const NAMESPACE = 'turn-notify'

    /** Locale namespace for this page's copy. */
    const LOCALE_NS = 'turn-notify.settings'

    /** Every notification trigger, in page order: turn end reasons, then the prompts DSH stops for. */
    const TIMINGS = ['completed', 'error', 'max-tokens', 'blocked', 'aborted', 'interrupted', 'forked', 'question', 'approval']

    /** The subset of {@link TIMINGS} stored in the turn end reason array. */
    const TURN_REASONS = ['completed', 'error', 'max-tokens', 'blocked', 'aborted', 'interrupted', 'forked']

    /**
     * Host RPC channel and method behind the per-type test buttons, mirrored
     * from `index.js`: one request shows one real notification of that kind.
     */
    const TEST_CHANNEL = '/turn-notify'
    const TEST_METHOD = 'test'

    /** 测试请求的上限：Host 无响应时让按钮回到可点状态，而不是永远「发送中」。 */
    const TEST_TIMEOUT_MS = 15000

    // ---------------------------------------------------------------------
    // 2. 文案
    // ---------------------------------------------------------------------

    /**
     * 两份内置字典，扁平键 + `{name}` 占位符，与 Client locale 服务的形状一致。
     * 键的顺序即翻译顺序，缺一个键时取词会退回键名本身，页面不会崩。
     */
    const DICTIONARIES = {
      zh: {
        nav: '回答通知',
        heading: '回答与询问通知',
        // 分组标题按「通用设置」页的组标题排；页面本身不再有 intro 段落。
        'group.notify': '通知',
        'group.content': '标题与正文',
        'group.system': '系统',
        loading: '正在读取配置…',
        readOnly: '当前部署的设置不可写；配置只会从 profile patch 读取，改动不会保存。',
        enable: '启用通知',
        enableHint: '关闭后不再发送任何通知，包括询问提示。',
        timing: '通知时机',
        timingHint: '勾选在哪些情况下提醒你；全不勾等于关掉通知。',
        'timing.completed': '回答正常结束（completed）',
        'timing.error': '出错（error）',
        'timing.max-tokens': '输出被截断（max-tokens）',
        'timing.blocked': '被阻塞（blocked）',
        'timing.aborted': '被取消（aborted）',
        'timing.interrupted': '被中断（interrupted）',
        'timing.forked': '会话分叉结束（forked）',
        'timing.question': '停下来等你回答（ask_user_question）',
        'timing.approval': '停下来等你确认（授权）',
        delay: '延迟（毫秒）',
        delayHint: '回答结束或询问出现后等多久再弹；期间被撤销（新一轮开始、已回答、已了结）就取消这一条。',
        grace: '标题生成等待（毫秒）',
        graceHint: '首次对话结束时会话标题还只是兜底标题，最多再等多久让 agent 生成的标题赶上这一条通知；0 表示不等。',
        maxBody: '正文摘要长度',
        maxBodyHint: '通知正文最多显示多少个字，范围 20–1000。',
        prefix: '标题前缀（兜底）',
        prefixHint: '既没有工作区名也没有会话标题时，标题才用它。',
        workspace: '标题带工作区名',
        workspaceHint: '标题形如「[工作区名] 会话标题」；工作区名取工作区面板里的名称，取不到用目录名。',
        subagents: '跳过子 agent',
        subagentsHint: '子 agent 的轮次不打扰你；它们有自己的界面提示。',
        appId: '通知应用名',
        appIdHint: '系统通知里显示的应用名（Windows Toast 用它归属应用）。',
        fallback: '兜底正文',
        fallbackHint: '回答只有代码块或没有可读文字时，正文用这句话。',
        reset: '重置',
        saving: '保存中…',
        saved: '已保存',
        saveFailed: '保存失败：设置被拒绝或与他人改动冲突，已重新读取最新值。',
        invalidNumber: '请填写范围内的整数',
        empty: '不能为空',
        timingEmpty: '一个都没勾：不会收到任何通知。',
        test: '测试',
        testSending: '发送中…',
        testSent: '已发送',
        testFailed: '失败',
        testNoChannel: '当前页面没有连上 DSH，无法发送测试通知。',
        testHint: '发送一条该类型的测试通知（不需要先打开开关）',
      },
      en: {
        nav: 'Turn notifications',
        heading: 'Turn and prompt notifications',
        'group.notify': 'Notifications',
        'group.content': 'Title and body',
        'group.system': 'System',
        loading: 'Reading configuration…',
        readOnly: 'Settings are not writable in this deployment; the plugin reads its profile patch and changes are not saved.',
        enable: 'Enable notifications',
        enableHint: 'Turn this off to stop every notification, prompts included.',
        timing: 'When to notify',
        timingHint: 'Which situations should reach you; clearing every box is the same as muting.',
        'timing.completed': 'Turn completed',
        'timing.error': 'Turn failed (error)',
        'timing.max-tokens': 'Answer truncated (max-tokens)',
        'timing.blocked': 'Turn blocked',
        'timing.aborted': 'Turn aborted',
        'timing.interrupted': 'Turn interrupted',
        'timing.forked': 'Turn ended by a fork',
        'timing.question': 'Waiting for your answer (ask_user_question)',
        'timing.approval': 'Waiting for your approval',
        delay: 'Delay (ms)',
        delayHint: 'How long to wait after a turn ends or a prompt appears; superseding it (a new turn, an answer, a decision) cancels that toast.',
        grace: 'Title wait (ms)',
        graceHint: 'How much longer a first-turn toast may wait for the agent-generated session title while only the fallback title exists; 0 disables the wait.',
        maxBody: 'Body excerpt length',
        maxBodyHint: 'Maximum characters of the answer or question shown in the notification body, 20–1000.',
        prefix: 'Title prefix (last resort)',
        prefixHint: 'Used only when neither a workspace name nor a session title is known.',
        workspace: 'Lead the title with the workspace',
        workspaceHint: 'The title reads "[workspace] session title"; the name comes from the workspace panel, else the directory name.',
        subagents: 'Skip subagents',
        subagentsHint: 'Do not notify for subagent sessions, which carry their own UI.',
        appId: 'Application name',
        appIdHint: 'Name the OS attributes the notification to (the Windows toast app id).',
        fallback: 'Fallback body',
        fallbackHint: 'Body used when the answer has no readable prose, such as a code-only reply.',
        reset: 'Reset',
        saving: 'Saving…',
        saved: 'Saved',
        saveFailed: 'Could not save: the value was rejected or conflicted with another change; the latest values were reloaded.',
        invalidNumber: 'Enter an integer inside the range',
        empty: 'Required',
        timingEmpty: 'Nothing selected: no notification will be shown.',
        test: 'Test',
        testSending: 'Sending…',
        testSent: 'Sent',
        testFailed: 'Failed',
        testNoChannel: 'This page is not connected to DSH, so no test notification can be sent.',
        testHint: 'Send a test notification of this type (no switch needs to be on)',
      },
    }

    /**
     * 按浏览器语言选择内置字典。
     * @returns 中文或英文字典。
     */
    function browserDictionary() {
      const language = String((typeof navigator !== 'undefined' && navigator.language) || '')
      return /^zh\b/i.test(language) ? DICTIONARIES.zh : DICTIONARIES.en
    }

    /**
     * 把一份扁平字典组装成页面用的文案对象。
     *
     * `read` 是取词函数：接了 locale 服务就是实时翻译，否则查内置字典。
     * 组件每次渲染都重建一次，语言切换后立刻生效。
     * @param read - `(key) => string`。
     * @returns 页面文案。
     */
    function buildCopy(read) {
      const labels = {}
      for (const kind of TIMINGS) labels[kind] = read(`timing.${kind}`)
      return {
        nav: read('nav'),
        heading: read('heading'),
        groups: {
          notify: read('group.notify'),
          content: read('group.content'),
          system: read('group.system'),
        },
        loading: read('loading'),
        readOnly: read('readOnly'),
        enable: read('enable'),
        enableHint: read('enableHint'),
        timing: read('timing'),
        timingHint: read('timingHint'),
        timingLabels: labels,
        delay: read('delay'),
        delayHint: read('delayHint'),
        grace: read('grace'),
        graceHint: read('graceHint'),
        maxBody: read('maxBody'),
        maxBodyHint: read('maxBodyHint'),
        prefix: read('prefix'),
        prefixHint: read('prefixHint'),
        workspace: read('workspace'),
        workspaceHint: read('workspaceHint'),
        subagents: read('subagents'),
        subagentsHint: read('subagentsHint'),
        appId: read('appId'),
        appIdHint: read('appIdHint'),
        fallback: read('fallback'),
        fallbackHint: read('fallbackHint'),
        reset: read('reset'),
        saving: read('saving'),
        saved: read('saved'),
        saveFailed: read('saveFailed'),
        invalidNumber: read('invalidNumber'),
        empty: read('empty'),
        timingEmpty: read('timingEmpty'),
        test: read('test'),
        testSending: read('testSending'),
        testSent: read('testSent'),
        testFailed: read('testFailed'),
        testNoChannel: read('testNoChannel'),
        testHint: read('testHint'),
      }
    }

    /**
     * 取一个可选的 Client 服务。
     * @param ctx - Client 上下文。
     * @param name - 服务名。
     * @returns 服务实例或 undefined。
     */
    function serviceOf(ctx, name) {
      try {
        return ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined
      } catch {
        return undefined
      }
    }

    /**
     * 建立一个取词器。
     *
     * 有 locale 服务时：注册两份字典，取词走 `bind`，`t(key)` 未命中会回显键名，
     * 这里据此退回内置字典，保证页面永远有可读文字。
     * @param ctx - Client 上下文。
     * @returns 取词器与语言版本号读取函数。
     */
    function createDictionary(ctx) {
      const locale = serviceOf(ctx, 'locale')
      const usable = locale !== undefined && locale !== null
        && typeof locale.register === 'function'
        && typeof locale.bind === 'function'
      if (!usable) {
        const fallback = browserDictionary()
        return {
          read: (key) => (Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : key),
          revision: () => 0,
        }
      }
      /**
       * 注册一份字典。
       *
       * 同一个 (namespace, locale) 已有占用者时 locale 服务会抛错；那种情况
       * （例如两份插件副本同时加载）只该让本页退回内置字典，不该让整块设置
       * 区消失，所以这里吞掉注册失败。
       * @param localeId - 语言标签。
       * @param dict - 扁平字典。
       * @returns 清理函数。
       */
      const registerDictionary = (localeId, dict) => {
        try {
          const dispose = locale.register(LOCALE_NS, localeId, dict)
          return typeof dispose === 'function' ? dispose : () => {}
        } catch {
          return () => {}
        }
      }
      ctx.effect(() => registerDictionary('zh', DICTIONARIES.zh), 'turn-notify: zh copy')
      ctx.effect(() => registerDictionary('en', DICTIONARIES.en), 'turn-notify: en copy')
      // 绑定失败（服务形态变化）同样只退回内置字典。
      let translate
      try {
        translate = locale.bind(LOCALE_NS)
      } catch {
        translate = undefined
      }
      const fallback = browserDictionary()
      return {
        read: (key) => {
          const text = typeof translate === 'function' ? translate(key) : undefined
          if (typeof text === 'string' && text !== key) return text
          return Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : key
        },
        revision: () => {
          try {
            const snapshot = typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : undefined
            return snapshot && typeof snapshot.revision === 'number' ? snapshot.revision : 0
          } catch {
            return 0
          }
        },
      }
    }

    // ---------------------------------------------------------------------
    // 3. 样式
    // ---------------------------------------------------------------------

    /**
     * Inline styles, copied value-for-value from the host's own settings page so
     * light and dark follow the app instead of being re-invented here:
     *
     *   - page column, title, group title and card: ui-settings-general
     *     `GeneralSection.module.css`;
     *   - one settings row: ui-theme `FontSizeRow.module.css`;
     *   - switch: ui-primitives `Switch.module.css`;
     *   - checkbox: ui-primitives `Checkbox.module.css`;
     *   - text field: ui-primitives `Input.module.css`.
     *
     * Only design tokens are used and never a literal color, so switching
     * `body[data-ds-dark-theme]` repaints every one of them.
     */
    const S = {
      // The host's SettingsRoot already pads `0 24px 24px`; the section adds only
      // the 8px vertical rhythm the General page uses, never its own width cap.
      section: {
        display: 'flex', flexDirection: 'column', gap: 28, width: '100%', minWidth: 0,
        padding: '8px 0', boxSizing: 'border-box', color: 'var(--dsw-alias-label-primary)',
      },
      heading: { margin: '0 0 -4px', fontSize: 18, lineHeight: '28px', fontWeight: 500 },
      group: { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 },
      groupTitle: {
        margin: 0, fontSize: 13, lineHeight: '22px', fontWeight: 500,
        color: 'var(--dsw-alias-label-primary)',
      },
      card: {
        minWidth: 0, padding: '0 16px',
        border: '0.5px solid var(--dsw-alias-settings-card-stroke)',
        borderRadius: 'var(--dsw-radius-xl)',
        background: 'var(--dsw-alias-settings-card-fill)',
      },
      row: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '16px 0',
        borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
      },
      /** The card's last row keeps no separator, mirroring the host's rule. */
      rowLast: { borderBottom: 'none' },
      rowText: {
        flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4, paddingRight: 48,
      },
      label: { fontSize: 14, fontWeight: 400, lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' },
      hint: { margin: 0, fontSize: 12, fontWeight: 400, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
      control: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 },
      input: {
        width: 220, height: 32, boxSizing: 'border-box', padding: '0 8px', font: 'inherit',
        fontSize: 14, lineHeight: '22px', color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-1)', border: '0.5px solid var(--dsw-alias-border-l4)',
        borderRadius: 'var(--dsw-radius-md)', outline: 'none',
      },
      notice: {
        margin: 0, padding: '8px 12px', borderRadius: 'var(--dsw-radius-md)', fontSize: 12, lineHeight: '18px',
        background: 'var(--dsw-alias-state-warn-tertiary)', color: 'var(--dsw-alias-state-warn-primary)',
      },
      reset: {
        border: 'none', background: 'transparent', padding: 0, cursor: 'pointer',
        font: 'inherit', fontSize: 12, color: 'var(--dsw-alias-link)',
      },
      status: { margin: 0, minHeight: 18, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
      error: { margin: 0, minHeight: 18, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' },
      /**
       * The timing row's right column: nine checkboxes stacked above their tests.
       *
       * It may shrink: a failed test puts a full sentence of explanation under
       * one checkbox, and a non-shrinkable column would push that sentence (and
       * the whole card) past the viewport edge. The line stays readable because
       * {@link checkError} wraps instead of extending.
       */
      checks: { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'stretch', flexShrink: 1, minWidth: 0 },
      checkRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minWidth: 0 },
      checkBody: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 auto' },
      /**
       * The failure text sits under its checkbox, inside the card's width. It
       * wraps at any character so a long unbroken token (an AUMID, a registry
       * path) cannot widen the row and create a horizontal scrollbar.
       */
      checkError: {
        margin: 0, fontSize: 11, lineHeight: '16px', color: 'var(--dsw-alias-state-error-primary)',
        overflowWrap: 'anywhere', wordBreak: 'break-word',
      },
      test: {
        flexShrink: 0, height: 26, padding: '0 10px', font: 'inherit', fontSize: 12, lineHeight: '18px',
        color: 'var(--dsw-alias-label-primary)', background: 'transparent', cursor: 'pointer',
        border: '0.5px solid var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-md)',
      },
      testBusy: { opacity: 0.5, cursor: 'default' },
    }

    // ---------------------------------------------------------------------
    // 4. 基础控件
    // ---------------------------------------------------------------------

    /**
     * The host's switch, rebuilt with inline styles.
     *
     * Values mirror ui-primitives `Switch.module.css`: the capsule is 36×20 with
     * a 2px inset, the thumb is 16px and slides 16px when checked, the track is
     * `border-l3` until checked and `brand-primary` after, and the thumb is
     * `switch-thumb` until checked and `label-primary-foreground` after. That
     * last pair is what turns a black pill with a white dot into a white pill
     * with a black dot in dark mode; a thumb pinned to one token loses that.
     * @param props - checked value, lock state, accessible label, and change handler.
     * @returns the switch button.
     */
    function Switch(props) {
      // `:focus-visible` cannot be expressed inline, so the ring follows focus
      // state; the ring's width and color are the host's own tokens.
      const [focused, setFocused] = React.useState(false)
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': props.checked,
        'aria-label': props.label,
        disabled: props.disabled,
        onClick: () => { if (!props.disabled) props.onChange(!props.checked) },
        onFocus: () => { setFocused(true) },
        onBlur: () => { setFocused(false) },
        style: {
          boxSizing: 'border-box', position: 'relative', flex: '0 0 auto',
          width: 36, height: 20, padding: 2, border: 0, borderRadius: 999,
          cornerShape: 'round',
          cursor: props.disabled ? 'default' : 'pointer', opacity: props.disabled ? 0.5 : 1,
          background: props.checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l3)',
          outline: focused
            ? 'var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))'
            : 'none',
          outlineOffset: 2,
          transition: 'background 120ms ease',
        },
      }, h('span', {
        'aria-hidden': 'true',
        style: {
          display: 'block', width: 16, height: 16, borderRadius: '50%', cornerShape: 'round',
          background: props.checked
            ? 'var(--dsw-alias-label-primary-foreground)'
            : 'var(--dsw-alias-switch-thumb)',
          transform: props.checked ? 'translateX(16px)' : 'none',
          transition: 'transform 120ms ease',
        },
      }))
    }

    /**
     * The host's checkbox, rebuilt with inline styles.
     *
     * Values mirror ui-primitives `Checkbox.module.css`: a 16px box with a 0.5px
     * `border-l4` stroke on `bg-layer-1`, filled with `button-primary-fill` when
     * checked, with the tick drawn in `label-primary-foreground`. The native
     * accent would otherwise paint a white box in dark mode.
     * @param props - state, accessible label, lock state, and change handler.
     * @returns the labelled checkbox.
     */
    function Checkbox(props) {
      const [focused, setFocused] = React.useState(false)
      return h('label', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0,
          fontSize: 14, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)',
          cursor: props.disabled ? 'default' : 'pointer', opacity: props.disabled ? 0.5 : 1,
        },
      },
        h('span', { style: { position: 'relative', display: 'inline-flex', flex: '0 0 auto' } },
          h('input', {
            type: 'checkbox',
            checked: props.checked,
            disabled: props.disabled,
            onChange: (event) => { props.onChange(event.target.checked) },
            onFocus: () => { setFocused(true) },
            onBlur: () => { setFocused(false) },
            style: {
              appearance: 'none', boxSizing: 'border-box', flex: '0 0 auto',
              width: 16, height: 16, margin: 0, borderRadius: 'var(--dsw-radius-xs)',
              background: props.checked ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-bg-layer-1)',
              border: '0.5px solid var(--dsw-alias-border-l4)',
              borderColor: props.checked ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-border-l4)',
              cursor: 'inherit',
              outline: focused
                ? 'var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))'
                : 'none',
              outlineOffset: 2,
            },
          }),
          props.checked
            ? h('svg', {
              'aria-hidden': 'true',
              viewBox: '0 0 12 12',
              width: 12,
              height: 12,
              style: {
                position: 'absolute', inset: 0, margin: 'auto', pointerEvents: 'none',
                color: 'var(--dsw-alias-label-primary-foreground)',
              },
            }, h('path', {
              d: 'M2 6.2 4.6 8.8 10 3.4',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }))
            : null,
        ),
        h('span', { style: { minWidth: 0 } }, props.label),
      )
    }

    /**
     * One labelled row holding a switch.
     * @param props - copy, value, lock state, change handler, and whether this is
     * the card's last row (which drops the separator).
     * @returns the row.
     */
    function ToggleRow(props) {
      return h('div', { style: props.last === true ? { ...S.row, ...S.rowLast } : S.row },
        h('div', { style: S.rowText },
          h('div', { style: S.label }, props.label),
          h('p', { style: S.hint }, props.hint),
        ),
        h('div', { style: S.control }, h(Switch, {
          checked: props.checked, disabled: props.disabled, label: props.label, onChange: props.onChange,
        })),
      )
    }

    /**
     * One labelled row holding a text or integer input that commits on blur or Enter.
     * @param props - copy, current value, range, lock state, and commit/reset handlers.
     * @returns the row.
     */
    function ValueRow(props) {
      const shown = props.value === undefined || props.value === null ? '' : String(props.value)
      const [draft, setDraft] = React.useState(shown)
      // The host's input paints its border in `border-l4` and switches it to
      // `state-business-primary` while focused; inline styles need that focus
      // state explicitly because `:focus/write-within` is unavailable.
      const [focused, setFocused] = React.useState(false)
      React.useEffect(() => { setDraft(shown) }, [shown])
      const trimmed = draft.trim()
      const parsed = props.numeric ? Number(trimmed) : trimmed
      const invalid = props.numeric
        ? trimmed === '' || !Number.isInteger(parsed) || parsed < props.min || parsed > props.max
        : trimmed === ''
      const message = trimmed === ''
        ? props.copy.empty
        : props.numeric ? props.copy.invalidNumber : undefined
      const commit = () => {
        if (props.disabled || invalid) return
        if (String(parsed) === String(props.value)) return
        props.onCommit(parsed)
      }
      const borderColor = invalid
        ? 'var(--dsw-alias-state-error-primary)'
        : focused ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-border-l4)'
      return h('div', { style: props.last === true ? { ...S.row, ...S.rowLast } : S.row },
        h('div', { style: S.rowText },
          h('div', { style: S.label }, props.label),
          h('p', { style: S.hint }, props.hint),
          invalid && draft !== '' ? h('p', { style: S.error }, message) : null,
        ),
        h('div', { style: S.control },
          h('input', {
            type: props.numeric ? 'number' : 'text',
            value: draft,
            'aria-label': props.label,
            'aria-invalid': invalid ? 'true' : undefined,
            min: props.min,
            max: props.max,
            disabled: props.disabled,
            onChange: (event) => { setDraft(event.target.value) },
            onFocus: () => { setFocused(true) },
            onBlur: () => { setFocused(false); commit() },
            onKeyDown: (event) => {
              if (event.key !== 'Enter') return
              commit()
              event.currentTarget.blur()
            },
            style: {
              ...S.input,
              borderColor,
            },
          }),
          props.overridden
            ? h('button', { type: 'button', style: S.reset, disabled: props.disabled, onClick: props.onReset }, props.copy.reset)
            : null,
        ),
      )
    }

    /**
     * One titled settings group: a group heading plus the card that holds its rows.
     *
     * The host's General page draws exactly this shape (h3 group title, then a
     * `settings-card` surface), so the plugin's page reads as one more group of
     * the same settings page instead of a look-alike.
     *
     * Rows arrive as `rows`, not as children: this bundle is also rendered by the
     * offline test harness, whose minimal `createElement` keeps children out of
     * `props`, and a row-carrying prop works the same in both realms.
     * @param props - localized group title and the card's rows.
     * @returns the group section.
     */
    function Group(props) {
      return h('section', { style: S.group },
        h('h3', { style: S.groupTitle }, props.title),
        h('div', { style: S.card }, props.rows),
      )
    }

    // ---------------------------------------------------------------------
    // 5. 时机清单
    // ---------------------------------------------------------------------

    /**
     * One labelled row holding every notification trigger as one checklist: the
     * turn end reasons (one array field) plus the two prompts DSH stops for (two
     * boolean fields). They are separate events but one user-facing question —
     * "in which situations do I want to be told?" — so the page asks it once.
     *
     * Every type also carries a test button on its right: it sends that kind
     * once through the Host channel and reports what the OS answered, whether or
     * not the type is switched on — showing the effect is exactly its purpose.
     * @param props - copy, selected turn reasons, prompt toggles, per-type test
     * states, lock state, and writers.
     * @returns the row.
     */
    function TimingRow(props) {
      const copy = props.copy
      const selected = Array.isArray(props.reasons) ? props.reasons : []
      const checkedOf = (kind) => (TURN_REASONS.includes(kind)
        ? selected.includes(kind)
        : kind === 'question' ? props.question : props.approval)
      const toggle = (kind, on) => {
        if (!TURN_REASONS.includes(kind)) {
          if (kind === 'question') props.onQuestion(on)
          else props.onApproval(on)
          return
        }
        const next = on ? [...selected.filter((entry) => entry !== kind), kind] : selected.filter((entry) => entry !== kind)
        props.onReasons(next)
      }
      const anyOn = props.question || props.approval || selected.some((kind) => TURN_REASONS.includes(kind))
      /** Caption of one type's test button, from its last test outcome. */
      const testLabel = (kind) => {
        const state = props.tests[kind]
        if (state === undefined) return copy.test
        if (state.status === 'sending') return copy.testSending
        return state.status === 'sent' ? copy.testSent : copy.testFailed
      }
      // 右侧是九行的清单，比左侧文本高得多：这一行按顶部对齐，否则标题会
      // 停在整块清单的垂直中线上。
      return h('div', {
        style: { ...S.row, alignItems: 'flex-start', ...(props.last === true ? S.rowLast : null) },
      },
        h('div', { style: S.rowText },
          h('div', { style: S.label }, copy.timing),
          h('p', { style: S.hint }, copy.timingHint),
          anyOn ? null : h('p', { style: S.error }, copy.timingEmpty),
        ),
        h('div', { style: S.checks },
          TIMINGS.map((kind) => {
            const state = props.tests[kind]
            const sending = state !== undefined && state.status === 'sending'
            return h('div', { key: kind, style: S.checkRow },
              h('div', { style: S.checkBody },
                h(Checkbox, {
                  checked: checkedOf(kind),
                  disabled: props.disabled,
                  label: copy.timingLabels[kind],
                  onChange: (next) => { toggle(kind, next) },
                }),
                // A failed attempt keeps its reason under the type, where the
                // user is already looking; successes only change the caption.
                // `title` keeps the whole sentence one hover away even though
                // the paragraph wraps inside the card.
                state !== undefined && state.status === 'failed' && state.message
                  ? h('p', { style: S.checkError, title: state.message }, state.message)
                  : null,
              ),
              h('button', {
                type: 'button',
                'data-test-kind': kind,
                style: sending ? { ...S.test, ...S.testBusy } : S.test,
                disabled: sending,
                title: copy.testHint,
                'aria-label': `${copy.testHint}: ${copy.timingLabels[kind]}`,
                onClick: () => { if (!sending) props.onTest(kind) },
              }, testLabel(kind)),
            )
          }),
        ),
      )
    }

    // ---------------------------------------------------------------------
    // 6. 设置区
    // ---------------------------------------------------------------------

    /**
     * 给一个 Promise 加超时。
     *
     * 测试按钮等的是 Host 的答复；答复丢了也要让按钮回到可点状态。
     * @param promise - 待等待的 Promise。
     * @param ms - 上限。
     * @param message - 超时错误消息。
     * @returns 原结果，或超时拒绝。
     */
    function withTimeout(promise, ms, message) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms)
        promise.then(
          (value) => { clearTimeout(timer); resolve(value) },
          (error) => { clearTimeout(timer); reject(error) },
        )
      })
    }

    /**
     * 该字段是否被用户显式设置过（用于显示「重置」）。
     * @param user - 设置文档里的用户值。
     * @param field - 字段名。
     * @returns 有覆盖时为 true。
     */
    function isOverridden(user, field) {
      return Object.prototype.hasOwnProperty.call(user, field)
    }

    /**
     * Build the section component bound to one config form.
     * @param form - the shared configuration form for this plugin's entry.
     * @param ctx - the Client context, used to reach the page's Host connection.
     * @param dictionary - 取词器与语言版本号读取函数。
     * @returns the section component.
     */
    function createSection(form, ctx, dictionary) {
      return function TurnNotifySettings() {
        // 表单快照与语言版本一起驱动重渲染，任一变化都重建界面。
        const subscribe = React.useCallback((listener) => {
          const offForm = form.subscribe(listener)
          const locale = serviceOf(ctx, 'locale')
          const offLocale = locale && typeof locale.subscribe === 'function' ? locale.subscribe(listener) : undefined
          return () => {
            if (typeof offForm === 'function') offForm()
            if (typeof offLocale === 'function') offLocale()
          }
        }, [])
        const snapshotKey = React.useCallback(() => {
          const snapshot = form.getSnapshot()
          return `${snapshot && snapshot.status}|${snapshot && snapshot.revision}|${dictionary.revision()}`
        }, [])
        React.useSyncExternalStore(subscribe, snapshotKey)

        const snapshot = form.getSnapshot() || {}
        const copy = buildCopy(dictionary.read)
        const [busy, setBusy] = React.useState(false)
        const [saved, setSaved] = React.useState(false)
        const [error, setError] = React.useState(undefined)
        // Per-type test outcomes: `{ status, message? }` keyed by notification kind.
        const [tests, setTests] = React.useState({})

        /**
         * 提交一个字段并维护状态行。
         * @param field - 字段名。
         * @param value - 新值。
         */
        const commit = async (field, value) => {
          setBusy(true)
          setSaved(false)
          setError(undefined)
          try {
            const accepted = await form.set(field, value)
            if (accepted) setSaved(true)
            else setError(copy.saveFailed)
          } catch (cause) {
            setError(String((cause && cause.message) || cause))
          } finally {
            setBusy(false)
          }
        }

        /**
         * 清掉一个字段的覆盖值，回到 schema 默认值。
         * @param field - 字段名。
         */
        const clear = async (field) => {
          setBusy(true)
          setSaved(false)
          setError(undefined)
          try {
            const accepted = await form.unset(field)
            if (accepted) setSaved(true)
            else setError(copy.saveFailed)
          } catch (cause) {
            setError(String((cause && cause.message) || cause))
          } finally {
            setBusy(false)
          }
        }

        /** Record one type's test outcome, keeping every other type's state. */
        const setTest = (kind, state) => {
          setTests((previous) => ({ ...previous, [kind]: state }))
        }

        /**
         * Ask the Host to show one real notification of this type.
         *
         * The request deliberately ignores every switch above: the button exists
         * to show what a notification looks like, so it must work before the
         * user decides to enable anything.
         * @param kind - Notification kind to send.
         */
        const sendTest = (kind) => {
          const connection = serviceOf(ctx, 'connection')
          if (connection === undefined || connection === null || connection.rpc === undefined
            || connection.rpc === null || typeof connection.rpc.call !== 'function') {
            setTest(kind, { status: 'failed', message: copy.testNoChannel })
            return
          }
          setTest(kind, { status: 'sending' })
          withTimeout(
            connection.rpc.call(TEST_CHANNEL, TEST_METHOD, { kind }),
            TEST_TIMEOUT_MS,
            copy.testFailed,
          ).then((result) => {
            if (result !== undefined && result !== null && result.ok === true) {
              const value = result.value || {}
              // `ok: false` is the OS channel's own answer, not a transport failure.
              if (value.ok === false) {
                // `hint` is the readable, localized explanation (what failed, how to
                // fix it, and that DSH keeps running); `detail` stays as the raw
                // system text for troubleshooting. Show the hint first.
                const hint = typeof value.hint === 'string' ? value.hint : ''
                const detail = typeof value.detail === 'string' ? value.detail : ''
                const message = hint !== ''
                  ? (detail !== '' ? `${hint} (${detail})` : hint)
                  : (detail || value.platform || copy.testFailed)
                setTest(kind, { status: 'failed', message })
              } else setTest(kind, { status: 'sent' })
              return
            }
            const failure = result && result.error ? result.error : undefined
            setTest(kind, { status: 'failed', message: (failure && failure.message) || copy.testFailed })
          }, (cause) => {
            setTest(kind, { status: 'failed', message: String((cause && cause.message) || cause) })
          })
        }

        const values = snapshot.value || {}
        const user = snapshot.user || {}
        const loading = snapshot.status === 'loading'
        const locked = !snapshot.writable || busy
        const status = error ?? (busy ? copy.saving : saved ? copy.saved : '')

        return h('div', { style: S.section },
          h('h2', { style: S.heading }, copy.heading),
          loading ? h('p', { style: S.status }, copy.loading) : null,
          !loading && !snapshot.writable ? h('p', { style: S.notice }, copy.readOnly) : null,
          // 三组卡片：何时提醒、提醒里写什么、主机侧行为。
          h(Group, { title: copy.groups.notify, rows: [
            h(ToggleRow, {
              label: copy.enable, hint: copy.enableHint, checked: values.enabled !== false, disabled: locked,
              onChange: (value) => { void commit('enabled', value) },
            }),
            h(TimingRow, {
              copy,
              reasons: values.notifyOn,
              question: values.notifyOnQuestion !== false,
              approval: values.notifyOnApproval !== false,
              tests,
              disabled: locked,
              onReasons: (value) => { void commit('notifyOn', value) },
              onQuestion: (value) => { void commit('notifyOnQuestion', value) },
              onApproval: (value) => { void commit('notifyOnApproval', value) },
              onTest: sendTest,
            }),
            h(ValueRow, {
              copy, label: copy.delay, hint: copy.delayHint, value: values.delayMs, numeric: true, min: 0, max: 60000,
              disabled: locked, overridden: isOverridden(user, 'delayMs'),
              onCommit: (value) => { void commit('delayMs', value) },
              onReset: () => { void clear('delayMs') },
            }),
            h(ValueRow, {
              copy, label: copy.grace, hint: copy.graceHint, value: values.titleGraceMs, numeric: true, min: 0, max: 30000,
              disabled: locked, overridden: isOverridden(user, 'titleGraceMs'), last: true,
              onCommit: (value) => { void commit('titleGraceMs', value) },
              onReset: () => { void clear('titleGraceMs') },
            }),
          ] }),
          h(Group, { title: copy.groups.content, rows: [
            h(ValueRow, {
              copy, label: copy.maxBody, hint: copy.maxBodyHint, value: values.maxBodyChars, numeric: true, min: 20, max: 1000,
              disabled: locked, overridden: isOverridden(user, 'maxBodyChars'),
              onCommit: (value) => { void commit('maxBodyChars', value) },
              onReset: () => { void clear('maxBodyChars') },
            }),
            h(ValueRow, {
              copy, label: copy.prefix, hint: copy.prefixHint, value: values.titlePrefix, numeric: false,
              disabled: locked, overridden: isOverridden(user, 'titlePrefix'),
              onCommit: (value) => { void commit('titlePrefix', value) },
              onReset: () => { void clear('titlePrefix') },
            }),
            h(ToggleRow, {
              label: copy.workspace, hint: copy.workspaceHint, checked: values.showWorkspace !== false, disabled: locked,
              onChange: (value) => { void commit('showWorkspace', value) },
            }),
            h(ValueRow, {
              copy, label: copy.fallback, hint: copy.fallbackHint, value: values.fallbackBody, numeric: false,
              disabled: locked, overridden: isOverridden(user, 'fallbackBody'), last: true,
              onCommit: (value) => { void commit('fallbackBody', value) },
              onReset: () => { void clear('fallbackBody') },
            }),
          ] }),
          h(Group, { title: copy.groups.system, rows: [
            h(ToggleRow, {
              label: copy.subagents, hint: copy.subagentsHint, checked: values.skipSubagents !== false, disabled: locked,
              onChange: (value) => { void commit('skipSubagents', value) },
            }),
            h(ValueRow, {
              copy, label: copy.appId, hint: copy.appIdHint, value: values.appId, numeric: false,
              disabled: locked, overridden: isOverridden(user, 'appId'), last: true,
              onCommit: (value) => { void commit('appId', value) },
              onReset: () => { void clear('appId') },
            }),
          ] }),
          h('p', { style: error === undefined ? S.status : S.error, role: error === undefined ? 'status' : 'alert' }, status),
        )
      }
    }

    // ---------------------------------------------------------------------
    // 7. 图标
    // ---------------------------------------------------------------------

    /**
     * The settings navigation glyph for this section.
     * @param props - icon size and active state supplied by the shell.
     * @returns the bell glyph.
     */
    function BellIcon(props) {
      const size = props && Number.isFinite(props.size) ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
        h('path', { d: 'M18 16v-5a6 6 0 1 0-12 0v5l-1.6 2h15.2L18 16Z' }),
        h('path', { d: 'M9.5 19.5a2.5 2.5 0 0 0 5 0' }),
      )
    }

    // ---------------------------------------------------------------------
    // 8. 模块注册
    // ---------------------------------------------------------------------

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        const form = ctx.configForms.get(NAMESPACE)
        ctx.effect(() => () => { void form.dispose() }, 'turn-notify: configuration form')

        const dictionary = createDictionary(ctx)
        const Section = createSection(form, ctx, dictionary)

        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: NAMESPACE,
          order: 25,
          // 语言切换后 shell 重新读这个标签，所以每次调用都取当前字典。
          label: () => buildCopy(dictionary.read).nav,
        }, Section)), 'turn-notify: settings section')

        ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: NAMESPACE,
        }, BellIcon)), 'turn-notify: settings icon')
      },
    }
  },
})
