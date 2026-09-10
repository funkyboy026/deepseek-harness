# Agent Note：在终端内部更换终端使用的模型

Status: implemented

[English](2026-09-10-tui-model-command.md) | 中文

## 问题

终端只在启动时解析一次模型——来自 `--model` 或 `agent-default-model` 设置段——此后整个运行期间都不再改变。换模型意味着退出对话、手工编辑 `$DSH_HOME/settings.yaml`，然后重新开始；而那个文件里写的是一个模型 id，完全看不出已注册的 provider 究竟接受哪些 id。

## 决策

`/model` 注册在 `/resume` 旁边并与它同构：裸 `/model` 打开选择器，`/model <route>` 直接指定。不带 `/` 的路由在当前 provider 内解析，因此最常见的情形只需写模型 id。由于随发行版交付的 provider 提供的每条路由都暴露多个推理档位，选定模型后会打开第二步来选它；对于提供不足两个档位的模型则跳过该步。带尾随档位输入的路由不经选择器一次设定两者。

任何改动发生前，选定项都会先对活的目录校验——provider 查 `listProviders()`，模型查 `listModels()`，档位查 `resolveModelInfo().reasoning`——被拒绝时会列出目录中实际可用的项。未指定档位时，若所选模型仍提供当前档位则沿用它，因为换模型并不等于要求改变推理深度。

应用一次选定会写三处：活的 Agent 的 `ModelSelectionRef`，使下一次请求走新路由；store，使状态行不再显示已经离开的模型；以及 `agentDefaultModel.saveSelection()`，使之后的运行以它开启。runner 用一个以 Agent 为键的 `WeakMap` 记录每个 Agent 的 selection ref，因为 `/resume` 会组合出另一个 Agent，而命令必须够到当前挂着的那个。

### 不记录 `model/selection` 事件

`model/selection` 由 `session-controller` 声明，并被折叠进一个供 Web 读取的 projection。那个包是 Web BFF，本 bundle 有意不携带它，因此终端不记录该事件。没有它，这次切换依然可重建：loop 自己的 `request/context` 会在路由变化时记录 provider 与 model，而 `installModelSelection` 展示给模型的模型变更提示会作为普通的 `user/message` 落盘。

## 备选方案

**只改运行中的会话。** 促成本次改动的抱怨正是手工编辑设置文件，而只改会话并不能消除它。

**默认只改会话，加一个 `--save` 标志。** 它能让一次性试用不动到部署默认值，代价是多一个要记的标志。默认值是全局的，因此如果发现切换过于黏手，这就是显而易见的改法。

**把 `model/selection` 声明挪进 `dsh-agent`，让两个界面都记录它。** 从「这是 Agent 层面的事实」看，那里可以说才是它该待的地方，但为了一份核心日志已经保有的记录去改动一个共享声明和两个包并不值得。

## 影响

`agent-default-model` 是一个全局设置段而非 per-profile 的，因此在终端里 `/model` 切换一次，`dsh web` 和 `dsh --profile headless` 下次也会以它开启。README 已写明这一点。选择器列出的是已注册适配器所报告的内容，因此某个目录需要网络调用的 provider 会让 `/model` 等待它；随发行版交付的 DeepSeek 适配器从静态目录直接作答。
