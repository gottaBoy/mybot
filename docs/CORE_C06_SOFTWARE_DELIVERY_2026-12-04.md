# C06 有界软件恢复交付

日期：2026-12-04，Asia/Tokyo。起点`cb8753a`。
用户“完成推进”，合同：[ADR-0050](decisions/ADR-0050-coding-research-recovery-diagnostics.md)。

## 具体结果

本批完成恢复方案剩余三个软件范围并本机启用，C06定义的单主机软件范围关闭：

| 范围 | 实现与使用入口 | 证据 |
| --- | --- | --- |
| 编码固定测试 | 原Task编码流程；固定unittest/pytest/node:test保持，测试收据/validator/事件、每轮Diff/checkpoint、最终报告/Run分别成组提交 | 三profile真实fail→fix→pass与进程退出，原文件不变，缺证据不合成 |
| 测试进程和副本 | 可信入口安装parent-death SIGKILL；新副本/probe仅私有coding-scratch，正常删除、worker lock内重启清理 | 三profile真实测试等待中退出宿主，子进程不再运行；重启原行不变、owned scratch清空 |
| 普通研究接续 | 原研究Run、retry-preview与prepared recovery intent/fresh consent/重放确认 | 原请求不自动重发，部分成果保留；新子Run只执行所需步骤，来源Run/Agent/Call/Artifact保持 |
| 只读诊断 | owner GET `/api/tasks/{task}/recovery-diagnostic` 与offline `database diagnose` | 当前持久阶段、Call usage已知/未知、metadata成果、原请求未决锁和truncation；GET不执行 |

诊断只读查询，不将候选/文件正文、prompt、报告、endpoint/key或原始错误文字带入响应。
相同Task内历史未知Call仍列出，即使选中较新成功Run。
读取失败503、未授权401/403、缺Task/selector404、坏参数422、身份损坏409分开。
运行成功、成果已记录、人工审查与Task验收分别表达；诊断不是授权或状态租约。

## 实施与验收清单

- [x] 冻结不新增权限/schema/runtime的ADR-0050。
- [x] 私有owned scratch与symlink-resistant清理，不扫描旧`/tmp`或原项目。
- [x] 固定Python/Node测试parent-death保护，选中代码不能通过prctl解除。
- [x] 编码证据分组提交/最终完成同事务，记录过执行的queued coding拒绝重放。
- [x] 普通研究最终报告/Run原子提交、缺报告的synthesis保留显式合法重试。
- [x] API/CLI只读有界诊断与同Task历史unknown原ID投影。
- [x] 实际进程/定向测试与先前100进程矩阵相关回归。
- [x] 最后源码后端全量，源码/可信Node addon摘要保持。
- [x] 新私有backup/Store副本演练/原行检查/原身份优雅切换/GET-only启用。
- [x] 对照C06五条软件验收条件判定关闭，更新剩余目录而不改119历史台账。
- [x] 提交前源码/文档/私有边界核对；提交push以本批Git回执为准。

## 实际运行记录

| 批次 | 结果 | 边界 |
| --- | --- | --- |
| 初始Python unittest/pytest相关 | 45通过，14.83s，1既有warning | Node可信模块显式本机重建，没安装依赖或启动模型 |
| 首进程矩阵 | 51通过/15失败，100.73s | 研究夹具多带不接受的call_timeout字段；pytest捕获了等待信号。修的是fixture |
| 修后编码/研究/scratch矩阵 | 66通过，113.24s，1既有warning | 三profile42公共边界、3真实测试parent death、12研究及显式继续、4恢复事务、5清理反例 |
| 诊断/研究恢复/Node相关 | 135通过，52.14s，1既有warning | 早于随后更严格diagnostic反例 |
| 合并进程与诊断 | 192通过，235.25s，1既有warning | 67编码/研究/scratch+当时25诊断+原Worker55与建议/Pi45；不是最后源码全量 |
| 诊断最终专项 | 27通过，5.39s，1既有warning | 最终增加503区分及同Task旧未知Call；坏选项、auth、只读SQL、正文隔离与truncation |
| 第一全量 | 手动中止；467通过/207.61s | 为诊断读取错误区分让路，不当作完整全量 |
| 第二全量 | 手动中止；449通过/165.08s | 为同Task历史未知调用纳入诊断让路，不拼接通过 |
| 最后源码全量 | 2458通过，740.70s，1既有warning | 包含最终67+27新增及原100进程项；固定Pi SDK必需，18源码/测试/可信构建摘要保持 |

