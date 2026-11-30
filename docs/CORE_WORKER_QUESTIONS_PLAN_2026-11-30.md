# C03 Worker 提问与人工决定首片

日期：2026-11-30，America/Los_Angeles。起点`6dbc0ce`，已push且工作树干净。
用户“继续”沿核心研发、多Agent、测试和提交push授权，开始C03首片。
合同：[ADR-0042](decisions/ADR-0042-bounded-worker-questions.md)。
状态：单Worker首片已验收并本机启用；C03更广范围仍部分，19包口径保持。
下方实施记录保留当时失败与待办，当前结果以本节及文末最终记录为准。

## 当前交付结果

同Task明确配置一个可提问研究Worker，模型完成一次请求后可保存持久问题；
人工回答冻结原资料/原问题/回答/模型/新预算，freshconsent只启动一次新Run，
报告仍经原人工审查。等待不占模型进程，unknown仅原ID核对，不重发或切模式绕锁。
[最终生产证据](../frontend/evidence/worker-questions-2026-11-30/final/README.md)
通过18检查/48几何/54PNG，主8GET-only与原行不变通过；C03本机PID1232042。
没有正式新候选、模型调用或测试；C02双Worker提问整合和长期会话另列。
全量1896pass/5fail与修后92/72/最终19分别记账，不宣称新全量绿。
提交与push以本批Git回执为准。

## 目标与可见结果

明确配置一个只读Worker，可先返回结构化问题而非编造答案。问题持久关联原
Task/Run/Agent/Call，刷新后仍能回答/放弃。人答准备冻结原资料/问题/回答/模型/新预算，
prepare不调用模型，freshconsent后仅一次新Run继续，最终报告走原人工审查。
最多一问一答、两个分别授权的请求，不占进程等待，不热改在途输入或加载隐式历史。
C02双worker模式/旧schema1/2原样保留；首片独立新mode/schema3。
并行Worker中途提问、长期会话/工具/自动调度/多实例另列，不声称C03整包完成。

## 自顶向下拆解

| 切片 | 实现与难点 | 验收 |
| --- | --- | --- |
| 冻结与权限 | 原资料/问题/回答/模型hash、新Run而非原请求重发 | 当前身份/scope漂移拒绝、0调用prepare、显式预算和consent |
| 问题账本 | 原模型产生严格question或report，等待无需活进程 | exact source Call、跨刷新/重启不再调用、问题不是最终报告 |
| 一次继续 | 事务回答+唯一新Run/Agent/Call、新候选回执 | 同ID核对、最多两请求、第二次提问拒绝、旧来源不变 |
| 门禁与未知 | pending/prepare/active/unknown跨所有入口 | unknown不可放弃/重发/换模式，queued无Call取消已知 |
| Task/Run体验 | 初始/回答lazy表单与问题面板，Run结果与状态分开 | 严格DTO、同业务树/主题、原ID恢复、链接/focus/dirtybusy |
| 独立验证/启用 | 真实HTTP/SQLite/Worker/受控模型+生产浏览器 | 原项目不写、sourcehash/进程清理/主库原行不变、真实范围记账 |

backend拥有workbench与必要后端tests/seed，frontend拥有frontend/src/tests；
独立verification随后拥有专fixture/script/evidence。root拥有ADR/计划/最终回归/
主服务备份启用和commit/push。共享checkout按路径分工，不同时改同文件。
Worker不得操作主4180/5173、调用真实模型、安装依赖、改原项目或自行commit。
真实provider效果/手机真机未认证。模型fixture与协议/存储/执行/界面事实分别记录。

## 近期验收顺序

1. backend/frontend先并行实现ADR严格wire，互相核对字段，不通过mock多字段补缺口。
2. root独立API检查和源码审查，问题回原owner修；稳定后做足够范围回归与build。
3. 独立Worker只跑新built dist真实UI，原ID丢响应/刷新/unknown/人答/报告审查闭环，
   统一中英定位、主题reload/computed值、newtab、dirtybusy和端口清理。
4. 同一最终轮次通过后才本机启用，主数据全程GET-only，原列原行再比，提交push。

当前尚无新API、数据库表、模型请求或正式服务变化，C02主PID561949/5173保持。
本句为启动时记录，由当前交付结果接续。

## 派发记录

