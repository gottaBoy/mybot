# UI 迭代记录

更新日期：2026-12-06（本批Asia/Tokyo，以下历史日期和时区原样保留）。

原则：每轮先聚焦真实研发操作，保留前后截图、技术检查和用户反馈；自动检查通过不等于用户体验或视觉通过。

## 最新：采用研究方案准备实现

2026-12-06 P2在Task成果页增加明确交接入口，要求选择1–2份同Task已接受报告，
显示实际采用正文、审查与原Run来源，再核对原文件/checkpoint、可写路径、测试和预算，
重新确认后才执行。Run同树展示冻结来源，原消息和未选报告不会暗中发送。
busy/dirty/Escape/原ID未知恢复/能力撤回/401合同保持，无新通用primitive或样式分叉。

前端122文件/3476/typecheck/build、生产round07七流程/12实际主题尺寸/13PNG通过：
真实报告UI接受→键盘选择→lost prepare原ID/fresh consent→撤销拒绝→discard→
重新接受/选择/确认→隔离fail/fix/pass→精确来源/真实Diff；原文件保持，四模型响应为fixture。
三style双mode、1440英文/390中文/reducedmotion，source/build/verifier摘要保持，
owned4199退出。早同模型Worker误拒绝已修4回归；fixture GET/冷加载/早视口采样失败分轮保留。
结果见[记录](CORE_CODING_REPORT_HANDOFF_2026-12-05.md)与
[证据](../frontend/evidence/coding-reports-2026-12-05/README.md)。
后端2512全量／原行保持的受控本机启动已通过；用户视觉／真实Provider效果仍未认证。

## 最新：任务首屏与精确下一步

2026-12-05按P1在原Task树前置保存目标/验收摘要、当前工作与精确原请求/问题/成果入口。
执行方式同AppButton树收进native details，不新增vendor组件，完整Task验收仅review编辑；
四旧视图/URL、dirty/unknown/原ID与确认合同保持。
同SQLite快照读事实，不用前端最新Run猜可以开工；错误和刷新期阻止新准备/旧点击。

最终3435前端/2483后端/typecheck/build、生产round04九流程/12实际主题尺寸/12PNG通过。
三style双mode、1440×900英文/390×844中文/reducedmotion均首屏目标与主动作可见，
fixture手机目标top185px/主动作bottom495px；真实研究、原prepared、待答、
隔离fail→pass、unknown timeout/503/wrongTask/401均有证据，读取交互0POST。
六模型回复为本地fixture，原文件保持；source/build/verifier前后相同，owned4199退出。
早焦点保护、刷新时序和中途源码变化导致hash gate失败各轮保留，不拼成最终通过。
主受控启用后原行不变，真实手机宽度主动作bottom521px，0写且原Task仍unreviewed/unknown，
不是已解决原未知操作或用户已接受体验。见
[交付](CORE_TASK_WORK_SUMMARY_2026-12-05.md)和
[证据](../frontend/evidence/task-work-summary-2026-12-04/README.md)。

## 最新：从调用明细回到任务交付设计

2026-12-04用户指出“看不懂做了个什么”，要求重新认真设计。
本轮[任务交付方案](PRODUCT_DELIVERY_DESIGN_2026-12-04.md)是设计提案，未改应用：
任务首屏先目标/当前事实/阻塞/一个主动作，执行方式进入按工作目的安排；
完整验收表单进入成果上下文，研究报告须明确冻结交给coding，再接实际测试/交付/返工。
源码与orca-cli独立页只读核对现状：390×1000顶部9操作、标题约411px、任务目标top约1689px，
原Task仍报告未接受与未决操作阻塞。没有点击业务写动作、运行模型、修改正式数据或复制UI。
本次不声称新首屏/三视图已实现，也不是模板采用或新浏览器回归证据；
实施验收与用户可理解性检查在P1–P3实际完成后单独记录。

## 最新：Run用量汇总与调用定位

2026-12-04沿原调用页接入Agent／原请求模型／Harness三维汇总与精确Call筛选。
复用AppSegments/DataTable/Button/Badge及同一Token树，lazy加载，不新增业务API／执行权限。
报告分母、真实零、未知、cache输入子集、已记录Call毫秒合计与未知费用分开呈现，
不把前轮复用Agent当成本轮消费；损坏/失效来源不是零或成功空态。

最终117文件/3370前端测试、typecheck/build和生产round07五流程/12实际主题尺寸/12PNG通过。
桌面缩短表头、加宽短ID列后全列文字可见；中文390仅表格局部横滚，
手机Tab到右侧来源筛选会自动滚入视野。三style双mode/reducedmotion与文字/图标各自边界均验。
早夹具/native dialog/返回值失败、旧布局round05通过和round06误判图标扩展区分别留证。
主原6Run/17Call校验及1440/390实际呈现通过，0写请求，两次主原行保持，
4180/5173不重启。完整C07、真实Provider/账单与实体手机尚未完成，也不代表用户视觉批准。
见[交付](CORE_RUN_OBSERVABILITY_2026-12-04.md)与
[证据](../frontend/evidence/run-observability-2026-12-04/README.md)。

## 最新：实际测试过程与证据入口

2026-12-02将原始/继承/人工核对基线和逐轮验证直接展示在Run页面，
结果、实际测试数、失败/错误/跳过、耗时/退出码与精确证据分别对应真实记录。
最近测试遇新validator运行中不再显示旧通过；缺回执计数未知，缺失/损坏不伪装成空态。
查看成果不发模型/测试/POST，Run切换或同Run证据损坏后的旧点击拒绝。
报告审查/Task验收权威不改；本片是已有研发流程可观测性，不是新删除/依赖/worktree权限。

同一Astryx表格在桌面展示全部数值列，手机保持局部滚动；采用组件原有具名focus目标，
Tab到右侧证据按钮自动带入视野，方向键在移动模拟中不稳定，未宣称通过。
首轮截图桌面列过宽、外层额外焦点和验证脚本resize等待/Orca焦点保护失败逐轮保留，
中间窄证据不替代最后生产轮。前端最终115文件/3306、typecheck/build通过。
最终round09为6流程/12实际主题尺寸/12PNG，source/build/verifier前后一致、
owned4198退出；两真实隔离Run由API-only fixture设置，历史查看和证据动作0POST。
主4180/5173 PID保持，新前端模块和1440/390只读通过、原记录逐列逐行不变；
正式6旧Run均研究，没有为显示新表插入示例。见
[最终证据](../frontend/evidence/coding-test-history-2026-12-02/round-09/README.md)。

## 最新：隔离新增模块与真实接续

2026-12-02 C05在同一研发Dialog加入“新增文件”，保留多行编辑、自动纳入本轮可写路径、
冻结预览的缺席路径，以及capability撤回后只能原ID核对/放弃的状态。旧schema1仍可读，
新schema2在原成果查看器中展示，Run标出实际声明范围。没有第二套页面或主题样式。

最终113文件/3253前端、build和Orca生产6流程/12主题尺寸/12PNG通过。界面实际创建模块，
真实隔离fail→fix→pass后用原检查点picker启动第二Run，新基线/新修改再次测试并产增量Diff。
原ID丢prepare响应/刷新/fresh consent、三style双mode/英文1440与中文390、实际applied
theme/locale和宽度通过；原文件/宿主缺席路径保持。首轮清理、登录reload、原生dialog选择器、
Orca字符串回值均属于验证脚本问题，分轮保留；round05窄流程不冒充最终round06。
原4180空闲/一致backup/副本演练/原行比对后启用PID3785175，5173原进程保持；
无主模型/测试/Run/Decision。见`frontend/evidence/coding-new-files-2026-12-02/`。

## 最新：Task级交付验收闭环首片

2026-12-01 C04沿Task heading、Artifact review、任务列表/Inspector呈现独立交付验收状态，
依据当前精确任务要求、source Run、报告审查、Diff、实际测试证据和Task scope计算；
明确notes和fresh consent后保存独立人工accept或request changes decision与原ID回执。
decision immutable、revision可分页；旧结论遇来源/要求/报告/测试/scope变化显示stale，
而不是把accepted贴到新证据。返工操作仅导航至同Task conversation，不填草稿/发模型。

旧Artifact决定、Run状态、Task-plan依赖criterion和未来执行权限不改；验收不是自动完成Task，
不能绕unknown/active/retired gate。真实production Task的C04读取为unreviewed，当前报告
changes_requested及历史unknown锁阻止accept，系统没有替用户新增decision/恢复Call。

前端112文件/3233项、类型/build，后端91专项/512旧合同回归、independent HTTP/coding/group
review51项通过；独立最终生产浏览器14流程/24几何/26PNG，涵盖实际coding fail→修复→pass、
报告先审、接受→刷新/历史→返工→新source stale→fresh review、回执/CAS/navigation/auth/
迟到数据及三style/双mode/1440英文/390中文。round02发现并修复实际生产timestamp解析bug，
所有失败轮次保留，round09使用新build且hash前后相符；无付费模型/外部HTTP/实体手机证据。
见`frontend/evidence/task-acceptance-2026-12-01/round-09/README.md`。

