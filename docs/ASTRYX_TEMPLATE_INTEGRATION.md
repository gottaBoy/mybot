# Astryx 模板整合与多样式

日期：2026-11-13。依据：用户逐条指定的 20 个模板、基础组件与“一套代码多种样式”要求。
保留 ADR-0006 的渐进迁移边界，不改变 Provider、设备权限或认证协议。

2026-12-06 P2沿同一form-wizard/work-item-detail树加入采用研究方案：
原AppDialog中复用AppCheckbox/AppButton/native disclosure核对所选正文，
同一领域Sources组件用于Dialog和Run，仍消费语义Token，无新vendor primitive或主题分支。
没有重生成模板／依赖升级或把报告当执行权限；准确报告来源使用原Run Artifact深链接。
最终前端122文件/3476/typecheck/build与生产round07七流程/12主题尺寸/13PNG通过；
整体后端全量和本机状态见[交付记录](CORE_CODING_REPORT_HANDOFF_2026-12-05.md)。

2026-12-05 P1沿work-item-detail同一TaskWorkspace重排首屏目标/验收摘要、
当前工作和精确下一步；原执行方式沿同一AppButton树收进native details，不新建通用primitive。
AppButton与原Dialog/导航guard继续承担动作和确认，TaskAcceptancePanel仍同实例，
完整编辑仅review可见，原四视图/URL不改。没有重生成模板、复制vendor源码或第二主题分支。
前端120文件/3435/typecheck/build、生产round04九流程/12主题尺寸/12PNG通过；
390×844目标与主动作首屏可见，真实模型响应为本地fixture，后端启用结果见
[交付](CORE_TASK_WORK_SUMMARY_2026-12-05.md)。这不增加模板计数或声称P2–P4已交付。

2026-12-04沿work-item-detail原调用页增加lazy RunObservability领域组件：
AppSegments切Agent/模型/Harness，AppDataTable汇总和逐Call，原AppDialog承担详情。
继续AppButton/AppBadge及同一语义Token，不新增vendor primitive、模板副本或主题分支。
3370前端/typecheck/build、生产5流程/12实际主题尺寸/12PNG通过；手机沿Astryx原具名滚动区
Tab到右侧动作会自动入视野，桌面完整表头和短ID可见。见ADR-0051及本批交付记录，
不把三fixture响应和只读聚合当付费效果、完整C07或新的模板采用计数。

2026-12-02编码过程可见性沿同一Run树新增实际测试历史，复用AppDataTable/AppBadge/AppButton，
精确列出真实validator/round/receipt和成果入口，不创建执行/数据写入/新主题分支。
安装的Astryx Table自带具名可聚焦滚动容器，手机Tab移入右侧证据按钮会自动滚动；
去掉外层重复焦点，未复制/修改vendor实现或依赖脆弱样式选择器。
最终前端115文件/3306与build通过；生产浏览器证据见ADR-0046和本批交付记录。

2026-12-02 C05沿原form-wizard/work-item-detail研发Dialog增加显式新增路径、多行本地草稿、
冻结缺席路径和capability撤回门禁，Run/Artifact沿同一树呈现新增范围与schema2检查点。
复用AppTextArea/原Dialog/Checkbox/Select/导航保护，无新vendor primitive或主题分支。
最终113文件/3253/build和Orca生产6流程/12实际主题尺寸/12PNG通过，
见`frontend/evidence/coding-new-files-2026-12-02/round-06/`。并非完整项目环境或真机认证。

2026-12-01 C04在同一Task/Run组件树加入source-bound Task人工交付状态、证据核对、
accept/rework/revision/stale和列表当前页小型index；复用AppBadge/AppButton/AppDialog/
DraftGuard和既有导航回执，不新增vendor primitive/主题分支/复制页面。
前端全量112文件/3233/build，最终独立UI14流程/24几何/26PNG通过。
真实Task保留unknown/changes_requested状态而不伪造accept；更多Task lifecycle与用户视觉确认仍待。

2026-12-01用户反馈入口看不到变化，沿table-filter/work-item-detail同一业务树提升
具名Task导航和真实协作主操作，仍用现有AppButton/语义Token，无新共享组件/vendor来源。
原Task选中/Inspector/历史Run分开，未advertise新cap保留旧主操作，模型确认不变。
前端3111/108文件/build、新入口12主题尺寸路径/24PNG及主8GET-only通过；
这只是入口可达性修正，不是完整Workflow/团队交付或用户视觉接受。

2026-11-30 C03采用增量：沿form-wizard/work-item-detail/ai-chat同一Task树新增lazy
研究/回答/放弃Dialog、持久问题面板和Run来源/结果账本；复用AppDialog/Input/TextArea/
Select/Number/Checkbox/Button/Badge/DraftGuard/语义Token，无新vendor组件/模板/主题分支。
前端2978/103文件/tsc/build，最终18生产检查/48几何/54PNG，Neutral/Zira/Gothic
双mode/英文1440/中文390，主8GET-only/原行不变见
[最终证据](../frontend/evidence/worker-questions-2026-11-30/README.md)。
app244.27/gzip75.83、初始CSS39.89/7.50、lazyQuestion16.50/6.42、Dismiss6.71/2.92kB，
旧chunk提醒保留。新mode严格null/精确source来源，旧Run合同保留；
技术验收不等于真机/付费模型效果/用户视觉接受，119项与模板计数不变。

2026-11-30 C02采用增量：沿form-wizard/work-item-detail在同一Task增加lazy双worker
确认与原ID恢复，Run展示真实Dispatch/Call/报告；复用AppDialog/Input/Select/Number/
Checkbox/Button/Badge/DraftGuard和同一Token，不新增模板、vendor组件或主题分支。
全量2813后最后118定向/tsc/build，最终生产15检查/24几何/24PNG、三style双mode/
英文1440/中文390及主8GET-only通过，见
[最终证据](../frontend/evidence/worker-dispatch-2026-11-30/final/README.md)。
初始app243.65/gzip75.67、CSS39.89/7.50kB，lazyWorkerDialog15.88/5.88kB；
旧chunk提醒保留。不是长期Agent、任意DAG或真实模型质量认证，119/模板计数不变。

2026-11-29 Pi工具采用增量：沿form-wizard/work-item-detail的同一
Task/Run树增加lazy只读工具候选、原ID核对和安全审计。复用AppDialog/Select/Number/
Checkbox/DraftGuard及语义Token；不新增vendor组件、模板或主题分支。前端2658测试/
tsc/build、开发/生产各10浏览器检查、三style双mode与中文390通过；45最终PNG、
主入口GET-only/原数据一致见`frontend/evidence/pi-tools-2026-11-29/`。
初始app242.51/gzip75.49kB，lazyPiDialog11.81/4.85kB；119项台账与模板计数不变。

