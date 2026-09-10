---
description: "dsh 的交互式终端模式：基于 Ink 的 REPL，在进程内 agent 之上提供流式回答、工具卡片、权限提示与斜杠命令。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-tui

[English](README.md) | 中文

## 概述

`dsh-tui` 是把一个基于 base 的 profile 变成与单个 agent 的交互式终端对话的 patch 层——没有 GUI、没有服务器、没有浏览器。叠加它的 profile 会获得一个 REPL：流式助手文本、取自各工具自身展示的 `⏺`/`⎿` 工具卡片、权限与 `ask_user_question` 对话框、斜杠命令，以及用 `--resume` 或 `/resume` 打开一个已持久化的会话。随发行版交付的 `tui` profile 已经带上了它，其他基于 base 的 profile 通过 `dsh plugin` 增删它。主要边界：每进程一个 agent、仅文本输入，以及 stdout 上的一个终端。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

打开一段对话，可选地带上第一个 prompt 或要继续的会话。

### 打开终端

```sh
dsh --profile tui
dsh --profile tui "explain this repository"
dsh --profile tui --resume session-abc --model deepseek/deepseek-chat
```

`--resume <session-id>` 继续一个持久化会话，并在第一个 prompt 之前把完整日志折叠进 transcript；`--model <provider/model>` 覆盖部署默认模型，未知 provider 会立即报错。`dsh --profile tui --help` 打印命令帮助后退出，不打开任何东西。非 TTY 的 stdout 会被拒绝并提示改用 `--profile headless`。

### 继续另一个会话

`/resume` 按最新在前列出本工作区的其他顶层会话，每行显示它的标题，从未有过标题的则显示 id；Enter 继续高亮的那个，Esc 保留当前会话。`/resume <session-id>` 跳过选择器。两者在一轮进行中都会拒绝。随后终端擦掉屏幕和滚动历史，打印新的运行横幅，并像 `--resume` 那样把选中的日志折叠进来，模型路由不变；被离开的会话会 flush 并释放，其他进程于是可以打开它。命令及其结果记录在被离开的会话上。持久化打不开的会话，或已在别处打开的会话，会让对话停在原地，并在命令下方显示失败原因。

### 更换模型

`/model` 列出所有已注册的路由，当前使用的那条被标记并停在光标下；选定模型后，若该模型有多于一个推理档位，再让你选一次档位。`/model <model>` 或 `/model <provider>/<model>` 跳过选择器，裸模型 id 在当前 provider 内解析；`/model <model> <effort>` 可一次设定两者。未知的 provider、模型或档位会被拒绝并列出目录中实际可用的项，且不做任何改动。任一步按 Esc 都保持当前模型不变。

选定项在下一次请求生效，同时会保存为部署默认值，因此之后的运行会以它开启。该默认值是 `agent-default-model` 设置段，它是全局的而非 per-profile：在这里切换，`dsh web` 和 `dsh --profile headless` 也会以它开启。不会记录 `model/selection` 事件——那个属于本 bundle 不携带的 Web BFF——但 loop 自己的 `request/context` 会在下一次请求时记录路由，`installModelSelection` 展示给模型的模型变更提示也以 `user/message` 落盘，因此这次切换仍可从日志重建。

### 按键

| 按键 | 效果 |
|---|---|
| Enter | 提交当前行：已知的 `/command` 经命令注册表执行；其余内容交给 agent（空闲时排队，轮次运行中则作为 steering） |
| ↑ / ↓ | 回溯之前的 prompt |
| Esc 或 Ctrl+C | 中断运行中的轮次 |
| 空闲时连按两次 Ctrl+C、Ctrl+D | 退出（先 flush 会话） |
| Ctrl+O | 打开全屏 transcript：任意一轮的完整推理与完整工具输出，可滚动 |
| Ctrl+T | 就地展开推理内容和过长的工具输出 |
| ← / →、Ctrl+A / Ctrl+E | 移动光标，跳到行首或行尾 |
| Shift+Tab | 在权限模式 `ask` 与 `bypass` 之间循环 |
| y / Enter、n / Esc | 对权限提示允许一次或拒绝 |
| ↑ / ↓、Space、`o`、Enter、Esc | 在提问对话框中移动、切换（多选）、输入自定义答案、确认或跳过；不提供选项的问题直接停在文本行上，此时 Esc 表示跳过 |
| ↑ / ↓ 或 `j` / `k`、Enter、Esc | 在 `/resume` 选择器中移动、继续高亮的会话或取消 |

