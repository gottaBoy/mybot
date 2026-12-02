# Task交付验收实施计划

日期：2026-12-01，America/Los_Angeles。起点`0b4771d`，已push、工作树干净。
用户“继续”，从入口整改推进C04首片；合同：
[ADR-0044](decisions/ADR-0044-explicit-task-acceptance.md)。
状态：C04首片已production-build fixture验收并本机启用；整体C04仍部分，19包与119历史口径保持。

## 最终交付与生产状态

Task人工验收独立于Run成功与Artifact审查：以精确Task/Project/当前execution/
schema4跨Run两报告/current review/Artifacts/Diff/test/依赖scope及不可变source ledger
冻结快照。明确note+fresh consent后accept或request changes；append-only revision/原请求回执，
current证据变化显示stale。验收读写不调用模型、不改旧Run/Artifact状态、不授权旧Task-plan
依赖、不合并/写原项目。已通过证据限制的coding要求真实最后一轮sandbox test receipt通过；
报告正文不能代替测试。未知/在途/准备/未决操作保留lock。

后端`tests/test_task_acceptance*.py`为91专项通过；独立真实HTTP/SQLite/Engine/受限coding
review51项通过；root跨旧Task plan/revisions/nested/device/detail/coding/C02/C03共512通过。
root后端集合未跑新全量：这里保留已有全量基线与后续定向结果，不拼成虚假的全量绿。
前端完整112文件/3233测试通过；TypeScript/生产构建通过，保留既有大chunk警告。
最终修后单轮生产浏览器14流程/24几何/26PNG，覆盖真实coding fail→repair→pass、报告审查、
Task accept/reload/history、rework同Task conversation、source stale→fresh review、
Task列表/Inspector状态、丢回执原ID/404、CAS、dirty/busy/auth/currentness/late evidence、
三style/两mode/1440英文/390中文。生产源hash/build-tree/build-index/verifier全部前后相等；
fixture用受控localhost响应，不是付费模型质量或实体设备认证。

真实产品当前历史Task`021c958232c94561a9532cb0d49c9f13`仍是`unreviewed`，
revision0；最新Run虽`succeeded`，其报告是`changes_requested`且存在历史unknown操作锁，
故`can_accept=false`并显示相应阻塞。没有为演示而伪造决策、解锁/重发请求或新建Run/Call。
这正是安全准入，不表示其目标已完成。

本机4180旧PID2069102经idle、一致backup、Store副本迁移演练、原列原行hash比对、
优雅退出/lock释放后，同command/cwd/env加载新PID；5173原PID1305022保留。
主只读bootstrap/六个schema1 Run/Task acceptance/all新表空和GET-only UI通过；
桌面/390截图未记录，浏览器8项通过，前后逐原列原行一致：
1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event及Workflow保持，
验收决策/操作表空。私有备份`.runtime/backups/before-task-acceptance-20261202T022753Z/`
目录700/DB/receipt/log600，不进Git且不含截图正文导出。该pid-bound脚本不可盲目重复启用。
见独立最终浏览器证据
[round09](../frontend/evidence/task-acceptance-2026-12-01/round-09/README.md)
和总体README。

## 可见交付

Task目标/实际成果/人工验收分开：报告已接受不等于Task已验收。
用户核对当前要求与真实报告、Diff、测试后，明确接受或要求返工，留下不可变记录；
新运行/来源/要求/审查/计划范围变化使旧结论过期，而不是把旧接受套用到新工作。
Task页和当前任务列表/Inspector可见真实验收状态，返工可回同一Task会话，
不自动填草稿/发模型。旧Run、报告审查和Task依赖门禁不改，不封死未来新执行。

## 实施分工与过程记录

以下记录按实施阶段保留；其中开工时的未启用/等待状态已由文档顶部“最终交付与生产状态”取代。

| 工作 | 所有者 | 交付 |
| --- | --- | --- |
| 合同/集成 | root | 精确DTO/来源与旧语义边界、独立反例、最终build和主启用 |
| 证据/验收账本 | backend | 有界快照、当前/过期状态、人工接受/返工、不可变历史和CAS/原ID回执 |
| 可见产品流程 | frontend | Task heading/review、当前页index状态、原Dialog/guard和真实来源链接 |
| 独立验证 | verification | API/实际coding与group来源，最终构建后完整UI/失败恢复/主题几何及清理 |
| 收尾 | root | 回归、最终证据、备份迁移演练、原数据保持、提交push |

共享checkout分路径。backend拥有workbench/功能backendtests/seed精确名单；
frontend拥有frontend/src与frontend/tests；verification拥有独立test、专用server/scripts/evidence。
root拥有文档、独立反例、最终build/原4180与5173/启用/提交。
不安装依赖、不读兄弟凭证或DB、不发付费模型、不写原项目、不远程部署。
实施初期主2692557/5173原进程保持，尚无正式新验收、模型或迁移；最终启用结果见上文。

开发Run`run_0ecd6893b300`，backend`ctx_067b6baf5a00`、
frontend`ctx_a0c7d87ae4da`、verification`ctx_70d01125a439`。
三者按sharedcheckout路径并行，verification预留4197/5197；最终browser需root新buildgate。
实现前双方提出有限错误词表缺口，root已补ADR的exact10blocker/7APIcodes和mode/status、
knownrejectreceipt/readcorruption语义并同步，未改旧合同。

Root首次联调build通过后，独立生产浏览器真实点击发现response/decision分别取服务器时间，
UI错误假定二者相等，使成功appliedreceipt落到unknown界面。已修strict parser只核身份/
候选/revision/snapshot，不假定时间戳同值，并增加两时间不同的unit回归；失败round02保存
真实一次POST与原回执，不覆盖。修后全前端112文件/3233通过，C04focused47、
backend91、跨旧计划/nesting/device/coding/C02/C03回归512通过，保留原warnings。
当时新index/source/build/verifier gate哈希已发独立验证owner，等待修后完整生产browser；
随后round09以新哈希完整通过，round01/02失败证据仍独立保留。主服务后续启用见上文。

## 落地顺序

1. 并行后端/前端/验证夹具，先严守DTO/回执/证据身份，不拿旧dist验证新UI。
2. root核对“报告审查≠任务验收”、schema4两报告、实际coding测试与所有旧门禁。
3. 完整生产构建后，验证实际接受→reload/history→返工→同Task会话→新证据过期，
   再新验收；丢响应/404不能重发，dirty/busy/401/迟到回调/主题状态明确。
4. 最终单轮通过后独立主启用/原行比对，再提交push；不把脚本或测试数当用户已接受。
