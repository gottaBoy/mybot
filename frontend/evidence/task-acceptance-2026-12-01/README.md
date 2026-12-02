# ADR-0044 Independent Verification

Status: API review and guarded production-browser fixture prepared; production
browser acceptance has not run. Root owns the final build, stable-source gate,
activation and commit.

The independent API review passed 51 tests in 32.57 seconds, with the existing
Starlette/httpx deprecation warning. It exercises real FastAPI, SQLite, Engine,
Worker and confined Python tests with deterministic local model responses.
Acceptance reads/writes add no provider calls. Coverage includes exact DTOs,
report review versus Task verdict, accepted/rework/stale/history, original-ID
receipts, known rejection, CAS writers, namespace, current evidence drift,
schema4 reports across two actual Runs, unknown/prepared/pending/active blocks,
real plan retirement, strict input/index handling and unchanged legacy Task-plan
dependency criteria. The XML is in `api-review/pytest.xml`.

No paid model, primary service/database, sibling credentials, original project
write, commit, push or physical phone quality test was used. Earlier preparation
failures were fixture/test mistakes and are retained in `preparation-failures/`.

The final runner serves only a production build whose root-provided index hash
matches. It additionally requires hashes for all product source files, the full
build tree, and the verifier/fixture files, then compares them again after the
complete browser pass. Get the gate values with:

```sh
node frontend/scripts/verify-task-acceptance-hashes.mjs
```

Root must supply these values after its final build:

```text
MYBOT_BROWSER_FIXTURE=1
TASK_ACCEPTANCE_FINAL_BUILD_READY=1
TASK_ACCEPTANCE_BUILD_HASH=<buildIndexHash>
TASK_ACCEPTANCE_SOURCE_HASH=<sourceHash>
TASK_ACCEPTANCE_BUILD_TREE_HASH=<buildHash>
TASK_ACCEPTANCE_VERIFIER_HASH=<verifierHash>
```

Then run `frontend/scripts/verify-task-acceptance.mjs` and
`frontend/scripts/verify-task-acceptance-preflight.mjs`. Both use only reserved
4197/5197, refuse occupied IPv4/IPv6 listeners, and preserve separate failed
evidence directories. The browser fixture uses a newly empty marker-guarded
`/tmp/mybot-task-acceptance.*` root. The runner labels API-only source creation
explicitly; report review, Task notes/preview/consent/decision, reload/history,
rework conversation, source staleness, list/Inspector and recovery are actual UI
operations. Browser outcomes, screenshots and cleanup claims remain pending.
