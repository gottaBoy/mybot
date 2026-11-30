# Orca 能力研究与 mybot 采用建议

日期：2026-11-29，Asia/Singapore。
结论：优先学习 Orca 的 Agent 执行管理、持久派发、消息交互、原请求核对和运行端能力协商。
mybot 继续拥有研发目标、资源确认、预算、成果与人工验收的业务事实。
本文件是研究与建议，不是功能接入或产品验收。

## 研究身份与证据

```text
https://github.com/stablyai/orca
commit: 67e7d0eba6427da4253c5d2339326317786c2b56
```

通过GitHub API固定上述提交并读取部分官方文档、共享TypeScript合同和目录树。
本机CLI自报版本为1.4.281、runtime ready；这不是安装包与Git提交逐字节一致的证明。
根LICENSE为MIT、copyright Lovecast Inc.2026；复制代码需保留通知，依赖/资产需单独检查。
本批未复制上游源码、UI或资产到产品。

实际阅读内容：

| 路径 | 本批证据 |
| --- | --- |
| `README.md`、`LICENSE` | 项目定位、能力目录、许可文本 |
| `docs/site/content/docs/cli/orchestration.mdx` | Run/Task/worker/Dispatch、mailbox、依赖、ask/reply、恢复 |
| `src/shared/orchestration/orchestration-mutation-request.ts` | mutation request/result/status精确类型与operation分类 |
| `src/shared/orchestration/orchestration-runtime-capabilities.ts` | federation、stop、自动释放、replay-only与协议版本能力 |
| `src/shared/orchestration-session-workers.ts` | 会话/派发绑定、Dispatch状态、activity和进程liveness分别表达 |
| `src/shared/agent-session/capabilities/agent-session-capabilities.ts` | rewind/fork/compact、steering与审批执行归属 |
| `docs/site/content/docs/agents/native-chat.mdx` | 结构化/终端会话来源、恢复/分叉、输入保留 |
| `docs/site/content/docs/model/agents-sessions.mdx` | 工作树与Agent会话模型；旧CLI描述与native-chat口径有差异 |
| `docs/site/content/docs/remote-servers.mdx` | 服务端持有执行状态、客户端重连、凭证归属与远端限制 |
| `docs/site/content/docs/mobile.mdx` | 手机监控/交互、配对/撤销以及受信任主机边界 |
| `docs/site/content/docs/agents/hooks-memory.mdx` | hook状态、端点重载、仓库配置与memory文件来源 |

目录观察还包括`src/main/{pi,native-chat,orcad,automations,git,browser}`、
`src/shared/orchestration`、`mobile`、`cloud`、`native`。
完整src递归树下载中断，未作为完整索引使用；目录存在不等于内部行为已审计。
未运行上游测试、部署远端runtime或认证手机/网络/安全效果。

## 能力与可借鉴点

| 能力 | Orca的已读设计/合同 | mybot可采用的内容 |
| --- | --- | --- |
| 多Agent执行 | coordinator分派worker；Task与Dispatch分开，依赖与结果可查询 | Run下增加独立worker attempt，保存父子、输入/输出和退出事实 |
| 工作树 | worktree与会话分别记录，可在独立工作区并行 | 从隔离副本扩展受控worktree，绑定base commit、路径许可和Diff |
| 原请求核对 | mutation含requestId、state、method、receipt和状态解释，区分completed/pending/absent | 接收、启动、进程存在、模型完成分别保存，超时读原回执 |
| Agent交互 | mailbox承载提问、回复、结果和升级；ask等待后续唤醒 | 持久question/answer身份、等待原因和授权来源 |
| 统一Agent接口 | 会话合同声明rewind/fork/compact、steering和审批执行归属 | 定义Harness/ModelPort，显式能力协商，拒绝不支持动作 |
| 会话持续 | structured与terminal-backed会话有不同来源/恢复方式 | 事件化会话、单写者/lease、显式引用上下文 |
| 远程/手机 | 执行和状态归运行主机，多个客户端访问同一事实 | 阅读位置与执行所有权分开，按游标补事件，重连不重新执行 |
| 审批与生命周期 | 合同声明权限执行归provider；stop与release分开 | 审批绑定action/candidate，释放界面资源不冒充进程/费用结算 |
| 浏览器/自动化/连接器 | 官方能力目录含浏览器、定时/事件触发、任务系统等 | 后期逐工具接入，分别限制网络、账号、写操作与幂等范围 |