在 transcript 视图内：↑ / ↓ 或 `j` / `k` 移动一行，PgUp / PgDn / Space 翻页，`g` / `G` 跳到两端，`q`、Esc 或 Ctrl+O 返回对话。

首行之上的运行横幅承载模型路由、工作区和会话 id；输入框下方的状态行左侧在一轮进行中显示 spinner、已用秒数和中断提示，轮次之间则显示权限模式和它的切换提示，右侧靠右对齐显示模型路由和按千位分组的 token 计数（`↑` 输入、`↓` 输出）。处于 `bypass` 时两种情况下都会附带 `⏵⏵ bypass permissions on`，该 agent 的每次审批都不弹框直接放行；审计事件照常记录。

### 设置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `resume` | 无 | 要继续的会话 id，而非新建会话 |
| `model` | 无 | 覆盖部署默认的 `provider/model` 路由 |
| `prompt` | 无 | 第一个 prompt，在 agent 空闲后提交 |
| `spinnerIntervalMs` | `80` | spinner 帧周期 |
| `reasoningPreviewLines` | `3` | 折叠时显示的推理行数 |
| `streamMaxRows` | `0` | 流式回合可占据的绘制行数；`0` 取终端高度的四分之三 |
| `permissionMode` | `ask` | 起始模式；Shift+Tab 循环切换 |

bundle patch 从 `tuiStartup` 提供者填充前三个字段。生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tui)是每个可接受字段及其 JSDoc 的完整来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

runner 在进程内驱动一个 Agent 并渲染其持久化会话事件流；它不新增任何核心 seam。

### 运行流程

Loader 就绪后，`tui-runner` 解析模型路由（flag 或 `agentDefaultModel`），通过 `ctx.agents` 创建一个新的持久化 Agent 或恢复 `--resume` 指定的会话，然后把它挂上：工具 presenter 绑定到该 agent 的 scope，`agent.session.snapshotEvents()` 折叠进 store，`session/event` 监听器应用之后的每个事件并把 `turn/start`/`turn/end` 映射为运行状态，审批与提问的应答者挂载，`commands/change` 刷新斜杠命令列表。Ink 在 store 之上渲染 `<App/>`。[`src/runner/resume.ts`](src/runner/resume.ts) 在命令注册表与会话持久化都存在时注册 `/resume`；它的处理器把选中的会话作为另一个 Agent 打开，并把 handle 放进交接槽，待命令在被离开的会话上结算之后，runner 解绑该会话、卸载 Ink、清屏、挂上新 Agent、挂载一个全新的 Ink 实例，最后才 flush 并释放旧 handle。提交按先后逐条执行，因此切换期间输入的一行会到达切换所打开的会话。退出时 flush 会话、卸载、释放 agent handle，并调用 `ctx.appExit(0)`。

### transcript 折叠

[`src/model/transcript.ts`](src/model/transcript.ts) 折叠两路输入。`applyEvent` 是对 `SessionEventMap` 的纯 reducer；`applyStreamFrame` 折叠进程内的 `agent/assistant-stream` frame，它承载正在到达中的回答——持久日志记录的是已定稿的回答，而不是构成它的 token。frame 增量累积到流式缓冲区，由 `assistant/message` 定稿、由 `assistant/attempt` 丢弃，因此重试的 attempt 会流入一个全新的缓冲区；`tool/call` 打开一张待完成卡片，其 `presentCall` 视图来自 `ctx.tools.get(name, agent)`，配对的 `tool/result` 经 `presentResult` 完成它；`turn/end` 渲染错误或中断行；来自非用户来源的 `user/message` 变为一条暗色上下文标记；`command/run`/`command/done` 回显斜杠命令；`todo/write` 替换 todo 列表。折叠不读取的输入返回同一个 state 引用，store 的订阅者因此跳过它们。回答流式到达期间，不会再变化的行会离开 live region 进入 scrollback；这些行没有产生它们的事件，因此取上一行的 seq，再加上 transcript 单调计数器给出的 `part`。恢复的日志不会重放 frame，所以每个回答会折叠回完整的一行。

