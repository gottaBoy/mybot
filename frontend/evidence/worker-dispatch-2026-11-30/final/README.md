# C02 worker dispatch production browser evidence

Generated 2026-11-30T13:14:42.640Z.

Executed with:

```sh
MYBOT_BROWSER_FIXTURE=1 WORKER_DISPATCH_BACKEND_PORT=4197 WORKER_DISPATCH_FRONTEND_PORT=5197 WORKER_DISPATCH_FRONTEND_MODE=production WORKER_DISPATCH_EVIDENCE_DIR=frontend/evidence/worker-dispatch-2026-11-30/final node frontend/scripts/verify-worker-dispatch.mjs
```

The run used the current `frontend/dist` production build, a disposable empty
`/tmp/mybot-worker-dispatch.*` fixture, real FastAPI/SQLite/Engine/Worker
execution, and deterministic local provider responses. No paid endpoint or
external HTTP request was allowed. The backend fixture process group, child
exit, and both reserved ports are recorded in `verification.json`.

Checks recorded: 15; geometry samples: 24;
screenshots: 24. Status: final. Acceptance gaps retained: none.

Model text quality and paid-provider behavior are not certified. The fixture
records protocol/state/ledger evidence only.
