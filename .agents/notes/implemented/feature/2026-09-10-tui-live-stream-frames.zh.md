# Agent Note：终端 live region 改读 assistant-stream frame

Status: implemented

[English](2026-09-10-tui-live-stream-frames.md) | 中文

## 问题

终端 transcript 此前折叠 `assistant/chunk` 来在回答到达过程中逐步绘制它。Session 格式 v2 取消了这个顶层事件（[内嵌 assistant 流](../architecture/2026-09-01-v2-embedded-assistant-streams.zh.md)）：一次模型 attempt 现在提交一条携带其 compact 流的 `assistant/message` 或 `assistant/attempt`，而 loop 改为以进程内的 `agent/assistant-stream` frame 发布实时 token。折叠仍然按已删除事件的载荷编译，在 master 上终端要等整个回答定稿后才会显示任何内容。

折叠也没有 seq 可以标识一行从 live region 定下来的内容。chunk 曾是持久事件，因此定稿的片段借用产生它的 chunk 的 seq；frame 则完全不带 seq。

## 决策

`applyEvent` 保留持久折叠，`applyStreamFrame` 在它旁边折叠实时 frame，两者对不读取的输入都返回同一个 state 引用。runner 在 `session/event` 之外订阅 `agent/assistant-stream` 并丢弃其他 agent 的 frame，与会话订阅丢弃其他会话事件的做法一致。`start` 与 `end` frame 不改变屏幕内容：该 attempt 的持久结算已经涵盖了它们。

`assistant/message` 一如既往地为实时缓冲区定稿。`assistant/attempt` 现在会丢弃它，因此重试的 attempt 流入一个全新的缓冲区，而不是接在被放弃那次的文本后面。重试前已经进入 scrollback 的文本留在原处，与被中断的回答保留其可见前缀是同一个道理。

一行由 live region 定稿的内容取它上面那行的 seq，再加上 `part`——来自一个从不重置的、每 transcript 单调递增的计数器。这个组合在 transcript 的整个生命周期内保持唯一，包括两次 attempt 之间没有任何持久行时各自定稿的情形，React key 同时读取两者。

持久日志不携带增量，因此恢复出来的回答会折叠回完整的一行，那一遍把重放回答的各个片段重新拼接的处理被删除。

## 备选方案

**用数组下标作为定稿行的 key。** `completed` 只追加且从不重排，下标 key 可以工作，但会让行的身份变成隐式的，且一旦折叠出现插入就立刻失效。

**在 `start` frame 上重置实时缓冲区。** frame 会指明自己属于哪次 attempt，因此缓冲区可以在那里重置而不是在 `assistant/attempt` 上。持久结算才是「该 attempt 没有产出 surface message」这一事实；在它上面重置能让 live region 由同一批拥有 transcript 的事件驱动。

**展开结算内嵌的流，而不跟随 frame。** 内嵌的流能精确复现回答，但只有在 attempt 提交之后才可用，而这正是这个折叠要避免的延迟。

## 影响

终端现在有两路输入，其先后顺序有意义：一个在结算之后到达的 frame 会重新打开已经关闭的缓冲区。loop 在提交 end frame 之前先追加结算，因此持久事件总是胜出。若某个部署挂载了终端却没有 agent loop 的流发布，回答将只在定稿时渲染，与本 note 之前的行为完全一致。
