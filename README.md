# @forforio/dsh-turn-notify

给 DeepSeek Harness（DSH）加一件事：**该你出手的时候，弹一条当前操作系统原生的通知**。三种时机：**回答结束**（`turn/end`）、**停下来等你回答**（`ask_user_question`）、**停下来等你确认**（`approval/asked`）。

参数在 **设置 → 回答通知** 里改，改完立即生效；每种通知类型右侧有一个 **「测试」按钮**，先看效果再决定开不开。Host 端只用 `node:` 内置模块，浏览器端只从宿主模块表取 `react`，无第三方依赖。

| 平台 | 通道 |
|---|---|
| Windows | PowerShell 5.1 + WinRT Toast（`ToastGeneric`，标题／摘要两行），鲸鱼 logo 走 `appLogoOverride`；发送前幂等注册 AUMID，否则系统会静默丢弃 |
| macOS | `terminal-notifier`（装了就用，可带图标），否则 `osascript` → `display notification` |
| Linux | `notify-send`（libnotify） |
| WSL2 | 经 interop 调用 Windows 宿主的 PowerShell 5.1，复用同一份 WinRT Toast；宿主命令按 `pwsh 7 → PowerShell 5.1 → cmd` 解析，只有 5.1 能弹 toast，其余情况给出可读提示；发送前检查系统通知开关，发送后按事件日志核验投递 |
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

## WSL2：从 Linux 发到 Windows

WSL2 里没有完整的桌面通知环境（默认连 `notify-send` 都没装），所以插件在 WSL2 上不往 Linux 桌面发，而是经 WSL 的 interop 调用 Windows 宿主的通知栈——**弹的是 Windows 通知中心里的原生 toast**，鲸鱼图标也带过去。

- **宿主命令按顺序解析**（与 Windows 侧 DSH 的 `pwsh` 解析一致）：`%ProgramFiles%\PowerShell\7\pwsh.exe` → PATH 里的 `pwsh.exe`（含 Microsoft Store 执行别名）→ 系统自带 Windows PowerShell 5.1 → `cmd.exe`。每种命令都从 Windows 盘的挂载点（默认 `/mnt/c`、`/mnt/d`…）拼绝对路径判断存在性，不依赖 Windows 环境变量。
- **只有 PowerShell 5.1 能弹 toast**：PowerShell 7 没有 WinRT 投影，`cmd.exe` 更没有。插件在发送前各做一次轻量能力探测（只加载类型、不弹窗），不支持的命令自动跳过；能力结果按可执行文件缓存，后续通知不再重复付启动代价。
- **环境变量不参与**：`/etc/wsl.conf` 的 `[interop] appendWindowsPath=false` 只影响 PATH；更关键的是 WSL 的 interop **不会**把 Linux 环境变量带进 Windows 进程（实测连 ASCII 变量都读不到）。因此标题、正文、图标都装进 `-EncodedCommand` 的 base64(UTF-8 JSON)，中文与 emoji 不经过控制台代码页。
- **图标**：Linux 侧的 PNG 经 `wslpath -w` 得到 `\\wsl.localhost\<发行版>\…`，由 PowerShell 复制到 Windows 的 `%TEMP%` 再作为 `appLogoOverride`；复制或共享不可用时静默降级为无图标，不影响通知。
- **失败不拖垮 DSH**：WSL1、interop 关闭、找不到任何 Windows 命令、只有 cmd、PowerShell 加载不了 WinRT、toast 发送失败、系统关掉了通知开关，都会先尝试 WSL 内的本地 `notify-send`，仍失败则返回 `ok: false` 并带一条可读提示（原因 + 修法 +「DSH 与插件继续正常运行」）。设置页「测试」按钮与 Host 日志都会显示这条提示，系统原话保留在 `detail` 里。
- **系统开关的假成功**：Win10/11 在「该应用的通知」或系统级通知总开关关闭时会静默丢弃 toast，`Show()` 不抛异常、PowerShell 仍返回成功。插件在发送前读 `HKCU\…\Notifications\Settings\<AUMID>` 的 `Enabled` 与 `NOC_GLOBAL_SETTING_TOASTS_ENABLED`，命中 0 就直接报失败；发送后还会等约 350ms 读 `Microsoft-Windows-PushNotification-Platform/Operational`，按 `AppId` 找 3150 失败事件并带上 `PolicyReason` 兜底。

