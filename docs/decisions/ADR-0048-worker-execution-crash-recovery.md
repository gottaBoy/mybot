# ADR-0048: Worker Execution Crash Recovery

- Date: 2026-12-04, Asia/Tokyo
- Status: Implemented, process-verified and locally activated
- Baseline: `bd114b9`
- Scope: C06 bounded worker execution interruption

## Problem

Schema atomicity in ADR-0047 does not prove execution recovery. The single
question worker has two concrete interruption gaps: recovery terminates its Run
before the generic running-Call cleanup, leaving a Call looking live; and its
question/result is committed before Run success, although reading the question
requires a successful source Run.

Keep existing execution permissions, schema v1, candidates, request IDs, receipt
identity and processing-unknown classification. No model replay, new execution
mode, dependency change, automatic Task acceptance or unknown-lock removal.

## Narrow Repair

For new single-question executions only, publish the validated report/question,
job result and successful Run within one Store transaction. Reuse the existing
Run completion logic; Engine must not finish that same successful Run again.
This is the single model phase ending, not Task completion or report acceptance.
A cancellation admitted first still prevents publication. A committed result
survives restart without another model request.

Before closing a restarted single-question Run, mark its running Calls
interrupted/server_interrupted with end times in the same recovery transaction.
Their recorded usage remains unknown rather than zero. Keep processing unknown
sticky on the original job. Already metered successful Calls and successful
Agents/results are not overwritten by recovery.

Do not infer a result from a Call alone or upgrade old incomplete historical
records to success. Missing output/result stays unavailable. No backfill or
rewrite of historical completed Runs, reports or receipts.

## Process Evidence

Use a test-only helper in an owned temporary directory with explicit marker.
Create actual Task/model/candidate/authorization using the existing HTTP service,
then exit the whole process at named existing method/transaction boundaries.
Recreate the actual application and Engine against that same temporary database.
An independent durable fixture journal counts each model adapter entry. This is
a deterministic local Provider, not an external or paid model.

Cover prepared, authorized untouched queue, parent claim, worker/Agent claim,
Call-start commit, adapter receipt, metered Call result, Agent output,
report/question publication and Run completion. For dual workers, use serial
execution to make completed-first/queued-second evidence exact. Include
publication before commit, recovery before/after commit, cancellation and
single-question answer Runs. No production fault hooks or fixture API are added.

Expected states:

| Interrupted Boundary | Restart Contract |
| --- | --- |
| Prepared only | Same candidate/request, no Run or model request; fresh consent still required |
| Authorized untouched queue | Existing durable authorization may start once; no duplicate Run/Call |
| Claimed before Call | Terminal known failure, no automatic dispatch/replay or invented usage |
| Call start without committed result | Terminal interrupted Call and sticky processing unknown, even when fixture journal saw no adapter entry |
| Metered Call, no result | Preserve actual usage; fail without inventing report/question or invoking again |
| First dual-worker result committed | Preserve exact first evidence; do not start remaining sibling on restart |
| Single question/result committed | Source Run success committed atomically; exact pending question/report remains readable |
| Completed Run | Immutable evidence/receipt, zero extra requests on repeated restart |

Check exact request/Run/Agent/Call/result links, original candidates and source
files, preserved unknown gates across existing execution/plan/device routes,
recovery idempotency and whole-transaction rollback on another process exit.
Read-only reconciliation must neither create new attempts nor clear a lock.
Tests must distinguish adapter receipt count from durable Call-start count.

## Delivery

Run focused and existing recovery/worker regressions, then backend full suite.
No frontend changes are planned; do not claim a new UI/browser build pass.
Activate separately with idle checks, a fresh private backup/rehearsal,
original-column/row comparison and the same command/cwd/environment. Do not use
primary model calls, fake records or historical unknown clearing as a demo.

This verifies selected single-host worker boundaries, not hardware power loss,
remote/multiple executors, every Harness/Provider, all HTTP/network failure
timings or billing settlement. C06 and the19-package accounting remain partial.

## Delivered Evidence

Both initial defects reproduce with actual process exits on the baseline:
the restarted single-worker Call stays running, and reading a committed question
returns409. After repair,55 process cases pass in63.91s, the existing204-case
worker/recovery regression batch passes in63.73s, and the final full backend
suite passes2319 tests in583.13s. All have the existing Starlette warning only.
Five implementation/test digests match before/after the final suite.

The matrix covers three modes at ten boundaries, exact candidates and source
files, metered usage, unknown gates, partial sibling evidence, six recovery
transaction interruptions, single-worker answer provenance, cancellation and
older unknown jobs with live Calls. Repeated restart adds no request or event.
Early fixture hook/admission assumptions and the two original product failures
are retained separately; a readable preview was never treated as authorization.
The Provider is deterministic and local, with an independent fsync entry journal.

Primary4180 changes from idle PID3433244 to3705196 after fresh consistent backup,
copy rehearsal, original-row comparison and graceful shutdown/lock release.
Two GET-only checks preserve all original rows, schema v1/ledger, six original
Run projections and the original Task acceptance blockers. No primary model,
test, candidate, Run, decision or migration is created. Frontend5173 remains
available; no new frontend/browser verification is claimed.

See the [delivery record](../CORE_EXECUTION_RECOVERY_PLAN_2026-12-04.md) and
[recovery procedure](../DATABASE_RECOVERY.md). Historical incomplete results
are not silently converted into successful source Runs.
