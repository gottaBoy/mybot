# 双Worker问答整合实施计划

日期：2026-11-30，America/Los_Angeles。起点`5e8c30e`，已push，工作树干净。
用户明确“多agent实现”，继续C02/C03整合路线；合同：
[ADR-0043](decisions/ADR-0043-question-dispatch-groups.md)。
状态：已完成本切片验收与本机启用；19包与119历史计数保持。

## 最终交付

新mode/schema4已在同一Task/Run树交付：两个Worker独立冻结/派发，可分别提问与各答一次，
每组最多4次明确授权Call；没有进程等待人、兄弟重跑/资料共享或自动汇总。
跨Run两份精确报告均人审才供Task依赖，撤回/变更证据立即重新阻止，不自动完成Task。
组GET使用落账元数据，不读sourcebank/Agentoutput/reportbody；损坏mode/来源不能legacy降级。
knownpending可在资源/前置漂移后非执行dismiss，原ledger/准备/在途/unknown锁仍严格。
execute/discard前actionmarker同原ID准入，GETprepared/404竞态不允许重发。
旧C02/C03/schema1/2/3和历史候选/哈希/回执保持。

| 验证 | 实际结果与边界 |
| --- | --- |
| root后端全量基线 | 2002通过/883.44s/1既有warning；收集早于最后3反例，不冒充最终源码全量绿 |
| 修后功能/旧回归 | owner97功能/verification/seed、190旧相关分别通过；root独立10/7.53s通过 |
| 独立API | 15通过/0skip，含实际Chat JSON、pinned Pi stream=true SSE及503未知结果 |
| 前端 | 完整3107项/107文件，含159定向；TypeScript与root production build通过 |
| 最终单轮浏览器 | 16流程/48几何/148viewportPNG；三styles双mode、1440与中文390，完整交互/事实/令牌检查 |
| 完整性 | 289source/563build/2verifier哈希前后及root当前复核一致；source ledger不变 |
| 本机 | 一致备份/副本迁移/原行比对、优雅退出/锁释放后启用；8GET-only与浏览器后再次原行比对通过 |

浏览器主真实UI链：双Worker表单→两问题→后端重启无重放→两次独立人答→两报告UI审查
→依赖准入→撤回后阻止，恰好4Call/3Run。完整fixture20请求/11Run/20Call/14报告，
其中scope设置8报告API-only接受，不当作额外UI审查。丢prepare/dismiss回执、held
execute/discard竞态、404/reload、unknown真实popup、资源/准入/身份/迟到poll与dirty/busy
均有实际检查。外部HTTP/非预期浏览器error0，进程组和4195/5195 IPv4/IPv6退出与占用拒绝通过。
[最终证据](../frontend/evidence/question-dispatch-2026-11-30/README.md)与独立失败轮次分开，
不拼PNG；模型正文为自有fixture，不认证付费模型或实体手机质量。

root核对当前distindexSHA256：
`4b34cf40b290c027c8ac32ba777524b38f82cadced9b914a66bccfcc56addc3b`。
主4180从空闲1232042，经一致backup/Store副本演练/原列原行比对/优雅退出和锁释放，
按同command/cwd/env启用2692557；原5173保持。主8GET-only后再比原列原行不变：
1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event，原Workflow草稿保持，
旧准备表和新四表均空，无正式candidate/模型/测试或Run新增。
私有备份`.runtime/backups/before-question-dispatch-20261201T024533Z/`目录700/文件600，
不入Git、不导出原正文/截图/环境；PID-bound启用脚本不能以后盲目重跑。
本批开发Run`run_67f2d09f81be`全部owner已结算。提交/push以Git实际回执为准，
下一核心C04需独立合同；19包和119/9/110历史口径保持。

以下保留实施计划和过程历史，未实施/未验收/未启用状态由上述最终交付接续。

## 可见目标

同一Task配置两个可提问的研究Worker，各自模型/目标/资料独立冻结并真正派发；
一个先出报告、另一个提问，或两者都提问，均有独立Call/问题/报告来源。
用户分别核对并回答后，各只启动一次明确新Run，最多2初始+2回答请求；
没有模型进程等待人，没有替兄弟重跑或共享未选资料。
最终组投影核对两份报告：仅一份接受、仍有问题或兄弟失败都不能放行Task依赖。

## 自顶向下拆解

| 工作 | 所有者 | 难点与验收 |
| --- | --- | --- |
| 合同/集成 | root | 新mode/schema4/严格DTO，不变更C02/C03旧候选/历史 |
| 双Worker执行 | backend | 精确scope/inputhash、真正并行/串行收窄、各一次claim/Call，部分结果保留 |
| 各自提问/人答 | backend | 同组两pending、单次新Run、原资料不重读、互不影响、max4/unknown锁 |
| 组报告/依赖 | backend | 双报告跨Run真实来源与当前人审，单报告不算完整、nested scope随证据变化 |
| Task/Run交互 | frontend | 双Worker确认、各问题处理、分Run成果与组审查、原ID恢复/guard/主题同树 |
| 独立验收 | verification | 先API/fixture，root最终build后真实UI与主题几何/进程清理，失败独立保留 |
| 主启用/提交 | root | 一致备份/副本演练/原列原行保持、主GET-only、commit/push实际回执 |

