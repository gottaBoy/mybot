# 数据库检查与迁移恢复

适用：[ADR-0047](decisions/ADR-0047-atomic-versioned-database-migrations.md)。
这组命令不启动Engine、不调用模型、不重放请求，也不修改来源数据库的业务记录。
SQLite以只读URI打开来源；WAL读取可能使用SQLite自己的共享内存辅助文件，
因此不承诺整个目录的文件字节或mtime完全不变。

## 更新前检查

在仓库根目录，使用现有虚拟环境：

```bash
PYTHONPATH=. .venv/bin/python -m workbench.database status \
  --database .runtime/workbench.sqlite3
```

输出仅包含版本、迁移身份和完整性摘要，不包含项目正文或请求内容。
`state=legacy`表示尚无迁移编号的已识别旧工作台；`current`表示v1和ledger一致；
空SQLite库为`empty`。文件不存在时退出2，绝不创建空库。

`quick_check_ok`与`foreign_key_violations`独立报告。结构可识别不等于记录没有错误；
任何完整性失败都退出2。版本/ledger/结构错误直接以稳定error code拒绝。

## 在私有副本演练

输出必须是一个尚不存在的目录，其父目录需已存在：

```bash
PYTHONPATH=. .venv/bin/python -m workbench.database rehearse \
  --database .runtime/workbench.sqlite3 \
  --output .runtime/backups/my-new-migration-rehearsal
```

工具通过SQLite backup API取得一致快照，保留`baseline.sqlite3`，
迁移`migrated/workbench.sqlite3`并写入`report.json`。原表原列逐行比较，
包含重复行数量和SQLite序列状态；新字段/表不算旧记录改写。
结果`ok=true`才退出0。来源为当前v1时，演练也必须原行保持且不新增ledger记录。

来源连接只读，副本不运行Store.recover。历史中断/未知调用、准备候选及原请求ID
保留原样，不因为检查或演练而变成可重试或已成功。
如旧库已有空Workflow表而默认初始化补入一行，原行比较会失败，
必须调查，不能把这一变化从比较中静默排除。

目录700、数据库及报告600。整个输出含私有工作台数据，不能提交Git或公开上传。
失败时保留baseline和已生成的诊断副本；不覆盖既有输出，也不替换来源。
来源活跃写入时backup仍为一致快照，但不是更新时点的租约。

## 正式启用

检查/演练成功之后仍需单独进行本机启用：

1. 确认没有新执行或待处理的启动操作，记录当前进程身份和原列原行摘要。
2. 取得新的私有一致备份，在副本演练并核对原记录；启用前再次确认来源未变化。
3. 优雅停止原进程，确认端口及worker lock释放，以原command/cwd/environment启动。
4. 只读检查v1、完整性、原列原行及API；保持旧Task/Run/报告/unknown门禁。

`schema_migrations`和`PRAGMA user_version`在同一事务提交。DDL、加列、
ledger、版本和默认Workflow任一步失败都会回滚；断电/进程中断后只允许旧状态或完整新状态。
WAL在初始化提交后启用，失败重开不会重复登记迁移。

本批仅证明schema初始化边界；不能据此保证所有Provider请求中断点或费用均可恢复。
Engine启动时既有执行恢复是另外的过程，不由本工具触发。

## Worker执行中断

[ADR-0048](decisions/ADR-0048-worker-execution-crash-recovery.md)单独验证本机单Worker问答、
双Worker报告和双Worker问答的有限执行边界。当前实施/验收/启用结果见
[执行恢复交付](CORE_EXECUTION_RECOVERY_PLAN_2026-12-04.md)，不能用schema演练替代。

| 持久事实 | 重启后的处理 |
| --- | --- |
| 只有prepared候选 | 保留原请求和候选；不调用模型，启动仍需fresh consent |
| 已授权queued且尚未领取 | 既有授权可启动一次；浏览器不需重发execute |
| 已领取、尚无Call | 明确已中断，不自动领取第二次或启动剩余兄弟 |
| Call已开始但无完整结果 | Call结束为interrupted、原job保持unknown；没有usage就保持未知 |
| 已计量成功Call但未发布结果 | 保存真实usage；缺失报告/问题仍缺失，不靠重发补齐 |
| 双Worker第一个成果已提交 | 原成果及其身份保持，剩余Worker不因重启自动执行 |
| 单Worker问题/报告已发布 | 新执行将结果与Run成功原子提交，避免问题存在却读不出 |
| Run已结束 | 原候选/Call/成果/回执保持，不产生新调用 |