2026-11-27嵌套采用增量：沿work-item-detail/form-wizard/ai-chat同一Task树，
增加祖先导航、本层计划/验收汇总、scope失效和明确放弃prepared补充候选。
复用AppDialog/Select/Checkbox/Button/Badge与语义Token，没有新增组件库或页面分叉。
三style双mode、中英桌面/390、二次确认/Escape/focus/unknown核对见
`frontend/evidence/nested-plans-2026-11-27/`；模板和119项台账计数不变。

2026-11-27 Node采用增量：沿form-wizard/work-item-detail现有研发Dialog和Run树，
添加Node.js node:test选择、能力/运行时错误、实际profile及测试项口径。
复用AppSelect/原确认/成果包装，不生成模板、不新增vendor组件或另一套页面。
同一冻结候选三style双mode、英文1440/中文390与真实Node结果见
`frontend/evidence/coding-node-2026-11-27/`；模板与119项台账计数不变。

2026-11-26目标交付增量：沿Task work-item-detail和form-wizard适配增加真实子任务、
固定依赖、人工报告门禁、原准入凭据。编辑器复用AppDialog/Input/TextArea/Checkbox/Button，
列表与原因沿同一Task/Run树和语义Token；未复制模板或新增vendor组件。
三style双mode/中文390、长表单与离开保护见ADR-0030及本批证据。

2026-11-26后续采用：现有研发Dialog与work-item-detail增加代码起点选择、检查点分页、
本轮要求、继承Diff、运行来源、累计/增量patch与结构化代码快照导出。
复用AppSelect/Button/TextArea和原状态/Token；未引入新组件库、第二套页面或模板生成。
ADR-0029的前后画面与实际合同见`frontend/evidence/coding-continuation-2026-11-26/`。

2026-11-26采用映射增量：form-wizard/work-item-detail的现有mybot适配增加
前轮成果选择、正文核对、冻结与Run来源；复用AppCheckbox/AppButton与语义Token，
没有重生成模板、升级Astryx或另建主题页面。见ADR-0028及本批浏览器证据。

## 1. 一套产品，不是 20 个演示站

| 选定模板 | 产品落点 | 真实边界 |
| --- | --- | --- |
| login-sso | 独立登录页、会话入口 `#login` | 接现有令牌认证；SSO 仅标未配置，无伪造重定向 |
| shell-nav / shell-side-nav | Workbench 导航、页头、手机抽屉、快速查找 | 页面/项目/运行导航，不直接启动模型 |
| dashboard / dashboard-progress / dashboard-alert-rail | `#overview` 总览、项目进度、异常侧栏 | 每任务最近 Run；完成不等于测试/人工接受 |
| kanban-board | 工作台“看板”视图 | 真实任务与最近运行；无演示优先级/截止期，不拖动伪造状态 |
| table-filter | 任务优先工作台、独立“运行记录”视图 | 单条筛选、任务去重、排序后分页；运行记录保留列显隐/行距；不宣称完整 JQL/保存视图 |
| table-tree | `#hierarchy` 项目→任务→运行 | Bootstrap 投影，不扫描仓库文件 |
| table-inbox | `#inbox` 待处理双栏 | 未运行/异常/暂停任务，不是 IM/邮件已接入 |
| canvas-editor | Run “工作图” | 固定阶段、选择/缩放/检查器；不是图文编辑器或任意 DAG 执行 |
| work-item-detail | Run 工作/调用/成果/审计 | 来源、执行、测试、人工决定分开 |
| ai-chat | Run正文与Task“任务会话” | Task不可变补充消息、选单条后显式安排下一轮；不隐式重发历史或伪造assistant正文 |
| ai-chat-landing | 任务目标入口、会话与未运行空态 | 保存Task/消息不调用模型，资料/资源确认后独立执行；未接自动长期Agent |
| form-wizard / form-wizard-inline / form-wizard-dialog | 资料→模型资源→确认运行 | 一条共享确认流程；前两步不调用模型，返回修改清除 consent |
| settings-dialog | “偏好设置”与配置表单 | 样式/明暗/密度/语言本地保存；连接仍需显式测试 |
| documentation / documentation-technical | `#documents` 项目资料、任务验收与文件清单 | 只读已保存项目资料，不静默读取源码或自动远程图片 |

上表表示选定模式的适配落点，并不表示每个上游模板的全部交互已复刻。
完整原始模板仍是独立参考，不能把它们的假数据/假保存/无动作按钮导入业务。

## 2. 可复现来源

安装包及 CLI 固定 `0.7.13`。20 份 CLI 产物位于
`frontend/src/app/<id>/page.tsx`，保留上游 copyright 和 MIT 通知。未升级包、未运行
`astryx init`；重复的 canvas-editor 请求未覆盖现有副本。

用户命令在 `frontend/` 使用已安装 CLI 等价执行：

```bash
pnpm exec astryx template login-sso ./src/app/login-sso
pnpm exec astryx template kanban-board ./src/app/kanban-board
pnpm exec astryx template canvas-editor ./src/app/canvas-editor
# 其他 id 使用同一模板命令；不加 --overwrite 覆盖本地修改。
```

CLI 把远程演示媒体替换为占位。`table-tree` 和 `form-wizard` 的“安装 canvas-editor /
Next”提示来自示例字符串扫描，实际没有对应包导入，因此没有安装这些无关依赖。
`#templates?template=<id>` 仍可在原 opaque iframe 中查看参考，模板不直接进入产品入口。

## 3. 一套代码，多种样式

- 唯一产品组件树在 `frontend/src/workbench/`，不是按主题复制页面。
- `components/ui/themes.ts` 注册 Neutral/Zira/Gothic/Matcha/Stone/Butter/Chocolate/Y2K，
  主题包按需加载；Zira 是用户授权的配色 Token 适配，不是替换 Astryx。
  `AppTheme` 处理异步过期结果和失败保留。
- style ID、light/dark、comfortable/compact、zh/en 分开保存，切换不改业务数据。
- `--wb-*` 由 Astryx 语义 Token 映射；字体使用系统回退，不自动下载外部字体。
- 主题编辑器草稿与产品外观分离，不因产品换肤覆盖正在编辑的主题源码。
- 项目自有包装层使用 Badge、Avatar/AvatarStatusDot、AvatarGroup/Overflow、
  Skeleton、CommandPalette（按 group 自动使用 CommandPaletteGroup）及 Table 插件。

排版参考授权及阅读范围见 [REA_ZIRA_LAYOUT.md](REA_ZIRA_LAYOUT.md)，没有引入 Zira
运行时、组件 CSS 或账号数据；主配色按用户后续授权映射成 Token。
项目规则已更新到根 `AGENTS.md`，不另建大小写不同的规则副本。

