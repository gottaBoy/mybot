# P1 任务当前工作与下一步

日期：2026-12-05，Asia/Tokyo。基线：`742dc35`。
合同：[ADR-0052](decisions/ADR-0052-task-work-summary.md)。
属于[研发任务交付设计](PRODUCT_DELIVERY_DESIGN_2026-12-04.md)的第一批。

## 用户可见变化

任务页标题下先显示目标与验收摘要；当前进展和一个主要下一步随后出现。
原先并列的研究、双Worker、编码等动作收在“更多工作方式”，原确认流程保持可达。
完整人工验收表单进入成果页，不再挤在目标正文前。
本批保留四个Task视图与旧深链接，不把后续三视图和方案到编码的交接冒称已经完成。

| 当前事实 | 显示与入口 |
| --- | --- |
| 尚未执行 | 安排工作；只展开已有工作方式，不调用模型 |
| 已准备候选 | 继续确认原工作，定位原request ID与原Dialog |
| 需要人答 | 查看待答问题，进入其精确来源Run与已有问题面板 |
| 运行中／暂停 | 查看实际当前Run，不推断进程或模型仍在线 |
| 历史调用结果未知 | 核对原请求，保留原来源Run与锁，不新建替代执行 |
| 研究已结束／编码测试通过 | 检查本次成果，定位准确Run，人工交付保持独立 |
| 前置阻塞／计划退役 | 查看任务安排，原gate保持 |
| 人工接受／返工／来源过期 | 显示原Task结论，继续精确成果审查 |
| 读取失败／身份不一致 | 状态无法核实，新准备和下一步动作阻止，不回退Bootstrap |

## 实现边界

`task_work_summary_v1:true`显式advertise新的owner只读GET。
同一个SQLite只读连接与事务调用既有Task验收／计划读取函数，
完整扫描相关历史unknown、准备、问题与未完Run后再推荐精确导航动作。
输出pending／active／work／evidence分别最多20、events最多10、直接子任务最多8；
分页段有total/has_more，分页观察条数不是唯一请求数，截断不推断无阻塞。
无正文／endpoint／secret进入新概览，Task自有目标与显式资料保持。
不新增schema、模型／测试执行权限、不改原回执和unknown合同。

前端验证完整DTO、Task保存正文和来源、分母／边界、推荐目标属于当前来源。
请求取消、迟到响应、401、capability撤回和刷新期保护沿现有读取器及导航guard。
旧handler／模型与文件确认复用；查看和打开确认不自动执行。
概览只是读到的事实，不代替真正执行时的事务准入。

## 验证记录

本片实现、fixture技术验收与本机启用完成，用户可理解性仍需本人判断。
最终后端全量2483pass/759.18s/一个既有Starlette warning，含25新summary案例；
三实现／测试摘要前后保持。早全量为补历史状态校验中止，876pass/420.41s，
不能作为完整pass；早夹具schema/返回值与浏览器焦点/刷新时序失败独立保留。

最后前端120文件/3435pass、typecheck/build通过；后端定向25pass，
另`tests/verify_task_work_summary_states.py`独立4流程验证真实计划前置/修订退役、
queued/paused/known failed、实际编码最终测试失败且原文件保持。
生产round04已通过9流程/12实际主题尺寸/12PNG：三style双mode、英文1440×900/
中文390×844/reducedmotion，目标/当前进展/下一步同在首屏；六个本地确定性Provider响应
用于研究/提问/编码/超时设置，读取交互0POST，原文件保持。
source/build/verifier前后摘要一致、owned4199关闭。目录`task-work-summary-2026-12-04`
沿测试的UTC日期命名，对应本地Asia/Tokyo12月5日，不回写此前设计的历史日期。
构建初始app245.61kB/gzip76.08、CSS39.89/7.50，
lazy TaskWorkspace81.56/24.25、对应CSS7.07/1.53kB；保留既有Vite大chunk警告。
新概览进入原Task lazy边界，没有导入所有模板或预览组件。

首轮3个失败为test fixture连接追踪干扰实际Worker、Response没取JSON和畸形历史夹具；
修后15pass；扩充七mode原准备案例后23pass，新增状态／完整性校验后25pass。
一项旧Task视图新增测试误把禁用保留动作要求为消失，按实际合同修正；没有放宽准入。
建议准备测试改用实际production prepare保存完整候选，不拿public preview缺正文当durable输入。
这些失败与最终全量证据分开，不将测试数相加充当另一轮全量。

## 本机启用

主4180由idle1159735按原command/cwd/environment启用3630594，
原5173 PID1305022保持。新一致backup、Store副本演练、原列原行比对、
优雅SIGTERM退出、端口关闭与worker lock释放后才启动。
私有备份`.runtime/backups/before-task-work-summary-20261204T174326Z/`目录700／DB600，
不入Git；原PID绑定脚本不可盲重跑。

启用后两次GET-only核对：1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event、
原Workflow、v1与单个ledger、新旧准备／编码／验收表保持。
6旧Run execution projection及recovery diagnostic不变；正式Task仍unreviewed，
报告未接受与历史unknown阻塞不解除，新summary指向确切旧调用来源的Run。
主1440×900/390×844实际呈现无document横溢；手机目标底部311px、主动作底部521px，
完整验收表单隐藏、工作方式默认收起，读取检查0写请求。
无正式模型／测试／候选／Run／Decision／迁移新增，也未为演示插入成功数据。
本轮拥有浏览器页关闭，用户原任务页保留。

## 后续

P2显式研究报告到coding输入、P3成果交付与返工整合、P4固定有界协作执行单仍待。
P1完成后还需用户判断是否看懂，不把技术检查当用户体验已接受。
18包与119历史口径保持。