主4180从PID2692557经空闲/一致backup/Store copy迁移演练/原列原行比对和优雅重启启用
PID2069102；5173原进程不变。主只读和浏览器后原行再次一致：
1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event，验收表为空。
私有备份路径、模式和结果见CORE_TASK_ACCEPTANCE_PLAN；不进Git/不导出私有内容。

## 最新：看不到变化的用户反馈

2026-12-01用户指出“没看到有什么变化”。检查实际主入口确认新能力已加载，但默认任务列表
和6个正式旧Run没有变化，问答派发只是一项Task详情操作；不能把技术交付当作完整产品体验。
本批限定整改可达性：桌面/手机行显示“工作区”，Inspector首先进入Task而非旧Run，
Task首先高亮真实双Worker问答入口，旧研究/研发/运行查看动作和授权门禁不变。
没有加入假Agent、示例成果、进度或自动模型请求，也没有重新设计全工作台。

前端3111/108文件、构建和新入口生产fixture12路径/24PNG通过，三style双mode、
1440英文/390中文、列表→详情→精确Task→原Dialog→Escape/focus均核对；
0modelcall/0业务写入/0外部HTTP/0browsererror，进程/端口清理通过。
首轮暴露手机行遗漏与runner退出处理错误，失败独立保留，完整重跑未拼图。
主8GET-only及原列原行不变再次确认，见
[证据](../frontend/evidence/task-entry-2026-12-01/README.md)。
这是入口整改的技术证据，不是用户认可新视觉或整体研发目标完成。

## 最新：持久问题与回答后继续

2026-11-30同一Task新增“可提问研究”、真实问题/原因/来源Worker/Run/Call和回答/放弃。
模型阶段成功与“需要回答”分开，问题不能当最终报告；新回答Run冻结原资料/回答和独立
预算，重新确认才执行，报告复用原人工审查。丢响应/404原ID、known准备放弃、
unknown新窗口及dirtybusy保护沿同一Astryx业务树，不改双Worker或旧schema合同。
实际初始/回答Dialog和问题/回答Run四surface，共48主题/尺寸几何与54最终PNG；
18生产检查、英文1440/中文390、实际loaded颜色/font/radius、主8GET-only及原行不变。
见[最终证据](../frontend/evidence/worker-questions-2026-11-30/README.md)。
保留真实wire来源NULL/mock省略、初始门禁过宽和浏览器夹具/定位/网络失败，不用旧图拼通过。
模型为fixture；没有物理手机、付费模型质量或用户已接受最终视觉的认证。

## 最新：双worker独立派发与结果核对

2026-11-30同一Task增加两个明确worker的目标/模型/资料/预算确认，prepare不调用模型；
重开恢复冻结事实并清consent，unknown原ID保持锁且能新窗口查看已有成果。
Run账本按实际attempt/Agent/Call/报告对应，不再显示虚构的Planning/Synthesis阶段。
共享Astryx表单/导航保护/Token；修prepared未hydrate、editable key失焦、wire样例偏差、
行身份关系和未管理history原地址恢复。旧证据无效主题/中英定位等已分离保留。
最终15生产检查/24几何/24PNG、三style双mode/英文1440/中文390，主8GET-only与原行
比对通过，见[最终证据](../frontend/evidence/worker-dispatch-2026-11-30/final/README.md)。
模型为fixture，界面技术验收不等于付费模型效果、手机真机或用户视觉接受。

## 最新：Pi只读工具Run

2026-11-29同一Task增加显式Pi模型/文件/预算选择、准备与执行分开确认、原请求核对。
Run复用原报告审查，另列逐次模型Call与安全工具事件；未知结果锁与失败分别表达。
入口、对话框和审计使用已有Astryx包装与Token；两独立开发/生产fixture各10检查，
共45最终PNG与24几何样本，三style双mode/中文390通过。原文件hash保持，
未知execute/prepare原ID核对、freshconsent与discard均实际走HTTP/SQLite/SDK。
修复StrictMode cleanup后无法重开核对的缺陷并补测试，保留早期失败；
证据`frontend/evidence/pi-tools-2026-11-29/`。主只读正常且原行一致，
不等于真实Provider效果、物理手机认证或用户已接受最终视觉。

## 最新：嵌套任务与独立收尾

2026-11-27同一Task页面可以同时显示上层归属/祖先前置、本层子计划和验收条件。
每项显示真实当前review与可执行理由；父自己的Run/人工接受独立，不用子通过伪造父完成。
新scope撤销旧确认但保留草稿，已知prepared可单独放弃，未知结果始终按原ID核对。
放弃确认保留消息与候选，Escape返回且恢复焦点，手机用同一Astryx层。
最终9nested/6discard/58综合/8主只读检查通过；81fixturePNG、三style双mode/
英文桌面与中文390见`frontend/evidence/nested-plans-2026-11-27/`。
只证实应用行为，模型回复是fixture，无真实Provider质量或真机认证。

## 最新：固定 Node.js 研发验证

2026-11-27在原研发Dialog加入Node.js node:test；源码/测试路径编辑不因切profile丢失，
比较/预览/consent重新核对，能力撤回仍可原ID核对或放弃。Run展示实际profile和测试项，
不把parent/subtest混称叶级项，也不把旧Python回执重写。
三style双mode/英文1440与中文390、真实fail2→fail1→pass4和成果下载已验收；
全页截图先归一滚动位置，旧未归一画面单独保留，没有修改产品布局遮盖。
证据见`frontend/evidence/coding-node-2026-11-27/`。模型回答为fixture，
实际隔离/Node/HTTP/持久化是真实行为，仍无真实模型质量或真机认证。

## 最新：目标拆成真实任务与依赖

2026-11-26在Task目标/验收中增加固定拆解编辑器及真实子任务列表，沿现有Task工作区
完成执行、报告审查和下一项工作；没有另建任务演示页、假Agent/百分比或静态连线。
同Project子任务有明确目标/验收/文件，当前前置报告状态与运行原准入分开显示。
未知创建原ID GET、错误读取阻止新执行，草稿离开保护复用原导航；长表单底部补取消。
三style双mode、英文1440/中文390和真实FakeProvider链路见
`frontend/evidence/task-plans-2026-11-26/`。模型、单元与浏览器证据不等于真实模型效果或真机认证。

## 最新：继续上轮代码实现

2026-11-26在原“研发实现”中增加原项目/代码检查点选择与本轮要求。
资料核对显示继承代码、原始基线、源Run/Artifact，准备后重开不复用consent。
Run原来源和累计/增量补丁分开，round0按实际起点区分“继承代码基线”与“原始基线”；
检查点按结构化文件查看/JSON导出。三style双mode与中英390复用同一Astryx树，
没有把失败源的代码快照当作测试通过。证据见`frontend/evidence/coding-continuation-2026-11-26/`。

## 最新：从前轮真实成果继续

2026-11-26在原Task下一轮确认向导增加显式成果选择；报告/Diff/真实测试结果可作为
下一研究Run输入。先选候选、再核对实际正文与来源、再确认模型/资源，未核对不能前进。
准备后冻结，Run上下文展示原来源；没有自动历史、补丁自动应用或新编码执行权限。
同一Astryx树和语义Token，证据/失败保留于`frontend/evidence/core-continuation-2026-11-26/`。

## 最新：核心研发实现与测试

2026-11-25用户反馈“感觉像玩具”，随后授权隔离代码修改与允许的测试。
本轮补Task实现→精确资料/模型/权限确认→真实修改/测试/有限修正→Diff与实际证据，
保持Astryx/同一业务树；原研究声明改为“本次只读”，新cap全局为“受控研发”。
浏览器发现并修复coding阶段按旧index误标，改为实际key/顺序/Agent成员；
保留基线与中间失败，最终测试通过和人审分开。Diff/test JSON实际导出。
三style双mode/390中英、实际补丁、测试和graph见`frontend/evidence/coding-core-2026-11-25/`。
sticky整页截图反例保留，归一window/header位置后只读重拍，没有修改布局掩盖。
模型响应用fixture注入，执行/隔离/测试真实；不是付费模型效果、真机或用户满意度认证。

## 最新：保持 Astryx，研究 Zira 与多样式

用户先授权学习 Zira 排版，后明确要求学习其列表/搜索/操作和相同配色，仍保持 Astryx。
已按此更新根 AGENTS，不再维持“不能参考 Zira 配色”的旧限制；该例外不覆盖其他兄弟
项目、凭证/数据库或引入另一套 UI 运行时。用户指出全局快速查找应在顶部，现已移到顶栏。

同一组件树支持八种样式与独立明暗/语言/密度。三名研究 Agent 分别完成交互、数据、
管理配置专题，主 Agent 汇总为 [研究总报告](ZIRA_FRONTEND_STUDY.md) 和根规则。
借鉴重点是操作层级、URL/草稿、真实副作用、缓存与权限、版本/发布，不照搬占位动作、
假历史、吞错归零或未经证明的乐观成功。

当前多种业务视图仍为既有只读流程/API 的适配，不是企业 SSO、任意工作流、全 JQL、
团队权限或真实第三方接入验收。可见性/动作/错误和跨主题浏览器证据以进度日志为准。

