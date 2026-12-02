# ADR-0044: Explicit Task Acceptance Records

- Date: 2026-12-01, America/Los_Angeles
- Status: First slice implemented, fixture-verified and locally activated; Task outcome remains human-owned
- Baseline: `0b4771d`
- Scope: C04 bounded human delivery review, not automatic Task completion

## User Outcome And Boundary

A successful model Run or accepted report is not a human conclusion that the
saved Task goal and acceptance requirements were met. Show a separate Task
acceptance state, the actual current evidence, a human accept/rework command,
and immutable decision history. Source changes make an earlier conclusion
stale instead of silently transferring acceptance to new work.

This slice does not rewrite Task/Run/Artifact state, modify original projects,
apply patches, execute models/tests, infer structured requirements from prose,
or make implicit model memory. Existing Task-plan prerequisite criteria and
execution snapshots remain unchanged. Task acceptance is a separate human
delivery record, not a new dependency authorization or a permanently closed
Task lifecycle. A future dependency-criterion change requires its own explicit
contract. C04 remains partial; do not deduct a whole package from the19 count.

## Current Evidence Snapshot

Capability `task_acceptance_v1:true` is explicit. Owner-only APIs; device
cookies, including invalid/revoked, cannot inherit owner reads/writes.

Snapshot exact:

```text
{schema_version:1,unit:"task_acceptance_snapshot",task,project,run,group,
 review:{state,reports:[]},artifacts:[],scope_hash,ledger_hash,snapshot_hash}
```

`task` is the exact saved Task including created_at. `project` exactly
`{id,name,goal,notes}`. Run is null or exactly
`{id,task_id,status,created_at,mode,identity_hash}` from the most recent
execution Run, excluding plan-suggestion Runs. Identity hash binds its exact
request/source/kind/config/context/created identities without exposing prompts,
credentials or private source bodies. No host files are opened by these reads.

`group` is null or exactly `{request_id,initial_run_id,report_set_hash}` for the
actual schema4 group of the latest Run. Use ADR-0043's complete source/Call/
result validation and metadata-only group path, not a latest-one-report shortcut.
Durable job/attempt/context evidence must identify group provenance even if its
mode or other context was damaged; never fall back to a legacy acceptance path.

`review.state` uses the existing `reviewed_run` states, verbatim.
Each report is exactly `{id,run_id,decision,sha256}`; sha256 is the existing
artifact-record hash used by reviewed-run evidence, not an invented body hash.
Bind every real final report, including reports in separate answer Runs.
Do not change old reviewed-run/dependency DTOs to add acceptance state.

Each Artifact reference exactly:
`{id,run_id,agent_id:null|string,title,kind,bytes,sha256}` where sha256 is its
UTF-8 content hash. Include the actual source Run's artifacts and admitted
cross-Run group reports, unique and deterministically ordered by created_at/id.
At most32 references, <=256KiB per body and <=2MiB total inspected bodies;
oversize or malformed required evidence is unavailable, never truncated.
Hash bodies internally without sending them to a model or returning them here.
The actual source report, Diff and test-result commands open their exact Run/
Artifact through the existing RunWorkspace.

`scope_hash` hashes the full existing current dependency gate (including null),
so flat, revised and nested plan/source changes are distinguishable.
`ledger_hash` binds relevant immutable source Run/Agent/Call/result identities,
statuses and unknown flags, across the exact group source Runs where needed.
Snapshot hash binds every other snapshot field; avoid mutable current human
Task decisions in this snapshot so accepting it does not invalidate itself.
Current write blockers are separate from this hash.

Positive acceptance requires the current reviewed-run state accepted, a known
successful complete execution, all exact current final reports accepted, current
Task-plan readiness and legal current membership, and no prepared/active/pending/
unknown cross-mode Task operation. Reuse existing mutex checks only at the new
write boundary, never broaden old C02 previews or device pairing/claim.
For isolated coding additionally verify the real final test_result JSON and
source/profile/round linkage: passed=true, exit_code0, tests_run>0, not all
skipped, and no contradictory final evidence. Model prose is not test evidence.
Unknown/malformed/missing fields stay unavailable rather than true or zero.

Requesting changes requires an actual known terminal latest execution and intact
source identity, but does not require successful tests or accepted reports.
Active/uncertain/prepared/pending operations and retired membership still block
new decisions. Reads/history remain available. Acceptance never cancels a Call,
settles unknown cost, creates a Run or withdraws an Artifact decision.

## Strict Public DTOs

Decision reference:

```text
{id,request_id,task_id,revision,decision:"accepted"|"changes_requested",
 notes,candidate_hash,snapshot_hash,created_at}
```