排查：

| 设置页提示里的关键词 | 原因 | 处理 |
|---|---|---|
| `WSL1` | 内核是 WSL1，不在支持范围 | `wsl --set-version <发行版> 2` |
| `interop` | `/etc/wsl.conf` 关了 interop | `[interop] enabled=true`，再 `wsl --shutdown` |
| `pwsh / powershell / cmd` | Windows 盘没有挂载 | 检查 `[automount]`，确认 `/mnt/c` 存在 |
| `cmd.exe` | 只有 cmd，没有可用的 PowerShell | 修复 Windows 自带的 PowerShell 5.1 |
| `WinRT` | PowerShell 7 独占 / 精简系统缺运行时 | 安装或启用 Windows PowerShell 5.1 |
| `PowerShell 发送失败` | 组策略、执行策略或系统通知开关 | 按提示检查后重试 |
| `Windows 已关闭本应用的通知` / `Enabled=0` | 系统把该应用的通知开关关掉了（重启、清理工具或误点都可能） | 设置 → 系统 → 通知 → 找到「DeepSeek Harness」并开启；若列表里有两条同名条目，开启当前通道 `Local.DeepSeekHarness.TurnNotify` 那条 |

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

### 方式 B：命令行 / 完全手工

1. 通过github仓库链接安装：

   ```bash
   dsh plugin --profile web add @forforio/dsh-turn-notify@https://github.com/ZhangEnlin/dsh-turn-notify
   ```

2. 通过源码安装：

   ```bash
   dsh plugin --profile web add "@forforio/dsh-turn-notify@link:D:\dsh-plugins\dsh-turn-notify"
   ```




验证：

```bash
dsh plugin --profile web list
```

移除：

```bash
dsh plugin --profile web uninstall @forforio/dsh-turn-notify
```

## 安装后验证

```powershell
node test/smoke-test.mjs              # Host 链路离线自检（干跑，不弹窗）
node test/channel-test.mjs            # 只验通知通道，会弹一条真实通知
node test/channel-test.mjs question   # 预览 ❓ 那种
node test/wsl-test.mjs                # WSL2 桥接离线自检（注入 /proc 与假进程，不弹窗）
```

- 插件面板里能看到「回答与询问通知」且处于启用状态；`profiles/web/package.json` 的 `dependencies` 与 `dsh.profile.bundles` 都含 `@forforio/dsh-turn-notify`。
- 设置里「回答通知」位于「Agent 预设」下面；改一项后显示「已保存」，下一轮即按新值生效。
- 点某个类型的「测试」：应显示「已发送」，桌面弹出一条标题为 `类型 emoji + 标题前缀 · 测试通知` 的通知（总开关关着也应该能发）。
- WSL2 里点「测试」：应弹出 Windows 通知中心里的原生 toast；发不出去时按钮下方会显示可读提示（原因与修法），Host 日志同时多一行 `[turn-notify]`。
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
- Windows 原生依赖 `WindowsPowerShell\v1.0\powershell.exe`（Win10/11 自带），精简镜像没有 WinRT Toast 运行时时退化为可读提示；`appLogoOverride` 尺寸由系统决定（约 48×48）。WSL2 桥接按 `pwsh 7 → PowerShell 5.1 → cmd` 解析宿主命令，只有 5.1 能弹 toast，其余情况给提示（不会把 PowerShell 7 的“非终止错误”当成成功）。macOS 原生通道放不了图标，装了 `terminal-notifier` 才带鲸鱼。
- WSL2 首条通知会多一次能力探测（约 1–2 秒），之后按可执行文件缓存 10 分钟；系统通知开关与事件日志核验每次发送都会做（多约 0.4 秒），改开关即时生效，不必等缓存过期。WSL1 不支持宿主桥接，只会给升级提示。
- 黑/白判断是近似的（Windows 读 `AppsUseLightTheme`，macOS 读 `AppleInterfaceStyle`，Linux 先问 `gsettings` 再看 `GTK_THEME`），判断错只会让黑/白选反。
- 通知是否真正显示还受系统「请勿打扰 / 专注助手」和通知权限控制；macOS 首次可能需要在「系统设置 → 通知」里允许 `osascript` 或终端。
- 找不到宿主的 schemastery 时 `Config` 缺省、设置页不出现，但插件仍按 patch 配置与默认值工作；「测试」按钮只在 Web 页面里有（需要 `connection` 与 `webServer`）。

