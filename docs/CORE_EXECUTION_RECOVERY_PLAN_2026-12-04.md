# C06 Worker执行中断与恢复

日期：2026-12-04，Asia/Tokyo。起点`bd114b9`。
合同：[ADR-0048](decisions/ADR-0048-worker-execution-crash-recovery.md)。

## 交付目标

把“重启不重复请求、未知结果不解锁”落到实际进程退出验证。
修复单Worker问答的运行中Call残留，以及保存问题和结束Run之间的中断窗口。
不改schema v1、模型权限、旧候选/回执、Task验收或依赖标准。

## 实施项

- [x] 先保留两个实际中断反例，记录Run/Call/问题读取差异。
- [x] 单Worker结果与成功Run同事务，Engine不重复完成。
- [x] 单Worker恢复原子结束running Call，usage未知与原ID锁保留。
- [x] 临时独立进程验证prepare/queue/claim/Call/结果/发布/完成，含双Worker部分成果。
- [x] 验证恢复自身中断、幂等、原候选/文件及跨入口unknown锁。
- [x] 定向和既有跨域回归。
- [x] 恢复规程与失败轮次分开记录。
- [x] 最后源码全量回归。
- [x] 主环境备份/副本演练后独立启用。
- [x] 提交前源码/文档/私有文件边界核对；提交push以本批Git回执为准。

## 边界

只用临时确定性Provider，记录真实Adapter入口次数，不调用外部或付费模型。
未尝试过的合法queued授权允许启动一次；prepared不自动执行。
Call已登记但实际未送达仍保守unknown，不能拿fixture journal替生产证明未发送。
已计量Call不代表报告/问题已发布；已接受报告不代表Task验收。
主数据保持，不清unknown、不新增正式任务/测试/模型请求。19包不减。

## 已执行验证

| 批次 | 结果 | 实际范围 |
| --- | --- | --- |
| 首夹具预检 | 2失败 | helper误用不存在的Store查询方法，修为已有Run查询；不是产品缺陷 |
| 原源码实际反例 | 2失败/1.82s | Adapter收请求后退出，重启Call仍running；问题发布后退出，重启读取409 |
| 窄修后单Worker相关 | 45通过/13.07s/1既有warning | 当时2个进程测试及单Worker parser/HTTP/Engine/实际Chat与Pi loopback |
| 第一进程矩阵 | 37通过/12失败/55.14s | own preview/plan preview可只读、并非执行；两Worker hook指向API实例未命中执行实例 |
| 第二进程矩阵 | 51通过/4失败/62.51s | C02自己的preview允许只读，需继续验证prepare拒绝；未新增产品失败 |
| 最终进程矩阵 | 55通过/63.91s/1既有warning | 以下全部边界，真实子进程退出、重建app和Engine、持久journal |
| 独立既有跨域回归 | 204通过/63.73s/1既有warning | C02/C03单/双Worker、未知分类、组问答、恢复intent与通用研究 |
| 最终后端全量 | 2319通过/583.13s/1既有warning | 包含最后55进程测试；固定Pi SDK必须存在，禁用自动pytest插件/配置；确定性fixture不调用外部模型 |

55项包含三模式×10边界、4项claim/单Worker成功事务、6项恢复事务提交前后退出、
7项回答Run来源保持、取消先入库、旧unknown残留Call整理、4项报告发布原子性和原2反例。
同一数据库再次重启，原行/事件/候选保持，Adapter journal不增；prepared不产生Run，
合法未领取queued授权仅实际执行一次。每次Call未知均检查原execute/discard、
单Worker/C02/双Worker新准备、普通研究新Run和计划发布七个入口拒绝，
允许的只读preview会继续检查真实prepare/publish而不是改其旧合同。
双Worker以serial固定先后次序，证明部分成果精确保留且剩余不重放；
本批不宣称新的并行执行中断矩阵。

测试有实际ASGI HTTP请求、SQLite事务、Engine和OS进程退出，
没有真实Provider网络送达证明、付费模型质量或硬件断电认证。
两原产品失败与各夹具轮次日志独立保留在私有operations，不混为最终通过。
本批不改前端，也不声称新production build或浏览器矩阵。

## 本机启用结果

只读预检主PID3433244健康空闲，仍为v1、一个ledger；
原1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event，
Worker问答/派发表、coding与Task验收表为空，原Workflow保持。
最终全量前冻结的5实现/测试源码摘要在结束后保持；本轮开始后未编辑这些实现/测试。
之后取得新一致备份、Store副本演练并比较原列原行，复核来源未变，优雅停止3433244，
确认4180与worker lock释放，以原command/cwd/environment启动3705196。
两次GET-only复验、6旧Run投影、原v1/ledger、quick_check/FK0均通过，所有原记录不变。
原Task仍unreviewed/can_accept=false，
`task_acceptance_reports_unaccepted`与`task_acceptance_operation_pending`保持。
未新增主模型/测试/候选/Run/Decision/迁移，5173原进程保持且HTTP200。

私有备份`.runtime/backups/before-execution-recovery-20261203T155210Z/`，
UTC目录名对应本地Asia/Tokyo12月4日；目录700、数据库/回执/log600，不入Git。
当前GET-only核对：

```bash
PYTHONPATH=. .venv/bin/python .runtime/operations/activate_execution_recovery_20261204.py \
  --verify .runtime/backups/before-execution-recovery-20261203T155210Z
```

该脚本带特定PID/进程身份；不得直接重跑其旧activation分支。
原数据/环境/行摘要留在私有备份，不导出到本交付文档。

## 后续范围

C06仍部分：其他Harness/Adapter的真实中断、Provider结果/费用对账、更多中断时序、
后续版本迁移和硬件/远端恢复认证仍待。当前没有解除unknown或恢复旧不完整问题的自动工具。
操作规程见[DATABASE_RECOVERY](DATABASE_RECOVERY.md)。