Full Decision adds exactly `schema_version:1,unit:"task_acceptance_decision",
snapshot` to the reference above. Notes are mandatory nonblank, <=4000 Unicode
code points, valid UTF-8 without NUL; request IDs match `[A-Za-z0-9_-]{8,100}`.
Revisions are monotonic per Task, starting1; no prior record is overwritten.

Current state exact:

```text
{schema_version:1,unit:"task_acceptance",task_id,
 status:"unreviewed"|"accepted"|"changes_requested"|"stale",
 revision,latest:null|Decision,snapshot,can_accept,can_request_changes,blockers:[]}
```

No decision means unreviewed/revision0. A current decision applies only when its
full original snapshot/hash equals today's admitted snapshot. Otherwise stale,
with the old decision and requirements retained. Read failures are HTTP errors,
not unreviewed-shaped success. A new decision supersedes the prior conclusion
only for the current projection; immutable history stays exact.
Blockers are finite stable code strings; no raw private exception text.

Exact blocker vocabulary (each prefix below is literal):

```text
task_acceptance_no_source
task_acceptance_source_unfinished
task_acceptance_source_unknown
task_acceptance_source_failed
task_acceptance_reports_unaccepted
task_acceptance_tests_unavailable
task_acceptance_tests_failed
task_acceptance_scope_blocked
task_acceptance_retired
task_acceptance_operation_pending
```

Emit unique blockers in the order above, only where relevant. A positive-only
blocker does not automatically prevent requesting changes: the corresponding
can_* booleans are authoritative and independently validated by the server.
Known missing test evidence uses tests_unavailable, an intact failing final
test uses tests_failed. Known unfinished/failed/missing/unreviewed evidence
returns a valid current snapshot and blocked action flags; corrupted, malformed,
oversize or inconsistent required evidence returns HTTP409 instead.

API error vocabulary adds exactly:

```text
task_acceptance_evidence_unavailable
task_acceptance_record_invalid
task_acceptance_request_conflict
task_acceptance_candidate_changed
task_acceptance_revision_conflict
task_acceptance_operation_unavailable
task_acceptance_input_invalid
```

Task missing uses the existing404 object-unavailable response; auth retains
existing401/403 envelopes. Extra/input/query/schema failures are422.
Operation-unavailable is404. Namespace/replay conflicts are409 with no replacement
receipt. Known decision admission/CAS rejection returns the original-ID
rejected receipt (HTTP200), with error drawn only from the blocker vocabulary
plus evidence_unavailable/record_invalid/candidate_changed/revision_conflict.
Its Decision is null. Applied error is null and Decision is present.
Read-side evidence_unavailable/record_invalid never becomes an empty state.

Run mode values in this public snapshot are the resolved existing contracts:
`local-superagent`, `coding-v1`, `pi-tools-v1`, `bounded-workers-v1`,
`question-worker-v1`, `question-workers-v1`. `plan-suggestion-v1` is never a
latest execution source. Only absence of a legacy persisted mode resolves to
local-superagent; a present explicit local-superagent or malformed/unknown
persisted mode still follows existing recorded_mode rejection rules.
Public Run statuses are exactly `queued`, `running`, `pause_requested`,
`paused`, `cancel_requested`, `succeeded`, `failed`, `canceled`, `interrupted`.
Active/paused/requested phases are unfinished; interrupted with an uncertain
Call is unknown, and a known terminal unsuccessful source can support rework
only if all existing mutexes permit it. Do not normalize old status facts.

Candidate exact:

```text
{schema_version:1,unit:"task_acceptance_candidate",task_id,decision,notes,
 expected_revision,snapshot,candidate_hash}
```

Hash binds all other candidate fields. Preview does not persist a decision or
call a provider. The user reviews the frozen requirements, evidence and notes
and gives fresh unchecked consent before writing.

Operation receipt exact:

```text
{schema_version:1,unit:"task_acceptance_operation",request_id,task_id,
 candidate_hash,state:"applied"|"rejected",decision:null|Decision,
 error:null|string,created_at}
```

Applied means the human record was saved, not model success or original-project
application. Known rejected admission/CAS writes persist an original-ID receipt
with no Decision; error is a finite code. Wrong namespace/replay identity is409,
not a replacement operation. Exact replay identity includes Task, decision,
notes, expected_revision and candidate_hash; never reuse a different input.

History exact:
`{schema_version:1,unit:"task_acceptance_history",task_id,items:[DecisionReference],
 total,requested_page,page,page_size:20,total_pages,has_more}`.