## 4. 验证与未完成

最终类型/构建/单测和浏览器结果以 [PROGRESS_LOG.md](PROGRESS_LOG.md) 的本轮条目为准。
需核验多样式计算值、持久化、键盘选择、表格排序/列显隐、看板、树展开、收件箱、
文档、工作图、对话、Wizard consent、手机与深色，不以生成源码当成集成成功。

没有新增企业 SSO、动态 DAG、长期 Agent、IM/邮箱连接器、跨设备迁移、代码执行，
也没有自动重跑正式 Codex 历史任务。重试与资源仍需下一切片在 React 中实现。

## 5. URL 查询状态

用户给出的 `jql`、`mode`、`view`、`groupBy`、`group` 已纳入 URL 状态合同：
支持普通 query 和 hash query，视图切换保留它们，刷新/后退恢复。

当前只实现 `ORDER BY created ASC/DESC`、`ORDER BY summary ASC/DESC` 的有限排序兼容；
这不是完整 JQL 解析器。mybot 没有团队身份/assignee 字段，因此
`assignee = currentUser()` 保留原文并明确报错，不默默忽略条件返回全部结果。
非 none 分组或其他表达式同样拒绝执行。

完整 JQL 和 currentUser 负责人筛选属于已提出、尚未实现的需求，需要先确定真实身份/
负责人模型及查询引擎合同，不能把 Zira 的领域或接口当成现成能力。

## 6. 工作台排版再收敛

2026-11-14 用户否定整合后的密度。本屏改用 `FocusedWorkbench.tsx`，
不再同时常驻概览、项目侧栏、草稿卡片与历史运行列表。任务表共用 Astryx Table，
默认按任务归并；选中后才出现 Inspector，手机使用已有 AppDialog。
真实分页与 URL page/pageSize、任务 ID 查询、手机/桌面排序同源一并补齐。
未引入新的组件库或主题分支；旧集成截图保留，新证据单独记录，不将旧测试结果冒充
本次重新布局的验证。详见 UI_ITERATIONS 第 14 节和进度日志。

## 7. 搜索与结果导航器

2026-11-14 用户再次要求认真对照 Zira 的搜索/列表后，第 6 节的单条下拉筛选方向
不再作为当前视觉方案。`FocusedWorkbench` 改用紧凑全宽页头、提交式查询区、实际
状态/项目导航和结果工具栏；编号与摘要分列，标题/项目单行截断，详情保留完整内容。

查询用 Astryx TextInput/Button/SegmentedControl，经项目包装后实现 draft/committed；
结果工具栏用小号 Selector、Table 的受控排序与真实分页。`q/filter/project/order/
page/pageSize` 进入 URL，刷新/前进后退恢复，不表示已有完整 JQL 语法。
范围导航在桌面可折叠，手机使用同份 Astryx Dialog，不再把筛选隐藏后不留入口。
只在任务列表显示任务排序/容量控件，不给看板/运行记录添加无效果选项。

这仍是同一业务树/Token 注册，不引入 Zira 组件库、保存过滤器、示例 autocomplete
或假团队字段。最新证据见 `frontend/evidence/search-list-2026-11-14/`；
此前的模板整合与任务优先截图保留，但不能代表本轮体验已通过用户评审。

## 8. 蓝图第一执行包

2026-11-14已实施工作台范围/主内容区域重组，顶部通用查找不变；查询与视图控件
使用既有项目Astryx包装，容量和页码移动到底部，已有单排序转为按需Dialog。
`AppSegments iconOnly`映射安装包`isLabelHidden`，保留读屏名称，供窄屏视图切换。
没有新增列/多排序/分组或Natural language占位。

并行完成资料选择与调用详情刷新两个真实交互修正；组件模板存在仍不等于这些合同
天然成立。最终230项单测、构建、44项浏览器通过，证据
`frontend/evidence/blueprint-multiagent-2026-11-14/`；完整待办见TODO_INDEX。

## 9. 第二批整改与Issues专题

2026-11-14保留同一业务树、Astryx0.7.13与已有20份模板参考：

- table-filter模式由项目与任务工作台共用；真实列菜单使用DropdownMenu封装，
  单排序收在右上列工具，摘要列不可隐藏。列顺序/多排序仍不是已实现事实。
- shell导航的Quick find补全任务源，遵守活动Dialog/Menu的快捷键范围；
  table-tree使用受控展开，table-inbox手机详情用现有AppDialog。
- form-wizard增加字段错误、首错焦点、快照409显式重取与草稿离开确认。
  模型测试增加请求ID和持久回执，不把失败/unknown呈现为成功。
- 各包装默认使用DensityContext的舒适/紧凑/触控；八样式之外可独立选强调色，
  仍不是按样式复制页面。显式局部密度覆盖保持可用，需另行验收。
- work-item-detail迁移原生恢复/资源草稿与同页unknown锁；跨刷新持久恢复意图和
  精确回执仍缺失，WUI-06不能因此标完整完成。

本批最终运行结果另记PROGRESS_LOG。用户新截图的Issues研究为
`REA_ZIRA_ISSUES.md`及三份专题，截图与本地Zira源码不同；
IZ-01–08仅为下一轮适配顺序，不冒称新的模板能力已接通。

## 10. 2026-11-15 三项合同收尾

继续保持React19、Astryx0.7.13、项目包装层及同一组件树，没有升级或再生成CLI副本。

| 已采用模式 | 本轮真实接通/验收 | 未扩大为 |
| --- | --- | --- |
| table-filter / table-inbox | 项目固定scope、查询/分页/BackForward、手机同源详情与焦点专项 | 后端团队ACL、完整JQL或服务端分页 |
| work-item-detail / form-wizard-dialog | 持久恢复意图、显式执行、精确回执、GET恢复及新候选 | 任意外部命令恰好一次、费用已结算或执行迁移 |
| shell-nav / forms / AppDialog | 受管同文档导航、保留目的entry、busy/401/未保存决策 | Safari真机或跨文档绝对可取消 |

资源草稿与回执使用不同状态，不把模板里的禁用/示例控件当业务动作。applied回执可从
成功/运行中来源的只读历史入口查看；刷新不重发。外观仍可独立切样式、强调色、密度、
语言和明暗，不重挂表单或另建主题页面。

本轮418项前端、306项Python、构建及57/16/9/9生产浏览器报告通过，78截图在
`frontend/evidence/ui-closeout-2026-11-15/`。上节WUI-06“仍缺失”是11月14日历史状态，
已由ADR-0007/0008及本批结果取代；正式4180未重启、接口未启用。原119项计数不变，
长期Agent、IM/邮箱、任意DAG、设备接力与代码执行没有因此获得新权限或实现。