## 最新：Astryx 业务工作台

用户要求重新分析当前项目并采用 Astryx。当前实现不再以“迁移边界”和指标卡为首页：
改为任务列表、项目上下文、状态筛选和直接任务入口；详情集中呈现阶段、Agent、
调用和成果。采用 Astryx 发布包及项目自有包装层，不借用未授权兄弟项目 UI。
保留 `web/`、V1/V2 和模板工具，不将这轮实现称为用户已接受的最终视觉。

当前切片、逐层来源、实际能力及迁移缺口见
[ASTRYX_WORKBENCH_REASSESSMENT.md](ASTRYX_WORKBENCH_REASSESSMENT.md)。
本轮截图使用明确隔离 fixture；桌面/手机、明暗与语言检查是技术验收，不是真机、
跨设备授权或用户满意度证据。

## 1. V1 反馈

用户明确评价“太丑了，不高级”。

记录的设计问题：

- 通用后台列表和大量细分隔线，缺少研发工作空间的组织。
- 小字与低对比内容过多，任务、调用、成果之间层级不足。
- 静态布局虽然能展示信息，但主要操作路径不够直接。

V1 仅保留作对照，不作为当前视觉基线。

## 2. V2 第一轮：两个关键画面

用户进一步提供 Cyrene-Agent、DeepSeek Super-agent 等公开参考，并要求“不断迭代，UI 体验要加强”。

本轮提案：石墨色双栏研发空间。不是复制参考页面或陪伴人格；主题与布局仍待用户确认。

### 任务工作区

- 默认打开任务，不以泛化仪表盘或营销首页作为第一屏。
- 左侧工作记录、Agent 分工和计划，右侧直接检查候选代码或测试。
- 原始目标、计划按需展开，避免已知背景挤占当前结果。
- 固定输入区与主工作区分开；输入禁用，不误导为真实可执行应用。
- 执行结束、验证失败、人工待审查继续分开表达。
- 未通过验证时应用变更禁用，保留真实动作边界。

### 调用分析

- 保留时间线、调用归属、失败尝试和用量未知状态。
- 全部、失败、模型、工具可实际筛选静态记录。
- 失败行进入详情并关联重试，不能把所有调用都指向同一个错误。
- 片段计量与运行总量区分，不补造成本或 Provider 返回字段。

### 手机与键盘

- 手机切换工作记录 / 成果检查，一次保留一个主要操作空间。
- 图在手机上有列表表达，不缩小字体硬塞。
- 成果页签支持方向键、Home/End 与选中焦点；导航可关闭并恢复焦点。

## 3. 本轮发现并修复

1. 样式替换在中断时暂缺文件，已恢复早期 CSS，改为新增 `studio.css`；没有删除文档、V1 或业务模块。
2. 代码块的换行与块级行共同产生过大行距，已调整空白与行布局。
3. 面板切换的事件选择器过宽，误匹配其他页面，已限定到实际按钮。
4. 桌面自动滚到底部造成顶部残留半截记录，撤回该行为，改为折叠原始目标。

问题与修复是设计层观察，不代表真实调度器或代码执行器已经经过相同验证。

## 4. 检查证据

第一轮检查：18 个画面、6 个视口（1920/1440/1024/768/390/320px），9 条展示交互，语法与文档链接。第二轮已扩为 21 个画面、14 条交互，当前 JSON 保存最新结果，第一轮历史证据保留在 Git 提交中。

第三轮：23 个画面、6 视口（138 项渲染）与 19 条交互。下方各轮数量保留为历史范围，当前 JSON 保存最近一次运行，不是每轮的独立归档。

实际通过与否以 [verification.json](../design/review-v2/evidence/verification.json) 的 summary 为准。自动检查覆盖主要内容、图标、页面横向溢出、控件截断、静态标记、筛选、页签、手机面板和业务动作禁用；不等于全面无障碍认证或可用性研究。

截图：

- [桌面任务](../design/review-v2/evidence/screenshots/desktop-task.png)
- [桌面调用](../design/review-v2/evidence/screenshots/desktop-calls.png)
- [调用详情](../design/review-v2/evidence/screenshots/desktop-call-detail.png)
- [手机任务](../design/review-v2/evidence/screenshots/mobile-task.png)
- [手机成果检查](../design/review-v2/evidence/screenshots/mobile-task-evidence.png)

## 5. 下一轮按优先级

未完成，不自动视为用户已经认可：

1. 评审两个核心画面的密度、正文尺寸、层级和配色。
2. 保留选中步骤、调用筛选、检查面板与返回位置，减少跨画面丢失上下文。
3. 把计划修改、模型切换、授权变化做成清楚的设计流程，而不是普通跳转。
4. 完善长文件名、更多模型/调用、部分失败、加载和断线时的检查体验。
5. 统一其余页面的字级与状态，清理获认可后的旧样式覆盖。
6. 再决定是否补浅色主题；不因“高级”强迫所有用户只用深色。

每轮只推进可审阅的范围，不在设计阶段接真实服务。

## 6. V2 第二轮：Super-agent 与 Control Panel

用户要求继续加强 Super-agent、Control Panel，并明确指出排版、操作体验和风格仍需提升，完成后提交。

新增：

- Super-agent 的项目任务协调入口：目标、分工、下一步建议、证据与人工决定。
- Control Panel 的下一次运行草稿：四个角色模型、只读并行、调用与时间上限、验证失败处理策略。
- 配置差异预览、返回编辑、撤销和非法值提示，真实应用保持禁用。
- 数值错误就近展示并与输入关联，不要求滚到底部查找原因。
- 调用筛选、成果页签、手机面板、展开的计划与滚动位置在当前文档内导航后保留。
- 中性正文与更明确的状态层级，减少偏蓝的小字，手机表单逐角色排列。

截图检查发现吸底草稿操作栏会遮挡长表单，已改为正常排版，追加输入项实际遮挡检测。

本轮 21 画面、6 视口和 14 条交互，结果见同一份 V2 verification.json。历史 V1、V2 早期样式和文档均保留。

详细边界见 [SUPER_AGENT_CONTROL_PANEL.md](SUPER_AGENT_CONTROL_PANEL.md)。可编辑交互只是静态设计中的本地草稿，不是模型、运行时或权限系统实现。

下一轮优先：

1. 用户评审新入口、编辑密度与操作路径。
2. 将计划修改做成同样明确的版本差异和影响检查。
3. 调用/步骤的精确定位和任务切换上下文。
4. 模型配置的能力、数据范围和接入状态设计。
5. 全局配色和字级统一，视觉确认后再精简旧样式覆盖。

## 7. V2 第三轮：计划修订与模型检查

日期：2026-11-03。用户要求继续完善 `design/review-v2/index.html`。

本轮完善：

- “要求修改”进入专用计划修订，不再跳到无关联的新任务。
- 从失败证据带入目标、验收、两步执行建议和原因，人工审查保持固定门禁。
- 编辑、就近错误提示、恢复建议、导航后保留与影响预览。
- 新旧计划分开，明确旧授权/验证不能复用；提交与真实执行仍禁用。
- 模型选择可检查连接、用途声明、数据范围与未验证能力。
- 切到外部连接草稿时，就地提示资料外发检查；配置预览汇总模型检查项。
- 模态检查锁定背景滚动，关闭后恢复焦点；大屏双列编辑、手机单列。

设计细节、截图和测试范围见 [PLAN_REVISION_FLOW.md](PLAN_REVISION_FLOW.md)。

待继续：

1. 用户审阅修订表单与模型检查的密度、文字和路径。
2. 调用定位到精确步骤，反向回到对应成果。
3. 长记录的搜索/筛选与更完整的草稿汇总。
4. 视觉方向获认可后整理样式层，不通过删除整份文件来重设计。

## 8. 实现第一轮：真实只读工作区

日期：2026-11-04。用户授权“开始实现”，并询问 Mac、Linux、Android 与 iPhone 支持。

- 真实界面在 `web/`，复用本仓库原创 V2 样式与 Lucide 图标，不加载静态样例数据。
- 空工作区可以创建项目、模型与任务，启动前检查精确快照、发送位置和调用上限。
- 桌面工作/成果并列，手机使用面板切换，数字与表单输入不缩小硬塞。
- 调度、调用详情、事件和审查使用真实 API/SQLite 状态；调用用量缺失保持未知。
- 同一运行刷新时保留已展开记录和面板滚动位置；不承诺跨页签/刷新持久保存全部 UI 状态。
- 补充令牌登录/退出、移动输入字号与安全区；修复手机样式隐藏退出按钮的问题。
- 静态设计中的代码 Diff、测试与部署没有偷渡为可执行能力；当前始终显示未执行测试。

本轮验收使用 FakeProvider，截图为明确测试夹具。实际结果见 [browser.json](../tests/evidence/browser.json) 与 [实现状态](IMPLEMENTATION_STATUS.md)，不等于用户已认可视觉或完成 Safari/真机验收。

## 9. Runtime Lab：执行器对比独立预览

日期：2026-11-08。用户要求“好的，继续，可以预览吗”。