### 交互

[`src/runner/interaction.ts`](src/runner/interaction.ts) 注册一个 `approval/request` 和一个 `user-questions/request` waterfall 监听器。其他 agent 的请求用 `next()` 交给下游；本 runner 自己的请求变成 store 上的 FIFO 对话框，abort 时撤回（`cancelled` / `ASK_ABORTED`），插件卸载时全部按取消结算。处于 `bypass` 时审批监听器不弹框直接回答 `allowed-once`。bundle patch 在这里而不是在 `dsh-base` 里挂载 `dsh-tool-ask-user`，因为终端是唯一自带人类应答者的 base 系界面：headless、acp 和 sdk 继承到的将是一个每次调用都以 `NO_PROVIDER` 收场的工具。

### Markdown

[`src/ui/markdown-blocks.ts`](src/ui/markdown-blocks.ts) 解析终端能画的那个子集——围栏代码、ATX 标题、带嵌套层级和任务框的有序与无序项、块引用、GFM 竖线表格、分隔线和段落；行内 `**粗体**`、`*斜体*`、`~~删除线~~`、`` `代码` `` 和链接。它同时拥有 `unsettledFrom`，因为"一行能否在下一行到达之前就打印"是这套语法的事实、而不是流式传输的事实：围栏和表格都要靠尚未写出的文本才能渲染，而表格的列宽取决于最宽的那个单元格，所以任何一行迟到的数据行都会重写此前的每一行。以 `|` 开头的行也会被扣住一行，因为正在写的那一行才决定它是表头还是段落。

### 渲染

