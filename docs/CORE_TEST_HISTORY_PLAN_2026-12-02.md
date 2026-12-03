# 研发实际测试过程可见性

日期：2026-12-02，America/Los_Angeles。起点`3c2a4d2`。
合同：[ADR-0046](decisions/ADR-0046-coding-test-history-projection.md)。
状态：首片实现、单测/构建和最终生产fixture验收完成，本机前端可用。

本片补已有编码执行的可观测性：原始/继承/人工核对基线和每轮验证直接显示，
逐行给出真实测试数、失败/错误/跳过、耗时、退出码与对应成果入口。
最近测试状态来自最新实际validator，运行中不会复用上一轮“通过”。
缺回执保留未知，错绑/损坏不显示成空历史或通过。不同轮次不相加为唯一测试数。

只消费现有RunDetail、Agent.step_key和test_result，不新增API、迁移或执行动作。
成果按钮只选择本Run已读取的精确Artifact，Run切换/同Run损坏刷新后的旧回调拒绝。
新模块、测试执行、候选和原请求合同仍是原ADR；删除文件与新runtime权限并未获授权。

已完成：

1. 有界实际Agent/Artifact/round/profile/argv/receipt投影和独立诊断。
2. 同一Run工作区的Astryx表格/状态/证据操作；手机采用原组件具名可聚焦滚动区。
3. 前端全量115文件/3306项与生产build通过；保留既有大chunk警告。

浏览器复用原拥有目录/端口的新增模块fixture，真实测试及两个Run来自API-only setup，
不是新测试历史UI自动执行模型。round01已通过6流程/12几何，但截图发现桌面数值列过宽，
故进一步压紧数值列并补同Run损坏后的旧点击保护。外层重复焦点随后移除，直接用安装包
原有具名滚动区。中间轮次保留焦点测量等待、移动模拟方向键不稳定和Orca焦点保护拒绝，
不将这些失败合并为通过。round08流程通过但表头仍截断，最终增宽两表头再完整重跑round09。

最终round09通过6流程/12实际style-mode-locale-size/12PNG，桌面所有列无需滚动，
手机Tab到证据按钮自动带入视野。方向键移动模拟行为未认证；不通过更换产品键盘处理掩盖。
真实两Run/3fixture响应是API-only setup，新测试历史UI不触发执行；baseline失败/
修复失败/通过和后续新Run继承基线真实执行。键盘/点击三个精确成果不发POST，
受控running/missing/corrupt/401读取变体均如实显示/清理；原文件/宿主缺席路径保持。
最终source/build/verifier前后hash相同，owned4198退出，浏览器拥有页面均关闭。
fixture模型响应并非付费Provider质量/真机/用户视觉批准证据。

本机4180 PID3785175、5173 PID1305022保持，不需后端重启或新数据库操作；
主只读原列原行比对保持，正式编码/验收表空。未替历史Task清unknown或接受报告。
5173实际新模块GET、1440/390 shell/无整页横溢出通过，主只读后再次比对原记录不变：
1Project/1Task/6Run/1Model/18Agent/17Call/6Artifact/157Event及原Workflow草稿保持。
主6个历史Run为research，无coding Run可显示该表，没有为演示新增正式数据。
C05/C07更广范围和19包口径不变。

初始app245.73/gzip76.11kB、CSS39.89/7.50kB；lazy RunWorkspace45.28/15.24kB，
coding-results0.64/0.31kB，现有大chunk warning保留。
最终证据：[round09](../frontend/evidence/coding-test-history-2026-12-02/round-09/README.md)。