入口：[runtime-lab/index.html](../design/runtime-lab/index.html)。保留全部 V1/V2 和真实 Web；新页面采用同仓原创石墨色工作区原则，不借用 HuLa 或其他项目界面。

- 三组可选择的协议形状夹具、同任务五种场景、手动取消和本地 JSON 导出。
- 事件/原始夹具/结果检查器、能力矩阵和研究记录；源声明、历史实测和未接入状态分开。
- 不显示虚构 tokens/费用或“上游已通过”；所有结果有 mock 标记，无账号和网络调用入口。
- 固定尺寸图标与控件、移动面板切换、键盘页签、编辑内容转义。
- 浏览器检查后修正手机场景标签换行，增大事件正文，收紧检查器高度；截图移除临时 toast 的干扰。

本轮 6 视口、13 组交互通过；24 项 Node 状态机测试另经 REA process capture。截图是 mock，不是真机/上游认证；技术通过不等于用户视觉接受。报告与复现见 [RUNTIME_LAB_PREVIEW.md](RUNTIME_LAB_PREVIEW.md)。

## 10. 用户未认可：回到持续工作与多端控制

本轮环境日期：2026-11-07。用户反馈“感觉没有达到效果”，要求分析 design 多版本是否能具有 Cindy + OpenMausBot/nanoMuse 等能力。

完整评审见 [DESIGN_CAPABILITY_REVIEW.md](DESIGN_CAPABILITY_REVIEW.md)。本轮只有源码、官方固定快照文档和已有截图对照，没有新增浏览器/模型/REA 运行测试。

关键判断：

- V1 继续保留，不恢复为视觉基线。
- V2 的工作记录/成果并列与手机面板切换可以复用，但长期 Agent、持续会话、跨端访问与应用连接都不是现有静态画面的真实能力。
- V2 的全局协调、任务协调和 Control Panel 入口有重叠；下一轮应按项目/会话组织日常工作，把配置和原始调用诊断置于次级入口。
- Runtime Lab 属于开发研究/协议诊断。此前将它作为主要预览偏离用户希望体验的产品闭环，不再把增加引擎卡片或协议动画当成体验迭代。
- 真实应用已有持久 Run，但 Agent 只在 Run 内，缺少会话消息；当前不能宣称已经支持成熟多 Bot 或 Cindy 式接续。

下一轮建议，不是已确认的新视觉：

1. 在同一真实工作台中保存长期 Agent、项目会话、消息与工作关联；不要再新增独立演示站点。
2. 追问进入明确的新任务/Run，沿用资料发送与成本确认，不改写在途快照。
3. 以“电脑开始、手机补充、回电脑继续”的往返闭环评审身份、同步、命令冲突和重连，而不是只看屏幕尺寸截图。
4. 之后逐项增加一个 IM + 一种只读资料源；Rust Node/执行迁移和 GUI 不偷渡为当前能力。
5. 正文、主操作、当前成果、空状态和失败恢复优先；不能用深色、页面数量或测试数量替代用户评审。

未修改历史画面、CSS 或真实业务代码；本轮没有交付新页面，也未将以上信息架构标为已接受。

随后用户追问 OpenMausBot 是否已有能力。补充澄清：上述是 mybot 缺口，不是上游缺口；下一轮优先验证复用它既有 Bot/会话及 MCP 团队控制接口，不默认自研全部功能。Bot API 的工具限制不能外推成 OpenMausBot 本身或所有接入接口缺乏能力；MCP 仍不提供审批授权，也未在本地跑过任务。

## 11. AI Agent Work 与白龙马参考

日期：2026-11-08。用户确认“记录下来，实现 ai agent work 可视化智能体”，随后提供白龙马界面链接并询问 Cindy/更好参考。具体记录见 [AI_AGENT_WORK.md](AI_AGENT_WORK.md)。

- 接受产品目标，未接受新的完整视觉稿。第一步仍是现有真实工作台的只读 Agent/会话与成果。
- 白龙马官方展示支持研究同屏对话/活动日志的原则；不采用记忆球/心跳监控为主界面，不复制 UI。
- 查看 Cindy 国际站桌面/手机图，建议借鉴当前工作优先和成果可检查；中国站本轮抓取超时，不能假装已复核。
- OpenMuse 参考任务/成果/人工接管；Langfuse 参考次级调用层级/耗时/回执检查，不作为首页。
- 过程只呈现明确步骤、工具回执、等待和错误，不采集隐藏思维链；后台主动唤醒不是视觉需求附带授权。
- 本轮没有改动 V1/V2/Runtime Lab 或真实 Web，也未重跑布局测试。

## 12. 真实页面体验修订：拆分模型与会话后端

日期：2026-11-10。用户明确反馈“页面体验一点都不好”。

问题不是继续增加状态卡片，而是模型/Harness、后端连接和会话读取被塞在同一页，主操作不清楚，移动端密度过高。

- 模型与控制页只保留模型配置、Harness 发现和模型边界。
- 新增独立“会话后端”导航和页面。
- 页面顶部明确只读连接中心、保存不联网、健康可达不等于认证/读取权限。
- 后端卡片分层展示：连接身份、服务状态、读取会话、撤销。
- 会话列表和消息缓存使用嵌入式行，不把空状态伪装成已连接。
- 读取会话、读取消息、健康检查均采用显式确认。

验收：5 个视口无横向溢出，14 条浏览器交互通过；保存连接不联网、健康检查需确认、撤销可持久化。测试使用 FakeProvider/MockTransport，不是真实 OpenMausBot。

下一步：继续打磨会话消息层级和来源标识，再接固定 fork 的认证/读取 scope；不把连接器功能堆回模型设置页。

## 13. 近期消息的来源与完整性

2026-11-11：补齐此前未覆盖的实际读取交互。缓存视图展示后端来源、用户/Agent、
同步时间及近期条数；hasMore=true 显示历史尚未同步，正文按文本转义。
撤销后会话从 Bootstrap/页面隐藏，缓存 API 同样拒绝访问。
生产读取权限未核实，不用灰色空列表伪装已接入：读取按钮禁用并说明权限待核实。

5 视口/15 条浏览器交互、桌面/手机近期缓存截图已验证，均是合成夹具。
这些是读取事实和异常路径改进，不代表用户已接受整体视觉，也没有完成真实账号接入。

## 14. 任务优先工作台：减少常驻层级

日期：2026-11-14。用户明确反馈 `5173/#workbench` 排版没有达到 Zira 效果、太乱。
此前模板整合与多样式验证不代表用户接受产品排版。

本轮直接修改真实 React 工作台，不增加新的设计站点：

- 页面只保留标题、单条搜索/项目/状态筛选、结果工具栏和结果区。
- 移除本屏概览指标、常驻项目右栏、重复页头新建按钮；全局快速查找仍在顶栏。
- 默认一任务一行，以最近 Run 表示当前状态；历史运行单独入口，不把旧失败重复铺成
  当前失败任务。草稿任务也在同一列表，不分成另一套密集卡片。
- 任务名/历史命令按需打开桌面 Inspector；窄屏用 Astryx Dialog。展开状态、可访问
  标题、Escape 和关闭后焦点返回纳入检查，桌面历史区独立滚动。
- 任务列表、看板和运行记录明确分开；排序后再分页，每页 20/50/100 真正生效；
  桌面/手机共享排序，显式 JQL 优先，page/pageSize 可随 URL 恢复。
- 继续使用项目自有 Astryx 包装、语义 Token 与同一组件树；没有复制 Zira UI 库，
  也没有替换旧 `web/` 或改变 Provider/执行权限。

复现脚本为 `frontend/scripts/verify-workbench.mjs`，最终结果与新截图路径见进度日志。
隔离夹具检查与正式工作区只读预览分开；不会为排版验收重跑用户历史模型任务。
本轮是等待反馈的新迭代，不预先宣布达到用户认可的视觉质量。

## 15. 搜索与列表链路重做

日期：2026-11-14。用户再次反馈“搜索 + 列表没有达到要求，好好看下 Zira”。
第 14 节的四段布局虽减少内容，但仅靠“一排搜索/下拉 + 表格”仍没有形成可用的查询
导航器；本节替代其视觉方向，旧文件/截图保留作比较，不视为已接受。

- 按具体源码重新对照 IssueNavigatorPage、JqlBar、IssueTable/Cell、Toolbar，
  不是再次全站扫描。记录见 REA_ZIRA_LAYOUT 的专项节。
- 工作台使用页头、提交式查询区、结果区的全宽带。去掉功能说明文字；输入草稿显示
  “未应用”，搜索/Enter 才提交，模式/视图/外观切换保留草稿，显式清除会重置草稿。
- 结果区有可折叠的实际项目/状态范围导航、计数/视图/排序/容量工具栏。手机将范围
  放进单份 Astryx Dialog，而非隐藏筛选后无入口。
- 编号、摘要、项目、状态、最近运行、历史分列；长标题单行截断、完整内容进详情，
  手机仍可换行。桌面/手机共用排序，固定 ID/状态列与分页尺寸不会由标题改变。