最终新增67编码/研究/scratch测试及27诊断测试。三个测试profile实际运行，
不是伪造测试收据。临时受控Provider的独立fsync journal区分Call-start与Adapter入口。
研究失败/中断重开不自动调用；先prepare原ID，再检查fresh consent和重放确认，
执行新child并核对最少调用/复用源步骤，不重写source。报告缺席的synthesis不会把minimum降为0。

parent-death检查证明子进程已退出或只剩不再执行的zombie；孤儿zombie最终回收属于系统init，
本批不声称能从另一进程waitpid回收它。正常取消/timeout仍由runner wait/reap。
选中代码仍无进程/网络/写入权限。Node source hash改变后显式重建相同固定模块，
没有依赖下载或扩大runtime版本。

## 使用诊断

有明确Task和Run时：

```bash
PYTHONPATH=. .venv/bin/python -m workbench.database diagnose \
  --database .runtime/workbench.sqlite3 --task-id TASK_ID --run-id RUN_ID
```

按原请求核对时，把`--run-id`替换为`--request-id ORIGINAL_REQUEST_ID`。
API使用`run_id`或`request_id`，只能选其一；不支持猜最近Run、跨Task或重复参数。
prepared未创建Run也可按原ID查，缺对象不触发重发。
每类投影最多64项，total/has_more明确；截断Call不能推出processing结果已知。

## 启用与范围

主从idle3907969经新一致backup/Store副本/原列原行比对、优雅停止及worker lock释放，
以原command/cwd/environment启用1159735；5173原进程保持且HTTP200。
两次GET-only原行比对、v1/一个原ledger/quick_check/FK0、六旧Run投影及诊断通过。
原1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event，
Workflow与空编码/派发/验收表保持。原Task仍unreviewed/can_accept=false，
报告未接受和未决操作两个blocker保持。没有主模型/测试/候选/Task/Run/Decision或迁移新增。
新offline诊断对正式库6旧Run/17Call只读预检通过，原Task历史未决Call可见，
`execution_authorized_by_read=false`；只输出数量摘要，没有导出正文或执行模型。
不创建主Provider请求/测试/候选/Run/Decision，不清历史unknown，不改原项目。
无前端源码或新browser/build交付，诊断的实际表面是owner API与offline命令。

私有备份`.runtime/backups/before-c06-software-20261204T020743Z/`，目录700、数据库/
回执/log600；新空coding-scratch700。均不入Git，原环境/正文/行摘要不公开。
当前GET-only复验命令：

```bash
PYTHONPATH=. .venv/bin/python .runtime/operations/activate_c06_software_20261204.py \
  --verify .runtime/backups/before-c06-software-20261204T020743Z
```

脚本绑定特定PID和进程身份，不可盲重跑旧activate分支。

## 软件验收结论

| 既定条件 | 最终证据 | 结论 |
| --- | --- | --- |
| schema/备份/副本演练 | ADR-0047原子v1、57数据库项；本批新一致备份/副本/原行核对 | 通过 |
| 七模式关键中断与不自动重放 | ADR-0048 Worker55、ADR-0049建议/Pi45、本批编码三profile及普通研究进程项；最终全量包含全部 | 通过 |
| 测试进程/副本/原项目 | 三profile实际parent death、私有scratch正常/重启/反例；所有源文件保持 | 通过 |
| 原ID/显式继续/unknown/证据可区分 | prepared intent/fresh consent/重放确认child复用；owner GET/CLI最终27专项、正式6Run诊断 | 通过 |
| 恢复中断/幂等/同源码全量与启用 | 恢复commit前后退出、重复原行/事件不变；18摘要、2458全量、原数据本机复验 | 通过 |

C06按方案定义的单主机七模式软件范围关闭，20包目录现在关闭C01/C06、剩18包：
6核心/8扩展/2真实环境验收/2暂缓，排除暂缓16（开发14/验收2）。
这是有明确边界的交付，不代表用户总目标、完整C05或真实环境验收已完成，
也不改119/9/110历史台账。后续schema版本须新增迁移，未来变更仍需回归。

旧非私有`/tmp/mybot-coding-*`遗留目录不自动扫描/删除，不能证明是本应用当前拥有的副本。
未知scratch目录或marker应停止清理并保留，不假称恢复成功；
管理员应私有检查，不用删除marker或重置DB版本来绕过校验。
真实Provider/SDK进程丢失、远端多实例/租约、物理设备、硬件断电和账单认证另列，
不是C06当前单主机七模式软件证据的完成率。
