# @forforio/dsh-turn-notify

给 DeepSeek Harness（DSH）加一件事：**该你出手的时候，弹一条当前操作系统原生的通知**。三种时机：**回答结束**（`turn/end`）、**停下来等你回答**（`ask_user_question`）、**停下来等你确认**（`approval/asked`）。

参数在 **设置 → 回答通知** 里改，改完立即生效；每种通知类型右侧有一个 **「测试」按钮**，先看效果再决定开不开。Host 端只用 `node:` 内置模块，浏览器端只从宿主模块表取 `react`，无第三方依赖。

| 平台 | 通道 |
|---|---|
| Windows | PowerShell 5.1 + WinRT Toast（`ToastGeneric`，标题／摘要两行），鲸鱼 logo 走 `appLogoOverride`；发送前幂等注册 AUMID，否则系统会静默丢弃 |
| macOS | `terminal-notifier`（装了就用，可带图标），否则 `osascript` → `display notification` |
| Linux | `notify-send`（libnotify） |
| 其他 | 不弹窗，写一条 `[turn-notify]` 警告到 Host 日志 |

标题前有一个**类型 emoji**（纯文字通道唯一能表达的视觉）：`completed` ✅、`error` ❌、`max-tokens` ⚠️、`blocked` ⛔、`aborted` 🚫、`interrupted` ⏸️、`forked` 🔀、等你回答 ❓、等你确认 🔐。

鲸鱼 logo 是 `assets/` 下的两张 PNG（系统通知只吃位图）：`logo-black.png` 用于浅色背景，`logo-white.png` 用于深色背景，颜色跟随系统。

## 行为

- **只认已提交事件**：不和流式输出抢时间。什么时候弹由「通知时机」清单决定：前 7 项是回答结束的原因（默认 `completed`、`interrupted`、`forked`），后 2 项是两种「停下来等你」。
- **询问提示**：询问出现后等「延迟」毫秒再弹；期间已作答（`tool/result`、补答的 `user/message`）或请求已了结（`approval/decided`）就取消这一条。超时后仍可补答的问题（`{pending:true}` 结果）算「还在等你」。正文是问题本身（带可选项），确认类则是工具名加原因。
- **内容**：标题是 `✅ [工作区名称] 会话标题`——工作区名取面板里的名称（取不到用会话目录名），会话标题取 `sessionTitle` 最新提交值，两者都没有才用 `titlePrefix`；正文是最后一条助手消息的摘要（去 Markdown／代码块／链接语法后按长度截断）。
- **标题在发送那一刻才读**：agent 生成的标题、你后改的名字都会用上。首轮会多等「标题生成等待」（默认 3 秒）让生成的标题赶上，等超时就按当时的标题照发；已经弹出的通知不会被改写。
- **防抖与静默**：`turn/end` 后等「延迟」毫秒，期间同一会话开始新一轮（goal 续跑、`/loop`、自动续写）就取消；子 agent 会话默认跳过；只产出代码块、没有可见正文的一轮不弹。

插件不写任何模型可见内容、不改会话历史、不落盘。

## 设置页

左侧导航新增 **回答通知**，用 `order: 25` 排在 **Agent 预设（20）下面**。页面按「设置 → 通用」的组标题 + 卡片结构分成三组，共 10 行：

1. **通知**：总开关 → 通知时机（9 项清单）→ 延迟 → 标题生成等待；
2. **标题与正文**：正文摘要长度 → 标题前缀 → 标题带工作区名 → 兜底正文；
3. **系统**：跳过子 agent → 通知应用名。

控件规格逐条照抄 DSH 自己的设置页：开关用 `ui-primitives` 的 `Switch`（36×20、轨道 `border-l3` → `brand-primary`、圆点 `switch-thumb` → `label-primary-foreground`），勾选框用 `Checkbox`，输入框用 `Input`，标题/行/卡片用 `GeneralSection` 与 `FontSizeRow` 的字号行距和 `settings-card` 描边。因此浅色是黑轨白点、深色是白轨黑点，跟随 `body[data-ds-dark-theme]` 自动切换，插件内不写任何字面颜色。

清单每一项右侧都有 **「测试」按钮**：点一下就用该类型真发一条系统通知，按钮显示「发送中… → 已发送 / 失败」，失败原因显示在该类型下面。测试 **不受任何开关限制**——按钮的用途就是先看效果。