- Basic `q`、项目、状态、排序、页码、容量与现有 JQL/视图一起可分享、刷新和返回；
  完整 JQL/负责人/保存过滤器仍没有实现，不增添无动作按钮。
- 独立浏览器场景检查草稿/IME、长标题、组合 URL、筛选弹窗与跨断点详情焦点；
  正式工作区只读预览，没有重跑真实模型。

最终检查和新证据路径以 PROGRESS_LOG 的对应工作项为准。这个版本仍待用户评审，
不将“研究过源码/测试通过”表述为已经达到用户认可的视觉效果。

## 16. 一行列表查询与整体产品审计

日期：2026-11-14。用户进一步提供截图并明确：顶部通用搜索已存在，列表内部的
Search in results、条件与 Basic/JQL 应在一行，不再新增第二个全局搜索。
保持 Astryx，列表占位符改“在结果中搜索”；输入/模式/提交同一行，桌面项目/状态
与侧边范围共用状态，手机通过现有 Filters Dialog 编辑条件。

随后用户要求整体分析功能和页面。完整结果见 PRODUCT_UI_AUDIT：发现12项待做
整改及一个本轮完成项；不一次性重写，不以高级组件代替真实查询/权限/运行合同。
总览改为“最近任务动态”，只显示每任务最近Run与历史次数，历史仍保留。

10个路由在1440/1024/390px的30份页面检查和3个表单开合已纳入最终回归；214项
单测、构建、39项浏览器通过，证据 `frontend/evidence/product-ui-audit-2026-11-14/`。
待做项未伪装完成，旧设计/旧web/旧证据保留，用户尚未评审当前版本。

## 17. 自顶向下排版提案

日期：2026-11-14。用户补充列配置/排序截图后，最新要求改为“整体分析下，如何排版，
自顶向下”。因此先暂停单独实现菜单，完整方案记录在 LAYOUT_BLUEPRINT。

核心调整：保留全局顶栏与通用搜索；上下文Filters从页面顶部开始，和主内容页头同层；
主内容内部为页头→一行查询/条件/模式/视图→结果→单一页脚。列/多排序作为按需设置，
不持续占满正文；按四种页面类型统一Run、文档和配置，而非整站全部改成问题表格。

仅形成设计提案和实施顺序，没有重排当前页面、接通列菜单或执行新的运行验证。
现有39项浏览器结果仍属于前一轮，不充当本提案已经实现或视觉已被接受的证据。

## 18. 蓝图第一切片与并行整改

日期：2026-11-14。用户“继续”并要求列出全部待办、多Agent完成。
完整待办入口TODO_INDEX保留原110条；UI和布局执行包单独交叉记录，不叠加业务计数。

已实现BP-01：范围栏与主内容页头同层，右侧查询/条件/模式/视图同排；
全局快速查找保持独立，真实容量与分页位于底部，结果区独立滚动。
窄屏筛选进入Dialog，桌面详情按空间临时收起范围栏。现有单排序次级打开，
没有冒充列配置/多排序/分组或完整JQL。

并行修复WUI-02资料选择、WUI-07调用Dialog实时对象；WUI-13为此前已完成项，
其他10项仍待实施。230项前端测试、生产构建、44项完整浏览器检查通过；
证据在 `frontend/evidence/blueprint-multiagent-2026-11-14/`。保留旧版/旧设计/旧截图，
仍有构建警告，没有用户视觉最终接受、真实模型或生产权限验收。

## 19. 第二批统一尺寸与Issues专项

日期：2026-11-14。列/排序集中在表格右上Astryx DropdownMenu，筛选折叠位于范围
标题；不再给页面增加独立排序按钮。Button/Input/Selector/Number/Segments/Table
默认共享舒适/紧凑/触控密度，八样式可独立选择强调色，仍为一套业务树。
项目页复用FocusedWorkbench，手机待处理使用Dialog，层级查询保留受控展开；
模型测试、快照409、表单保护和恢复按真实合同分开验收。

用户随后提供新Issues截图要求深度学习。本次形成REA_ZIRA_ISSUES及三Agent专题：
截图的双左栏/Basic/ZQL/条件下拉/Columns与固定本地commit不同，不能混称源码已实现。
学习空间责任、查询/选择/展示状态分离和真实字段，不借用Zira域字段、静态样例、
未接线的容量或伪全结果选择。IZ-01–08是下一轮方案，不是又一版已采用界面。

最终367项前端单测、265项后端离线测试、生产构建、57项完整浏览器检查通过；
60份截图与报告在`frontend/evidence/issues-rea-2026-11-14/`，无pageerror。
字段/同页导航通过共享navigation-guard修复，不再仅靠capture恢复URL；完整history
事务仍有限。查询控件外框28/32/40px已验，不能把内部文字行高当外框尺寸。
WUI-06跨刷新未知恢复回执仍缺失，整体整改未完成，更不代表用户已接受视觉。

## 20. 三项收尾与真实失败恢复

日期：2026-11-15。用户要求“列出待办项，多agent实现”，本轮先关闭上批仍部分的
WUI-01/06/11，不再增加独立设计站点或换组件库。

- 数据Agent以固定项目/恶意冲突参数/65任务/53Run/第二项目/空项目检查同一查询合同；
  视图切换有意回第1页，Back恢复原页，不把Board/Run历史冒充任务列排序。
- 管理Agent实现持久prepared意图及精确回执，主Agent接通React资源/继续流程；
  刷新、路由重开和丢响应都按原ID读取，不自动重发。确认是控制应用，不是模型成功。
  已完成来源事实保留，恢复审计追加；暂停后再继续可创建合法新候选。
- 交互Agent实现受管同文档导航事务。生产压力测试实际发现相对history.go在插队Back
  下偏移，改为支持时以Native Navigation独立stamp定位绝对entry；保留受限fallback。
  草稿不会写进history/localStorage，不覆盖阻拦目的entry。
- 独立复核修复候选B丢响应查询旧A、旧applied阻止后续恢复、UI回调失败误称未知、
  非字符串mode与截断历史同ID矛盾等问题，均补定向或实API反例。

最终418项前端、306项Python、生产构建和四份浏览器报告57/16/9/9项通过，78截图，
无pageerror，证据`frontend/evidence/ui-closeout-2026-11-15/`。原13项UI整改仅在本地
已测合同范围内关闭，原119项业务仍9完成/110未完全完成。用户视觉接受、Safari/真机、
无Navigation API的并发遍历与跨文档取消未验；仍有>500KB构建及Starlette/httpx警告。
正式4180/5173未重启，4180未加载新接口，不把隔离测试成功写成正式服务已启用。

## 21. Basic查询草稿与一次提交

日期：2026-11-15。用户继续后，沿IZ-02/03只落现有三字段查询第一切片，不扩成完整
字段目录、多选语法或保存视图。保持Astryx0.7.13与同一业务树。

主查询行Text/Project/Status只改内存草稿；Search/非IME Enter一次提交三字段并回第1页，
固定项目优先路由。侧栏是即时范围导航，只有其改变字段同步草稿；模式/视图/排序/页码/
外观push保留候选，原生Back/Forward整份恢复目标Basic/JQL，不留下混合状态。
清除改为搜索旁的X图标，draft-only也可用，不增加第二行查询。

独立复核实际发现并修复跨字段草稿覆盖、history混合状态与draft-only无法清除。
原始空格编辑也标未应用，Search规范trim后消失；点击已激活范围不偷提交或清除候选。
新增18项候选单测与16项导航原因测试。新生产综合回归与专项结果见
`frontend/evidence/query-drafts-2026-11-15/README.md`，不是用户视觉最终接受。
原119项计数不变，手机仍用既有Filters即时范围入口；合成IME不是实际输入法验收。

## 22. 多选条件与列排序深化

日期：2026-11-15。用户要求按建议多Agent完成剩余待办，本批收敛IZ-02/03/04：
数据Agent负责真实字段纯合同和高级URL测试，交互Agent负责Astryx MultiSelector及专项，
管理Agent负责列顺序/排序Dialog和独立复核，主Agent整合并验收。

项目/状态候选支持字段内OR、字段间AND；状态包括未运行、运行中、需处理、完成和其他，
不伪造负责人。Task按最新Run、Run历史逐条分类，固定route项目不能越界。手机Filters
实际提供多选候选与Search，原即时范围保留。查询仍一行，未知参数/不可用值不默默忽略。

列菜单新增“管理列与排序”：列显隐、上下移动和最多三层排序可键盘操作，Title必显示，
隐藏列仍可排序。Apply一次作用，Cancel/dirty导航确认保留明确语义，JQL排序锁保留。
任务表排序使用Astryx实际hook，不另造排序器；Run表仍有独立语义，不泛称全视图多排序。

独立复核发现Apply设置busy会拦住自己的URL提交，已修复并用真实managed导航验证。
表头Clear sort还修复完整剩余层保留，并以3→2→1真实右键菜单补测。
新634项单测、构建和58/15/16/30/9/9生产报告通过，111截图在
`frontend/evidence/advanced-workbench-2026-11-15/`，另有独立6类/2补充截图，无pageerror。
原119计数不变；这是本地验收而非视觉最终接受、完整JQL、保存视图或真机认证。

