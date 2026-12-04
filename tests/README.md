# 实现验证

上游研究探针独立于业务测试，见 [research/README.md](research/README.md)。OpenMausBot P0 不使用生产数据、不发送模型请求；REA 完整证据与底座采用结论分开记录。

Runtime Lab 的预览验证独立运行：`node --test tests/research/test_runtime_preview.cjs`，浏览器入口 `design/runtime-lab/verify.mjs`。它只测试本地夹具，不自动启动或调用任何上游执行器，结果见 [预览记录](../docs/RUNTIME_LAB_PREVIEW.md)。

## 后端

```bash
.venv/bin/pip install -r requirements.lock
.venv/bin/python -m pytest -q
node --check web/app.js
```

测试使用临时目录/SQLite、FakeProvider 和 HTTPX MockTransport，不发送外部模型请求。覆盖文件与凭证边界、发送确认、幂等、角色路由、调用计量、部分失败、截断、暂停/取消/续跑、重启与访问控制。

Codex 故障测试只运行临时 fake CLI，覆盖事件用量、超时、取消、输出限额、临时文件/读取任务清理、共享单通道、临时隔离 cwd/忽略 AGENTS 规则，以及恢复时复用已完成研究。不会执行本机真实 Codex。

研发实现的固定 pytest profile 使用已安装依赖和同一隔离 runner，只运行明确选中的
`.py` 文件，禁用项目配置、conftest、插件与缓存，不安装依赖或执行任意命令：

```bash
.venv/bin/python -m pytest -q tests/test_coding.py tests/test_coding_continuation.py tests/test_coding_pytest.py
```

它验证进程内 fixture/参数化/assert、收集与 fixture 错误、全跳过/xfail、时限和原文件不变。

计划修订和Pi专项：

```bash
.venv/bin/python -m pytest -q tests/test_task_plan_revisions.py
MYBOT_REQUIRE_PI_RUNTIME=1 .venv/bin/python -m pytest -q tests/test_pi_provider.py tests/test_pi_integration.py
```

Pi测试使用真实锁定SDK和仅localhost HTTP/SSE mock，不使用fake CLI或真实模型。
先按`runtime/pi/README.md`安装依赖。普通全量缺可选SDK时明确skip相应集成项；
验收命令的`MYBOT_REQUIRE_PI_RUNTIME=1`要求SDK存在，缺失直接失败，不能用skip冒充通过。
无SDK时配置拒绝/不fallback等纯API检查仍执行。

代码基线处理专项：

```bash
.venv/bin/python -m pytest -q tests/test_coding_reconciliation.py tests/test_coding_continuation.py tests/test_coding.py tests/test_coding_pytest.py
```

比较和人工全文决定均不写宿主文件。新tests/readonly基线、freeze后源变化、旧hash、
两profile实际运行和新checkpoint根接续均验证。独立
`tests/reconciliation_browser_server.py`只在严格一次性目录允许固定基线推进；
该夹具写入与产品副本写入/模型调用分别留证，不能指向主4180/5173。

重试测试覆盖来源快照 hash、显式重放确认、最低新增预算、角色模型重新分配、来源 Run 不变、幂等请求、活动运行互斥和服务重启后的 lineage；不会自动发起真实 Provider 重试。

`tests/test_backend_service.py` 通过 MockTransport 检查配置/GET 无网络、显式 POST consent、
公共 health 不代表认证、回环地址限制、拒绝重定向/超大响应/慢流、幂等撤销和在途竞争。
不读取凭证、不连接上游服务；`tests/test_work_items.py` 校验 119 个编号及统计口径。
`tests/test_conversation_sync.py` 覆盖读取前确认、原生字段/hasMore、当前连接参数、
默认生产禁用、撤销阻断缓存/Bootstrap/写回、失败不污染旧缓存、重复去重和重新验证 origin。

本轮存在一条 Starlette TestClient/httpx 迁移警告，非测试失败；尚未迁移 httpx2。

数据库迁移与离线恢复准备专项：

```bash
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 PYTHONPATH=.:tests .venv/bin/python -m pytest \
  -c /dev/null -p no:cacheprovider -q \
  tests/test_database_migrations.py tests/test_database_operations.py
```

在临时空库/旧库及DELETE/WAL两种日志模式下，实际子进程中断DDL、加列、
ledger/version、Workflow和commit；验证全回滚或完整新版本、并发只登记一次、
未来/损坏版本拒绝、原记录/候选/未知状态保持和私有副本演练。
不运行主环境模型或执行恢复。旧迁移测试显式构造无ledger的旧库；
已登记v1缺对象应拒绝，不再用自动重建当作正常升级。
操作说明：[数据库规程](../docs/DATABASE_RECOVERY.md)。

Worker执行进程中断专项：

```bash
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 PYTHONPATH=.:tests .venv/bin/python -m pytest \
  -c /dev/null -p no:cacheprovider -q tests/test_execution_recovery_process.py
```

