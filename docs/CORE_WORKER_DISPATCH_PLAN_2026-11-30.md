# C02 持久 worker 派发首个切片

日期：2026-11-30，Asia/Singapore。起点`27393bf`，C01已提交并push，工作树干净。
用户再次“继续”，本批进入C02。合同：
[ADR-0041](decisions/ADR-0041-durable-bounded-worker-dispatch.md)。
状态：首个本地只读切片已验收并本机启用；C02更广范围仍部分，19待办包计数不减少。
下方实施过程保留当时失败与待办；当前结果以本节及文末最终记录为准。

## 当前交付结果

同Task两个独立冻结worker、真实持久claim/Call/报告、部分失败与unknown原ID锁已交付。
[最终生产证据](../frontend/evidence/worker-dispatch-2026-11-30/final/README.md)
为15检查/24几何/24PNG，三style双mode、英文1440/中文390，外部HTTP和最终错误0。
root完成一致备份/Store副本演练/原列原行比对/优雅退出锁释放后启用PID561949；
主4180/5173的8项GET-only检查及之后再次原行比对通过，新两表为空。
没有正式模型调用、新候选、Run或测试；真实付费模型效果、多实例、远端和中途提问另列。
提交与push以本批Git回执为准。

## 可见交付

在同一Task明确配置两个只读worker，各自目标/模型/资料冻结，一次确认后真实派发。
每个worker有独立Dispatch attempt、Agent/Call/报告与错误/unknown证据，父Run统一预算
和取消。准备不调用模型；丢响应/刷新只核原ID，未知不能另开入口绕过。
现有C01 schema1不变，新模式用schema2合同；不隐式给新工具、Shell或原项目写入权限。

不是把现有研究Agent卡片改名：需要真实持久派发/领取/结果账本、独立冻结输入和幂等回执，
并能在部分失败时保留另一个worker的可核查成果。首版每worker一个只读模型请求，
没有隐藏planner/synthesis或自动重试。跨实例、远端、长期会话及C03提问另列。

## 分工与进度

| 切片 | 所有者 / 状态 | 验收 |
| --- | --- | --- |
| 合同与集成 | root / 已验收并本机启用 | schema1不变、schema2有限模型、冻结/预算/unknown/报告验收边界 |
| 派发与执行 | backend / 319相关、164子集、69及后续257通过 | job/attempt/claim/模型Call/报告、重启与逐入口门禁 |
| Task/Run体验 | frontend / 全量2813、最后118定向、tsc/build通过 | 两worker确认、prepare/execute/GET/discard、同Run状态和证据链接 |
| 独立验证 | root14、生产15、主GET-only8通过 | 零调用准备、并行/部分失败/unknown、权限锁、实际浏览器与原行不变 |

先并行backend/frontend，之后独立验证，避免把worker自报完成当成产品验收。
本批不自动配置真实模型或部署远程入口。

开发Orca Run：`run_4fdbf547254b`；backend `ctx_c84d1dac6bd3`，
frontend `ctx_13cbcac6f758`，共享checkout按路径分工。已确认新增
`worker_dispatch_jobs/worker_dispatch_attempts`在backend授权范围；前后端DTO按ADR冻结。
模型服务曾返回并发限制，worker仍重连，未判作退出或重新启动同一任务。
root在实现Agent收尾后安排独立验证；不把开发Orca派发计入mybot业务执行。

## 实施中审查

root与frontend交叉发现Job多余字段、Run.context键名及RunDetail summary复用Job的不一致，
要求backend回到冻结DTO，不放松前端解析。root继续检查child claim重复调用、privatejob与
实际Run模型/预算绑定、运行中Call关联、unknown判定/单调锁、取消未启动worker、恢复入口
和文件union快照。串行失败不重放原请求，但同一live parent已确认的未启动兄弟请求仍可执行。

root拥有`tests/test_worker_dispatch_independent.py`，目前7项独立API回归。
首轮6项3pass/3fail：其中取消后worker仍queued、10共享文件按总条目20误拒是产品缺陷；
另一个失败是测试在Task创建时就给90KiB而被既有校验拒绝，已改为Task保存后增大自有fixture。
没有因此放宽产品资料上限。追加完整64KiB共享源不重复占候选体积的检查；
不把首轮或worker自测当作最终验收，source仍在修改中。