开发Orca Run `run_8e5ad8066c8d`；backend `ctx_ddc1e7b596dc`/
`task_4ddd6bc665b8`，frontend `ctx_642c1995dfe3`/`task_6c5e70ec9b13`，
均ready/input accepted，在本机共享checkout按文件边界实现，已互发对方身份。
独立verification尚未派发，等待实现稳定；root后续持有API独审和最终验收。
开发Orca的调度/提问不是mybot已支持C03的证据。

frontend提出dismiss丢响应重开问题：已生效后pending question消失，不能依赖当前
列表恢复原question ID。root冻结Task级GET
`/api/tasks/{task}/question-dismissals/{request_id}`，取代原嵌套dismissal GET；
独立`taskQuestionDismissRequest`与所有执行marker互斥，仅放原request ID。
刷新只核原回执，404保留锁/不重发/不虚构原候选；合同已同步两worker。

root持有`tests/test_worker_questions_independent.py`，已写6项独立公开API回归：
原冻结资料与新Run一次继续、pending跨C02门禁/精确dismiss回执、
3种已完成坏JSON应为known失败、unknown回答跨重启不可绕锁。
目前仅准备测试，等待后端API稳定后实际执行，不记作通过；backend不得修改root测试。

## 实施中复核

frontend `ctx_642c1995dfe3`已交初始/回答/放弃lazy表单、Task问题面板、schema3严格
Run与来源校验、原IDmarker/GET-only恢复和导航保护，自报2966测试/103文件、
typecheck/diffcheck通过。root尚未最终build或生产浏览器，不能当作已验收。
backend仍实施中，代码首次路由可用后root独立6项预检为4pass/2fail：
pending question未阻C02 preview；answer真实503后更新unknown与新表CHECK冲突，
Run变run_execution_error而Call仍running、job unknown=false。精确复现已送backend。

root追加initial/answer原ID不同输入、dismiss/job跨表ID和question正文hash回归，文件现10项。
追加子集首跑initial changedobjective+旧hash错误返200已复现；其余3项因backend正改门禁，
initial execute先被自身prepared锁挡409，尚未走到预期反例，不能称三种缺陷均已确认。
另源码审查要求完整private candidate/source/messages/hash/currentScope/Call claim验证、
共用C02保守unknown分类和严格请求ID命名空间。root已暂停WIP重复测试，等backend稳定
再跑最终10项及相关回归；不把实现中临时结果、mock通过或frontend绿灯作主服务启用依据。

backend首版已回报修复并交付，root实际复跑独立10项与C02两模块合计78通过
（原Starlette提醒保留）。10项覆盖的已复现门禁/CHECK/原ID冲突均修复，
不代表ADR全部边界已有测试。root后续源码审查发现通用retry未显式拒新mode、
answer preview未验currentmodel/project/scope、冻结source/messages重复占候选额度、
非空报告/最大正文、source/Run/Call/报告完整身份与取消结算还需补强。
backend follow-up `ctx_76649ec6d74f`接原owner，要求完成新feature生命周期和边界测试，
严格旧seed新增3表空表名单；不以原10项/旧65项代替新feature覆盖。

独立verification `ctx_60d787f9d627`（task_7a2f76a643f5）已派发，同开发Run。
只拥有tests/test_worker_questions_review.py、专browser fixture/scripts/evidence，
4195/5195为其临时端口；先独立API审查/准备fixture，最终browser等root新build。
目前dist仍C02，尚无C03最终build/browser/本机启用。root与两worker已同步具体责任。

独立API首轮11项2pass/9fail遇backend同轮重构messages表示，失败多数在setup0Call，
保留为WIP不统计9种缺陷、不重复盲跑。验证另发现真实answerRun `source_run_id:null`
但mock省略，frontend会拒。root补明确现有Run列合同：新mode initial为null，
answer严格等于snapshot.reply.source_run_id，回答准入同事务写入；前端拒missing/null/
错来源，来源显示为回答继续而非通用重试，不修改旧mode合同。

frontend来源follow-up `ctx_867e3d69ad7a`已交，真实fixtures明确initial null/
answer sourceID；先重现5项准入缺口再补修，292定向/10文件、typecheck通过，
仅新mode严格，legacy absent/nullable行为保留。root已读实际校验与反例，尚未finalbuild。
verification `ctx_60d787f9d627`为有意idle等待backend稳定和最终build；其Dispatch仍open，
不是进程丢失或任务交付，不重启/重派/提前结算。backend原follow-up继续working。