推论：Orca的价值集中在多Agent运行后的组织、等待决定、恢复和结果证明。
这些机制能用于mybot，不要求复制桌面工作区、终端界面或账号管理方式。

## 必须保留的边界

1. worker完成与研发验收分开。mybot仍需实际测试、报告来源与人工接受才满足前置门禁。
2. worktree不替代权限隔离。分支/目录解决协作冲突，文件/进程/网络访问仍需许可合同。
3. 能力广告不是认证。支持cancel/resume不证明请求已终止、执行迁移或费用结清。
4. 接收、交给终端、轮次启动、完成和unknown分别记录；未知不能通过新ID/换Agent绕过。
5. Orca手机文档描述的是较广的主机控制权限，明确不是企业只读/逐仓库沙箱；
   mybot保留单Task阅读和独立一次执行委托。
6. Orca支持仓库hooks/memory；mybot仍只传显式资料，不自动加载AGENTS、环境或历史。
7. 文档时点有差异，CLI概述不覆盖native-chat；当前主干不等于本机发布包或旧版能力。

## 建议落地顺序

2026-11-30（Asia/Singapore）采用结果：C01按
[ADR-0040](decisions/ADR-0040-execution-ports-and-capabilities.md)完成现有执行模式的
真实Port与有限能力准入，已本机启用；不是新增Orca Adapter或独立worker。
后续从C02派发账本继续。20包目录当前剩19包，见当前审计。

2026-11-29（America/Los_Angeles）复核：ADR-0039已交付并本机启用；
原P0现列为已完成基础，不再重复排期。[当前待办审计](REMAINING_WORK_CURRENT.md)
把后续建议对应到C01–C03等交付包，保留“研究建议”与“实际实现”的区别。
本次另通过GitHub API复读上表mutation-request与session-workers两份共享合同。

| 优先级 | 切片 | 可见验收 |
| --- | --- | --- |
| 已交付基础 | ADR-0039 Pi工具Run | 每POST独立Call；工具事件；unknown核对；人工审查报告 |
| 已交付C01 | 现有Harness/ModelPort合同 | 真实执行走Port，控制和tool权限按实际支持准入；更多适配器另列 |
| P1 | worker attempt与派发账本 | Run下可查看并行worker、输入快照、状态/错误、成果和回执 |
| P1 | Agent提问/人工决定 | 跨刷新保留，回答绑定原question与候选，一次生效 |
| P2 | 会话与执行主机所有权 | 断线不丢事实，游标补事件，同一会话无双写者 |
| P2 | 受控worktree实现 | 明确base/范围，独立验证与Diff；合并/原项目写入单独确认 |
| P3 | 远端runtime和更多工具 | 独立主机scope、撤销/协议版本，浏览器/连接器逐项验收 |

这是建议顺序，尚未授权自动执行P1–P3新业务权限。
不使用模板数量、Agent数量或会话数量代替实际研发交付验收。

## 可选集成方式

可评估将Orca作为受限执行后端：mybot持有Task/预算/候选/审批/成果，适配器将已确认
派发交给Orca，保存原request/dispatch/runtime身份并获取事件和产物。需先验证权限执行
归属、结果签收、cancel/unknown、版本协商与主机scope，一次成功CLI不等于完整接入。

当前开发过程使用Orca派发三个worker、处理提问与结果，并取得一次独立审查回报。
这只证明有限本机开发编排路径有效，不是mybot运行时接入Orca的产品证据。
