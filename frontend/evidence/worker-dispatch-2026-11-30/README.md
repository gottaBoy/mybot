# Superseded C02 worker dispatch browser attempt

This record is retained for audit history and is **not complete acceptance**.
Root review found that the prior runner bypassed UI prepare/execute admission,
did not prove the UI 404/unknown lock path or the unknown Run link, and did not
validate theme data attributes after reload.

Generated 2026-11-30T10:47:06.507Z.

Executed with:

```sh
MYBOT_BROWSER_FIXTURE=1 WORKER_DISPATCH_BACKEND_PORT=4197 WORKER_DISPATCH_FRONTEND_PORT=5197 WORKER_DISPATCH_FRONTEND_MODE=production node frontend/scripts/verify-worker-dispatch.mjs
```

The run used the current `frontend/dist` production build, a disposable empty
`/tmp/mybot-worker-dispatch.*` fixture, real FastAPI/SQLite/Engine/Worker
execution, and deterministic local provider responses. No paid endpoint or
external HTTP request was allowed. The backend fixture process group, child
exit, and both reserved ports are recorded in `verification.json`.

Observed checks (not acceptance): 13; geometry samples (superseded): 24;
screenshots (superseded): 24; retained gaps:
[{"name":"dirty navigation","error":"Production browser pass retained this guard for the existing navigation suite; no duplicate route implementation was added."}].

Model text quality and paid-provider behavior are not certified. The fixture
records protocol/state/ledger evidence only. The separately retained
[final run](final/README.md) completes this slice's browser acceptance. This
older record remains superseded.
