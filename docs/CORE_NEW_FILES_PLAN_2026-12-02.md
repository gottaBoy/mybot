# C05 显式新增文件首片

日期：2026-12-02，America/Los_Angeles。起点`44db251`。
合同：[ADR-0045](decisions/ADR-0045-explicit-isolated-new-files.md)。
状态：首片已通过生产构建fixture验收并本机启用；C05整体仍部分。

本片解决现有编码只能替换选中文件、不能创建模块的问题。新增路径逐个声明且属于可写范围，
预览与准备核对原路径不存在；冻结后仅在隔离副本创建，使用原测试profile验证。
新文件Diff与schema2检查点支持普通继续；不安装依赖、不删除/rename、不扩大测试进程权限。
涉及新增路径的人工基线解决暂不支持，明确拒绝，旧schema1和原回执保持。

1. 冻结DTO、路径缺席语义、限额与兼容合同。
2. 实现no-follow缺席核对、可信写入、Diff、schema2检查点及普通接续。
3. 同一研发Dialog接入新增路径、capability与冻结核对，复用unknown/dirty保护。
4. 真实隔离测试/旧合同回归、生产构建、独立fixture浏览器与清理。
5. 记录结果和未认证范围；本机启用另做空闲/备份/原行比对，不把代码当已启用。

C05整体与19包计数保持；依赖、完整构建环境、文件删除和受控worktree仍待。

## 已交付与验证

同一研发Dialog增加显式新增路径，路径自动进入本轮可写范围，预览清楚列出原来缺席的路径。
多行草稿保留换行；修改后预览与consent失效。capability缺失/撤回阻止执行，但保留原ID
GET及放弃已知准备。严格client同时支持schema1/2成果，不把新增路径变为空文件。
后端no-follow缺席检查覆盖现有文件/目录/FIFO/悬空symlink/祖先链接和前缀冲突。
冻结后不因宿主路径后续变化而重写候选，更不会覆盖宿主。每轮只写私有副本；
新文件/空文件Diff可供git apply --check核对但产品不应用，正常检查点接续重跑真实测试。
涉及新增路径的基线解决明确拒绝；旧候选和schema1无字段补写。

前端最终113文件/3253项、typecheck和生产build通过。后端分批226个profile/Task验收、
166个新增文件/旧coding/continuation/reconciliation/Node runner通过；另3个特殊文件名
patch check通过。不把有交集的批次相加或称作新后端全量。保留既有Starlette/chunk警告。
最终Orca浏览器round06：6流程、12实际theme/locale/geometry、12PNG；两Run/三fixture响应，
真实缺模块失败→创建错误→修复通过→界面选检查点→新基线通过→新修改通过/增量Diff。
丢prepare响应后原ID/GET恢复和fresh consent验证通过，原测试/宿主路径保持不变，
source/build/verifier前后hash相等；owned服务4198退出。此前失败/较窄轮次独立保留。
没有付费模型效果、实体手机或用户视觉批准的证明。

主4180旧PID2069102经空闲、一致私有backup、Store副本演练和原列原行比对后优雅退出，
同command/cwd/env启用PID3785175；5173原进程保留。原数据仍为1Project/1Task/6Run/
1Model/18Agent/17Call/6Artifact/157Event，原Workflow保持，coding和Task验收表空。
启用后5173桌面1440/手机390的GET-only检查通过：真实capability、shell和无整页横溢出；
不截取/导出正式正文，随后再次核对原列原行hash保持。5173 PID1305022保持。
没有正式新Run、Call或验收Decision；历史Task的unknown/报告返工阻塞不解除。
私有备份`.runtime/backups/before-new-files-20261202T134331Z/`目录700、文件600，
不入Git。该PID-bound脚本以后不可盲目重跑。

证据：[round06](../frontend/evidence/coding-new-files-2026-12-02/round-06/README.md)。
下一片应单独冻结依赖/构建环境或受控文件删除范围，不能因本片创建权限自动扩大。
