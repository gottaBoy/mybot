# mybot AI Agent Work 分步骤实现计划

原路线日期：2026-11-11。2026-11-30当前范围见
[产品目标](PRODUCT_GOALS_CURRENT.md)与[待办审计](REMAINING_WORK_CURRENT.md)。
ADR-0040/C01统一执行合同已交付并本机启用；接下来C02真实worker派发、C03人工决定。
下文旧阶段/“下一步”保留历史依赖，不重做已交付的会话、版本、嵌套/AI建议和三种profile。
每一阶段完成后追加到 [PROGRESS_LOG.md](PROGRESS_LOG.md)，不把设计计划写成已实现能力。

2026-11-26目标增量：ADR-0030实现根Task的有界真实子任务与固定依赖，复用当前
Task/Run/Agent/Artifact路径；前置最近成功Run的报告经人工接受才可开始后续工作。
计划/任务创建不执行模型，依赖凭据不隐式进入模型正文。计划修订、自动拆解/调度与
更多测试runtime保持独立后续，不能把任务关系图等同任意Workflow执行。

2026-11-26后续增量：ADR-0029补同基线代码检查点接续。新coding Run显式选择上轮
代码、确认要求与资源后重新实际测试，保留累计/增量Diff。原文件变化拒绝自动沿用；
不解析执行任意patch、不写原项目。下一核心为更多runtime与任务分解/依赖。

2026-11-26核心增量：ADR-0028在现有下一轮向导中显式选择前轮报告/Diff/测试结果，
按内容身份预览并冻结到下一研究Run，来源在Run可追溯；不自动发送历史或应用旧补丁。
更多runtime/测试profile、任务分解/依赖和coding旧patch接续仍是下一核心范围。

2026-11-25核心优先调整：用户接受隔离修改、明确测试与Diff交付，ADR-0027首版已本机启用。
显式文件/不变测试、结构化修改、真实Python unittest/有限失败修正、实际Diff/退出码/argv/
测试证据与人审形成闭环；不是任意Shell、原项目写入或部署。
后续优先更多runtime/测试profile、任务分解与显式成果引用，不再默认续设备/连接器。
下方旧阶段状态保留历史，不把本批首版当全部研发执行完成。

2026-11-20产品优先级调整：见[当前产品目标与交付任务](PRODUCT_GOALS_CURRENT.md)。
收尾当前Inbox后，先交付可见的目标/任务/Agent/成果工作区，再持续会话与固定Workflow版本。
下文阶段保留架构依赖和能力边界，不把近期分页改造作为产品目标本身。

2026-11-21交付：目标与任务工作区初版T0–T6完成所列本地范围（ADR-0021），
主4180已更新并通过真实5173桌面/手机只读检查。下一批进入Phase4持续会话与下一轮Run，
再Phase5固定Workflow定义/版本；保留真实Provider/真机与新权限门槛。

2026-11-21后续交付：ADR-0022完成Phase4的持久补充消息/选择单条/显式下一轮Run初版，
已本机启用；不是Phase4全部长期Agent或自动会话记忆完成。接下来按
PRODUCT_GOALS_CURRENT的W1–W5进入Phase5固定Workflow定义/版本，不自动扩大执行权限。

2026-11-23交付：ADR-0023完成W1–W5固定Workflow初版，并受控恢复本机4180/5173。
草稿/发布版本/Run快照分离，普通和消息Run可选历史版本，人工审查独立。
下一产品主线为PRODUCT_GOALS_CURRENT的D1–D5设备接续，再连接器；
任意DAG、长期Agent、真实账号和工具执行仍保留各自门槛。

2026-11-23后续交付：ADR-0024完成单Task浏览器配对/到期/撤销及有界读取/补充消息接续。
只授权task_read/message_save，不继承owner执行权。接下来D3b委托执行、D4b工作位置/
未决请求、D5b HTTPS/真实设备仍分别待办；没有配置远程入口或自动调用模型。

历史原编号以[WORK_ITEMS.md](WORK_ITEMS.md)为准：119项、完成9项、未完全完成110项，
对应2026-11-11基线。20包目录中C01已交付，当前剩19包，不能混作历史完成率。
阶段下列的是交付范围，不重复累加为额外工作项。

## 0. 总目标

构建一个面向研发团队的 **AI Agent Work 可视化工作台**：

```text
用户目标
  -> 可版本化 Workflow
  -> Superagent / Subagent 分工
  -> 可替换 Harness / Model
  -> 工具/连接器/设备执行
  -> 事件、调用、预算、审批、成果
  -> 人工审查与多端接续
```

核心原则：

- mybot 是项目授权、Run、预算、审计、成果和人工决定的事实源。
- 一个 Run 只有一个主执行权威。
- 外部 Harness/Backend/Channel/Device 都通过 Port/Adapter 接入。
- 只显示可核查的运行事实，不采集隐藏思维链，不用动画补造事实。
- 中英文、设备、多 Harness 和连接器都不能绕过权限 ceiling。

## 1. 当前状态

### 已完成