每个块都是 `Text` 节点，使 `⏺` 这类宽字形作为所在行的一部分参与测量。Enter 按 `key.return`、单独的 `\n` 或以换行结尾的输入块识别：Ink 把换行符命名为 `enter`，而 cooked 模式的终端或一次粘贴会把整行作为一个块送达。Markdown 的 `[label](url)` 链接和网页搜索来源只打印标签，并包在 OSC 8 超链接里，Ink 把该转义序列按零宽度测量，因此长 URL 不会撑宽某一行。可编辑行把值和光标放在同一个文本节点里：Ink 5 在 React 把文本节点插到已有兄弟节点之前时不会标脏，过期的宽度会把该行折到输入框边框上。一轮流式输出期间，[`src/model/transcript.ts`](src/model/transcript.ts) 会在每一行写完时把它定型进 `<Static>`，因此实时区域只持有仍在书写的那一行，其重绘代价与回答长度和终端高度都无关。恢复会话时日志会重放每一个增量，因此 `foldEvents` 把每个回答已定型的各部分重新拼回一行。仍留在实时区域的内容依然要裁剪，因为只要某一帧的实时区域和终端一样高，Ink 就会重刷整屏并重新打印全部滚动历史。行数按终端实际绘制的方式计量：[`src/ui/visual-rows.ts`](src/ui/visual-rows.ts) 用 Ink 渲染器自身的参数折行，因此占四行的段落就计四行。`streamMaxRows` 还把流式回合压在该上限之下；其 `0` 默认值取屏幕的四分之三，只有当终端高到让该份额低于外围框架已经留下的空间时，它才起约束作用。Ink 绘制一帧的方式是先擦除再重印，两者之间没有任何标记说明它们属于同一次更新，因此 [`src/ui/synchronized-output.ts`](src/ui/synchronized-output.ts) 会缓冲一个 tick 内的写入，并用同步更新模式（DEC 私有模式 2026）包裹；不支持该模式的终端会忽略这些私有参数，收到的字节与此前一致。持有整个 tick 还让 [`src/ui/frame-anchor.ts`](src/ui/frame-anchor.ts) 得以把帧的底边留在终端底行：Ink 向上擦掉上一帧，再从擦除停下的位置打印下一帧，所以更矮的帧会停在更高处；光标到过底行之后，锚定会在这样的帧上方补回它少掉的行，并加宽下一次擦除把这些行收回。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `tui-runner` 插件：agent 创建/恢复、事件流接线、Ink 挂载、退出 |
| [`src/startup.ts`](src/startup.ts) | `tui-startup` 提供者：`--resume`、`--model`、prompt 位置参数、`--help` |
| [`src/model/transcript.ts`](src/model/transcript.ts) | 会话事件到 transcript 行的纯折叠 |
| [`src/model/tool-view.ts`](src/model/tool-view.ts) | presenter 与 agent 作用域工具视图的绑定 |
| [`src/runner/store.ts`](src/runner/store.ts) | 外部 UI store（`useSyncExternalStore`） |
| [`src/runner/interaction.ts`](src/runner/interaction.ts) | 审批与提问应答者 |
| [`src/runner/resume.ts`](src/runner/resume.ts) | `/resume` 命令：选择器的会话列表，以及它打开的 Agent 的交接 |
| [`src/runner/input.ts`](src/runner/input.ts) | 输入行路由：命令与 agent 消息 |
| [`src/runner/keys.ts`](src/runner/keys.ts) | 全局按键表 |
| [`src/ui/App.tsx`](src/ui/App.tsx) | Static 滚动历史加实时区域 |
| [`src/ui/items/Item.tsx`](src/ui/items/Item.tsx) | transcript 行：prompt、助手文本、工具卡片、提示 |
| [`src/ui/markdown-blocks.ts`](src/ui/markdown-blocks.ts) | Markdown 语法，以及其中哪些构造必须等待下一行 |
| [`src/ui/Markdown.tsx`](src/ui/Markdown.tsx) | 这些块的 Ink 渲染：列表、引用、表格、分隔线、代码 |
| [`src/ui/hyperlink.ts`](src/ui/hyperlink.ts) | OSC 8 超链接，把 URL 折叠到标签上 |
| [`src/ui/ResumeDialog.tsx`](src/ui/ResumeDialog.tsx) | `/resume` 选择器：在一窗会话上移动的光标 |
| [`src/ui/relative-age.ts`](src/ui/relative-age.ts) | 选择器显示的粗粒度会话年龄 |
| [`src/ui/line-edit.ts`](src/ui/line-edit.ts) | 按字形簇的光标移动与编辑，两个可编辑行共用 |
| [`src/ui/live-budget.ts`](src/ui/live-budget.ts) | 实时区域在不触发整屏重刷的前提下能显示的流式行数 |
| [`src/ui/visual-rows.ts`](src/ui/visual-rows.ts) | 与终端折行方式一致的行计量与裁剪 |
| [`src/ui/synchronized-output.ts`](src/ui/synchronized-output.ts) | 把一帧 Ink 输出作为一次同步终端写入，负责屏幕切换与清屏，并提供切换所依据的帧回调 |
| [`src/ui/frame-anchor.ts`](src/ui/frame-anchor.ts) | 屏幕填满后让帧的底边始终停在终端底行的补白 |
| [`src/ui/TranscriptScreen.tsx`](src/ui/TranscriptScreen.tsx) | 全屏 transcript 的滚动窗口 |
| [`src/ui/render-to-lines.ts`](src/ui/render-to-lines.ts) | 不经终端把组件树绘制成行，供该窗口使用 |
| [`cordis.patch.yml`](cordis.patch.yml) | 叠加在 `dsh-base` 之上的终端 patch，含 `ask_user_question` 工具行 |
| [`tests/pty.e2e.ts`](tests/pty.e2e.ts) | 在 pty 内对接 mock LLM 服务器运行真实 profile，启动两次以便 `/resume` 继续第一次运行（需要已构建的 `lib/`） |

### 不变式归属

未发布不变式伴随包：runner 的可观察契约是进程级的（终端显示的内容、退出码），由 pty 冒烟测试持有；插件不在树内注册任何需要审计的内容。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

想深入共享核心、同级界面和终端所应答的 seam 时，阅读这些页面。

- [Bundle 包地图](../README.zh.md)——建立在同一核心上的各个界面。
- [dsh-base](../base/README.zh.md)——终端所运行的共享核心。
- [dsh-headless](../headless/README.zh.md)——用于脚本化运行的一次性同级。
- [dsh-user-approval](../../interaction/user-approval/README.zh.md) 与 [dsh-user-questions](../../interaction/user-questions/README.zh.md)——对话框所应答的 waterfall。
- [dsh-cmdline](../../boot/cmdline/README.zh.md)——启动器如何把命令行交给 app。
- [生成的配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tui)——每个可接受的配置字段及其源声明。

-----

<a id="model-experience"></a>
## 模型体验