## 11. Basic查询候选第一切片

2026-11-15继续复用table-filter与shell模式，不重新生成模板、不升级依赖。
主查询行的既有AppInput/AppSelect形成Text/Project/Status内存草稿，AppButton的Search
一次提交候选；同一行X清除按钮有disabled/pending边界。没有引入第二套表单或查询控件。

状态合同与源码/研究区别记录在REA_ZIRA_ISSUES_QUERY第8节。canonical导航原因只区分
push/replace/traverse；前进后退恢复整份已提交查询，展示push保留草稿。
窄屏沿用既有AppDialog/Filters即时范围，而非假装隐藏的Selector仍可触控。

生产验收见`frontend/evidence/query-drafts-2026-11-15/README.md`。本项不等于
PowerSearch/ComplexSelector已接通、完整JQL/字段多选、私有保存视图或服务端查询完成。

## 12. 多选条件与任务表设置

2026-11-15沿用同一React/Astryx0.7.13业务树，未升级或重新生成模板：

- 新项目包装AppMultiSelect直接使用发布包MultiSelector，支持真实选项搜索、多选、清除、
  count触发器和adaptive呈现；可搜索模式trigger为button，combobox在popup搜索框内。
- table-filter对应真实项目/状态目录与OR/AND条件，JSON参数有严格验证和旧单值兼容。
  手机Filters复用同一候选，Search显式提交，不再只检查隐藏桌面控件的resize状态。
- Table/DropdownMenu/AppDialog模式承载列顺序、显隐与最多3层排序；现有显示列菜单/
  单排序入口保留。“管理列与排序”只从表格右上工具进入，不再新增单独页头排序按钮。
- 列顺序与显示偏好只存非敏感本机设置；排序是可分享URL，均不是SavedView。Title必显示，
  JQL仍锁排序，Task多排序/顺序不能冒充Run历史或Board的相同排序。

发布包类型和实际hook验证见OPEN_SOURCE_RESEARCH第26节；约束ADR-0009。
634项前端、构建、58/15/16/30/9/9生产报告及111截图见
`frontend/evidence/advanced-workbench-2026-11-15/`。未接新的模型/SSO/外部执行能力，
保存视图、服务端分页、Safari/真机和用户视觉评审仍是后续工作。

## 13. 可见排版整改

2026-11-15用户在“页面没变化”反馈后批准实际可见整改。继续使用同一业务树和发布包：

| 模式 | 本轮适配 |
| --- | --- |
| shell-nav / table-filter | 独立全局查找；两级页头；一行查询与独立结果工具带，视图左/列设置右 |
| Selector / SegmentedControl | 桌面查询模式保留Segments，手机用adaptive Selector；切换不提交/清除草稿 |
| table-filter / work-item-detail | Inspector打开时列工具仍属于表格；项目/编号、目标、验收、文件和历史分区 |
| settings-dialog / Table | 保留独立样式/强调色/明暗/密度/语言及列排序，触控英文分页增宽 |

没有重新生成模板或引入Zira组件/新依赖；不是保存视图、Agent执行或多端接力已启用。
前后对照与781项单测、生产布局/综合/高级/草稿/项目/连续性26/58/30/15/16/10项，
见`frontend/evidence/visible-workbench-2026-11-15/README.md`。视觉仍待用户评审。

## 14. 保存视图完整合同验收

2026-11-16继续沿table-filter、settings-dialog及AppActionMenu/AppDialog实现，不升级包：

- 保存/另存/更新/删除对应真实单用户workspace/project资源，不是模板的样例保存指示。
  捕获已提交查询和已应用列配置，加载复制快照；不是URL动态绑定或团队共享。
- 版本冲突保留原revision与草稿；丢响应锁原ID，不自动再写。GET当前资源不冒充原请求回执。
- 触控菜单采用Astryx的dialog/button形态，提交弹窗同时核验dialog/alertdialog；
  320px未知结果、390px中文保存、键盘与焦点在浏览器实际验证。
- 长反馈位于页头下方同主题反馈区，320/360px分页两行，查询仍一行；没有另建手机业务树。
- 修复实际project_unavailable映射、非JSON401清理，以及订阅建立前URL变化的初始化缺口；
  后者使用原canonical监听并补初始读取，不添加第二套原生导航器。

合同和限制见ADR-0010；证据`frontend/evidence/saved-views-2026-11-16/README.md`。
原4180未重启，主服务启用仍需独立确认；不是新的执行型Workflow、连接器或设备接力。

## 15. 服务端任务页接入

2026-11-17，IZ-07.2沿现有table-filter/Table模式接入bounded task-query，不重生模板、
不升级React/Astryx、不复制任务页或主题分支。既有单行查询、顶栏Quick find、表格右上列/
排序工具、密度与中英文保持同一业务树。

| 采用模式 | 本批适配 | 明确未扩大为 |
| --- | --- | --- |
| table-filter / query wrappers | 只从committed URL查询请求；能力明确准入，固定项目与SavedView保持合同 | 完整JQL、自动模型请求或未知backend静默回退 |
| Table / sort hooks | server页原序透传，表头仍可设置排序，提供全量行数/页起点ARIA坐标 | 在browser重排一页来冒充全局排序、跨页不可变快照 |
| Skeleton / result state | 不同query隐藏旧结果；同key刷新保留行并busy；失败显式GET重试 | Provider/写请求自动重试、错误归零或成功空态 |
| refresh / query state | explicit成功revision触发显式重读；poll只使ready页失效，不取消loading或重试error | 每次Bootstrap对象变化即重放、403/404后台无限重试 |
| shell / canonical navigation | Back/Forward保留请求页；clamped页只影响展示，不rewrite history | 全浏览器/真机导航认证或持久结果租约 |

严格DTO与请求绑定不在browser重算文本匹配/排序：JS与Python可能使用不同Unicode版本；
server算法标识不是Intl等价或冻结所有Unicode映射，有限15样例不构成全域证明。
合同ADR-0012；870前端（38文件）/499Python/typecheck/build通过；稳定生产专项35项/6PNG、
实际API6项/2PNG、高级30项/24PNG最终通过。包含真实6s poll不取消8s query、不重试403，
显式Retry只1GET及HTML401清理。最终综合58项/60PNG也已通过，共92PNG、无pageerror。
非空fixture的fresh guard失败保留，换只读确认空库的fixture.OaPiOM后重跑成功。采用证据见
`frontend/evidence/server-pagination-2026-11-17/README.md`。
Bootstrap及Quick find/侧栏计数/Inspector历史尚未减量，不宣称全站规模改进。
原4180/5173未重启，新能力未主环境启用；保存视图已启用事实不变。没有新增执行、
设备、连接器或真实模型调用，原119/110统计不变。临时4187/5176已停止，本批提交push另记。

