# Independent C03 API Round 2

Executed 2026-11-30 after the backend owner reported stable source. Result:
**20 passed**, one existing Starlette/httpx deprecation warning, in 16.44 seconds.
No skipped cases. The eight recorded test/product source hashes match before
and after execution; see source-before.sha256 and source-after.sha256.

Command:

```sh
set -o pipefail
.venv/bin/python -m pytest -q tests/test_worker_questions_review.py --junitxml=frontend/evidence/worker-questions-2026-11-30/api-round-2/junit.xml 2>&1 | tee frontend/evidence/worker-questions-2026-11-30/api-round-2/output.txt
```

The review suite independently exercised:

- Never-attempted queued cancellation remains known and admits a new request.
- An untouched queued request runs once after restart; a pending question then
  survives another restart with no provider replay.
- Cancellation after Call start stays unknown across restart, with GET-only
  reconciliation and no execute/discard bypass.
- Both question-job and dismissal request IDs reject a model connection test.
  A Task message can save during preparation but cannot steal its request ID.
- Public candidates/jobs/Run/events omit selected and excluded source bodies,
  private message arrays and private source records.
- A second question in the answer Run fails known after exactly two chain Calls,
  retains answer authorization/source linkage and rejects generic recovery.
- Changed Task, Project and model identity reject at both execution and queue
  claim before provider invocation.
- A question and an unreviewed answer report each block a dependent Task.
  Accepting the answer permits preparation; withdrawing acceptance blocks its
  execution. A real changed-but-ready nested scope also rejects a frozen parent
  preparation without adding prerequisite report text to model input.
- An invalid device cookie cannot fall back to owner authority on C03 routes.
- Actual Chat JSON and installed pinned Pi SSE adapters each sent exactly one
  POST to an owned ephemeral loopback HTTP server, with exact model, stream
  mode, max_tokens, selected source body and frozen input hash, and no tools.
  Pi's 17 public input tokens include 14 native plus 3 cache-read tokens;
  cache-write is 0, retries/cache warming are disabled and the process reaped.
  A separate native Pi 503 also sent exactly one POST and retained sticky
  uncertainty and safe HTTP/request diagnostics across restart.

The SSE response was a correction to this verifier's owned fixture: the pinned
Pi SDK requests stream=true, so a successful response must use the SSE protocol.
Chat's stream=false response remains JSON, and native 503 remains JSON. No
product change or skipped failure was used to accommodate the fixture.

These were real FastAPI, SQLite, Engine, worker and adapter executions with
deterministic owned model text. The only provider HTTP servers were owned
loopback fixtures, closed by their context managers. No paid model, primary
runtime, production data, source-project write or dependency installation was
used. This API result does not certify the pending production browser scope.