Order revision descending; use exact operation GET for a historical full
snapshot. Current resource state is not an exact write receipt.

## APIs, Concurrency And Persistence

```text
GET  /api/tasks/{task}/acceptance
POST /api/tasks/{task}/acceptance/preview
POST /api/tasks/{task}/acceptance/decisions
GET  /api/tasks/{task}/acceptance/operations/{request_id}
GET  /api/tasks/{task}/acceptance/history?page=1
GET  /api/task-acceptances?task_ids=<JSON string array>
```

Preview input exactly `{decision,notes}`. Write input exactly
`{request_id,decision,notes,expected_revision,candidate_hash,consent:true}`.
All other fields/query parameters are rejected. Page is integer1..MAX_PAGE,
capacity fixed20. The bounded index requires1..100 exact unique existing Task
IDs, preserves request order and returns exactly:

```text
{schema_version:1,unit:"task_acceptance_index",task_ids,
 items:[{task_id,status,revision,snapshot_hash,
         last_decision_id:null|string,last_decision_at:null|string}]}
```

Missing/forbidden/malformed requested objects fail the read; do not silently
drop them. The index is not query/filter/sort authority or the full Task catalog.
Use only presented page/card IDs, not Bootstrap-wide fan-out.

Two additive tables: `task_acceptance_operations`, `task_acceptance_decisions`.
Global request namespace includes the operation table; preserve all old replay
and namespace contracts, including device/workflow and both question modes.
Update exact disposable seed allowlists for the two tables without weakening
empty/marker/path/symlink/second-write guards.

Write under one SQLite transaction: exact namespace/replay, frozen input hash,
expected revision, recomputed current snapshot, current permission/mutex/
membership/evidence admission, append Decision and operation receipt atomically.
Concurrent decisions against one expected revision cannot both apply. No new
Run/Agent/Call/Artifact or hidden provider request is made.
The public candidate/receipt/history are strict and bounded, with complete
cross-object identity validation. Immutable-record/hash corruption fails closed.

## UI Contract

Same Task/Run tree and published Astryx wrappers/tokens. A visible Task-level
status must distinguish execution, report review and delivery acceptance.
Show it in the Task heading and the existing Artifact review view, with actual
saved requirements, current source reports/Diff/tests, blockers, notes and
decision history. Accept/rework actions are real confirmed writes, not static
badges. Changes-requested links to the existing Task conversation without
implicitly inserting/replacing a draft or sending a model request.

Task-list/Inspector summaries may use the bounded index only when capability is
explicitly true. Keep authoritative task rows/order/page/selection unchanged;
unavailable acceptance stays unknown/error, never accepted or default zero.
Appearance changes do not remount forms or alter decisions. Normal refresh,
source/requirements/review/scope changes invalidate prior candidates and consent.
Busy/dirty/unknown states share the existing navigation guard; hard auth errors
clear private facts and controls. Abort checks precede every response state write.
Status feedback is structured, not a success-colored error string.

One new exclusive URL marker `taskAcceptanceRequest` carries the original
operation ID only. Admit it via the shared guard before POST; admission failure
sends no write. Unknown/lost response/reload reconciles exact original-ID GET;
404 cannot prove failure or permit resend/new ID/abandonment. Applied/rejected
receipts settle the operation; old decision results cannot be synthesized from a
changed current status. Keep unsent notes/drafts/consent out of preference/URL
storage; do not reuse a generic GET retry for mutations.

## Verification And Activation

Real HTTP/SQLite/Engine tests: no provider use by any acceptance read/write;
report review vs Task acceptance distinction; research, coding fail/fix/pass,
schema4 cross-Run two reports, negative verdict on known failure, unknown/pending/
prepared/active/retired blocks, exact Task/project/report/test/plan/current scope
drift, immutable history/stale/revision/CAS/namespace, rejected receipts, all
legacy C02/C03/device/plan/candidate contracts and strict seed protections.

Production browser after root final build: actual goal/evidence review, accepted
record/reload/history, rework/same-Task conversation, new source→stale→fresh
review, source/review/scope race, lost response/originalGET/404, dirty/busy/auth,
actual list/Inspector state, three styles/two modes/1440/Chinese390,
computed tokens, keyboard focus, reduced motion, no overflow, before/after source
and build/verifier hashes, original files unchanged and owned process/ports exit.
Model replies in fixtures are not real-model/physical-device certification.

Local activation is separate: idle check, consistent private backup, Store copy
migration rehearsal, original-row/column comparison, graceful shutdown/worker
lock release/same command-cwd-env, primary GET-only UI and comparison again.
No formal acceptance/model/test/Run is created as part of activation.