## 16. 选中任务详情与历史按需读取

2026-11-17，IZ-07.3a继续使用work-item-detail、AppDialog、Badge、Button和Skeleton包装，
不重新生成模板，不复制桌面/手机业务树。新`TaskInspector.tsx`由原内联组件抽出，
保留标题/项目/目标/验收/明确文件/历史分层；仅新增独立历史分页和读取状态。

- capability.task_detail明确true后，选中才GET详情，默认20条历史；声明后错误不回退Bootstrap。
  页面与详情共用严格Task投影校验，后端一次只读快照保持latest/attempts/history一致。
- 列表页与详情历史页分开；换任务、关闭重开从第1页，外观/语言切换不读取或执行模型。
  同任务刷新保留有效内容并busy，旧任务/旧页响应丢弃，失败只提供显式GET重试。
- 继续沿Astryx状态与焦点约定，不用`:disabled`单独识别可用控件。
  末页Next的ARIA禁用曾导致真实键盘失败，现候选同时排除ARIA禁用，用户已移动焦点时不抢回。
- 跨桌面/手机容器切换会重挂Inspector，任务选择保留但历史页回1；未声明跨断点历史页持久化。

943前端（39文件）/562Python/typecheck/build通过；最终详情40/真实45Run详情6/查询35/
综合58项通过，77最终PNG，无pageerror。早期33/35项和末页焦点失败不是最终结果，
失败单独保留。合同ADR-0013，证据`frontend/evidence/task-detail-2026-11-17/README.md`。
Bootstrap、Quick find/计数/Board/Run历史等仍全量，不把模板接通写成IZ-07.3整体减量完成；
没有真实模型、凭证或正式DB写入，原119项计数不变。主4180未启用新能力，
已启动原本停止的5173并核验200；临时4187/5176已停。

## 17. 远程Quick find与计数读取

2026-11-18（始于11月17日），IZ-07.3b1沿shell-nav/CommandPalette与table-filter范围模式，
继续React19/Astryx0.7.13和同一业务树，不生成模板副本或引入其他库。

- AppCommands扩展发布包SearchSource、footer/input/renderItem插槽，保持分组、Escape和键盘；
  本地导航与远程project/task/Run引用分离，不在browser重新筛server返回的Unicode结果。
- source稳定，callback refs不丢输入；旧结果generation与捕获click/Enter防止pending旧命令执行。
  显式busy/失败/真空/截断，samequeryRetry借支持的Context setSearch只GET，IME保持安全。
- Shell徽标和状态范围用独立计数；Task最新态与Run历史分母不混用，错误unknown不归零。
  同scope刷新保留已验数值并busy，未知活跃数保守轮询但不重放失败计数。
- legacy缺能力保留完整原本地命令，声明能力后不回退Bootstrap域样例；HTML401清私有投影。

1054前端/639Python/build与搜索32/计数15/真实API6/综合58/详情40通过，81最终PNG；
见`frontend/evidence/workspace-reads-2026-11-18/README.md`、ADR-0014及REA第30节。
不是项目引用目录/完整Bootstrap减量或新执行能力；原119/9/110不变，主4180未启用新cap。

## 18. 有界项目引用目录

2026-11-18，IZ-07.3b2沿shell-side-nav和table-filter的目录分区模式；保留React19、
Astryx0.7.13及同一业务树，不重新生成模板、不增加第二组件库。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| shell-side-nav / Button | 侧栏和任务范围共用ProjectReferenceDirectory；endContent对齐真实计数 | 随机项目/假在线状态或完整Project对象 |
| TextInput / search command | 本栏草稿/Search/非IME Enter与主任务查询分开；明确加载/空/失败 | 拿本地筛选一页当服务端完整搜索 |
| Button / pagination | 服务端20项页、范围/总数、独立补齐选中项，末页焦点排除ARIA禁用 | 把截断目录当全部选项，固定范围伪装成可切换命令 |
| Dialog / responsive navigation | 手机只挂当前可见导航，Filters沿既有Astryx弹层 | 跨重挂保留本栏草稿/页码或新增多端接力 |
| semantic tokens / density | 三style双mode、实际计数边沿与长名截断检查 | 另写主题分支、导入Zira组件或整页视觉接受 |

最终1199前端/710Python/build与生产37/8/58/15项通过，82PNG、无pageerror。
见ADR-0015、REA第31节和`frontend/evidence/project-references-2026-11-18/README.md`。
保留重复挂载/旧hidden-DOM测试失败。Bootstrap和完整Project消费者未减；
原4180未启用新cap、5173继续legacy，无真实模型或正式数据写入，119/9/110不变。

## 19. 查询项目分页多选与视图引用校验

2026-11-19，IZ-07.3c1a沿table-filter、form-wizard-dialog和work-item查询模式；仍为React19/
Astryx0.7.13和项目wrapper，不重新生成模板、增加库或导入Zira实现。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| table-filter / Button | 原项目条件位置换ProjectQueryPicker，单行主查询保持 | 新造第二查询页、点击选项就提交Run/任务查询 |
| Dialog / TextInput / Checkbox | 有界分页/独立Search/跨页候选，手机Filters内复用嵌套Dialog及focus | 把MultiSelector的本地hasSearch当远程目录API |
| form / read states | 读取失败、确认missing和unknown分开；空选择不读selected，100上限 | 截断refs伪装全目录、假完整Project数据 |
| saved-view action | 加载先fresh GET+baseline校验；校验阶段锁/最终导航准入 | 新写幂等、模型重试或旧detail不许离开 |
| theme / density | 三style双mode、mode切换保留候选、中文手机长文本 | 另建主题组件树、用户最终视觉接受 |

1245前端/build与生产44/32/58/5项、96PNG通过，无pageerror；
ADR-0016、REA第32节及`frontend/evidence/project-query-selection-2026-11-19/README.md`。
原4180未加载新cap；Bootstrap、完整Project路由/列表/表单仍待迁移，
原119/9/110不变，无真实Provider/凭证/正式DB写入或部署。

## 20. 完整项目页、摘要列表与任务项目单选

2026-11-20，IZ-07.3c1b沿原table-filter、work-item-detail、form-wizard-dialog组织，
保留React19/Astryx0.7.13和同一业务树；未重生模板/升级/引第二组件库。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| list / published Button | lazy Projects列表保留目标/目录，bounded摘要+真Task/历史Run数、URL页/查询 | notes全目录分发、逐项目HTTP或页面手写主题 |
| work-item detail / Dialog | route先按需完整Project，原任务页复用，项目资料弹窗读真实5字段 | 最小ref补空字段当完整Project、读取即模型发送许可 |
| form / RadioList | AppRadioList封装发布组件，显式分页单选、shared density、输入/dirty保护 | Checkbox伪单选、默认选Bootstrap首项或假项目 |
| loading / stale / error | 初次/换ID隐藏旧内容，同ID暂时失败明确旧值，403/missing/401独立 | 失败空/零、自动任务POST或新写幂等 |

