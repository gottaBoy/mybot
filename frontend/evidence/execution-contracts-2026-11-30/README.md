# C01 execution contract verification

`frontend/scripts/verify-execution-contract.mjs` owns a disposable loopback
backend fixture and can run against either a temporary Vite frontend or the
already-built `frontend/dist`. It writes the JSON report and accurately sized
desktop/Chinese 390px screenshots here. The fixture uses deterministic model
responses; HTTP, SQLite, the execution worker, the isolated coding test runner,
the React UI, and capability parsing are real.

Run from the repository root after the frontend dependencies are already
installed:

```bash
MYBOT_BROWSER_FIXTURE=1 \
PLAYWRIGHT_MODULE=/tmp/mybot-browser-tools/node_modules/playwright/index.mjs \
node frontend/scripts/verify-execution-contract.mjs
```

For the production-built render used by the final report:

```bash
MYBOT_BROWSER_FIXTURE=1 \
EXECUTION_CONTRACT_FRONTEND_MODE=production \
PLAYWRIGHT_MODULE=/tmp/mybot-browser-tools/node_modules/playwright/index.mjs \
node frontend/scripts/verify-execution-contract.mjs
```

The final `execution-contract-report.json` records 8 browser checks, 4
successful mode Runs, 12 computed geometry samples (three styles, both modes,
1440px and Chinese 390px), reduced motion, keyboard expansion, no external
requests, unchanged source hashes, and confirmed closure of fixture ports and
processes. `execution-contract-desktop.png` is 1440px wide and
`execution-contract-zh390.png` is 390px wide. The earlier 390px file saved
under `execution-contract-desktop-superseded-390.png` and its initial report
are retained as superseded verification evidence.

The independent API suite is:

```bash
.venv/bin/python -m pytest -q tests/test_execution_independent.py
```

It covers exact projections, successful coding fail-fix-pass, unsupported
controls with no Store mutation, direct Store authority, unknown mode and
corrupt binding rejection. Pi responses in this fixture are deterministic
native-step model fixtures; they are not a paid provider or pinned SDK quality
certification.
