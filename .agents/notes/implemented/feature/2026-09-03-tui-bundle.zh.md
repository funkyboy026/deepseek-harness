# Agent Note: Ink 终端 bundle

Status: implemented

[English](2026-09-03-tui-bundle.md) | 中文

## Problem

dsh 已有浏览器界面（`dsh web`）、一次性任务运行器（`dsh --profile headless`）和两个自动化服务端，却没有交互式终端。启动器 README 甚至把 `dsh --profile tui --resume <id>` 当作 app 自有 flag 家族的示例，同时注明该 profile 并不存在。一个终端 REPL 需要浏览器客户端通过 API gateway 已经获得的一切——流式会话事件、工具展示视图、审批提示、ask-user 提问和斜杠命令——但要在单个进程内完成，不要 Host、HTTP 服务器或线上协议；它还需要一种能让长对话在滚动历史中保持可读的渲染模型。

## Decision

`packages/bundle/tui`（`@deepseek-ai/dsh-tui`）是骑在 `dsh-base` 之上的可安装 bundle，注册为随附的 `tui` profile 模板，因此 `dsh --profile tui` 首次使用时自动初始化。其 `tui-startup` 插件把 `--resume`、`--model` 和可选的初始 prompt 解析为 `tuiStartup` 服务；`tui-runner` 插件通过 `ctx.agents` 创建或恢复一个 Agent，把该 agent 的 `session/event` 事件流折叠成不可变的 transcript，并用 React 18 上的 Ink 5 渲染。

runner 在进程内驱动 Agent。它是本部署中该 agent 在两条人机交互 waterfall 上的终端应答者：`approval/request` 变成权限对话框（`bypass` 权限模式开启时则不弹框直接 `allowed-once`），`user-questions/request` 变成提问对话框；其他 agent 的请求用 `next()` 交给下游。斜杠命令经 `ctx.commands.execute` 执行，永不送达模型；其余输入成为用户消息——空闲时 `followup`，轮次运行中则 `steer`。

渲染沿用 Claude Code 的 Ink 风格。`src/model/transcript.ts` 是对 `SessionEventMap` 的纯折叠，对它不读取的事件返回同一个 state 引用，因此 store 的 `useSyncExternalStore` 订阅者只在真正变化时重绘。已完成的行（用户 prompt、助手轮次、已结算的工具卡片、轮次错误、中断、命令回显）通过 Ink 的 `<Static>` 落入终端滚动历史；实时区域重绘流式助手文本、待完成工具卡片、spinner、todo 列表、队首对话框、输入框和状态行。工具卡片通过 `ctx.tools.get(name, agent)` 解析各工具自己的 `presentCall`/`presentResult`——agent 就是它自己的 scope key，所以 preset 注册的工具与 Web UI 显示完全一致——presenter 缺失或抛错时退化为通用卡片。

每个渲染块都是 `Text` 节点，使 `⏺` 这类宽字形作为所在行的一部分参与测量；若用行向 `Box`，该字形会占据独立的 flex 单元并多出一列。Enter 按 `key.return`、单独的 `\n` 或以换行结尾的输入块识别，因为 Ink 把换行符命名为 `enter`，而仍处于 cooked 模式的终端（或一次粘贴）会把整行作为一个多字符块送达，且 `\r` 已被转换。

布局把一次运行中固定的事实与变动的事实分开。`<Static>` 列表以一行横幅开头，承载模型路由、工作区和会话 id，于是输入框下方的状态行只剩权限模式、它的切换提示、模型和 token 计数——短到不会折行。每一条滚动历史行和每一个实时块前面都空一行，输入框套在带边框的盒子里。Markdown 链接和网页搜索来源渲染为包在 OSC 8 超链接里的标签：Ink 把该转义序列按零宽度测量并只按标签折行，因此长 URL 既不会撑宽某一行，也不会挤走周围的文字。可编辑行把值和光标放在同一个文本节点里，因为 Ink 5 的 `insertBeforeNode` 在标脏之前就返回了，值从空开始增长且后面还有兄弟节点时会沿用过期的测量宽度，从而折到盒子边框上。实时区域也保持严格低于终端高度：只要某一帧的实时区域达到 `stdout.rows`，Ink 就会重刷整屏并重新打印全部滚动历史，使长回答在整个流式过程中都无法阅读。`streamRowBudget` 用终端高度减去 spinner、输入框边框、状态行、推理预览、todo 和待完成卡片，流式正文只保留这么多的末尾行；该轮结束后完整内容原样落入滚动历史。