frontend首版12client测试/全量2793/tsc/build已回报；root发现prepared重开未hydrate config、
确认页未显示实际manifest/budget、editable Reactkey重挂焦点等问题，已送回补组件回归。
follow-up dispatch `ctx_5075e38b60a9`；原frontend dispatch已结算，backend原dispatch继续。
保持当前本机C01及19包待办数，本批尚未启用或提交。

## 集成验收中

backend已修上述合同/生命周期问题并交付共享私有源bank、owner-CAS/逐Call原子关联、
完整private Run身份核对、known取消/保守unknown与结构/设备/请求ID门禁。
root7项独立API回归已通过；frontend补11项组件交互回归，最后23定向/tsc通过。
root最终production build通过：app243.65/gzip75.67kB、RunWorkspace41.94/14.06、
WorkerDispatchDialog15.67/5.77、共享worker-dispatch43.99/12.62，
初始CSS39.89/7.50；既有chunk提醒保留。

root全量`MYBOT_REQUIRE_PI_RUNTIME=1 .venv/bin/python -m pytest -q`为
1812pass/3fail/1既有Starlette提醒，654.16s。失败均为两个旧disposable seed的精确
schema白名单遗漏新增2表（project_references/task_detail/workspace_reads三项），
不是产品运行失败。backend follow-up `ctx_3da521973e1c`只补精确白名单与空表约束，
保留marker/path/symlink/拒绝二次写入保护，再跑相关模块；未将初次全量标作通过。
root记录的12个backend源码摘要在全量前后相同，不因只修fixture重复整套回归。

独立verification dispatch `ctx_dc5b72546bbb`，task_6d9aadc15552。
首次模型服务繁忙使其turn失败，但Dispatch保留且liveness live；未新建或替换worker。
实现Agent结算后释放并发，root已向原Dispatch发送恢复指令；source/API复核及最终
production浏览器仍须实际结果，不以排队或恢复指令当作验收。主服务仍未启用C02。

后续fixture精确白名单修正与4项非空新表拒写回归已完成，相关3模块215通过；
没有修改产品代码或放宽原seed保护。随后root新增HTTP502/503及Pi rejected+502的
实际API分类回归，初次1pass/3fail，独立审查也确认过宽known-rejection判断。
backend follow-up `ctx_4747a15f936c`仅修改C02分类与测试：5xx/408/499、缺失/冲突
状态保持unknown；明确4xx拒绝或可信preflight证据才known，并从落盘Call诊断结算。
相关257通过，旧Pi/Provider/Engine不改。root最终独立组合14通过（含真实锁定Pi SDK
对自有HTTP503、Chat兄弟200、exact2POST、保留报告与重启后原ID锁），既有Starlette提醒保留。
这不是全量重跑后的总数；此前全量与fixture修复、最后分类器复验分别保留证据。

root又发现frontend真实wire与mock样例偏差：snapshot worker合同没有`model_id`，
旧client样例spread config把该字段带入，未能检出真实预览将被拒绝。
follow-up `ctx_5d58c4c207fe`修wire键、Run summary unit与逐行Agent/Call/Artifact
关系校验，并补unknown已知Run结果访问链接；本段修正后需重新build，前一轮dist不是最终版本。
独立browser任务已明确分离为`ctx_a96ece149600`，只交实际production浏览器/证据/清理，
不再以单元测试回报代替浏览器交付。4197/5197与证据路径保留给该worker。
当前仍未有C02最终浏览器、本机启用或提交push。

frontend此次turn失败已从原Dispatch transcript确认是account concurrency limit；
worker-show为ready/live/idle，原任务未结算。root向同一Dispatch发送恢复指令，
不创建替代任务或更换模型；browser独立任务继续准备fixture/脚本，最终验收等待新build。
root准备新的私有C02启用脚本，绑定当前主PID3168126，新增两表空闲/空表校验、
一致备份、Store副本演练和原列原行比对；尚未执行启用，不重跑旧C01 PID脚本。

## 真实浏览器证据复核未通过

frontend wire/Run关系/unknown链接修复后，root最终前端全量2813项（98文件）、
tsc与production build通过。构建app243.65/gzip75.67kB、
RunWorkspace42.74/14.22、worker-dispatch43.96/12.62；原chunk提醒保留。
命令参数未缩小Vitest范围，实际执行的是全量，不能把它记作只有定向测试。
root最终14项后端独立API/真实Pi HTTP回归再次通过；一次误用未安装的裸`python`
语法命令失败，随后使用项目`.venv/bin/python`完成语法检查，没有安装依赖。