root准备新私有C03启用和主GET-only脚本，绑定现主PID561949，新增3表空闲/空表检查、
原进程身份、一致backup/Store副本/原列原行比对；仅运行只读预检，idle通过且原计数不变：
1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event、C02新两表仍空。
尚未执行--activate、迁移或正式candidate/模型/测试。旧C02 PID脚本不重跑；
新脚本只复用其私有只读helper，后续真实启用须最终backend/browser gates通过。

backend补强已交，回报90定向（原独立10+新12+C02两模块68）通过。
root实跑新12/独立10/review非actualtext共39通过、3 deselected，
旧ProjectReference/TaskDetail/WorkspaceReads相关215通过，既有Starlette提醒保留。
frontend来源修复后root全量2978/103文件通过；production build含tsc通过，
index.html SHA256 `8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b`。
app244.27/gzip75.83、TaskWorkspace60.36/18.06、RunWorkspace37.75/12.81、
lazyQuestionDialog16.50/6.42、Dismiss6.71/2.92kB，初始CSS39.89/7.50；原chunk提醒保留。

review的Pi200失败曾被回报为adaptergap，root核协议发现owned fixture忽略stream=true，
普通JSON不满足SDK SSE；送回verifier修后完整20项/0skip通过，exactChat/Pi200/Pi503
各1loopbackPOST，17输入=14native+3cacheRead、cacheWrite0、processreaped、503sticky。
未修改原Pi适配器或把错误响应当成功；首轮失败保留。

root新增两个公开source边界，独立文件现12项：完整64KiB选中union已通过；
空文件被新manifest `1<=bytes`误拒，与既有snapshot和frontend0byte许可不符。
backend小修follow-up `ctx_811dd9409896`，只改0byte准入并测，不放宽大小限制。
verifier已收最终frontendbuild/hash，待此backend小修稳定后整轮productionbrowser；
root尚未C03全量Python/生产浏览器/本机启用，主仍C02。

emptyfile/公开私有bytes一致性修复已交，owner最终25定向、先前C02组合93通过；
root实际独立12+owner13+review20合计45通过（含真实Chat/Pi），已打开生产browsergate。
root后端全量已启动，记录`.runtime/operations/c03-python-full-20261130.log`；
运行中发现并单独复现旧设备执行与nested的2项失败：C03在pair/claim接入整个
TaskTurn.require_mutexes，错误阻止旧preparedTaskTurn下原本合法配对。
root要求原owner follow-up `ctx_38410d960ca1`只收窄为C03未决门禁，
保留旧配对/claim权限与异常优先级，不改旧测试接受新限制；修后跑相关模块。
全量仍在进行，最终结果待收集，不宣称通过或用修后子集抹去原失败。

browser已跑初轮，Select占位定位与重启后memory-only认证导致登录页等失败保留；
重启需显式重登录，不得用丢失会话推断问题丢失或弱化认证。后续最终sourceHashes
须绑定device窄修后的稳定源码；frontenddist未变，无需因此重build。

root全量最终为1896pass/5fail/1既有Starlette提醒，751.72秒。该轮在最后bytes一致性
小修前启动，不能标作最终源码全量绿。设备pair/claim的2回归已按C03-only窄修，
owner设备/执行/nested3模块92通过；root修后C03全部45加两旧失败/新C03设备门禁
共48项通过。剩余3全量失败均为旧C02 classifier的同一根因：
新C02build误接TaskTurn.require_ready，阻止原本允许的自身unknown只读preview。
原合同为preview200可核对、新prepare409不能执行；C03不应改变此历史行为。
root要求owner follow-up `ctx_208b41ba9510`仅在C02build接C03 require_no_lock，
原C02prepare/execute完整准入保持，旧测试不改接受409。

browser冲突marker首轮先挂载unknown/busy再改URL，旧界面被guard保留属于正确行为；
fresh blank-page直入冲突URL已验证invalid/0Dialog，未删冲突断言。
后续轮次完成11流程/23几何后遇实际ERR_NETWORK_CHANGED与lazy导入失败，保留failed
而非列作预期；临时进程/端口已关闭。最后wholepass须绑定上述C02窄修后稳定源码，
原dist/hash不变；尚无C03最终生产browser/主启用/commitpush。