“Call已登记”不证明外部Provider已收到请求；也不能据此证明没有收到。
测试夹具可分别记录Adapter入口，但生产没有同等证明，仍须保留unknown。
5xx、超时、进程消失都不能当作可无成本重试。当前没有自动Provider账单核对或解除锁入口。
未知任务只按原ID读取；不能换模式、另建请求或编辑计划来绕开原锁。
部分模式允许只读预览，真正prepare/publish/execute仍必须经过门禁。

单Worker新结果与成功Run在同一个事务提交；取消先入库则不发布结果。
这只表示一次模型阶段结束，不等于报告人审或Task验收。
升级前已经存在的“问题已落盘、source Run未成功”的不完整记录不会被自动升为成功，
也不会根据Call输出猜一条新问题。应保留私有备份及原记录调查，不能直接改状态使其可执行。
旧unknown单Worker残留running Call会被结束为interrupted，原unknown与原Run记录仍保持。

这些验证使用确定性本地Provider和真实进程退出，不是付费模型质量、硬件断电、
远端/多实例租约或全部Harness/Adapter中断认证。

## 计划建议与Pi工具中断

[ADR-0049](decisions/ADR-0049-suggestion-pi-crash-recovery.md)继续覆盖两个现有模式，
完整顺序及实际结果见[恢复方案](CORE_RECOVERY_ROADMAP_2026-12-04.md)。

计划建议的新Artifact、job绑定和Run成功在一个事务提交。
已计量的模型Agent输出单独保留；成功Call不表示建议已发布，更不表示Task计划已发布。
Pi的新最终报告、Agent最终输出/状态和Run成功同事务提交。
工具返回、中间文字和第一步Call都不等于最终报告。

两模式重启仅允许完全未领取的queued授权开始一次；已有Agent、Call或成果的queued记录
也要拒绝自动执行。领取后未调用模型的中断明确结束为known failure，
未完成Agent不会继续显示pending/running。存在未结算调用或中断后的宿主进度不确定，
保留原unknown；已计量usage保持，缺失值仍未知。重复恢复不改写时间戳或再次追加事件。

Pi若在工具started、实际只读执行、completed或第二Call期间退出，
保留原工具审计与Call，不重放工具、不自动继续剩余模型步骤，也不猜缺失的completed事件。
新授权仍走原候选/预算/资料确认规则；当前没有活Pi会话或进程迁移。

计划建议的5xx/超时等模糊调用失败立即持久原unknown锁；
明确known拒绝与成功Call返回非法JSON分别处理。查询仍按原请求ID，
不能通过新prepare、其他模式或计划发布绕过。
建议重复execute可能返回原applied控制回执，这是旧合同的幂等读取结果，
不创建新Run，不代表模型成功、可重新执行或费用已结算。
既有unknown不会自动解除，升级前残留的部分成果不自动补全或将旧Run改为成功。

## 编码与普通研究

[ADR-0050](decisions/ADR-0050-coding-research-recovery-diagnostics.md)补剩余两个模式，
实际回归和启用结果见[软件交付](CORE_C06_SOFTWARE_DELIVERY_2026-12-04.md)。
编码的测试收据/validator/完成事件、每轮Diff/增量Diff/checkpoint、最终报告/Run成功分别
同事务提交。中断时缺的证据仍缺，不从报告文字补造测试或把旧通过沿用到新Run。
原编码Run不原地resume；继续仍须显式选择合法checkpoint并冻结新候选/确认。

新编码工作/probe副本仅在私有data目录的`coding-scratch/<随机ID>/source`。
父目录700、marker600；重启在已有worker lock内先验证全部目录的归属/marker，
再用descriptor-relative、symlink-resistant删除。未知名称、错误marker/权限或不安全路径
停止清理并保留，不能凭`mybot-*`前缀删除任意文件；旧`/tmp`遗留不会被扫描。
这不授权写/删原项目或一般宿主目录。