1314前端/787Python/build；最终生产37/44/58/4项、81PNG、无pageerror。
合同ADR-0017/REA第33节/`frontend/evidence/project-resources-2026-11-20/README.md`。
主4180未加载cap、5173继续legacy；Bootstrap与其他消费者未减，不扩119统计或执行权限。

## 21. Run历史有界表格

2026-11-20，IZ-07.3c2a沿table-filter/table模式和原RunsTable，不生成新模板或第二页面树，
继续React19/Astryx0.7.13与项目wrapper。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| table / AppDataTable | serverSorted保序、totalRows/rowStart真实全历史分母/ARIA、最小引用行 | 当前页冒充全量、browser再sort/filter/slice |
| query / single sort | 同一Basic/JQL草稿行，runOrder单字段URL与Task排序分开 | 完整JQL、Task SavedView保存Run状态 |
| table settings / density | 右上既有Dialog控制列/行距，父视图跨页保持，手机只结果体横滚 | 新主题分支、page size名义控件或持久view |
| pagination / Button | 唯一20/50/100 footer、clamp、busy禁用与父层focus恢复 | 表格换页即模型执行、GET错误自动写重试 |

1415前端/906Python/build；生产48/实际9/综合58、80最终PNG、无pageerror，
三style双mode/390中英/迟到/真实poll/ARIA focus有证据。见ADR-0018及
`frontend/evidence/run-query-2026-11-20/README.md`，源码观察与运行证据分开。
原4180未加载cap、Bootstrap及其他视图仍全量，不外推整体传输或用户最终视觉接受。

## 22. 看板按列有界读取

2026-11-20，IZ-07.3c2b1沿既有kanban-board卡片/分列组织，继续React19/Astryx0.7.13、
同一TaskBoard树，不生成新模板或复制Zira实现。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| kanban / AppCard | 服务端Task最新态五列、每列20项/真实总数，复用完整Task DTO展示目标 | 当前卡片数冒充全量、历史失败当Task失败 |
| Button / local footer | 独立列页码/范围/Previous/Next，busy阻断，URL与Back/刷新 | 假容量选择、拖动Run状态或模型自动执行 |
| shared query | boardPages独立；Search重置，呈现保持，固定Project按原始操作意图适配 | Task/Run排序容量控制Board、完整JQL或保存Board视图 |
| semantic CSS / focus | 列内纵滚/画布横滚，父层横向位置及可用focus恢复 | vendor内部DOM样式、第二主题树、全局传输减少 |

1540前端/996Python/build，生产专项50/实际8/综合58，76最终PNG无pageerror；
三style双mode/390中英/真实poll及fixedscope回归见ADR-0019与
`frontend/evidence/task-board-2026-11-20/README.md`。主4180未加载cap，其余消费者仍待迁移，
无真实Provider/新权限，不改变119台账或声称用户已接受整体视觉。

## 23. Inbox列表与按需详情

2026-11-20–21，IZ-07.3c2b2沿table-inbox的列表/选中正文与work-item-detail组织，
继续React19/Astryx0.7.13及同一WorkInbox业务树；未生成新模板或增加组件库。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| table-inbox / Button | Task最新pending/attention有界页、真实总数/范围，明确选中ID | 历史Run失败重复计数、客户端筛一页当全量 |
| scope / TextInput | 单行scope/Search/Clear；scope即时且保留text draft，Search才commit | 任意JQL/项目/状态表达式、模型自动请求 |
| detail / Dialog | 仅当前呈现读取，移动一份正文，fresh Task/Run操作；cap缺失用完整list快照 | advertised失败回退Bootstrap、假error/上下文或读成功即执行许可 |
| pagination / semantic layout | 唯一20/50/100 footer、局部列表/正文滚动，busy与focus保护 | 重新生成页面、第二主题、只改文案的容量控件 |

生产59专项/8实际API/58综合、78最终PNG无pageerror；三style双mode、390中英、
慢GET跨poll/迟到/明确失败与移动焦点见ADR-0020和本轮evidence。
这是Inbox局部闭环，后续优先按`PRODUCT_GOALS_CURRENT.md`整合目标/任务/Agent/成果，
不自动继续下一投影；主4180未加载cap、Bootstrap仍全量。

## 24. 目标、任务、Agent与成果工作区

2026-11-21，产品T0–T6初版沿work-item-detail、shell-nav、table与原Run工作区整合；
继续React19/Astryx0.7.13、project wrappers和同一业务树，不再生成演示模板。

| 采用模式 | 本地适配 | 未扩大为 |
| --- | --- | --- |
| work-item-detail | 稳定Task route，Project/Task目标、验收、文件分开；创建落在Task | 装饰性目标卡、静态进度或假Agent |
| SegmentedControl / semantic layout | goal/work/review URL视图，桌面上下文/运行侧栏、手机同源纵向布局 | 按主题复制页面、任意Workflow编辑器 |
| Button / task history | 真实20项历史页和exact Run选择，busy/focus保护，缺模型有配置入口 | 历史失败当Task失败、读取即执行授权 |
| original RunWorkspace | lazy嵌入Agent/Call/graph/artifacts/review/recovery，expectedTask身份约束 | 第二执行权威或另一份成果写逻辑 |

1683前端/996Python/build、生产37/58和主入口6检查通过，73最终PNG；
三style双mode/390中英/长资料，目标均在首屏，见ADR-0021及
`frontend/evidence/task-workspace-2026-11-21/README.md`。保留创建后navigation被busy阻断真缺陷、
403内容保留及迟到guard修复。4180已在备份/原记录比对后更新，5173实际使用新能力。
不是持续会话、Workflow版本、多端控制或全部模板业务能力完成，119台账不变。

## 25. 任务会话与显式下一轮

2026-11-21，沿已生成的ai-chat、work-item-detail与form-wizard模式，继续React19、
Astryx0.7.13和项目wrapper；本批未新复制上游源码或引入第二业务树。

| 采用模式 | 本地适配 | 边界 |
| --- | --- | --- |
| ai-chat / AppTextArea | 持久补充消息、单Unicode计数、20项时间线 | 无伪造assistant、自动历史重发或长期记忆 |
| SegmentedControl / iconOnly | Task四视图，手机具名图标/完整ARIA名称 | 不按主题复制Task页或截断所有标签 |
| Badge / Button | saved/prepared/applied、精确Agent/成果链接、独立页外prepared | 关联Run不等于执行成功，组件不生成事实 |
| form-wizard / Dialog | preview→资源确认→持久prepare→同IDexecute，未知GET核对 | 没有自动POST重试、重开自动同意或绕过prepared |

