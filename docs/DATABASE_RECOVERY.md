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
