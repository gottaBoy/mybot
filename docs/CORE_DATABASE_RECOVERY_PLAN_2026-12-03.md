# C06 数据库迁移与恢复准备

日期：2026-12-03，America/New_York。起点`7ed6434`。
合同：[ADR-0047](decisions/ADR-0047-atomic-versioned-database-migrations.md)。

## 本批结果目标

解决初始化中途失败可能留下部分表结构的问题。把现有库明确纳入v1，
为后续版本提供不可变编号/校验记录，并提供不启动执行引擎的检查和副本演练。
不扩展模型/测试/文件权限，不重放请求，不清除unknown。

## 实施项

- [x] 冻结现有schema/additive变更为v1，版本与ledger严格一致。
- [x] 单事务逐条执行DDL/列/ledger/version/默认Workflow，失败整体回滚。
- [x] 只读status与新私有目录rehearse，原列原行比对、integrity/FK独立结果。
- [x] 临时库实际进程中断、并发、旧库与损坏版本反例和跨域回归。
- [x] 最后源码全量后端回归。
- [x] 恢复规程/真实结果记录；主环境备份演练后单独启用。
- [x] 完成提交前源码/文档/私有文件边界核对；提交push以本批Git回执为准。

## 验收限制

这是C06首片，不是任意版本降级、所有执行中断点验证或自动恢复模型。
本批不改前端，不拿旧浏览器截图冒充新界面交付。主历史Task/Run/未知请求保持。
正式数据库与备份不进入公开证据；19包与119历史口径保持。

## 已执行验证

| 批次 | 实际结果 | 说明 |
| --- | --- | --- |
| 初始数据库专项 | 42通过 | 后续补DELETE/WAL矩阵、重复行与损坏ledger反例 |
| 数据库与恢复/Workflow/设备/计划跨域 | 322通过，1既有warning，69.16s | 包含54项数据库专项；早于后续夹具修正与3新增反例 |
| 原第一轮全量 | 2242通过/19失败，1既有warning，520.41s | 两个浏览器seed严格表清单不认识新ledger；失败轮保留，不算最终通过 |
| 修正后数据库/Project references/Task detail | 194通过，1既有warning，17.69s | seed须验证精确v1，再只豁免非业务ledger空表检查；业务非空拒绝不放宽 |
| 独立多进程准入 | 1通过，0.41s | 四独立进程同时打开同一新库，仅一个ledger和Workflow行 |
| 最终全量 | 2264通过，1既有warning，517.36s | 固定Pi SDK必需，禁用自动pytest插件/配置；含最后57数据库专项，不调用外部模型 |

数据库最后专项共57项，其中22项为DELETE/WAL下实际子进程退出/异常：
建表、触发器、加列、索引、ledger、user_version、Workflow、commit前后。
提交前必须回到完整旧状态，提交后必须为完整v1；再打开不重复迁移或种子行。
另有未来/负版本、ledger丢失/改名/改hash/改时间、缺列/表/索引/触发器拒绝，
真实CLI子进程、私有权限、来源保持及重复行计数检查。不是机器断电或全执行恢复认证。

## 主库检查与演练

新status只读确认主库为legacy0，quick_check通过、FK违例0；
PID3785175健康且空闲，原1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event。
新rehearse实际运行于私有`.runtime/backups/database-rehearsal-20261203-v1/`，
来源仍legacy0，副本v1，48原表原列原行保持、quick_check通过/FK0。
目录700/文件600，原候选/模型/测试/decision/Run不执行。
全量通过后，再次确认idle/身份/原记录和legacy0完整性，取得新一致备份并在Store副本演练，
优雅停止3785175、确认4180与worker lock释放，原command/cwd/environment启动3433244。
正式库v1/quick_check/FK0、6旧Run投影、两次GET-only原列原行核对通过。
只新增一个schema_migrations记录；原Workflow、空准备/验收表和上述业务数量不变。
Task仍unreviewed、can_accept=false，
`task_acceptance_reports_unaccepted`与`task_acceptance_operation_pending`保持。
没有主模型/测试/Run/Decision，5173原进程保持且HTTP200；无前端源码改变或新浏览器验收。

新私有备份`.runtime/backups/before-database-recovery-20261203T141524Z/`，
目录700、数据库/私有回执/log600，未入Git。当前GET-only复验：

```bash
PYTHONPATH=. .venv/bin/python .runtime/operations/activate_database_recovery_20261203.py \
  --verify .runtime/backups/before-database-recovery-20261203T141524Z
```

这是带本机进程身份的私有脚本；不能复用其旧PID activation分支。
最终回归期间记录的13实现/测试源码摘要在结束后仍一致；该轮启动后未编辑这些文件。
首失败轮与最终全量日志独立留在私有
operations，不覆盖或把修后定向当作完整全量。公开文档不包含私有正文、环境或行摘要。

## 仍待交付

C06整体仍部分：prepare/claim/Call发出/结果落盘的实际执行中断、后续编号迁移、
更广恢复规程与真实环境认证仍待单独切片。原请求未知不解锁、不重发、不自动降级/恢复库。
19包与历史119计数保持；本批不是更广模型/工具能力或用户视觉验收。

操作说明：[数据库恢复规程](DATABASE_RECOVERY.md)。
