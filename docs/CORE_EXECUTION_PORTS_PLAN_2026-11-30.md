# C01 执行接口与能力准入

日期：2026-11-30，Asia/Singapore。起点`63cd7ad`，开始时工作树干净。
用户继续[当前待办审计](REMAINING_WORK_CURRENT.md)确定的核心路线。
合同：[ADR-0040](decisions/ADR-0040-execution-ports-and-capabilities.md)。
状态：所列C01范围已交付、验证并本机启用；提交push以Git回执为准。

## 本批交付范围

把现有四种实际 Harness 和三种模型 Provider 纳入统一窄接口，不新增运行时。
用户可在同一 Run 看到真实执行身份、调用类型和工具范围；控制入口按相同合同准入。
统一计划建议cancel-only的准入来源：旧HTTP层已按run_kind阻止pause/resume/retry，
Store内部路径仍缺同一mode合同的检查，不能把HTTP既有保护误报为未实现。
旧Run/准备候选/模型快照/hash/回执保持，缺失legacy字段与显式非法字段区分。

本批是C01，不将新Dispatch、Agent中途提问、自动调度或新工具权限计为已交付。
C01完成后再按独立合同进入C02/C03；当前开发使用的Orca worker不是mybot执行器。

## 分工与进度

| 切片 | 所有者 / 当前状态 | 验收 |
| --- | --- | --- |
| 合同 | root / 已冻结ADR-0040 | 有限schema、精确binding、旧快照兼容、unknown与权限边界 |
| 实际执行迁移 | backend / 定向214与root全量1770通过 | Engine及Provider走真实Port，未知mode/kind无fallback，四模式可执行 |
| 控制准入 | backend / 定向214与root全量1770通过 | API/Store/recovery同源；不支持动作不改状态/事件，不绕未知锁 |
| 同一Run界面 | frontend / 全量2775、最后修正123定向、tsc与最终build通过 | 严格DTO/身份、能力+状态双门禁、错误阻控制、旧server兼容 |
| 独立验证 | verification / API10、合同14、最终生产浏览器8/12geometry通过 | 实际隔离API/Worker/浏览器、失败复现、样式/窄屏与控制证据 |
| 集成和交付 | root / 全量1770、最终61、build及本机GET-only8通过 | 适配回归、代码审查、本机启用与原行比对完成；提交push另核 |

Orca开发Run：`run_59775dbe3686`，同一checkout内路径分工：
backend `ctx_7eecfec4dcde`、frontend `ctx_bdbb18207146`、
verification `ctx_655b1a2a4233`。这些身份只属于开发任务，不写入mybot业务数据库。

## 验证与当前限制

- Backend：实际研究/coding/suggestion/Pi工具路径、旧字段省略、未知mode/kind、
  冻结model binding、native_tools不降text、unsupported control零副作用、
  旧unknown/重启/精确回执与取消语义。
- Frontend：合同严格校验、公开能力缺失/畸形、同Task/Run身份、全局/嵌入入口、
  控制handler和按钮一致、恢复入口不绕过、硬401/403/404清理。
- Browser：实际本地fixture，桌面/中文390、三style双mode、键盘与reduced-motion；
  不用模型fixture证明真实模型质量，不拼接旧截图为新证据。
- 本机启用：只有空闲核查、私有一致备份、副本演练、原行比对、同启动配置恢复后
  才记录已加载；不执行正式Task/模型测试，不重放历史unknown。

没有新依赖安装、真实付费请求、远程部署或账号读取。
完整项目构建环境、长期会话、worker派发/人工问题与真实模型效果另属后续包。

## 验收中发现的问题

root审查发现并交回修正：Engine迁移时未把`_timeout_seconds`传到实际Provider、
非法mode为list/dict时可抛TypeError、未知Provider仍有Chat兜底、Store与图投影未完全
使用同源actions。冻结模型校验须兼容Pi既有公开snapshot与durable job私有身份的分工，
不能为统一字段修改旧候选。前端缺失/漂移绑定已补定向校验。

独立回归发现旧重启测试直接构造`{evidence:[]}`而缺模型快照，被claim拒绝；
补合法fixture并保留恢复/consent断言，不放松产品准入。Pi claim原错误码保持。
首次浏览器报告的“desktop”PNG实际仍为390最后视口，不能当桌面证据；已保留为
superseded。最终按实际1440/390截图，补三style各双mode、两个视口、展开详情的
12geometry。修复fixture启动失败遗漏清理、pnpm子进程残留及端口自动递增：
strictPort、进程组回收和端口实际关闭分别核验。模型服务并发限制导致开发worker
曾重连；没有把重连当作退出、重启worker或重派同一任务。

## 最终交付

[最终证据](../frontend/evidence/execution-contracts-2026-11-30/README.md)：
production8check/12geometry/2最终PNG，保留初始错误报告与390误标PNG。
4个成功模式、实际coding失败→修复→通过及一个研究暂停；fixture共5Task/5Run/
8Call，模型响应是确定性夹具，HTTP/SQLite/Worker/测试真实，不是付费模型效果认证。

root Python全量1770通过；测试期间app仅清未使用import，最终相关61再通过。
前端全量2775在最后模型校验收紧前通过，最后123定向/tsc和root最终build通过。
app242.67/gzip75.53kB、RunWorkspace37.26/13.06、RunRecovery27.54/10.56，
初始CSS39.89/7.50；既有chunk及Starlette提醒、Bootstrap剩余全量消费者保留。

主4180原空闲988307经一致backup/Store副本演练/原行比对/优雅退出锁释放，
同command/cwd/env启动3168126；5173原进程保持。capability true表示代码合同可用，
不是模型可达认证。原6Run投影和桌面1440/英文、390/中文8只读检查通过，
浏览器后再次逐原列原行一致：1Project/1Task/6Run/1Model/18Agent/17Call/
6Artifact/157Event，原Workflow保留、各准备/模型测试表仍空。
私有备份`.runtime/backups/before-execution-contracts-20261130T030537Z/`，
700/文件600，不进Git；没有原正文/截图/环境/原摘要导出，旧PID脚本不可重跑。
未新增正式candidate、模型请求、测试或Run。临时4199/5179/5180确认关闭。

C01本地合同交付关闭；20包目录还剩19包（7核心/8扩展/2真实环境验收/2暂缓）。
下一包C02持久worker派发需新合同，不能把开发Orca worker当作产品已经支持。