共享checkout按路径分工。backend拥有workbench/必要backendtests/strictseed名单；
frontend拥有frontend/src/tests；verification拥有独立API测试、专server/scripts/evidence。
root拥有文档、独立集成、最终build/回归、主服务/提交。Worker不得操作4180/5173/
正式DB、安装依赖、付费模型/原项目/兄弟凭证或自行commit。

## 验收顺序与防回归

1. 同时派backend/frontend/verification；后者先审合同、准备夹具/独立API，不拿旧dist截图。
2. root整合实际wire，独立测试两问/一问/只答一份/两报告审查和原ID/unknown/恢复。
3. 产品稳定后跑适当回归与最终production build，验证Worker跑完整真实UI/主题。
4. 单轮最终证据通过后主启用、原行比对、提交push；不靠mock字段或旧图拼接。

保留C02自身unknown下preview200/prepare409以及preparedTaskTurn合法device pairing；
新组锁只插自己的锁，不借整个旧执行互斥扩大preview/pair权限限制。
保留C03 singleworker/sourceNULL原约定。所有新dto严格，自身记录冲突不能silent fallback。
初始和回答每POST都单独确认；未知只能原ID GET，404不解锁或重发。

C03单Worker上一批已提交push `5e8c30e`，本批不是重复提交。
当前主C03 PID1232042/5173原进程保持，无正式新candidate/model/测试/Run或迁移。

## 实施中合同补充

前端审查发现执行/放弃响应丢失后的竞态：GET prepared不能证明原POST已失败。
新增互斥`taskQuestionDispatchActionRequest`，execute/discard前通过共享guard把准备marker
替换成同原ID的actionmarker；写入未发起/marker准入失败不得发送。该marker刷新后GET
仍prepared/404时维持unknown，仅原ID GET，不能重发/放弃；已知applied/discarded才结算，
appliedunknown仍锁。普通准备marker读取exactprepared可freshconsent重开。
它记录客户端意图而非服务端回执，不增改DTO/API，不改旧C03或History元数据规则。

开发Run `run_67f2d09f81be`，backend `ctx_58745ed27795`、frontend
`ctx_82fab54d1b91`、verification `ctx_2f7186ba527a`。后端主体与metadata-only组读取
已实现，最终87功能与旧C02/C03/device/seed回归尚待worker结算；前端补actionmarker恢复。
root独立HTTP/SQLite/Engine7项通过：direct/answer组读取以SQLauthorizer拒绝candidate列、
公开数据不含sourcebank、来源attempt/Call/answer模型漂移409、严格execute/原ID回执。
此前两轮4fail均root夹具helper三元返回解包错误，修复后7pass，不归为产品故障。
verifier8独立通过/类型与预检通过，仅表示API/夹具ready，尚无新dist最终浏览器证据。
当前未最终build/启用/提交，主C03和原数据保持。

后续backend原任务87feature/320legacy/7postedit各批通过，frontend107文件3107测试/
159focused/tsc通过，rootproductionbuild通过（indexSHA256`4b34cf40b290c027c8ac32ba777524b38f82cadced9b914a66bccfcc56addc3b`）。
rootfullPython仍在跑，本次模块在后修前加载；verifier13API通过/最终followup
`ctx_48bb228e5dd6`补真initialUI、dependency、unknown/dismiss及完整mobile矩阵。
root独立新3case确认mode破坏legacyfallback及model/projectdrift无法dismiss，
backendfollowup `ctx_3f3ea5fbc393`负责窄修。新schema4非执行dismissclosure规则已冻结ADR，
原问题/ledger/namespace/未知及在途锁仍严格，回答currentness与旧C03不改。
因此browser稳定源码gate暂撤回，构建未变；现有轮次最多smoke、不拼最终证据。
启用新脚本只读预检PID1232042idle、原计数不变；尚未主启用/迁移/提交push。

rootbaseline全量Python最终**2002通过/883.44s/1既有warning**。
收集早于新增modefallback/dismissdrift3反例，不能算后修证据；当前root独立共10case，
原7通过，新3已复现待owner修复。前端完整3107/107文件与productionbuild已通过，
最终浏览器sourcegate尚未重开，主仍C03，无正式新调用/候选/Run或提交。

最新修后：backendfollowup结算root10/feature97/legacy190各批通过，
root实际重跑独立10项/7.53s通过，三原反例已修。frontenddist未变。
verifier首smoke因代理Origin映射在auth前失败，0Call/进程端口退出，fixture-only修复且保留轮次。
完整runner已补真initialUI、跨Run双报告人审与依赖准入/撤回、heldexecute/discard竞态、
lostprepare/404/dismissreceipt/unknownpopup/dirtybusy/latepoll/auth/cap/strictDTO、
48styles/modes/1440/Chinese390几何及前后source/build/verifierhash。
root已重开ctx_48bb228e5dd6最终stablesourcegate，尚待整轮证据；不以脚本存在算运行通过。
主再次只读idle预检保持PID1232042/原计数，尚未activate/迁移/提交push。