## 23. 用户反馈：页面没有明显变化

日期：2026-11-15。用户在要求继续后问“到底改了什么，感觉页面没有变化”。
这是体验反馈，不再以单测数量回答视觉问题，也不将上一批功能检查算作用户接受。

最近可见入口主要是主查询的多选、列菜单内管理列与排序，以及本轮新增Views菜单；
默认排版、主要任务工作方式并没有明显改版。新保存视图虽有后端代码，但实际
5173/api/saved-views与原4180接口均404，未在主服务启用，不能说用户已经可用。
尚无新的Cindy接力、执行型Workflow或编程执行能力。

本轮暂停扩展并收尾测试。连续性dev10项/6截图通过但未做修后最终构建；
保存视图Menu浏览器及实际API专项未跑，UI最后改动未重测。原服务未重启，
代码/本地合同通过/主环境启用/用户视觉接受必须继续分列。
后续先确认实际页面的可见验收与前后对照，不默认扩大后台范围，也不擅自换掉Astryx。

## 24. 工作台可见分层与前后对照

日期：2026-11-15。用户批准上述可见整改。本轮实际修改 FocusedWorkbench 和其共享
项目任务页，不继续扩充后台功能，也不宣称全站体验已经被接受。

页头改为标题/范围/计数两级；查询行只编辑条件和提交。任务/看板/运行记录移到独立
结果工具栏左侧，列/排序位于该表格右上。详情打开后工具栏属于结果区域，不横跨详情。
窄屏使用既有 Astryx Selector 切换 Basic/JQL，保留内存草稿与键盘操作。筛选状态加图标，
详情按项目/编号、标题、状态与主入口、目标、验收、文件和历史分区。

同份合成数据/视口/偏好前后截图留证：1440px搜索135.3→484.3px，1024px143.3→284.3px，
390px114.3→202px。舒适密度顶部占用约增加80px，是换取明确分层的取舍，不是数据减少。
没有引入新库、主题分支、装饰卡片或第二套业务树，保留Astryx0.7.13及旧版。

781项前端、typecheck/build通过；生产报告26/58/30/15/16/10项分别覆盖新布局、综合、
高级、草稿、项目、连续性，123生产PNG，另有6修改前PNG。最终无pageerror。
证据：`frontend/evidence/visible-workbench-2026-11-15/README.md`，包含复现及中途失败说明。
连续性时序修复现在完成最终unit/build与生产专项；保存视图专项和原4180启用仍未完成。
Python未重跑，已有大包警告保留；Chrome尺寸不是实体设备或用户视觉最终接受。

## 25. 保存视图闭环与手机反馈收尾

日期：2026-11-16，Asia/Singapore，本批从11月15日跨日继续。用户要求按计划推进目标，
本轮收尾IZ-06，不把“继续”理解为自动更新正式后端或调用真实模型。

完成保存视图的模拟与实际API/SQLite浏览器验收，覆盖已提交快照、分作用域目录、
加载/更新/另存/删除、CAS冲突、丢响应、草稿保护、焦点与中英文手机。项目不可用的错误码
精确映射已修；401清理提前于JSON解析，代理返回HTML也不会保留私有投影。

故障定位中确认启动订阅缺口：URL在初始render/effect之间改变时，列表会保留旧条件。
用订阅前精确注入变化得到失败基线，再在原订阅建立后同步当前URL；保留存储的默认视图
及后续canonical push/replace/traverse，不增加popstate/hashchange监听器。

截图复查没有只停在“无overflow”：320px长状态文字曾将Tasks拆成两行。反馈现在通过
React portal进入同主题树、页头下方的产品区域；窄屏分页固定两行，容量选择136px，
模式选择96px。标题不再被状态提示挤断，搜索仍一行，未重新设计整站或替换Astryx。

本轮证据`frontend/evidence/saved-views-2026-11-16/README.md`列出最终构建、专项/综合、
初始化失败基线与截图。原4180/5173保留，保存视图主后端仍未启用；不得把隔离API通过
写成当前用户工作区已可用。启用门槛见SAVED_VIEWS_ACTIVATION，视觉仍待用户评审。

## 26. 服务端分页接入与异步结果边界

日期：2026-11-17，Asia/Singapore，本批跨11月16/17日。用户要求多Agent实现，本项
沿现有可见分层补任务列表的数据合同，不声称新的整页视觉改版或用户已经接受体验。

task_query能力明确为true时采用bounded server页，缺能力保留原本地路径；已声明但
404/503/异常2xx明确报错，不悄悄显示另一套计数/排序。主查询草稿与committed请求分离，
不同query加载期间隐藏旧页，same-key刷新保留行并busy；失败保留输入，显式Retry只GET。
query-key与取消/丢弃防止旧响应覆盖新条件；server已分页的行不再二次排序/切片。
复核发现Bootstrap每6s轮询会因data identity变化取消慢query，甚至后台重试403/404。
现区分explicit/poll：显式成功推进refreshRevision；poll只使ready页失效重查，不打断
loading、不重试error/unavailable，8s慢读跨实际6s poll和403后无GET的生产补测已通过。

clamped页只用于当前显示与ARIA坐标，不自动改写URL请求页/history，避免旧page1响应
把新page2推回。Table仍用既有Astryx包装和表头交互，不改主题/密度或拆第二套业务树。
服务端负责文本/排序，browser不复算Unicode准入，有限共享样例不冒充跨运行时全域证明。

最终870前端（38文件）/499Python/typecheck/build通过；稳定生产专项35项/6PNG、实际API6项/
2PNG、高级30项/24PNG通过。实际8s query跨6s poll只1GET，403后6.5s poll不重试、显式
Retry恰好1GET，HTML401清私有投影。综合首轮非空fixture被fresh guard阻止，保留失败后
换只读确认空库的fixture.OaPiOM，最终58项/60PNG通过，四份报告共92PNG，无pageerror。范围见
`frontend/evidence/server-pagination-2026-11-17/README.md`。保留中途失败与弱检查历史，
不把早期2项脚本通过当完整验收。已有大包/httpx提醒和用户视觉未接受边界继续保留。
Bootstrap/Quick find/侧栏/Inspector历史仍全量，本项不是整链性能结论。
4180/5173没有重启，新能力尚未主环境启用，原入口继续legacy，无真实模型或正式数据写入。
临时4187/5176已停止，提交push另记；本地验收不等于用户视觉接受。

## 27. 任务详情按需读取与历史分页

日期：2026-11-17。用户要求核对现状、提交后继续；起始工作树干净，`f917608`已在
main/origin/main。本轮沿当前Astryx界面推进IZ-07.3a，不是整页视觉改版。

Inspector改为选中后读取Task和独立20条历史页，真实总数与latest来自同一SQLite快照。
缺能力保持原路径，声明能力后的403/404/异常响应明确显示，不拿Bootstrap旧历史冒充成功。
初始加载保持选中行标题，目标/文件/动作/历史必须等严格校验；同key刷新保留有效内容并busy。

详情页码不进入列表URL。A第2页→B→A、关闭重开均从第1页；跨桌面/手机容器重挂也回1，
选择保留。旧响应丢弃，loading/error不被后台轮询取消/自动重试。现有AppDialog/close仍共用。
键盘翻页恢复近处可用控件，用户已移到搜索框时不抢焦点；失败恢复Retry。

初版真实键盘末页检查失败：只排除`:disabled`误把Astryx的aria-disabled Next认作可用。
复核发布包后同时排除ARIA禁用，保留失败报告并在最终生产构建补测；不弱化焦点断言。
943前端（39文件）/562Python/typecheck/build通过；最终详情40/实际API6/查询35/综合58项通过，
77最终PNG，无pageerror。综合曾在reload异步查询未完成时数行失败，改为先等精确目标行再保持
原count断言；保留失败并在全新fixture重跑。证据`frontend/evidence/task-detail-2026-11-17/README.md`。
Bootstrap和全局投影尚未减量，主4180没有重启；不是新的Agent执行、连接器或多端能力。
原本停止的5173已启动并核验200，因主backend不advertise新能力仍走legacy；临时验收服务已停。

## 28. 全局查找和计数的真实读取状态

日期：2026-11-18（Asia/Singapore；始于11月17日）。继续既有排版，不是新的全站视觉改版。
Quick find仍在顶栏，列表搜索仍一行，列/排序保持表格右上。新远程source不复制第二业务树。

计数从窗口/任务页之外读取真实聚合；刷新保留带busy的值，失败显示未知和只读重试。
Task最新态与Run历史口径分开，状态范围随项目scope切换。逐项目目录徽标仍待独立引用迁移。
Quick find原Astryx弹层展示最小域引用和返回数/总数，截断提示缩小范围。
失败不展示旧Bootstrap匹配或成功空态；旧选项在pending期间不可click/Enter执行。
同条件重试保留输入，Escape恢复全局trigger焦点，401清掉私有投影。

