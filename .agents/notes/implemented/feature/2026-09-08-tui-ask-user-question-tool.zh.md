# Agent Note: The terminal composes the ask_user_question tool

Status: implemented

[English](2026-09-08-tui-ask-user-question-tool.md) | 中文

## Problem

终端一直在应答没人向它提出的问题。[`src/runner/interaction.ts`](../../../../packages/bundle/tui/src/runner/interaction.ts) 为 runner 自己的 agent 注册了一个 `user-questions/request` 监听器，`QuestionDialog` 也已经能把一批问题逐条渲染出来，带光标选择、多选切换、自定义文本和跳过。但真正到达这个监听器的只有 `exit_plan_mode`：`dsh-base` 挂载了 `user-questions` Service Definition 和 `plan-mode`，却没有任何 bundle 挂载 `dsh-tool-ask-user`，于是终端里的 agent 无法提出一个普通问题。

这个缺口是模型可见的。base 自己的 plan-mode 提示词要求模型"仅在用户自己该做的选择、或检查无法消除的实质性歧义时使用 ask_user_question"——点名了一个终端工具目录里并不存在的工具。没有它，模型面对用户自己该做的选择时要么猜，要么把问题写成散文，而 loop 不会为散文等待：这一轮就此结束，答案以下一条 prompt 的形式到来，工具调用早已被放弃。

Web 界面有这个工具，是因为每个会话都挂载一个列出了它的 agent preset。终端在进程级组合唯一一个 agent，没有 preset 层，所以它需要自己持有这一行。

## Decision

[`packages/bundle/tui/cordis.patch.yml`](../../../../packages/bundle/tui/cordis.patch.yml) 在终端其余组合行旁边插入 `tool-ask-user`，`@deepseek-ai/dsh-tool-ask-user` 成为 `@deepseek-ai/dsh-tui` 的运行时 `dependency`——这正是 `dsh-code-runtime-worker-thread` 已经在用的声明方式，它是这份 patch 挂载但 `src` 并不 import 的另一行。

这一行落在终端 bundle 而不是 `dsh-base`，因为终端是唯一应答该 seam 的 base 系界面。`headless`、`acp-app`、`sdk-app` 和 `sdk-minimal` 都没有注册 `user-questions/request` 监听器，放进 base 就等于给它们各发一个每次调用都以 `NO_PROVIDER` 收场的工具——模型还要花掉一次请求才发现自己用不了它。

没有代码改动。工具是 `ctx.userQuestions` 已有的 Consumer，应答者和对话框都是已经发布的那一份，`SessionEventMap` 未被触碰：调用与答案就是普通的 `tool/call` 与 `tool/result` 一对，因此 transcript、replay 路径和 `--resume` 无需新事件即可承载它们。

## Testing

[`tests/pty.e2e.ts`](../../../../packages/bundle/tui/tests/pty.e2e.ts) 在伪终端里跑真实的 `dsh --profile tui` 树，接 mock LLM，脚本让第一次请求返回一个 `ask_user_question` 工具调用。该用例断言对话框画出了问题和选项描述、在高亮选项上回车会在工具卡片上产生 `{"answers":[{"id":"pkg","selected":["pnpm"]}]}`，以及 loop 的下一次请求返回一条普通的助手行。这个场景通过 `$DSH_HOME/cordis.patch.yml` 用户层停用了 `session-title-llm`，否则标题请求会和这一轮争抢脚本里的工具调用；`withTuiSmoke` 为此新增了 mock 脚本与用户层两个参数。

`tests/patch.spec.ts` 钉住 patch 里的这一行，删掉它会立刻失败，不必等 pty 用例跑完。

## Alternatives considered

**把这一行挂进 `dsh-base`。** base 的注释写着它"为 TUI 保留这些行"，其余每一个 agent 平面的工具行也都在那里。否决，因为 `plan-mode` 已经是这份代价的先例、而不是这种做法的先例：它是唯一一个会向该 seam 提问的 base 行，而在 headless 里它的 `exit_plan_mode` 正是这一行将在另外三个界面上变成的那种死工具。

**挂进 `dsh-base`，再按界面各自停用，就像 `web-app` 停用整个 agent 平面那样。** 否决，因为为了在一个界面启用而在三个 overlay 里停用，把这套做法赖以成立的比例倒了过来；而且后来新增的界面会默认继承那个坏掉的工具，而不是主动选用能用的那个。

**像 Web 界面那样通过 agent preset 拿到这个工具。** 否决，因为终端没有按会话组合这回事：[tui bundle](2026-09-03-tui-bundle.zh.md) 驱动的是一个在进程级组合好的进程内 agent，为够到一行而加一整个 preset 层，比这一行本身改动更大。

## Consequences

终端里的 agent 现在可以停下来发问，答案在同一次工具调用内返回，而不是变成新的一轮。对话框早已实现的批量、选项、多选和自定义文本词汇变得可达，plan-mode 提示词里的 `ask_user_question` 也不再指向一个不存在的工具。

代价是终端工具目录里多了一个工具，每次请求都要带上它。这个工具也是终端里模型第一次能够阻塞等待人类的方式，因此一个本可以自己去查却选择发问的模型，花掉的是用户的注意力而不是一次读取；base 的 plan-mode 提示词只为 plan 模式陈述了这条规矩，其余模式无人陈述。
