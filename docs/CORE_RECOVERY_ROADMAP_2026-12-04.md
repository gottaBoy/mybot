# C06 恢复能力落地方案

日期：2026-12-04，Asia/Tokyo。当前起点`d333304`。
最新已交付：[ADR-0048](decisions/ADR-0048-worker-execution-crash-recovery.md)。
本轮合同：[ADR-0049](decisions/ADR-0049-suggestion-pi-crash-recovery.md)。

2026-12-04最终接续：[ADR-0050](decisions/ADR-0050-coding-research-recovery-diagnostics.md)和
[C06软件交付](CORE_C06_SOFTWARE_DELIVERY_2026-12-04.md)完成下方剩余三个候选，
2458全量/主原记录/诊断复验通过，五条软件验收条件全部有据，C06有界软件包关闭。
当前剩18包；下方“本轮/19包/下一轮”保留ADR-0049当时记录，以本条接续。

## 目标与顺序

恢复不能只看服务是否重新启动。每个执行模式都要回答：最后持久到了哪里、
模型请求是否可能发生、哪些成果真实存在、什么操作仍被阻塞。
不通过重试掩盖未知结果，不扩大现有执行权限。

| 顺序 | 落地范围 | 主要难点 | 完成依据 |
| --- | --- | --- | --- |
| 已交付 | schema v1及单/双Worker | DDL中断、问题与Run完成分离、运行中Call残留 | ADR-0047/0048及各自进程/全量/本机证据 |
| 本轮已交付 | AI计划建议、Pi只读工具研究 | Artifact/job/Run分段保存；工具已执行但下一模型步骤未落盘 | 45实际进程专项与2364后端全量通过，原ID/usage/成果保持，剩余请求/工具不重放，本机已启用 |
| ADR-0050已交付 | 隔离编码与固定测试 | 宿主退出时测试进程回收、副本残留、分段证据 | 三profile真实parent death/私有副本清理/成组证据，原项目不写 |
| ADR-0050已交付 | 普通研究与显式接续 | 已完成步骤复用、重放确认、来源不可变 | prepared recovery/fresh consent/ack后的child只执行所需步骤；source原行保持 |
| ADR-0050已交付 | 统一只读恢复诊断 | 各模式分母/证据不齐，404不代表未执行 | 七模式owner API/CLI只读metadata、unknown/原锁/503与409，未增加前端面板 |

候选项须在当轮冻结具体合同，不把本方案当作任意执行、自动修复或解除unknown授权。
多实例租约、远端执行、真实Provider费用对账和硬件断电仍单列，不从局部通过推断完成。

## C06软件交付验收

后续按以下明确依据评审是否关闭C06，避免用测试数量或不断扩张的愿望清单代替结果：

1. 当前schema版本、旧库迁移、私有一致备份及副本恢复演练有完整性和原行保持证据。
2. 七个现有模式的关键prepare/claim/Call/结果/完成边界均有实际中断和重开证据，
   正常授权仅执行一次，已发生/未知请求不会自动重放。
3. 编码固定profile的测试进程退出、副本残留和原项目保持有可核查证据。
4. 原ID核对、显式继续、未知门禁、已完成成果和缺失证据可在只读诊断中区分，
   GET不会执行模型或被当成新的授权。
5. 恢复自身中断、重复恢复、最后源码全量及主启用的记录可以对应同一交付版本。

真实付费模型质量、外部账单精确结算、远端网络/设备认证分别属于V01/V02及相关执行包，
不能靠本机fixture冒认完成，也不把这些不同分母混成C06的软件通过率。

## 本轮实施

- [x] 固定AI计划建议/Pi原子发布与中断恢复合同。
- [x] 保留真实进程反例，落实建议Artifact/binding/Run与Pi报告/Agent/Run各自同事务、不重复完成。
- [x] 验证prepare/queue/claim/Call/成果/工具步骤与恢复自身的进程中断。
- [x] 保持unknown原ID锁；区分已计量Call、最终成果和Task验收。
- [x] 运行定向和最后源码全量，留存源文件摘要与失败轮次。
- [x] 更新恢复规程，完成主环境私有备份/副本演练/原行核对后独立启用。
- [x] 提交前源码/文档/私有边界核对完成；本批提交push以Git回执为准。

本轮不改UI/schema，不安装依赖、不启动主模型或创建演示记录。
交付计数仍为19包，不能把每次测试通过或一个模式的认证算作C06整体完成。

## 本轮实际验证

| 批次 | 结果 | 说明 |
| --- | --- | --- |
| 原源码实际进程反例 | 2失败，1.97s | 两模式最终Artifact首次提交后退出，重启Run均被标为interrupted |
| 窄修后相关回归 | 93通过，20.11s，1既有warning | 当时2进程反例及原计划建议/Pi工具Run相关测试 |
| 最终进程矩阵 | 45通过，51.95s，1既有warning | 下述进程边界、恢复原子性、unknown与known分类、取消及伪queued防重放 |
| 最后源码全量 | 2364通过，642.43s，1既有warning | 含最后45进程项与原Worker55项；固定Pi SDK必须存在，自动pytest插件/配置关闭；非付费模型 |

45项包括两模式×10公共边界、原2反例、Pi工具开始/实际执行/完成和第二Call的6边界、
4项恢复事务中断、2项取消、4项已知/模糊失败、已完成但非法的建议JSON、
4项已启动工作伪退回queued、2项直接claim拒绝。
同库再次重启逐原行/事件比较不变，独立fsync journal不增。
native Pi仅通过原native ModelPort和两个既有固定只读工具；文本建议不获得工具能力。
这是受控ASGI/SQLite/Engine/工具执行和OS进程退出，不是实际Pi SDK子进程丢失或外网送达认证。

结果首次完整提交就有完整Run与对应绑定，尚未提交的发布事务全回滚；
已计量Call/旧Artifact不据此补造新成果或升级历史Run。
建议模糊Call失败即时持久unknown，known拒绝/成功Call非法JSON不混同；
重复execute保留原已applied控制回执，不创建Run，也不表示模型或费用结算。
允许只读preview的入口继续核对真实prepare，unknown不能换请求绕开。
建议成功仅产生一个待人工发布的Artifact，任务/计划/验收表保持不变。

## 本机启用

最后全量前冻结的6实现/测试摘要在结束后保持；该轮启动后未编辑这些源码。
主原PID3705196经idle/新一致备份/Store副本演练/原列原行核对、优雅退出和worker lock释放，
以原command/cwd/environment启动3907969。两次GET-only核对、6旧Run投影、
原schema v1/ledger/quick_check/FK0通过。原Task仍unreviewed/can_accept=false，
`task_acceptance_reports_unaccepted`和`task_acceptance_operation_pending`保持。
原1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event及Workflow、所有准备/验收
空表不变，无主模型/测试/候选/Task/Run/Decision/迁移新增。5173原进程保持且HTTP200。
没有前端源码改动，不宣称新build/browser验收。

私有备份`.runtime/backups/before-harness-recovery-20261203T170349Z/`，
UTC目录名对应本地Asia/Tokyo12月4日；目录700、数据库/回执/log600，不入Git。
当前GET-only核对：

```bash
PYTHONPATH=. .venv/bin/python .runtime/operations/activate_harness_recovery_20261204.py \
  --verify .runtime/backups/before-harness-recovery-20261203T170349Z
```

脚本含特定PID/进程身份，不能直接重跑其旧activation分支。
公开记录不包含原数据正文、凭证、环境或私有行摘要。