最终1813前端/1055Python/build；24专项/5真实接口/58综合/6主入口，
91最终fixturePNG，无最终pageerror。三style双mode/390中英与手机可访问名称已验。
见ADR-0022及`frontend/evidence/task-conversation-2026-11-21/README.md`；
主4180已受控启用PID234937，5173实际使用，不把fixture当正式数据。
prepared撤销、自动会话记忆、Workflow版本、设备接续和连接器仍未完成，119计数不变。

## 26. 固定Workflow配置、发布与历史

2026-11-23，沿work-item-detail属性编辑、form-wizard确认、table历史及canvas-editor
的阶段关系组织原则，适配单个固定流程。没有新复制模板源码或引入第二组件库，
不是任意DAG画布。React19/Astryx0.7.13与项目wrapper、语义token保持。

| 模式 | 本地采用 | 事实边界 |
| --- | --- | --- |
| 固定阶段关系 / Button | 三模型阶段与独立人工审查，选择阶段显示输入/输出/属性 | 不伪造节点执行或拖动改状态 |
| Input/Select/Number/TextArea | 真实草稿的模型/指令/五项限制，CAS保存 | 保存不调用模型，未知字段拒绝而非丢失 |
| Dialog/Checkbox | 精确impact/revision/hash、独立发布确认与operation核对 | 发布不代表Run完成或连接测试 |
| 历史分页 / Button | 20项版本页、只读历史；Run向导可选页外旧版本 | 不用最新定义覆盖旧Run，不把首20当全量 |
| 同一主题树 / CSS | 三style双mode、手机有界历史列/长hash省略 | overflow0不等于文字未被挤压 |

1958前端/1132Python/build，21专项/58综合/6主只读、70最终PNG；
六组合实际色/字体/圆角、名称宽/行高均验证。阶段指令与研究任务数由后端实际消费，
旧Run明确未记录。证据见`frontend/evidence/workflow-versions-2026-11-23/README.md`。
主4180/5173已恢复启用，无正式发布/模型请求；原119/9/110不变。

## 27. 设备管理与独立任务接续入口

2026-11-23，沿shell导航、settings/表单确认、work-item-detail和ai-chat模式适配，
继续既有Astryx0.7.13与项目wrapper，不生成/复制另一份模板或引入设备厂商UI。

| 模式 | 产品采用 | 权限/事实边界 |
| --- | --- | --- |
| Task action / Button | 精确Task进入设备授权，fresh读取后确认范围 | 导航不是创建邀请或启动模型 |
| Input/Checkbox/Dialog | 一次性配对、掩码内存码、显式复制/关闭与撤销确认 | 码不进URL/storage/证据，未知回执不伪成功 |
| Badge / 有界目录 | 真实设备ID/Task/scope/到期/撤销、20页范围 | 没有假online/设备健康/控制租约 |
| 独立PairPortal / AppTheme | 只看授权Task/最近Run/report/20消息与保存补充，三style双mode | 不挂ownerBootstrap，不因配对给模型/Run权限 |
| 同源TextArea / 事件读取 | Unicode计数、同ID核对、GET恢复、手机纵向 | 不自动重发、不是全量历史/执行迁移 |

2052前端/1178Python/build，13专项/58综合/6主只读，76最终fixturePNG；
owner/paired两surface的12stylemode/中英390/长名均验，document overflow0。
见ADR-0024及`frontend/evidence/devices-2026-11-23/README.md`。
主4180/5173已启用，正式4设备表空；HTTPS/真机、委托执行控制仍待，119计数不变。

## 28. 历史Run与显式阅读位置接续

2026-11-24，沿work-item-detail、table历史和既有ai-chat接续入口，保持React19、
Astryx0.7.13、项目wrapper和同一业务树；没有新通用组件、模板副本或第三方源复制。

| 模式 | 本地采用 | 事实边界 |
| --- | --- | --- |
| Task action / AppButton | 复制精确Task/视图/选中Run链接，Clipboard结果明确 | 复制不配对、不携带secret/草稿/费用consent |
| AppSegments / 语义布局 | 配对端概览/目标/会话/运行/成果，同Task切换保留内存草稿 | 单一页面树，不把切换当执行/跨设备草稿同步 |
| AppButton / AppBadge / 分页 | 固定20项真实历史、页外Run选择/精确报告，GET重试与focus保护 | 不展示配置/文件/Agent控制，不用latest补缺失旧Run |
| AppTheme / 共享tokens | Neutral/Zira/Y2K双mode、1440英文与390中文、报告优先可见 | 截图是fixture，不是真机或远程HTTPS认证 |

2099前端/1191Python/typecheck/build通过，专项10/6PNG、综合58/61PNG、
主入口GET-only6；最终证据见
`frontend/evidence/device-history-2026-11-24/README.md`。
配对端历史组件只在相关视图与明确cap时挂载；错误Task隐藏内容，unknown发送继续原ID核对。
主4180/5173已启用，原业务行与4空设备表保持；D3b/D4b更广/D5b仍开放，119计数不变。

## 29. 一次执行委托与双端确认

2026-11-25，沿form-wizard末步、settings设备目录、work-item-detail属性与确认模式，
保持Astryx0.7.13、项目wrapper/共享tokens和同一业务树，无新增通用组件或vendor源码。

| 模式 | 产品采用 | 真实边界 |
| --- | --- | --- |
| form-wizard / AppSelect | 最后一步明确“立即启动”或“仅准备”，改方式清consent | prepare不调用模型，不凭prepared自动执行 |
| 设备目录 / AppButton / AppDialog | 真实设备的精确候选/模型/资源摘要，owner一次grant与撤销 | 不把pair scope扩成通用执行，busy/unknown不能关闭换请求 |
| AppCheckbox / AppBadge | 配对端二次确认、authorized/applied/revoked/expired/superseded事实 | applied是入队，不是模型成功/费用结清 |
| ExecutionFacts领域组件 | 两端同份有界摘要，资料数量/bytes/hash、阶段模型/限制 | 不显示文件正文/路径/endpoint/key_env；Codex输出非硬限制另说明 |
| 同源页面与主题 | owner/paired三style双mode，1440英文/390中文；模态内部滚动 | 双browser不是真机、HTTPS或Safari认证 |

生产专项9/12PNG、综合58/61PNG、主入口8只读通过；最终代码测试与构建见
`frontend/evidence/device-execution-2026-11-25/README.md`。
owner准备/授权和paired执行均是独立明确动作，丢响应只原ID核对；没有展示假进度或在线。
主4180/5173已启用，原记录不变/新授权表空；通用控制、D4b更广、D5b仍开放，119计数不变。