可信Python/Node入口在运行选中源码之前安装parent-death SIGKILL并核对父进程，
固定seccomp禁止选中代码更改prctl保护。正常取消/timeout仍wait/reap；
宿主突然退出后的孤儿zombie最终回收由系统init负责，不能宣称另一个进程已waitpid。
Node可信addon源码改变后需按原固定profile流程显式重建；不自动下载依赖或更换Node版本。

普通研究中断不会自动继续；原prepared recovery intent、原请求ID、资料/预算、新确认与
重放确认保持。成功研究步骤可以复制到明确授权的child Run，原source不改。
只保存synthesis模型文字而缺最终报告，不算整个汇总完成；预览保留至少一个需要重做的步骤，
避免所有步骤被错误reuse而无法继续。新最终报告与成功Run原子提交。

## 只读诊断

owner可读取：

```text
GET /api/tasks/{TASK_ID}/recovery-diagnostic?run_id={RUN_ID}
GET /api/tasks/{TASK_ID}/recovery-diagnostic?request_id={ORIGINAL_REQUEST_ID}
```

offline使用已有SQLite文件，不实例化Store/Engine或进行执行恢复：

```bash
PYTHONPATH=. .venv/bin/python -m workbench.database diagnose \
  --database .runtime/workbench.sqlite3 --task-id TASK_ID --run-id RUN_ID
```

`--request-id`与`--run-id`互斥，不自动选择latest。响应含实际mode/持久阶段、Call及已知/未知
usage、成果metadata、最后事件metadata和同Task未决原请求，所有清单最多64项并标has_more。
当前成功Run也可能有旧请求未决，历史unknown Call不会被当前成功遮蔽。
没有prompt、源文件/报告正文、endpoint/key或原始错误文字；诊断不等于人工验收或授权。

坏参数422、未授权401/403、缺对象404、损坏身份409、暂时读取失败503分别表达，
失败不伪造空结果。截断Call没有充分证据时processing_unknown为null，
usage缺失保持unknown。设备cookie不回退owner。GET不清锁、不创建candidate/Call/Run，
返回内容是单次SQLite快照，之后执行仍需原业务入口重新准入。
本批未增加前端面板；API/命令行是实际诊断入口。

## 失败处理

| 结果 | 处理 |
| --- | --- |
| `schema_version_future` | 使用支持该版本的软件或保留匹配版本的备份；不降版本号 |
| `schema_ledger_inconsistent` / `schema_migration_identity_changed` | 停止更新，对照原版本及私有baseline调查，不删ledger或改checksum |
| `schema_recorded_structure_incomplete` | 视为已登记库结构缺损；不偷偷重建缺失表、索引或触发器 |
| `schema_legacy_unrecognized` | 检查是否指错数据库或旧库核心表不完整；不补空表冒充可恢复 |
| 完整性/FK/原行比较失败 | 保留失败报告和副本，调查原数据；不自动修数据或启用副本 |
| Provider原请求结果未知 | 沿用原ID只读核对及现有锁；schema成功不表示请求成功或可重放 |

本工具没有restore/downgrade命令。不用文件复制覆盖运行中的SQLite主文件，
尤其不能忽略WAL。若需采用备份，先在新的私有目录检查/演练并制定独立的停机恢复步骤；
不要运行带有旧PID假设的历史activation脚本。

## 已验证范围

实际专项/跨域/全量及主库演练、启用结果记录在
[本批交付](CORE_DATABASE_RECOVERY_PLAN_2026-12-03.md)。
测试中`database_fixtures.unversion`仅用于构造明确的旧库夹具，
不是生产修复办法。结构准入验证必要对象和列名，不检测任意外部SQL篡改，
也不把数据库迁移checksum描述成域数据真实性证明。

SQLite语义依据：Python官方
[executescript](https://docs.python.org/3/library/sqlite3.html#sqlite3.Connection.executescript)、
[complete_statement](https://docs.python.org/3/library/sqlite3.html#sqlite3.complete_statement)，
以及SQLite的[事务](https://sqlite.org/lang_transaction.html)、
[user_version](https://sqlite.org/pragma.html#pragma_user_version)和
[backup API](https://sqlite.org/backup.html)。