最后C02只读preview窄修已交，保留原200preview/409prepare和新C03锁，
owner相关72、独立12+旧PiHTTP13通过。root实际最终19项通过：
独立C0312、旧C02 classifier3/真实PiHTTP1、旧device/nested两失败和新C03devicegate1。
原全量5个失败的修后断言均已覆盖；仍分别记录1896pass5fail与修后子集，
不推算新的全量通过总数。全部产品owner已结算，源码无待变更，最终dist不变。

browser后轮一度48几何完成但主题测试误要求六种颜色签名全不同：
固定版本gothic为双mode共享标量palette，应分别验证data-mode/color-scheme、
样式之间实际计算值和neutral/zira明暗变化，不能为让测试过而改产品theme。
该轮保留failed；后续脚本已按原theme真实合同核查，另一次网络变化仍真实失败保留。
最终完整生产结果仍待verifier；没有借单元/旧PNG拼合验收或提前主库启用。

## 最终验收与本机启用

最终独立browser执行于2026-11-30T17:07:31.750Z，status=final/
acceptanceComplete=true：18检查/48几何/54正确尺寸PNG、160份产品源码、
2份verifier与561构建文件摘要均一致。root复跑artifact审核通过，实看桌面待回答/
中文390回答确认等画面，实际loadedtheme/locale/正文与操作明确。
同一轮完成真实UI初始/回答prepare和execute各1POST丢响应后原ID GET、
freshconsent/404锁、持久问题重启、唯一新Run/报告与一次UI人工接受、
晚到Bootstrap保留草稿/consent、dirtybusy、dismiss原回执、坏DTO/hardauth、
能力/Task/model/scope漂移、冲突marker和unknown不中断原marker的新窗口Call。
4surface×3style×2mode×2width，48几何，三style颜色/font/radius真实可比；
gothic双mode固定palette与实际color-scheme分开核验，未改产品theme迎合测试。
最终外部HTTP/非预期browsererror0，两自有进程组退出、4195/5195 IPv4/IPv6均关闭，
占用端口负例保留已有listener且不虚报清理；此前失败/网络错误和superseded轮次分别保留。

实际fixture有10请求/10Run/10Agent/10Call/5报告；主问答链仅2Call，
其中提问0报告、回答1报告从pending经UI人工接受。另4报告为scope准备API审查，
不冒充4次额外UI操作。原来源Run/Agent/Call/Artifact/Event摘要未变，
选中文件hash未变、排除文件/未选历史消息/子报告不隐式进输入。
模型正文为确定fixture；HTTP/SQLite/Engine/Worker/原生Pi协议真实，
未认证付费模型质量、物理手机或用户视觉接受。

主4180原PID561949空闲经一致backup、Store副本新增3表演练、逐原列原行比对、
SIGTERM退出与worker.lock释放后，以同command/cwd/env启用PID1232042；
5173原PID1305022保持。备份
`.runtime/backups/before-worker-questions-20261130T171816Z/`目录700、文件600、
Git忽略，不导出正式正文/截图/环境/摘要。旧PID脚本不可重跑，不热覆盖主库回退。
新cap worker_questions_v1=true，原6Run仍schema1；8项主GET-only桌面/中文390
打开未确认新Dialog/关闭/Escape/focus/无overflow通过，无POST或正式candidate/model/test。
浏览器后再逐原列原行比对不变：1Project/1Task/6Run/1Model/18Agent/17Call/
6Artifact/157Event，原Workflow保留，旧prepared/modeltest、C02两表及C03三表均空。

root全量最终1896pass/5fail/751.72s，保留已修门禁过宽的原失败；
修后device3模块92/C02相关72及root最终19均通过，另root完整C0345、
旧读取seed215与独立review20有各自执行时点。前端最终全量2978/103文件、
production build/tsc通过，旧Starlette/chunk提醒保留。不拼接总数为新全量绿。
本批只关闭C03单Worker有界首片，待接入C02多Worker提问/更广人工决定。
19包和历史119/9/110保持；下一步先定该整合合同，再推进C04显式Task验收。

提交前只读核对26份Markdown/279本地链接有效，119原行与110未完成索引逐字保持，
私有runtime/DB未暂存。完整cached whitespace检查仅提示保留的首轮原始pytest失败日志
`api-round-1/output.txt`和`junit.xml`中的工具自带尾空格；不改写原始证据，
源码/文档及其余文件另行排除这两个raw日志检查。最终artifact/source/build审计仍通过。