随部署变化的选择都是 `tui-runner` 的配置字段：`spinnerIntervalMs`、`reasoningPreviewLines` 和起始 `permissionMode`（`ask` 或 `bypass`，运行时用 Shift+Tab 循环）。非 TTY 的 stdout 在激活时被拒绝，并提示改用 `--profile headless`。

该 bundle 是第一个含 `.tsx` 源码的 Host 包，因此 `tsconfig.host.json` 设置 `jsx: react-jsx` 并纳入本包的 `.tsx` 测试；否则聚合工程无法把 `.tsx` 导入映射到被引用工程的声明输出（TS6305）。该模式不会覆盖 `dsh` 源码启动：tsx 只从调用目录解析出一份 tsconfig，并且只把它的 `compilerOptions` 应用于该 tsconfig 匹配到的文件，而根 solution 不匹配任何文件，因此每个 `.tsx` 源文件都带有 `// @jsxRuntime automatic` pragma，使运行时不依赖解析到的 tsconfig。markdown 解析模块命名为 `markdown-blocks.ts`，因为 `markdown.ts` 与同目录的 `Markdown.tsx` 在大小写不敏感的文件系统上冲突。

## Testing

包内测试覆盖折叠、presenter 绑定、store、按键表、输入路由，以及通过真实 `ApprovalService`、`UserQuestionService` 和 `AgentRegistry` 的两个应答者；组件测试使用 `ink-testing-library`，挂载后先让出一次事件循环，因为 `useInput` 在 passive effect 中订阅。`tests/pty.e2e.ts` 在 POSIX pty 内启动真实的 `dsh --profile tui` 树、对接无密钥的 mock LLM 服务器，提交一个 prompt，并期望出现助手行且 Ctrl+D 干净退出；它需要已构建的 `lib/` 产物，因为 Loader 从 profile 目录用普通 Node 解析导入 bundle 插件。该冒烟测试在普通 Node 下运行构建产物，观察不到源码启动的 JSX 模式；这一项由 `verify-jsx-runtime-pragma` 负责，缺少 pragma 行的 Host `.tsx` 会被拒绝。

## Related

早先的终端包（原 `ui` 组下的 `@deepseek-ai/dsh-tui`）已由 [TUI 包移除决定](../../archived/simplification/2026-08-04-remove-tui-package.md)删除，该决定为任何后继者设定了门槛：一个具名产品、明确的包边界、具体的交互提供者，以及组装后的生命周期验收。本 bundle 正是这个后继者：`dsh --profile tui` 是产品，`packages/bundle/tui` 是边界，两个 waterfall 应答者是交互提供者，pty 冒烟测试是组装验收。

## Alternatives considered

**基于 SDK 服务端的 JSON-RPC 客户端。** 连接到运行中的 host 可让终端与浏览器共享会话，但要多一个进程、每次交互多一跳网络，并依赖 SDK 协议承载全部展示视图。进程内 runner 使用与 API gateway 相同的 seam，日后可以在不改 transcript 模型的前提下移到客户端之后。

**拆成两个包（bundle 加渲染库）。** 仓库只在角色独立演进时拆包；Ink 组件目前只有一个消费者，所以 `src/model`、`src/ui`、`src/runner` 作为内部目录承担了拆包会划出的同样边界。

**手写 ANSI 渲染器。** 自己维护帧差分和光标记录可以省掉 React 与 Ink 依赖，代价是 Ink 已经吸收的代码量与 bug；优先维护中依赖的政策倾向于 Ink。

**vendor Claude Code 的 Ink fork。** 该 fork 跟随 React 19 与定制 reconciler；工作区为浏览器包固定 React 18，且 fork 的许可条款并非本仓库的。

## Consequences

终端复用了每个既有扩展点，没有新增核心 seam，因此声明了展示视图的工具或注册了命令的插件会自动出现在终端中。代价是多一个需要与 `SessionEventMap` 同步的 app bundle、Host 聚合工程中的 JSX 模式，以及一个依赖构建产物的 e2e。审批只有一次性放行：seam 没有 `allow-always` 词汇，所以 `bypass` 模式是终端停止提示的唯一方式。Static 行不会重绘，因此 Ctrl+O 展开只作用于切换后渲染的行和实时区域。