- FastAPI + SQLite + 单 Worker 的只读研发闭环。
- Project/Task/Run/Agent/Call/Artifact/Event 持久化。
- 本地 `LocalSuperagentHarness`：
  - Planning
  - Bounded Research
  - Synthesis
- Agent Work 阶段图、Run/Agent/Call/Artifact 可视化。
- Codex CLI Adapter：
  - 显式启用 `codex_cli` 配置。
  - `codex exec --json --ephemeral --sandbox read-only`。
  - 不读取/复制 Codex credential store。
  - 取消/超时子进程回收。
- P0 隐式上下文隔离：
  - 临时空 cwd，不进入用户仓库。
  - 忽略用户 config/rules。
  - 禁止项目文档自动加载、web search 和 shell 环境继承。
- 本地 Harness binary discovery。
- 工作区默认模型持久化设置。
- DDD/模块化单体决策 ADR-0005。
- 中英文 code/key 方案已确定，完整 i18n 尚未实现。

### 已验证

- 当前回归数量以 [实现状态](IMPLEMENTATION_STATUS.md) 的最新记录为准，不混用各轮历史数量。
- 浏览器覆盖 5 视口，新增后端保存/显式检查/撤销交互；使用 MockTransport/FakeProvider。
- 真实 Codex 已有一次关联重试完整完成；仍有历史超时和未知用量，新增隔离参数尚未做真实回归。
- OpenMausBot 已完成固定 npm 包 + 合成 ACP 的 35/38 项隔离研究，但没有接入 mybot。

## 2. 分阶段路线

### Phase 1：本地 Agent Work 基线

状态：已完成。

交付：

- LocalSuperagentHarness。
- Planning/Research/Synthesis 阶段图。
- Agent 分工、调用统计、成果和事实边界。
- 本地 Run 取消/暂停/恢复语义。

验收：

- FakeProvider 闭环。
- 刷新后 Run/Agent/Artifact 仍一致。
- 移动尺寸不溢出。
- 没有外部请求和隐藏样例数据。

### Phase 2：Harness 与模型选择

状态：部分完成。

交付：

- `HarnessPort`：

```text
capabilities()
start(run)
stream_events()
pause()
cancel()
resume()
close()
```

- `ModelPort`：

```text
describe()
complete()
usage()
cancel()
```

- Chat Completions、Codex CLI、未来 Pi/DSH 统一为适配器。
- 本地 CLI 只显示发现/未验证；用户显式启用才可运行。
- 默认模型保存到 Workspace Settings。

验收：

- Adapter 不读取其他项目凭证。
- Run 创建时固定 Harness/Model binding。
- 重复发送不产生第二个调用。
- 取消/超时回收子进程。
- 缺少计量显示未知。

停止条件：

- CLI 无法稳定返回、无法取消或权限无法限制，停在 Mock/只读，不接真实 Run。

当前 Codex 优化：

- 进程组级取消/超时回收。
- Codex 研究任务单通道。
- 失败 Run 最多两次失败/中断重试，之后必须新建 Run 或切换 Adapter。
- `WORKBENCH_CODEX_TIMEOUT_SECONDS` 显式控制 10–300 秒超时。

### Phase 3：OpenMausBot 会话后端

状态：协议观察、离线适配和 B01–B03 配置/检查/撤销闭环已完成；真实会话接入未完成。

已完成：

- `BackendConnection` / `ConversationRef` / `MessageRef` / `ConversationBackendPort` 合同。
- SQLite backend binding/ref 表。
- 只读空适配器和只读查询 API。
- 隔离 MockTransport 只读 Adapter：分页、游标、重复 ID 去重、403/404/5xx/schema/revoked 映射。
- 基于已有发布包观察的原生 `/api/health`、`/api/bots`、bounded messages 只读映射；不是 fork 源码构建验收。
- 本机回环 IP 连接配置：保存/查询不联网，不接受凭证或自定义路径。
- 显式 `POST /api/backends/{id}/check`，只发一次健康 GET；`GET .../health` 只查持久结果。
- 连接撤销与在途检查竞争保护；UI 区分未检查、可达/认证未验证、已撤销。

待交付：

- Web 只读 Bot/会话/消息工作区及来源。
- 固定 fork 原生认证、读取 scope、历史任务及消息真实分页语义。
- 明确 hasMore、游标、跨页去重和同步缺口，不能把截断当读完。
- 健康可达和认证/会话读取分别验收；完整撤权、断线、schema 变化测试。
- 专用环境中的只读接入验收；不直接沿用本机账号。

mybot 权威：

- 项目权限。
- 资料快照。
- Run/预算/审计。
- 人工接受。

OpenMausBot 权威：

- Bot/Profile。
- 原始 Thread/Message。
- 原生执行事件。

验收：

- 只读查询不发模型请求。
- 断线、403、撤销、schema 变化有独立状态。
- 分页消息不重复。
- 外部 transcript 不被 mybot 竞争写入。

停止条件：

- 原生接口不能限制读取范围，或启动产生无法计量的隐式请求。

### Phase 4：持续会话与受控发送

状态：未完成。

交付：