browser首批交13检查/24几何/24PNG，但root审查未接受其完整验收声明：
主题仅写localStorage后做hash导航，缺刷新与实际style/mode准入，标注dark/中文的截图
仍为英文浅色；多张dialog仅显示原地址恢复错误，不能代表prepared完整事实。
prepare/execute丢响应通过rawfetch与手改history，404仅裸fetch状态码，
未覆盖真实按钮、UI原ID锁与freshconsent；unknown报告访问也未点击实际新窗口链接；
dirty/busy导航未执行。HTTP/SQLite/worker基础事实和模型隔离证据仍可单独参考，
不能据此宣称这些未测的UI合同已通过。

root向原browser发补正follow-up `ctx_4f2f2d59d439`，要求保留旧证据为superseded、
补真实UI流程/主题计算值/导航/新窗口结果读取/严格清理。原frontend诊断follow-up
`ctx_c6af30d52094`分析地址恢复错误，仅必要产品修复与回归；两任务仍按原所有权协作。
若产品变化必须再次build和最终浏览器，主服务仍C01、C02未启用、尚未提交push。

frontend已定位地址错误路径：已保存prepared从Task读取传入Dialog initial，
onRequestId仍以replace写地址；当前history无本会话stamp时共享guard正确拒绝replace，
dialog因此不读取原请求。拟修复限于精确同Task/request marker已存在时直接确认，
确需保存地址时通过原guard明确push，不覆盖unmanaged条目、不推断跨文档目标。
replace失败也可能来自其他dirty/busy/traverse阻止，不能无条件绕过。
该诊断已同步browser；当前只完成定位，尚未记作修复/最终验收。

地址恢复首修已交，frontend回报62定向/tsc通过；root审查发现helper对
`currentRequestId`非空且不同仍会尝试replace，要求保持原ID并立即拒绝，不调用导航。
补正任务`ctx_8f8a3336d56c`，另修同处缩进；仍待最后检查/build与真实浏览器。

最后ID冲突补正已交：不同原marker立即拒绝，不调用push或canOpen；
root复跑6文件118项（TaskWorkspace/Worker client/dialog/facts/导航guard/history）
全通过，production build内tsc通过。新dist生成于本地2026-11-30 19:11后：
app243.65/gzip75.67、TaskWorkspace51.00/15.85、RunWorkspace42.74/14.22、
WorkerDispatchDialog15.88/5.88、共享worker-dispatch43.96/12.62kB，初始CSS39.89/7.50；
旧chunk提醒保持。已通知browser补证任务使用此版本，不能复用前一轮无效主题/恢复截图。
这次118是最后定向结果，此前2813全量保留其当时源码范围，不推算新的全量通过数。

browser继续补证时先上报lostprepare reload仅intro/原ID，root要求exact GET网络记录，
并派原frontend诊断`ctx_63b0f4b515f0`，不凭症状直接改产品。随后落盘较晚报告
`final/verification.json`（generatedAt 2026-11-30T11:34:10.855Z）已通过真实UI
lostprepare/freshconsent/404/lostexecute，且首张prepared完整；其最终Timeout在
后续geometry换轮次，dirty/busy导航和unknown新窗口仍未完成。该报告明确
acceptanceComplete=false、仅2几何/2PNG，不能与原13check/24PNG混合成通过。
root已要求两worker对齐轮次/网络/DOM，修runner的geometry.surface被spread覆盖、
实际主题计算值/等候和遗留未测项；当前dist仍为19:11后版本，不假定另一个修复已存在。
最终验收、本机启用及提交push继续待完成，原C01服务与主数据保持。

## Root 独立恢复复现

browser后续记录exact GET200/full candidate仍上报中文geometry恢复失败。
root使用独立4203临时夹具、当前production dist、仅准备不执行，分别跑
英文neutral/light1440、中文neutral/light390、英文gothic/dark1440、
中文zira/dark390，4轮均恢复完整prepared事实与freshconsent，模型请求0、
pageerror0；临时child已退出，Orca端口核对4203/4197/5197均不监听。
私有脚本/报告位于`.runtime/operations/`，不是正式业务数据或最终24几何证据。
初次自有fixture因Task goal短于8字符返回422，修fixture后再跑；cleanup最初ESRCH
错误也已按实际exit/signal与进程不存在修正，未放宽产品校验或接触主库。