所有控件通过 `ctx.configForms` 写入 Host 设置文档，再由 loader 的 volatile 机制推给运行中的插件（不重启、不重新 `apply`）。所有字段都是 volatile 字段，写入落在 profile 的 `cordis.patch.yml`；本包自带的 `cordis.patch.yml` 保持空的 `config: {}`，默认值由 schema 提供。

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关（回答结束与询问提示都受它管） |
| `notifyOn` | `['completed', 'interrupted', 'forked']` | 清单前 7 项：`completed` / `error` / `max-tokens` / `blocked` / `aborted` / `interrupted` / `forked` |
| `notifyOnQuestion` | `true` | 清单第 8 项：提问停下等你回答 |
| `notifyOnApproval` | `true` | 清单第 9 项：工具调用等你授权 |
| `delayMs` | `600` | 弹窗前的等待毫秒数，两种通知共用 |
| `maxBodyChars` | `160` | 正文摘要上限（20–1000） |
| `titleGraceMs` | `3000` | 首轮等生成标题的额外上限（0–30000），0 表示不等 |
| `titlePrefix` | `DSH` | 兜底标题，只有两个名字都取不到时才用 |
| `showWorkspace` | `true` | 标题前加 `[工作区名称]` |
| `skipSubagents` | `true` | 跳过子 agent 会话 |
| `appId` | `DeepSeek Harness` | 通知归属的应用名 |
| `fallbackBody` | `回答已完成` | 正文清洗后为空时的兜底正文 |

「测试」按钮不走设置文档：它经 Host 的 `/turn-notify` RPC 通道请求发一条通知，把平台结果回传给页面。只有本机 owner 页面能调用；不写配置，因此只读部署也能用。

不用设置页也可以直接改 profile patch（整块替换，需要保留的字段要重述）：

```yaml
- id: turn-notify
  name: '@forforio/dsh-turn-notify'
  config:
    enabled: true
    notifyOn: [completed, error]
    notifyOnQuestion: true
    notifyOnApproval: true
    delayMs: 600
    maxBodyChars: 80
    titleGraceMs: 3000
    showWorkspace: true
    titlePrefix: DSH
    skipSubagents: true
    appId: DeepSeek Harness
    fallbackBody: 回答已完成
```

## 安装

前置条件：

- DSH **0.3.0-rc.1**（`dsh --version` 可查）。`engines.dsh` 声明为 `^0.3.0-rc.1`，更老的 DSH 会拒绝加载。
- Node **≥ 24.9**（DSH 自身的要求）。
- 插件目录放在任意**稳定位置**，例如 `D:\WorkSpace\AI\deepseek-harness-plugins\dsh-turn-notify`。不要放进 `%DSH_HOME%`（默认 `~/.dsh`），也不要在该目录里跑 `pnpm`。
- 不需要构建：没有 build / install script，拷贝即可用。

### 方式 A：插件面板（推荐）

1. `dsh web` 启动后，用终端打印的**带 token 的地址**打开页面。
2. 左侧边栏点 **插件** → **添加插件**，「包名或地址」填插件目录的**绝对路径**（该输入框接受 npm 包名、Git 地址和本地目录路径）。
3. 安装后出现 **回答完成通知** 一行，默认启用。路径写错会提示「该路径不存在或不是有效的插件包」。
4. 刷新页面，**设置 → 回答通知** 会出现在「Agent 预设」下面。

### 方式 B：agent 会话里的 `plugin_manager`

```text
plugin_manager install_bundle   target = D:\WorkSpace\AI\deepseek-harness-plugins\dsh-turn-notify
plugin_manager remove_bundle    target = @forforio/dsh-turn-notify
```

它同时完成「包安装」与「bundle 登记」。

### 方式 C：命令行 / 完全手工

适合没有插件面板的 profile（如 `tui`、`headless`），或把插件拷到另一台机器：

1. 把整个 `dsh-turn-notify` 目录拷到目标机器的稳定位置。
2. 打开 `%DSH_HOME%\profiles\web\package.json`，在 `dsh.profile.bundles` 数组末尾加一行 `"@forforio/dsh-turn-notify"`。
   （光加这行还不够：包本身也得进 profile，否则 loader 按名字解析不到。反过来，只装了包却没登记 bundles，patch 层不会被应用。）
3. 在 profile 里建立依赖链接（`dsh plugin` 是 pnpm 透传，不会自动改 bundle 列表）：

   ```powershell
   dsh plugin --profile web add "D:\WorkSpace\AI\deepseek-harness-plugins\dsh-turn-notify"
   ```

   只想按已有 `dependencies` 重建链接时用 `dsh plugin --profile web install`。
4. 重启 `dsh web`：Host 只在启动时读取 bundle 列表。

> 不用手改 `profiles/web/cordis.patch.yml`：插件行由本包自带的 `cordis.patch.yml` 通过 `insert` 提供。只有在设置页改过值之后，那个文件里才会多出一条 `- id: turn-notify` 的 config 行——这是设置文档的落盘位置。

装完对 profile 内所有会话有效（含定时任务、IM 进来的轮次），重启后仍在。**替换**已安装包里的 Host JS 需要重启 DSH；**新增** bundle 可以靠 HMR 直接激活。只装 Host 半边也能在 `tui` / `headless` 弹通知，只是那边没有设置页。

## 安装后验证

```powershell
node test/smoke-test.mjs              # Host 链路离线自检（干跑，不弹窗）
node test/channel-test.mjs            # 只验通知通道，会弹一条真实通知
node test/channel-test.mjs question   # 预览 ❓ 那种
```