`execution_recovery_process.py`仅接受有marker的自有`/tmp/mybot-execution-recovery.*`目录。
真实应用/HTTP/SQLite/Engine配合确定性本地Provider与独立fsync请求journal，
在prepare/授权入队/claim/Call登记/Adapter入口/计量/Agent输出/成果发布等边界实际退出进程。
重开同库，分别核对真实Adapter次数、原Call/usage/候选/成果、未知锁及跨模式准入；
另在恢复事务提交前后退出，验证原子性和再次恢复不新增调用或事件。
单Worker问题/报告发布与Run成功同事务，双Worker已有部分成果保持；
回答Run原来源不变、已登记但未进入Adapter也仍保守unknown。
这不是主数据故障注入、付费Provider效果或硬件断电认证。
历史失败轮与最终结果分别记在[交付记录](../docs/CORE_EXECUTION_RECOVERY_PLAN_2026-12-04.md)。

计划建议和native Pi工具恢复：

```bash
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 PYTHONPATH=.:tests .venv/bin/python -m pytest \
  -c /dev/null -p no:cacheprovider -q tests/test_harness_recovery_process.py
```

新helper复用上述自有目录marker/进程控制，只走确定性text/native Model Port，
真实Pi冻结文件只读工具及独立fsync请求journal。覆盖建议Artifact绑定、Pi工具和第二Call、
成果提交前后、恢复事务中断、取消、known/模糊失败、伪退回queued与直接claim。
不启动真实Pi SDK子进程或付费模型；原Worker55专项保持原文件。
见[方案与本批结果](../docs/CORE_RECOVERY_ROADMAP_2026-12-04.md)。

编码/普通研究与只读诊断：

```bash
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 PYTHONPATH=.:tests .venv/bin/python -m pytest \
  -c /dev/null -p no:cacheprovider -q \
  tests/test_coding_research_recovery.py tests/test_recovery_diagnostics.py
```

三固定profile实际baseline失败/修复通过、test/Diff/checkpoint/report提交前后中断、
宿主退出后的真实测试parent death、owned scratch重启清理与symlink反例；
普通研究经prepared recovery intent/fresh consent/重放确认创建child，核对源Run不变。
诊断实际HTTP/CLI/read-only SQLite，覆盖七模式、历史unknown、正文隔离、
错误状态/权限/边界/truncation；不运行主库或付费模型。
Node可信模块须因新增prctl限制显式本机重建，命令仍为`runtime/node-test/build.py`，
不自动安装依赖。原100项Worker/建议/Pi进程测试保持。
失败轮、最终全量和主启用见[交付记录](../docs/CORE_C06_SOFTWARE_DELIVERY_2026-12-04.md)。

## 浏览器

需要 Node.js、Playwright 和本机 Chrome。测试工具可安装在仓库之外：

```bash
npm install --prefix /tmp/mybot-browser-tools playwright@1.56.1
PLAYWRIGHT_MODULE=/tmp/mybot-browser-tools/node_modules/playwright/index.mjs \
CHROME_PATH=/usr/bin/google-chrome \
node tests/verify-live.mjs
```

`TEST_PORT` 默认 4182，冲突时显式指定空闲端口。脚本创建临时测试服务与数据目录，注入仅测试可用的 FakeProvider，结束后关闭服务；不会调用真实模型，不使用生产 `.runtime/`。

检查包括创建项目/模型、预览并启动运行、Agent/调用/审计/成果、展开状态、审查持久化、手机导航和表单、令牌登录/退出/重新登录。尺寸为 1440/1024/768/390/320px，不是真机或 Safari 兼容性认证。

超时诊断流程使用 BrowserProvider 固定故障夹具，检查 API 持久化和 320/1440px 弹窗，不是一次真实 Codex 超时。

Backend 表单、显式健康检查、撤销及刷新状态使用 MockTransport，新增截图为 backend-desktop/mobile；
不代表用户真实 OpenMausBot。新增 conversation-desktop/mobile 截图均为合成数据，
完整报告新增一条完整读取/缓存流程；不将旧 14 条交互误认为已测试这条流程。

结果写入 [evidence/browser.json](evidence/browser.json)，截图的“测试输出”是夹具，不是模型回答质量证明。

## Server Task Query Slice

`test_task_query.py` covers the bounded read-only task query contract and uses
isolated SQLite fixtures without starting an execution Worker. It does not
invoke a model or read the user's database.

```bash
.venv/bin/python -m pytest -q tests/test_task_query.py
PYTHONPATH=. .venv/bin/python tests/benchmark_task_query.py --tasks 2000 --samples 3
```

`benchmark_task_query.py` always creates and removes its own synthetic temporary
directory. Measurements are not production load tests or frontend performance
evidence. See `docs/decisions/ADR-0011-server-task-query.md` and
`docs/evidence/task-query-2026-11-16/README.md`.