综合首轮仅等同名导航option就按Enter，旧选项被安全保护阻止；现在等待当前查询busy结束，
保留原键盘/路由断言，并用专项直接复现pending不能执行/settled可以执行的两种结果。
计数专项还验证未知活跃数不停止后台poll，同时失败count不自动重试。
1054前端/639Python/typecheck/build通过，生产32/15/6/58/40项、81PNG无pageerror。
证据`frontend/evidence/workspace-reads-2026-11-18/README.md`。主4180未更新，不宣称主入口
已启用新cap；Bootstrap未减量、用户视觉/真机接受仍未扩大。

## 29. 项目目录分页、选中引用和计数列

日期：2026-11-18。继续当前Astryx壳层和查询层次，本批让全局项目目录与范围目录读取
有界服务端页；不是整页改版或新的UI最终接受。

项目目录Search只改本栏页/查询，任务主查询不随键入变化；跨页选中项独立补齐显示。
全部项目使用workspace totals，Task/Board与历史Run分母分开。固定项目为只读行；
错误不显示Bootstrap旧目录/伪0，GET显式重试保留输入。慢读/迟到/403/2xx无效与401已验。

真实截图发现数字紧随短项目名，改用Astryx公开endContent插槽建立右侧计数列，
不写vendor后代选择器；数字边沿误差<=1px，长名省略，窄屏无文档横向溢出。
首轮手机还暴露desktop隐藏导航重复挂载目录，现901px边界仅挂当前可见导航。
面板关闭重开或跨断点重挂可重置本栏草稿/页码，主任务查询的URL/draft合同保持。

最终1199前端/710Python/typecheck/build通过；目录37/真实API8/综合58/计数15，
82最终PNG、无pageerror，三style双mode和手机中英。失败保留并在最终构建复测；
证据`frontend/evidence/project-references-2026-11-18/README.md`及ADR-0015。
原4180未更新，5173继续legacy；Bootstrap与完整Project消费者仍全量。
不声明全局传输减少、真机认证、用户视觉接受或Agent执行能力提升。

## 30. 主查询项目选择与加载前校验

日期：2026-11-19。IZ-07.3c1a保持原单行查询/顶栏查找/结果工具位置，项目条件改用
有界项目多选弹窗；既有MultiSelector无远程搜索回调，因此保留状态MultiSelector，
项目由Astryx Button/Dialog/TextInput/Checkbox组成领域组件，不换设计系统。

弹窗20项真页、独立目录Search、跨页候选；Done仅关弹窗保留Basic草稿，主Search才提交。
确认missing项可以移除，未知/读取失败不当missing；首次committed引用未确认时隐藏结果，
错误提供显式重试，标题也用严格服务端refs。手机Filters中的嵌套Dialog与Escape焦点已验。
目录页/搜索可重挂重置，不能据此丢掉父Basic候选；mode切换保留候选。

保存视图先read校验项目，读期间不改已应用内容；baseline变更、403或导航未获准不得报成功。
初版busy锁误伤legacy scope切换，已限到新引用校验阶段，旧detail仍可导航取消/丢弃迟到。
原文本断言偶发匹配字段与modal live-region两份，现验输入框aria-describedby，非删校验。

1245前端/typecheck/build，生产picker44/SavedViews32/综合58/真实API5，96PNG无pageerror；
三style双mode与390中文弹层已验，证据`frontend/evidence/project-query-selection-2026-11-19/`。
原4180未启用新cap/5173继续legacy，其他完整Project消费者和Bootstrap仍全量；
不是整页改版、用户体验最终接受或新的Agent执行能力。

## 31. 项目列表与任务表单数据迁移

日期：2026-11-20，Asia/Singapore。IZ-07.3c1b保持当前壳层与任务页，项目route先取完整
Project再复用FocusedWorkbench；Projects页增加单行目录搜索和唯一分页，仍显示目标/目录。
列表lazy加载，20/50/100容量实际接服务端，容量宽度受控、长目标可换行，不整页套卡片。

初次/换项目读取不展示旧数据；同ID暂时刷新失败明确标旧值并保留未提交query，missing/
forbidden清除对象、401清私有。新Task不默认Bootstrap首项，Astryx嵌套Dialog/RadioList
实际单选、分页、Space键与中文手机已验；真空目录Create需要保护dirty任务输入。
任务保存前fresh GET确认，失败保留输入/不POST，server422保留字段；不发真实模型。

最终1314前端/787Python/typecheck/build、生产资源37/项目条件44/综合58/actual4，
81PNG/无pageerror。三style双mode/长名/手机/页Back有证据。脚本原隐式默认项目不再成立，
现显式选fixture项目，未删原运行、预算及恢复检查。失败另存。
见ADR-0017与`frontend/evidence/project-resources-2026-11-20/README.md`。
原4180未启用cap，5173仍legacy；不声称Bootstrap已减量、全站视觉接受或设备/Workflow执行完成。

## 32. 全历史Run分页和页面连续性

日期：2026-11-20，Asia/Singapore。IZ-07.3c2a沿原顶栏/Filters/单行query/结果工具层次；
Run记录由bounded endpoint提供，唯一footer支持20/50/100真实容量/总数，右上保留表格设置，
不新增演示页、主题组件或与Task共用错误统计分母。

查询不同key先隐藏旧页，同key刷新保留busy行并阻止旧链接/排序/翻页；403/404/invalid2xx
显示失败和显式重试，不回退Bootstrap。手机结果体可横滚，文档不溢出。独立Run排序URL、
Search草稿/IME、clamp不改URL、Back/刷新与服务端顺序均在生产构建实际验证。

复核发现翻页remount会重置表格局部偏好，已上移父视图保存列/紧凑设置，新增组件及真实
rowheight/列隐藏跨页断言；分页focus遇ARIA禁用选邻项，失败选Retry，不抢用户搜索焦点。
未新增偏好reload持久化或容量选择专用focus恢复承诺。

最终1415前端/906Python/build，生产48/实际9/综合58、80PNG无pageerror；三style双mode、
390中英和reducedmotion已验。JQL wire/header及旧同步测试假设失败保留，详见
`frontend/evidence/run-query-2026-11-20/README.md`和ADR-0018。
原4180未加载cap、5173继续legacy；Bootstrap/其他视图未减，不声明全站视觉接受或整体提速。

## 33. 每列真实分页的Task看板

日期：2026-11-20，Asia/Singapore。IZ-07.3c2b1保留原查询带/Filters/结果视图工具，
同一TaskBoard由明确cap选择bounded API；列标题数字使用全部匹配Task数，卡片固定20项页，
每列有真实范围和Previous/Next。目标与原Review动作保留，未加假拖拽或排序开关。

列卡片区纵向滚动、局部footer持续可见；看板横向滚动，文档不横滚。分页不同key隐藏旧卡，
同key刷新保留busy并拦截卡片/按钮；父层保留横向位置，末页focus选可用邻项、失败选Retry，
用户已移焦时不抢回。固定项目呈现命令注入scope误清页码的问题在代码复核后修复，
unit和desktop/mobile跨Tasks/Board、mode及表格设置保持均已验。

最终1540前端/996Python/build，生产50/8/58项、76最终PNG，无pageerror；
三style双mode/390中英/reducedmotion、慢GET跨poll与错误不重放均有证据。
实际手机脚本早期initScript强制en，已修正并断言中文heading后在新fixture重跑，
不拿旧英文截图当中文证据。详见ADR-0019及
`frontend/evidence/task-board-2026-11-20/README.md`。主4180未加载cap，Bootstrap仍全量，
不是全站性能或用户视觉接受，也未扩执行权限。

## 34. Inbox收尾与产品优先级回归

日期：2026-11-20–21，Asia/Singapore。IZ-07.3c2b2复用既有Task query/detail API，
Inbox增加真实分页、提交式文本搜索、独立即时类型scope及选中后读取详情。
桌面列表/正文独立滚动、手机同一Dialog正文，footers在视口；没有新造数据或换组件库。

失败不显示旧Bootstrap或伪0，busy保留内容但禁用旧动作；选中Task离开结果不换成别项。
fresh detail已不符合当前Inbox时只提供刷新，精确Task/Run动作沿既有流程。
实际手机8项、生产专项59及综合58通过，78最终PNG；两次脚本假设错误保留，
详见ADR-0020及`frontend/evidence/inbox-2026-11-21/README.md`。

用户指出“看着没什么变化，目标呢，任务呢”。这明确暴露当前工程切片与可见产品交付的
偏差；近期读取改造也未在主4180加载。下一批不以再迁移一个视图为默认目标，按
`PRODUCT_GOALS_CURRENT.md`推进本机版本对齐、目标/任务入口、执行安排、Agent跟进和成果审查。
这些目标工作区任务仍待实现，不把本轮Inbox或文档当作已经完成的产品改版。

## 35. 可见Task工作区交付与本机对齐

日期：2026-11-21。回应用户“看着没什么变化，目标呢，任务呢”，本批不再迁移另一个投影，
新增稳定Task工作区：页头真实任务/状态/次数与Arrange，goal/work/review三视图；
Project目标在Task目标前，验收与显式资料独立，右侧真实latest/history，手机同源纵向布局。
列表箭头、Inspector、Inbox、Quickfind和新建保存直达Task，不再自动preview。

