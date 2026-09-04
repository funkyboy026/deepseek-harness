---
description: "dsh 的交互式终端模式：基于 Ink 的 REPL，在进程内 agent 之上提供流式回答、工具卡片、权限提示与斜杠命令。"
kind: "package-bundle"
---

# `@deepseek-ai/dsh-tui`

[English](README.md) | 中文

dsh 终端 bundle。[`cordis.patch.yml`](cordis.patch.yml) 直接骑在 [`dsh-base`](../base/README.md) 之上：提供编码 persona、关闭 HMR、把 Code Mode 的 worker 作为核心执行能力挂载，并插入本包的 `tui-startup` 插件（[`src/startup.ts`](src/startup.ts)，把 `--resume`、`--model` 和可选的初始 prompt 解析为 `tuiStartup` 服务）与 `tui-runner` 插件（配置 `{resume, model, prompt, spinnerIntervalMs, reasoningPreviewLines}`，从该服务解析）。它不挂载 Host、HTTP 服务器、Web 运行时或浏览器插件。

Loader 就绪后，runner 通过 `ctx.agents` 创建一个新的持久化 Agent（或用 `--resume <id>` 恢复），订阅其 `session/event` 事件流，把每个事件折叠进不可变的 transcript（[`src/model/transcript.ts`](src/model/transcript.ts)），并用 Ink 渲染：已完成的条目经 `<Static>` 落入终端滚动历史，而流式的助手文本、待完成的工具卡片、spinner、对话框、输入框和状态行实时重绘。工具卡片来自各工具自己的 `presentCall`/`presentResult`（`ctx.tools.get(name, agent)`），因此终端显示的 generic/terminal/diff/search/read/web 视图与 Web UI 一致。

runner 是本部署中该 agent 的终端 `approval/request` 与 `user-questions/request` 应答者：权限提示（`y`/Enter 允许一次，`n`/Esc 拒绝）与提问对话框（↑/↓ 选择，Space 切换多选，`o` 输入自定义答案；`plan-review` 意图会先渲染计划）。斜杠命令交给 `ctx.commands.execute`；未知命令在本地拒绝，永不送达模型。Esc 或 Ctrl+C 取消运行中的轮次；空闲时连按两次 Ctrl+C 或 Ctrl+D 通过启动器的 `ctx.appExit`（[`dsh-cmdline`](../../boot/cmdline/README.md)）以 0 退出；启动失败向 stderr 打印一行 `dsh: …` 并以 1 退出。Ctrl+O 展开推理内容和过长的工具输出。Shift+Tab 在权限模式 `ask`（每次审批都弹框）与 `bypass`（不弹框、全部放行，状态行显示 `⏵⏵ bypass permissions on`）之间循环；配置字段 `permissionMode` 决定起始模式。

## Model Experience

无；runner 把 prompt 作为普通用户消息提交，提示词与工具属于 base 与 tui bundle 的各行。

#### KV Cache effect

无；runner 不向请求前缀添加任何内容。

## Known Limitations and Deferred Work

- **每进程一个 agent** —— 没有会话选择器或多 agent 标签页；`--resume` 需要精确的会话 id。
- **仅文本输入** —— 不支持图片附件、鼠标，也没有 Ink 默认之外的粘贴处理。
- **`ctx.appExit` 由启动器持有** —— 在 `dsh` 启动器之外启动 tui profile 会在激活时立即失败。
- **拒绝非 TTY 的 stdout** —— 管道用法请使用 `dsh --profile headless`。
