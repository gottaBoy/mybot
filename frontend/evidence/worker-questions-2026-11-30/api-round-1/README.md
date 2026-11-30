# Independent C03 API Round 1

Executed on 2026-11-30 while the backend hardening owner was modifying the shared
source. This is retained diagnostic evidence, not final acceptance.

Command:

```sh
.venv/bin/python -m pytest -q tests/test_worker_questions_review.py --junitxml=frontend/evidence/worker-questions-2026-11-30/api-round-1/junit.xml 2>&1 | tee frontend/evidence/worker-questions-2026-11-30/api-round-1/output.txt
```

Result: 2 passed, 9 failed, one existing Starlette/httpx deprecation warning.
The pipe's shell exit status is not the pytest result; output.txt and junit.xml
contain pytest's failures. Most cases failed during initial execution setup:
actual API preparation and admission succeeded, followed by a failed Run with
`run_execution_error`, zero Calls and zero provider requests. Later assertions
in those cases were not reached. The private message representation changed
during this round, so these are not nine independently confirmed defects.

The queued never-attempted cancellation check passed. The question-job request-ID
collision against model connection testing passed after the backend owner added
the shared namespace gate during this round; the dismissal variant did not reach
its target assertion because initial execution failed.

The earlier collection-only attempt stopped with an in-progress
`IndentationError` in workbench/worker_questions.py at line 636. It tested no HTTP
behavior and is separate from the eleven executed tests above.

No browser run, screenshot, production build or primary runtime was used in this
round. The loopback protocol tests did not reach a provider request. All records
were owned pytest temporary fixtures.