root确认runner至少三处确定问题：preparedFacts在中文仍只等英文标题；
错误diagnostics复用等待前的text而非失败时DOM，误报仅intro；
unknown新窗口链接在主动离开Dialog进入global Run后才查找，而链接实际在Dialog。
browser原任务补正follow-up `ctx_cc4cfe64b7c0`已收到精确定位，需补中英定位、
即时DOM、原Dialog点击newtab和真实dirty/busy保护；没有因此更改产品或再build。
当前首片仍未最终验收/启用，119历史基线与19包计数保持。

后续browser轮次2026-11-30T12:39:44.076Z已通过14检查、24几何/24PNG，
root查看实际gothic/dark中文390和zira/light1440，主题、语言、完整prepared事实正常，
computed颜色/font及后代overflow均有记录；仅保留unknown新窗口缺口。
root发现此路径在已打开prepared Dialog时用旁路API执行，等待settle后仅goto完全相同
hash，未触发Dialog重新GET，仍读旧prepared状态；并非新窗口链接实现缺失。
要求原marker显式reload/GET-only核对applied+unknown后再点击，不重复执行。

root独立4203追加unknown核验已通过：一次执行后exact2模型fixture请求/2Call/1成功报告；
原marker reload后中文390 Dialog出现target=_blank，实际点击新窗口、展开Run账本可见
unknown和成功报告；原页marker不变、Execute/Discard控件0、源hash不变、临时child退出。
这是定向独立证据，不把此前缺口轮次冒充完整终版；browser仍在同任务补最后整轮。

用户再次“继续”后，root核对主PID3168126仍空闲，原业务计数与此前一致。
较晚browser轮次已实际通过unknown新窗口，接下来却尝试在原unknown/busy页面
同document跳转global Run，被共享guard按合同阻止，等待run-execution超时。
已要求原页保留锁，后续读取在popup或同context新page继续，不能放宽保护来使runner通过。
当前实现不需因此修改/重build；browser继续其原Dispatch，root待最终完整轮次后启用。

## 最终验收与本机启用

最终browser为2026-11-30T13:14:42.640Z，status=final、
acceptanceComplete=true、15检查/24几何/24正确尺寸PNG、errors/external/遗留缺口均0。
同一轮完成真实UI丢prepare/execute各1POST后原ID GET、freshconsent、404锁、
dirty Escape/busy preview、partial503保留兄弟报告、原unknownDialog新窗口、
漂移409/放弃、坏DTO与hardauth、三style双mode/1440/中文390。
实际4fixture请求/4Call/4attempt1、并发峰值2、3报告、源hash不变，child与4197/5197均退出。
模型正文为确定fixture；HTTP/SQLite/Engine/Worker与UI真实，无付费效果认证。
旧13check和后续不完整轮次保留且标superseded，不拼接成最终通过。
最后仅修runner失败状态/未启动cleanup空指针及可复现命令输出，未改产品或重build；
occupied-port定向验证拒绝占用4197、0请求、原listener保留，不虚报端口已停。

本机原PID3168126空闲后，一致备份到
`.runtime/backups/before-worker-dispatch-20261130T132137Z/`，
目录700、DB/log/私有回执600、Git忽略。Store在副本加两表、原列原行不变；
核原command/cwd/env与进程身份，SIGTERM退出、4180与worker.lock释放后，
以同command/cwd/env启动PID561949，5173原进程1305022保持。
worker_dispatch_v1=true，原6Run execution仍schema1；8项GET-only桌面/中文390可打开/
关闭新Dialog、Escape恢复焦点、无overflow/外部HTTP/pageerror或任何POST。
浏览器后再逐原列原行比对一致：1Project/1Task/6Run/1Model/18Agent/17Call/
6Artifact/157Event，原Workflow保留，旧prepared/test表及新增job/attempt均空。
没有正式candidate、模型请求、测试或Run新增，不导出原正文/截图/环境/摘要；
旧PID操作脚本不可重跑，不热覆盖主库回退。

最终后端口径仍为初全量1812pass/3fixturefail，修复fixture215、分类器相关257、
root独立14分别通过；前端全量2813在最后marker修复前，之后118定向/tsc/build通过。
不把这些数字相加或冒充新的全量绿色结果。历史119/9/110和当前19包保持；
本批只完成C02本地首片，下一核心为C03提问/人工决定合同。