## 30. 核心研发实现与真实测试

2026-11-25用户授权隔离修改/明确测试，保持React19/Astryx0.7.13和项目wrapper。
沿form-wizard、work-item-detail、canvas阶段/检查器与shell模式接到同一Task/Run树，
没有新增通用UI、vendor副本、第二主题或按样式复制页面。

| 模式 | 本地采用 | 事实边界 |
| --- | --- | --- |
| Task action / Button | 研发实现入口与独立prepared候选GET | 不以点击入口调用模型 |
| Dialog/Input/Select/Number/Checkbox | 精确文件/writable/不变tests、模型与资源确认 | pristine关闭不多问；unknown锁原ID，prepared重开新确认 |
| work-item-detail / stage graph | baseline/implement/test逐轮事实、顺序与Agent成员 | 不把coding前3阶段冒充规划/研究/汇总 |
| 原Artifact区 / pre | 真实Diff、测试数/退出码/argv/输出，patch/JSON导出 | 报告或人工接受不等于代码应用/合并 |
| 共享tokens / AppTheme | 候选/结果两surface、三style双mode/1440英文/390中文 | 非真机或用户视觉满意度认证 |

2197前端/1229Python/21核心定向/build；10专项/58综合/8主只读、76最终fixturePNG通过。
见`frontend/evidence/coding-core-2026-11-25/README.md`；成果图只读归一滚动重拍，保留反例。
主4180/5173已加载，原记录不变/coding_jobs0，无正式模型/测试自动调用。
仅显式文件/Python unittest首版；更多runtime/任务分解/成果上下文仍待，119计数不变。

## 31. 明确引用前轮成果

2026-11-26沿用原form-wizard/work-item-detail适配与Astryx0.7.13：
AppCheckbox选择候选，AppButton核对正文/来源，原向导确认模型和发送；不复制模板页面。
引用候选未核对时阻止前进，dirty状态复用原导航保护，冻结后只读重开。
Run同一业务树展示原来源与正文，语义Token统一，未新增通用组件或vendor依赖。
turn context专用纵向排版修复原notice挤列，没有新主题分支。

最终coding10/refs7/综合58/主GET-only10，共85浏览器、85最终fixturePNG；
三style双mode/中英/390与reduced motion的真实画面见
`frontend/evidence/core-continuation-2026-11-26/README.md`。
2217前端、1245Python与17后补专项/build通过，保留原警告。
主4180/5173已启用且原数据不变；只是下一研究Run的明确输入，没有自动应用旧patch。

## 32. 代码检查点接续

2026-11-26，原研发Dialog的AppSelect/TextArea/Button复用进同一业务树，
实现原项目/检查点切换、有界来源分页、本轮要求、继承修改/原基线与精确输入核对。
prepared与unknown保持原确认/导航合同，没有新增通用UI组件或重生成上游模板。
Run detail保留源Run/Artifact与根基线，累计/增量Diff与代码JSON按真实格式查看/下载，
round0区分继承代码基线。三style双mode、1440英文/390中文、reduced motion已复查。

2250前端、1267Python全量与44后续核心定向/build通过，78前端合同再验；
8专项/58综合/8主只读共74检查、73最终fixturePNG。
主4180/5173已启用，正式数据不变，没有自动开始模型或测试。
详见`frontend/evidence/coding-continuation-2026-11-26/README.md`及ADR-0029。

## 33. 真实子任务与前置报告审查

2026-11-26沿Task work-item-detail与form-wizard落点整合真实Task拆解，固定2–8项、
显式文件/目标/验收/依赖，preview后确认；AppDialog/Input/TextArea/Checkbox/Button均用既有
项目包装，未新增通用UI/vendor副本/第二页面或重新生成模板。
列表是同一Task业务树，角色/调用/成果仍复用原RunWorkspace；上下文中显示准入身份，
当前状态与历史凭据分开。长表单底部取消和dirty Escape使用同一导航保护。

2278前端/1288Python全量与22最后定向/typecheck/build通过，保留原警告；
8主专项/3窄屏编辑/58综合/8主只读，共77浏览器检查/72最终fixturePNG，
三style双mode、英文1440/中文390/reduced motion。主4180/5173已启用，原数据不变。
证据`frontend/evidence/task-plans-2026-11-26/README.md`，没有声称计划修订/AI自动拆解/真机完成。

## 34. 固定pytest验证

2026-11-27沿form-wizard/work-item-detail已适配的Dialog/Run树新增测试框架选择和实际
profile显示，复用AppSelect/Button/Checkbox与原语义tokens，未新增通用UI、vendor源码、
模板副本或主题分支。默认unittest保留；pytest能力丢失可放弃候选、不可执行。
2309前端/1312Python/typecheck/build通过，10专项/58综合/8主只读与76最终fixturePNG，
三style双mode/1440英文/390中文/reduced motion已验。主4180/5173启用、原数据不变；
模型生成是fixture，测试进程真实。证据`frontend/evidence/coding-pytest-2026-11-27/README.md`。

## 35. 计划版本与Pi执行选择

2026-11-27，保持Astryx0.7.13、项目wrapper、同一Task/Run树和语义tokens。
原form-wizard的TaskPlanEditor增加修订baseline/impact/CAS/consent；
work-item-detail显示当前vN、retired门禁和20项冻结history。
TaskPlanHistory是领域组件。原模型表单复用AppSelect选Chat/Pi，ModelRow badge只表示
保存kind，测试/执行依然独立。没有复制vendor源码、重生成模板、主题页面或升级frontend；
Node SDK位于独立runtime。

2374前端/1406Python/build，81browserchecks/86fixturePNG，
三style双mode、中英/390/reducedmotion与主8GET-only通过。
证据`frontend/evidence/plan-revisions-pi-2026-11-27/README.md`；
回答为mock，SDK/HTTP/写副本/测试真实。主入口已启用，原数据不变，119/9/110保持。

## 36. 三份基线与人工起点

2026-11-27沿原form-wizard/work-item-detail落点，在同一CodingRunDialog加入项目领域组件
CodingBaselineResolution，复用AppSelect/TextArea/Badge/Button和details展示三份来源。
只writable有决定控件，测试/readonly固定当前；换配置撤回比较/consent、重比较保留手工正文。
已冻结候选与Run分别显示旧来源、新根与人工起点，不另建页面/主题/通用组件或vendor副本。
1446Python/2435前端/build，74browsercheck/75fixturePNG、三style双mode/中英390/
reduced motion与主8GET-only验证。迟到preview竞态修后全新fixture完整重跑；
主入口已启用、原行不变。见`frontend/evidence/coding-reconciliation-2026-11-27/README.md`。