- 会话消息输入。
- 追问形成下一轮 Run。
- 原 Run 快照不可变。
- `CommandId`/`send_id` 幂等。
- 发送前显示：
  - 文件/资料范围
  - Agent/Harness/Model
  - 工具权限
  - 调用上限
  - 可能外发的数据
- `outcome_unknown` 对账，不盲目重发。

验收：

- 重复点击只产生一条命令。
- 失败后不会自动切换模型或重放。
- 追问能定位到同一会话和新 Run。
- 所有内部请求进入预算。

### Phase 5：可视化 Workflow 与多 Agent

状态：未完成。

交付：

- `WorkDefinition` / `WorkDefinitionVersion`。
- 现有固定流程先作为只读版本图：

```text
Planning -> Research x 1..2 -> Synthesis -> Review
```

- 每个 Step 显示：
  - Agent
  - Model/Harness
  - Tool scope
  - 输入/输出
  - 状态
  - 调用数
  - 成果
  - 等待/失败原因
- 暂不做任意 DAG 拖拽编辑器。

参考：

- Melaya：Pipeline/Step/Tool Scope/HITL/Replay。
- AIFlowy：Workflow 定义、版本、测试和运行分离。
- swarm-cursors：依赖/回放表达，不复制动画。

验收：

- 工作定义版本变化不改写旧 Run。
- 运行图只来自真实 Event/Agent/Call。
- `settled` 不显示成“成功”。

### Phase 6：中英文与可视化统计

状态：未完成。

交付：

```text
web/i18n/zh-CN.json
web/i18n/en-US.json
```

- 稳定 code → locale message。
- 多 Agent 调用统计：
  - 按 Agent
  - 按模型
  - 按 Harness
  - 输入/输出 Token
  - 缺失用量
  - 成功/失败/取消
  - 延迟
  - 费用未知
- 统计从持久 Call/Event 聚合，不从动画或文本推断。

验收：

- 切换语言不改变事实 ID/状态/审计。
- 缺失 Token 不显示 0。
- 统计可回到具体 Call。

### Phase 7：Cindy 风格多端接续

状态：后置。

交付顺序：

1. 浏览器/Pad/手机查看同一 Run。
2. 设备会话和撤销。
3. 增量事件游标/SSE。
4. 手机补充要求，形成下一轮草稿。
5. 双端冲突和去重。
6. Cindy-like DeviceSession/Command。
7. 可选 Headscale 私网。

不承诺：

- 活进程跨机器迁移。
- 跨 OS/Harness 原样迁移内部状态。
- 手机上离线继续执行。
- 设备入网自动拥有项目/工具权限。

验收：

- 电脑开始、手机查看/补充、电脑恢复同一会话。
- 断线补齐不重复。
- 撤销设备后无法刷新/发命令。

### Phase 8：IM、文档、邮箱连接器

默认第一组合：飞书 + 语雀只读。

顺序：

1. Channel 入站身份归一化。
2. Inbox 去重。
3. 项目/会话绑定。
4. 查询与脱敏通知。
5. 任务草稿。
6. Web 确认后执行。
7. 语雀只读 Resource。
8. 邮箱只读/回复草稿。
9. 写文档/发邮件单独审批。

不一次性接入微信、钉钉、邮箱、语雀和所有 App。

### Phase 9：研发执行与代码 Agent

状态：独立授权阶段。

交付：

- 隔离 workspace/worktree。
- 宿主 capability ceiling。
- 代码修改审批。
- Shell/浏览器/测试命令独立权限。
- Diff、退出码、测试结果、Artifact、人工接受。

一个 Run 只选择一个：

- Codex CLI Adapter
- OpenMausBot Adapter
- Pi Adapter
- OpenAI Agents SDK Adapter

不将多个主循环叠加在同一 Run。

### Phase 10：Rust Node、原生壳与团队化

后置目标：

- Linux Rust Node。
- Windows Node。
- Tauri/桌面托盘/系统通知。
- Headscale/HTTPS/设备身份。
- Membership/Project ACL/SSO。
- Outbox/Inbox 与多实例 Worker。
- 性能、背压、事件分页和真机验收。

在 Phase 7 以前不建设完整私网控制面；在真实性能瓶颈出现前不重写 FastAPI/SQLite。

## 3. 当前下一项

执行包 B01–B03 已完成。下一项只做 Phase 3 的 B04/B05：

1. B04：既有 Web 会话工作区、显式读取与可核查的消息/来源；不得静默联网或回落 fixture。
2. B05 离线 scope/消息/SSE 核对已完成；下一步为最小读取权限宿主合同，不导入宽权限既有账号。
3. 原生协议和权限门槛未通过时只做隔离 fixture；真实账号测试另行授权。
4. 完成包后更新 WORK_ITEMS/PROGRESS_LOG/CONTINUE，部分不等于完成。

不同时做：

- Cindy 设备控制。
- Headscale 部署。
- 飞书/微信连接器。
- Shell/代码写入。
- 通用拖拽 Workflow 编辑器。

## 4. 每项完成后记录

```text
工作项：
领域/模块：
实现：
验证命令：
结果：
未完成/unknown：
下一步：
```

记录位置：[PROGRESS_LOG.md](PROGRESS_LOG.md)。
