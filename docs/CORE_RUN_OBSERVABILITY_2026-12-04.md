# Run 运行观测首片

日期：2026-12-04，America/New_York。合同：[ADR-0051](decisions/ADR-0051-run-observability.md)。

本轮先解决当前 Run 中“哪个 Agent／模型实际用了多少、哪些数据未知、怎样定位原调用”。
直接消费已有 RunDetail，不新增后端消费者或模型请求。

1. 校验现有身份和指标，冻结只读汇总口径：未知、真实零、部分报告、缓存子集分别处理。
2. 在原调用页加入 Agent／模型／Harness 分组，筛选精确原调用，防旧点击和失效选择。
3. 定向与全量前端测试、类型和构建，再跑独立生产浏览器与主入口只读核对。
4. 记录证据、维护接续和剩余目录，提交并推送。

C07仍部分；跨Run／服务端有界聚合、排队／工具／等待阶段、跨Adapter脱敏及账单对账
不是本轮已完成能力。18包目录与119历史口径不变。

## 实际交付

四步均完成，沿同一个RunWorkspace调用页增加lazy领域组件，复用AppSegments、
AppDataTable、AppButton和AppBadge。没有复制vendor源码、新主题分支或第二业务树。

| 操作／数据 | 实际落点与结果 |
| --- | --- |
| Agent／模型／Harness切换 | 只切本响应内的汇总维度，模型用原Call的ID和请求名称，不读当前模型配置 |
| 来源筛选／清除 | 本地精确Run/分组ID，显示对应Call；来源消失显示不可用，清除后才恢复全部 |
| 调用详情 | 复用原CallDialog；键盘和鼠标打开精确ID，关闭恢复焦点，旧回调重新校验当前身份 |
| 用量与缓存 | 真实零与缺失分开，显示已记录分母；125示例只算public input+output，70/10缓存子集不再加一次 |
| 耗时／费用 | 已记录Call毫秒合计，不推断墙钟／阶段耗时；缺价格快照仍未知 |
| 刷新、身份或指标损坏 | 缺失来源、损坏、空记录、401分开；不静默回退为空／零，不触发模型或解锁unknown |

最终前端117文件/3370pass，含新增57投影与7视图用例；typecheck/build通过。
初始app245.61kB/gzip76.07、CSS39.89/7.50；lazy观测JS10.18/4.00、
CSS0.54/0.27kB。保留既有Vite大chunk警告，未安装依赖。
本轮没有修改后端生产源码，不声称重跑2458后端全量。

最终生产[round07证据](../frontend/evidence/run-observability-2026-12-04/README.md)
为5流程/12实际theme-mode-locale-size/12PNG：
真实HTTP/SQLite/Engine下3个确定性模型响应、两个模型ID；125已返回Token、零与部分未知、
Agent/Model/Harness筛选、精确Call及焦点、损坏/空/移除/401变体均通过。
三style双mode、英文1440/中文390、reduced motion、手机Tab到右侧动作自动滚入视野通过；
文字与图标各按真实边界检查，桌面全部列和短ID可见，手机只有表格局部横滚。
交互检查0POST，独立Provider请求计数始终3；不是付费模型或真机效果证据。
source/build/verifier前后摘要一致，owned4199退出。

原round01–04夹具字段/native dialog选择器/返回值序列化失败独立保留；
round05是较早布局通过，round06是将无文本图标按钮扩展区误判为文字溢出的验证失败。
实际图标16px位于32px按钮内；修正为文字/图标分别检查，最终全流程重跑，不拼轮次。

主4180 PID1159735、5173 PID1305022保持。主只读检查6个旧Run/17Call都通过新投影，
1440/390实际呈现且0写请求；两次原列原行比较与旧Run/diagnostic核对保持：
1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event、原Workflow/v1/ledger不变，
准备／编码／验收表仍空。无正式模型／测试／Run／Decision新增，
历史Task仍unreviewed及原报告/unknown阻塞保持。没有为了展示观测表插入正式示例。

## 后续落点

C07仍部分、当前18包不减。下一切片先冻结服务端有界聚合与Call分页合同，
再考虑需要新埋点的阶段耗时；跨Run分母、队列／工具／等待、跨Adapter脱敏和账单来源
必须逐项定义，不能把本次前端聚合当作C08规模性能或费用对账完成。