## 开发者自测（离线）

```powershell
node test/smoke-test.mjs          # Host 链路：假 ctx + 假会话，通道干跑，断言恰好 6 条通知 + 测试通道
node test/client-render-test.mjs  # Client 链路：假 module loader + 假 React + 假 form，渲染各状态并驱动控件
node test/wsl-test.mjs            # WSL2 桥接：注入 /proc、假进程与假探测，覆盖每一档降级
node test/channel-test.mjs error  # 只验真实通道，会弹一条系统通知（参数可选 error / question / …）
```

`smoke-test.mjs` 覆盖回答结束、未回答提问、超时后仍可补答的提问、`interrupted` 结束原因，以及「延迟内已作答 / 已补答 / 授权已决定 / 子 agent / 未勾选原因 / 关掉开关」这些不该响的分支；标题验证 `✅ [工作区名] 会话标题`、目录名回落、前缀兜底，以及首轮「等生成标题」与「等满 grace」两条路径。`client-render-test.mjs` 检查模块注册、`settings.section` 的 `id/order/label`、图标注册、五种状态的 15 个输入框 / 3 个开关 / 9 个时机 / 9 个测试按钮、全取消时的就地提示，以及每个控件确实调用了 `form.set`。`wsl-test.mjs` 覆盖 WSL1 / interop 关闭 / 无 Windows 命令 / 只有 cmd / PowerShell 7 无 WinRT / toast 失败回退 / WSL 本地通道也失败这些分支，并验证 mountinfo 解析、Store 别名、PATH 与挂载点两种定位、能力缓存、payload 的 base64 往返和 CLIXML 错误清洗。三者证明接线正确，**不证明**浏览器里的最终视觉效果，也不代替真机上的那一条通知。

## 代码结构

```
index.js       组装：name / Config / apply
src/config/    默认值与类型安全读取、schemastery 探测、Config
src/copy/      Host 端文案（zh/en）
src/session/   事件解析（正文、询问）、标题与工作区
src/schedule/  定时器登记、回答调度、询问调度
src/notify/    通道门面 + windows / macos / linux / wsl 适配 + windows-toast 共享实现
src/util/      事件记录判定、进程语言判断
src/rpc/       设置页测试通道
client.js      浏览器产物（单 bundle，内部分层）
test/          四个自测脚本（channel-test 会弹真实通知）
```

## 版本

0.2 的 `debounceMs` / `promptDelayMs` 已合并为 `delayMs`（旧键不报错，但不再读取）。0.4 起 `titlePrefix` 只在两个名字都取不到时出现。0.5 起标题带类型 emoji、正文带鲸鱼 logo，并补上 `interrupted` / `forked`。0.6 给每个类型加了测试按钮；0.6.1 修掉 Windows「发送成功但不显示」（先注册 AUMID）。0.7 重构为分层结构，行为、配置字段与 RPC 协议不变。**0.8** 新增 WSL2 → Windows 宿主桥接：宿主命令按 `pwsh 7 → PowerShell 5.1 → cmd` 解析并探测能力，toast 实现抽成 `windows-toast.js` 供 Windows 原生与 WSL2 共用，通道结果新增 `hint` 字段，设置页与 Host 日志都会显示可读提示。**0.8.1** 修掉系统关闭通知开关时的假成功：发送前读逐应用与全局开关，发送后按事件日志核验投递，命中时返回 `toastDisabled` 与修法提示，而不是「已发送」。**0.8.2** 修掉测试失败提示撑宽设置卡片：错误文本在卡片内换行、右列允许收缩，不再出现横向滚动条。