无；runner 把 prompt 作为普通用户消息提交，提示词与工具由组合后的 base 与 tui 各行持有。

#### KV Cache 影响

runner 不向请求前缀添加任何内容；它只是把用户消息送入组合后的树。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明终端何时不适用。它们是当前的包约束，不是待办清单。

- **同一时刻只有一个 agent**——没有多 agent 标签页；`/resume` 替换屏幕上的对话，被离开的会话被释放而不是继续在后台运行。
- **选择器只认 header 和缓存的标题**——它列出本工作区的每个顶层会话，包括某次启动留下的空白会话；标题不在 projection 缓存里的会话按 id 显示；它绝不为此去读任何日志。
- **切换会擦掉终端的滚动历史**——被离开的对话只留在它的会话日志里，不留在终端历史中。
- **仅文本输入**——不支持图片附件、鼠标；粘贴处理仅限把粘贴内容中的换行折成空格。光标是画出来的，不是终端自己的：Ink 在整个运行期间隐藏真实光标，因此输入法把候选框放在光标最后停留的位置——即一帧之后——而不是正在输入的文字下方。要把真实光标放到 caret 上，需要输入框在所绘制帧中的行列，还要在每帧前后保存和恢复，使 Ink 的相对擦除仍从它预期的位置开始。
- **一次读取只解析一个按键**——Ink 从读到的每个块中只解析一个按键，因此同时到达的方向键（按住不放、快速连击）只移动一格光标。
- **审批仅一次性放行**——审批 seam 没有 `allow-always`；`bypass` 模式是停止提示的唯一方式。
- **滚动历史中的行不再变化**——Ctrl+T 只展开实时区域和切换之后渲染的行，永远不会改动已经打印出去的行。Ctrl+O 触及的正是那些行：它在备用屏幕上重画整段对话，而不是改写终端已经显示的内容。
- **transcript 视图是快照**——它画的是打开那一刻的对话，因此视图开着时到达的新一轮要关掉再打开才能看到；视图开着时改变窗口大小也不会重新测量。
- **一行只有写完才定型**——模型不带换行地持续书写的段落会一直留在实时区域，受 `streamMaxRows` 裁剪；未闭合的代码块和尚未结束的表格同理压住其中的行，因为它们的渲染还依赖尚未到达的文本。
- **不渲染数学公式**——`$…$` 和 `$$…$$` 以作者写下的 LaTeX 原样抵达终端。终端无法比肩浏览器的排版：它只有一种字号，因此上标无法缩小；它按整格定位，因此任何东西都无法只抬升一行的一部分。Web 界面通过 KaTeX 渲染公式（见 [`dsh-client-ui-primitives`](../../client/ui-primitives/README.zh.md)）。
- **分隔线固定 40 列**——渲染器画的是行而不是弹性盒子，因此 `---` 无法铺满终端的实际宽度。
- **区域变矮时会露出补白**——屏幕填满后，一轮进行中关闭的对话框会在正在书写的那一行上方留下等量空行，直到回答或下一张工具卡片填满它们。终端无法把滚动历史拉回来，让输入框停在原行的代价就是这段空白；轮次结束不付这个代价，因为 spinner 位于状态行内。
- **通过 `dsh` 启动器运行**——以其他方式启动该 profile 会在激活时失败，因为只有启动器提供退出请求。
- **需要终端**——管道输出会被拒绝；请使用 `--profile headless`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本目录下每个 `.tsx` 都在 import 之上带有 `// @jsxRuntime automatic`，并由 `verify-jsx-runtime-pragma` 守住：源码启动经 tsx 编译，而 tsx 只把一份按目录解析到的 tsconfig 的 `jsx` 应用于该 tsconfig 匹配到的文件，仓库根 solution 不匹配任何文件——缺少该 pragma 时，组件会编译成引用它们从未导入的 `React` 绑定。写在模块 JSDoc 内部的同名标记会被 esbuild 忽略。

组件测试在 `render()` 之后必须先让出一次事件循环再写入 stdin：Ink 的 `useInput` 在 passive effect 中订阅。只伪造测试需要的定时器——React 的调度器在导入时已捕获真实的 `setImmediate`。pty 冒烟测试从 profile 目录用普通 Node 解析本 bundle，运行前先执行 `pnpm run build:lib:host`。

</details>