- 插件面板里能看到「回答与询问通知」且处于启用状态；`profiles/web/package.json` 的 `dependencies` 与 `dsh.profile.bundles` 都含 `@forforio/dsh-turn-notify`。
- 设置里「回答通知」位于「Agent 预设」下面；改一项后显示「已保存」，下一轮即按新值生效。
- 点某个类型的「测试」：应显示「已发送」，桌面弹出一条标题为 `类型 emoji + 标题前缀 · 测试通知` 的通知（总开关关着也应该能发）。
- 随便发一句话，回答结束时应弹出 `[<工作区名>] <会话标题>`；让 DSH 提问一次，应在「延迟」后弹出正文为问题的通知。
- **改过 Host 侧代码要重启 `dsh web`**。另一条路是在插件面板里把本插件关掉再打开，触发一次 profile 重组，HMR 会顺便替换已链接包里改过的文件；浏览器端跟着刷新页面。

## 卸载

- 插件面板：选中该插件 → **卸载**（同时移除依赖与 bundle 登记）。
- 命令行 / 手工安装的：

  ```powershell
  dsh plugin --profile web remove @forforio/dsh-turn-notify
  ```

  再从 `dsh.profile.bundles` 删掉 `"@forforio/dsh-turn-notify"`；若设置页改过值，`profiles/web/cordis.patch.yml` 里残留的 `- id: turn-notify` 一并删掉。最后重启 `dsh web`。

## 已知限制

- Host 不知道浏览器标签是否在前台，即使你正盯着页面也会弹。想更安静就调大「延迟」，或把通知时机收窄到 `error`。
- 已弹出的通知不会被改写；会话标题之后被重命名，只影响之后的通知。
- 工作区名依赖 `workspaceRegistry`（Web profile 有；`tui` / `headless` 回落到会话目录名，再没有就用兜底前缀）。
- 询问提示只覆盖 Host 侧记录下来的询问（`ask_user_question` 含 plan review、`approval/asked`）；PTC 子调用里的提问、别的插件自定义的交互不在其中。
- Windows 依赖 `WindowsPowerShell\v1.0\powershell.exe`（Win10/11 自带），精简镜像没有 WinRT Toast 运行时时退化为日志警告；`appLogoOverride` 尺寸由系统决定（约 48×48）。macOS 原生通道放不了图标，装了 `terminal-notifier` 才带鲸鱼。
- 黑/白判断是近似的（Windows 读 `AppsUseLightTheme`，macOS 读 `AppleInterfaceStyle`，Linux 先问 `gsettings` 再看 `GTK_THEME`），判断错只会让黑/白选反。
- 通知是否真正显示还受系统「请勿打扰 / 专注助手」和通知权限控制；macOS 首次可能需要在「系统设置 → 通知」里允许 `osascript` 或终端。
- 找不到宿主的 schemastery 时 `Config` 缺省、设置页不出现，但插件仍按 patch 配置与默认值工作；「测试」按钮只在 Web 页面里有（需要 `connection` 与 `webServer`）。

## 开发者自测（离线）

```powershell
node test/smoke-test.mjs          # Host 链路：假 ctx + 假会话，通道干跑，断言恰好 6 条通知 + 测试通道
node test/client-render-test.mjs  # Client 链路：假 module loader + 假 React + 假 form，渲染各状态并驱动控件
node test/channel-test.mjs error  # 只验真实通道，会弹一条系统通知（参数可选 error / question / …）
```

`smoke-test.mjs` 覆盖回答结束、未回答提问、超时后仍可补答的提问、`interrupted` 结束原因，以及「延迟内已作答 / 已补答 / 授权已决定 / 子 agent / 未勾选原因 / 关掉开关」这些不该响的分支；标题验证 `✅ [工作区名] 会话标题`、目录名回落、前缀兜底，以及首轮「等生成标题」与「等满 grace」两条路径。`client-render-test.mjs` 检查模块注册、`settings.section` 的 `id/order/label`、图标注册、五种状态的 15 个输入框 / 3 个开关 / 9 个时机 / 9 个测试按钮、全取消时的就地提示，以及每个控件确实调用了 `form.set`。两者证明接线正确，**不证明**浏览器里的最终视觉效果。

## 代码结构

```
index.js       组装：name / Config / apply
src/config/    默认值与类型安全读取、schemastery 探测、Config
src/copy/      Host 端文案（zh/en）
src/session/   事件解析（正文、询问）、标题与工作区
src/schedule/  定时器登记、回答调度、询问调度
src/notify/    通道门面 + windows / macos / linux 适配
src/rpc/       设置页测试通道
client.js      浏览器产物（单 bundle，内部分层）
test/          三个离线自测脚本
```

## 版本

0.2 的 `debounceMs` / `promptDelayMs` 已合并为 `delayMs`（旧键不报错，但不再读取）。0.4 起 `titlePrefix` 只在两个名字都取不到时出现。0.5 起标题带类型 emoji、正文带鲸鱼 logo，并补上 `interrupted` / `forked`。0.6 给每个类型加了测试按钮；0.6.1 修掉 Windows「发送成功但不显示」（先注册 AUMID）。**0.7** 重构为分层结构，行为、配置字段与 RPC 协议不变。