Agent/成果视图lazy复用原RunWorkspace，保持原图/调用/成果/审查/恢复，嵌入时紧凑heading
并验证Task/Run/Project身份。Task内Run创建留在同Task，确认资料/预算/consent保持。
真实browser发现saved后仍被自己的busy导航锁阻挡；修复后Task创建无preview以及
真实fixture Task→Arrange→FakeProvider执行→人工审查通过。迟到响应和403旧内容亦修复。

1683前端/996Python/build；生产专项37/12PNG、综合58/61PNG，主5173只读6项，共73最终PNG。
三style双mode/中英390、目标首屏位置和长文本已验；不是用户最终视觉接受或真机认证。
主4180已备份/空闲确认/原行比对后更新PID3356362，5173桌面手机实际访问新Task页，
无真实Provider/正式业务写入/外部请求；不再以“主后端尚未加载”作为本批交付状态。
详见ADR-0021与`frontend/evidence/task-workspace-2026-11-21/README.md`。
下一批任务内持续会话和固定Workflow版本，设备/连接器仍待办。

## 36. Task会话与下一轮工作

日期：2026-11-21。Task三视图扩为目标/会话/Agent/成果四视图；会话内可保存要求、
查看真实状态、显式安排下一轮，再直接查看关联Agent和成果。原列表和Task入口复用，
不为了视觉变化重新生成首页或假目标/进度。

保留单条消息发送范围、原Task与历史快照；草稿、saved、prepared、applied和Run成功
分别呈现。prepared全Task可见，未知回执保持原请求锁。复核阻止composer有草稿时
打开另一表单覆盖guard；回执身份/候选不符不得继续execute。

实际390px截图发现四tab标签截断、输入框两个计数。最后改既有AppSegments iconOnly，
四个完整可访问名称经真实Chrome树核验；输入只保留Unicode计数，超过8000禁止保存。
同一Astryx树支持三style双mode，不做主题特定页面或vendor内部选择器。

最终1813前端/1055Python/build，24专项/5真实接口/58综合/6主只读，
91最终fixturePNG无pageerror。实际两条要求关联两Run，丢响应后GET核对不重复，
第二Run不隐式继承第一消息。脚本unmanaged deep link和async等待错误的失败截图保留，
见`frontend/evidence/task-conversation-2026-11-21/README.md`与ADR-0022。
主4180 PID234937已启用，5173桌面/手机真实显示会话；正式原记录不变，无真实模型调用。
这是一批可见持续工作初版，未宣称用户最终视觉接受、物理手机、自动记忆或Cindy完整能力。

## 37. Workflow可见交付与手机历史列宽

日期：2026-11-23。新增的`#workflows`在基线0cf2c99已落代码，本批补完成生产验收与
本机恢复。固定阶段在上、属性与资源在中、真实历史在下，保存与检查发布在页头。
草稿、published、Run snapshot分别有事实来源；普通Run与TaskTurn向导均支持翻页选旧版本。
Run直接显示记录的版本和完整定义，旧Run不填最新值。

三Agent补齐损坏snapshot拒绝、回执内容hash、版本分页/过期候选、能力丢失与save/history
竞态，root阻止全局新建覆盖其他编辑器guard。真实丢publish响应后reload保留request，
GET核对后确认只新增1版本，没有重发。改变主题保留dirty候选，不发写请求。

首轮六布局虽然document overflow0，人工检查实际PNG发现手机历史名称被长hash挤成逐字行。
测得名称0px、行高819px；修为有界两列并允许hash缩小。最终中文/英文390名称171px、
行高<=84px，不再以“无横向溢出”单独宣布排版完成。视觉反例与脚本role/cap失败均留存。

最终1958前端/1132Python/build，生产21专项/58综合/6主只读，70最终fixturePNG，
三style双mode、色/字体/圆角与行宽几何已验，无pageerror/外部HTTP。
主4180 PID3459239和5173实际加载；原业务行不变，默认草稿未绑定/未发布。
详见`frontend/evidence/workflow-versions-2026-11-23/README.md`及ADR-0023。
不宣称用户最终视觉接受、真机/真实模型认证、任意DAG或设备控制完成。

## 38. 任务范围的设备接续

日期：2026-11-23。Task增加“在其他设备继续”，主工作台设备页按Task/邀请/已配对目录组织，
从fresh精确Task进入授权确认。配对码默认掩码、只在内存、明确复制、关闭清除。
独立`#pair`不装载主工作台业务数据，只呈现被授权Task、最近Run/报告、补充要求；
设备名称、状态、到期/撤销均取真实API，无online装饰或模型执行占位。

配对身份只授予查看与补充，主工作台保留Run开始/控制的明确确认。
设备消息映射同一Task会话，丢响应只核对原请求；断线明确stale，Refresh仅GET，
撤销清内容。另一标签页更换cookie后，旧表单由expected-device-id阻断并重新读取身份。
界面不把reload404或网络失败当作成功/空列表，不将配对端伪装为完整管理壳。

两独立browsercontext真实HTTP/SQLite证明创建/claim/save/revoke丢响应后的恢复、
消息owner可见、FakeProvider Run/报告可读、越权拒绝、撤销后无内容。
Neutral/Zira/Y2K双mode、owner/paired两surface、中文/英文390和长名称共12布局，
实际PNG检查无重叠/逐字挤压，document overflow全0；既有主题/Token树保持。
2052前端/1178Python/build，13/58/6浏览器，76最终fixturePNG无pageerror/外部HTTP；
required标记定位和sending时提前unroute的脚本失败保留，未保存敏感码截图。

主4180 PID1104938与5173启用且原业务行不变。配对端不能自动调用模型；
真正远程网络/HTTPS/物理手机、委托执行和进程迁移仍未实现。
证据`frontend/evidence/devices-2026-11-23/README.md`及ADR-0024，未声称用户最终视觉接受。

## 39. 研发测试框架与真实证据

日期：2026-11-27。沿用研发Dialog和RunWorkspace同一业务树，增加AppSelect的
unittest/pytest选择，准备摘要、运行测试状态和选定测试Artifact显示真实框架。
换框架撤回preview/consent；prepared保留冻结值，失cap不隐式回退；收集/fixture错误
和人工审查保持独立。没有新首页、演示数据、组件库或按主题复制页面。

真实复制mybot源的fixture验收4项pytest从失败2→失败1→通过，1Run/2注入模型JSON；
副本写入/测试/HTTP/持久化实际，原文件不变。Neutral/Zira/Y2K双mode、1440英文/
390中文、reduced motion实际PNG检查无重叠，主入口8GET-only通过。
2309前端/1312Python/build，10专项/58综合/8主只读与76最终fixturePNG；
保留综合context中断与主GET早期时序失败，最终均独立完整重跑。
主4180/5173已启用、原业务行不变；不是模型效果/真机或完整pytest插件兼容认证。
见`frontend/evidence/coding-pytest-2026-11-27/README.md`。119/9/110保持。

## 40. 修订计划与Pi真实闭环

日期：2026-11-27。Task目标页显示当前vN、修订和版本历史，原Editor同树适配基线、
排序、完整影响/阻塞与发布确认。旧Task/Run保留，新要求产生新身份与新验收；
history不混实时review，retired可看/记补充但禁新执行。真实双browser409保dirty，
丢发布响应原GET，主题/语言不替换baseline。

原模型表单增加Pi选择与kind badge，配置、测试、调用有独立事实。
实际SDK进入研究/隔离编码，原Run仍显示真实测试与独立审查，没有演示主页/假Agent/
第二套主题页面；SDK与前端组件库分开。2374前端/1406Python/build，
计划9/13PNG+影响补帧1/2PNG、Pi5/10PNG、综合58/61PNG、主8GET，
共81检查/86最终PNG。看图后对未露完整影响区的Editor截图另补内部滚动桌面/390图，
不以document overflow0单独宣布内容可见。脚本opaque storage/密码role/required/
重复按钮失败保留，新环境完整重跑。主入口已启用、原行相同，无付费模型/真机认证。
见`frontend/evidence/plan-revisions-pi-2026-11-27/README.md`。119/9/110不变。

## 41. 基线变化的人工解决

日期：2026-11-27。在既有研发Dialog内显式比较三份完整内容，每文件纵向details，
仅writable提供current/checkpoint/manual选择与完整文本输入；readonly/tests固定当前。
比较和手工输入只形成下一轮候选，不伪造已应用/已测试状态。重比较保留正文但撤回选择，
配置变化清preview/consent；迟到200响应必须与最新比较binding一致，prepared回执冻结豁免。
原Task/Run同树展示新根/起点/旧来源，累计与增量Diff含义分开，无新主页或主题页面。

最终2435前端/1446Python/build通过，8专项/58综合/8主只读和75fixturePNG；
三style双mode、1440英文/390中文/reducedmotion，实际手工输入和prepared/result均看图，
手机仅内容区滚动，无文档溢出。P2race修后两新fixture全重跑，不拼接修前截图。
模型为受限JSONfixture，副本/测试/HTTP/持久化真实；主入口已启用、原行不变。
不是自动merge、原项目应用、真机或模型质量认证。
见`frontend/evidence/coding-reconciliation-2026-11-27/README.md`。119/9/110保持。
