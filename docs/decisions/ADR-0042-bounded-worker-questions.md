# ADR-0042: Bounded Worker Questions And Explicit Continuation

- Date: 2026-11-30, America/Los_Angeles
- Status: Accepted; first local slice verified and activated on 2026-11-30
- Scope: C03 first local single-worker question/answer slice
- Baseline: `6dbc0ce`; preserve ADR-0041 and every prior execution contract

## Product Boundary

One explicitly configured read-only text worker may return either a report or
one structured clarification question. Its model request ends before a human
wait starts. The question is a durable owner-only object correlated to the
exact Task, request, Run, Agent, Call and frozen input hash.

The owner may dismiss the question or prepare one answer continuation. Answer
preparation freezes the question, answer, original selected source bodies,
original model identity and an explicit new per-Run budget. Preparation calls
no model. Fresh consent executes a new linked Run, not a replay or modification
of the completed source Run. The continuation makes one model request and must
return a report; a second question is rejected. There are at most two model
requests in this question chain, each independently authorized and recorded.

This is one new single-worker entry, not a change to the two-worker C02 mode,
not hot resume, tools, automatic history, arbitrary conversation or long-lived
process waiting. It does not yet integrate questions into C02's parallel Run.
C03 remains partial until broader worker integration is separately delivered.

## Model And Waiting Semantics

Mode/Harness ID: `question-worker-v1`. Capability: `worker_questions_v1: true`.
Register a real C01 Harness/Model port using Chat/Codex/Pi **text** invocation.
No tools, shell, files beyond the selected frozen bodies, remote execution,
dependency installation or implicit credentials/session/history are admitted.

Initial model result is exactly one JSON object, with no duplicate keys,
additional keys, markdown fences, fallback text or inferred fields:

```json
{"type":"report","report":"..."}
```

or:

```json
{"type":"question","question":"...","reason":"..."}
```

Reports are nonblank 1..32768 UTF-8 bytes; question and reason are nonblank,
at most 2000 and 1000 Unicode code points respectively. Reject NUL/unpaired
surrogates, oversized/truncated output and malformed envelopes. The answer
Run accepts only the report envelope. A known completed response that violates
this parser fails the Run without inventing an uncertain upstream outcome.
Actual transport/native uncertainty remains sticky using ADR-0041's
conservative classification; missing pricing is not uncertain processing.

A successful initial question Run has execution status `succeeded` because its
one model phase completed, and an explicit result `type:"question"` with a
pending question. It has **no report Artifact**, cannot satisfy a Task
prerequisite, and must display "Needs answer" separately from execution status.
Do not label that result as a completed Task or successful research report.
No Run status, timestamp, output or candidate is rewritten when a human later
answers or dismisses. The answer Run has its own one Agent/one Call/final report.
The latest successful answer report still requires normal human review.
New-mode initial Runs record `source_run_id:null`; answer Runs record exactly
`snapshot.reply.source_run_id` in that existing Run column, atomically at
admission. API and frontend reject missing/null/different answer lineage.
This links provenance; it does not authorize generic retry or make the answer
a replay. The new-mode UI presents this as an answer continuation.

Human waiting has no live process and consumes no model-call timeout or Run
minutes. A pending question persists until explicit answer admission or dismissal.
It is not process liveness. Each active Run independently has its configured
timeout; no unbounded engine coroutine waits for a human.

## Initial Config, Frozen Inputs And Limits

Initial config has these exact fields/defaults:

```text
{title,objective,model_id,files:[],
 max_output_tokens:1800,call_timeout_seconds:120,minutes:5}
```

title1..100, objective1..4000, explicit valid model ID; trimmed nonblank valid
UTF-8 without NUL. Same three text adapters as C02. Selected files are explicit
unique Task subsets, <=10, <=32KiB each and <=64KiB total, using the existing
snapshot implementation. Private candidate <=128KiB; no source body duplication.
max_output_tokens256..8192, call_timeout_seconds10..180, minutes1..10.
Exactly one model call per Run; no user-selectable call count or parallelism.
Run compatibility role IDs all point to the one frozen model; parallel=1 and
max_calls=1 are materialized in the Run config, not in the input config.

Public candidate exact DTO:

```text
{schema_version:1,unit:"question_run_candidate",task_id,
 stage:"initial"|"answer",config,
 snapshot:{task,project,model,files,input_hash,reply,task_plan_scope?},
 candidate_hash}
```

task is the full saved Task DTO including created_at. project is exactly
`{id,name,goal,notes}`. model is exactly `{id,name,kind,endpoint,model}`.
files are `{path,bytes,sha256}` manifests in selected order.
reply is null initially, or exactly:

```text
{question_id,question_hash,source_request_id,source_run_id,source_agent_id,
 source_call_id,question,reason,answer}
```

Public DTOs/events never carry source bodies, provider secrets or raw prompts.
Private job retains full execution model identity, full Project identity,
selected source bodies and exact system/user messages/input hash verification.
Answer continuation uses the **original** frozen selected bodies without
rereading host files. It never imports sibling reports, other history or other
source files. Review shows the explicit question/reason/answer and manifests.
Task/Project/current model identity and nested execution scope must still match
at preview, prepare, execute, queue claim and before Call. Source data cannot
grant tools or higher authority; the answer is quoted untrusted input.
Budget changes do not permit changing title/objective/model/files in the answer.

## Questions, Jobs And APIs

Use three additive tables `question_run_jobs`, `worker_questions` and
`worker_question_dismissals`. Preserve existing tables/receipts/nullable fields.
Include both new mutation-request tables in the shared request-ID namespace
and the strict fixture empty-table allowlists. A job owns one transactional
claim, one Agent and at most one Call; no additional attempts or replay.

Question public DTO exact keys:

```text
{schema_version:1,unit:"worker_question",id,task_id,question_hash,
 source_request_id,source_run_id,source_agent_id,source_call_id,input_hash,
 model_id,question,reason,state:"pending"|"answered"|"dismissed",
 answer_request_id:null|string,answer_run_id:null|string,
 created_at,answered_at:null|string,dismissed_at:null|string}
```

question_hash binds immutable question body and exact source identities.
answered means continuation **queue authorization** recorded, not a model
success/cost settlement/accepted report. A known reply preparation does not
change the question state. Once admitted the question cannot be answered again,
even when the continuation fails known. A new independent Task execution can
follow a known completed failure; no second answer Call is inferred or retried.
Original question and every discarded candidate remain readable.

Job exact public DTO:

```text
{schema_version:1,unit:"question_run_job",request_id,task_id,stage,
 candidate_hash,state:"prepared"|"applied"|"discarded",run_id,candidate,
 created_at,agent_id:null|string,call_id:null|string,
 result:null|{type:"question",question_id}|{type:"report",artifact_id},
 run:null|{id,status,error,outcome_unknown}}
```

Initial owner APIs:

```text
POST /api/tasks/{task}/question-runs/preview           initial config
POST /api/tasks/{task}/question-runs/prepare           config+request_id+preview_hash
GET  /api/tasks/{task}/question-runs                   {prepared:job|null,question:question|null}
GET  /api/tasks/{task}/question-runs/{request_id}       exact job
POST /api/tasks/{task}/question-runs/{request_id}/execute
POST /api/tasks/{task}/question-runs/{request_id}/discard
GET  /api/tasks/{task}/questions/{question_id}         exact question
```

`prepared` selects the one known prepared or unknown job, `question` the one
pending question; either may be present during answer preparation. Reads fail
closed on corrupted/inconsistent identities rather than pretending no lock.
Applied known terminal jobs are read by exact ID/history, not current pending.

Answer APIs:

```text
POST /api/tasks/{task}/questions/{question_id}/preview-answer
POST /api/tasks/{task}/questions/{question_id}/prepare-answer
```

preview-answer exact input:
`{answer,max_output_tokens,call_timeout_seconds,minutes}` with same bounds;
answer is nonblank <=4000 code points. prepare-answer adds request_id and
preview_hash. Both return the same candidate/job DTOs above with stage answer.
Execute/discard reuse question-runs/{request_id} and require exactly
`{candidate_hash,consent:true}`. Preview hash is the candidate_hash.
No provider call during either preview or prepare.

Dismiss APIs:

```text
POST /api/tasks/{task}/questions/{question_id}/dismiss
GET  /api/tasks/{task}/question-dismissals/{request_id}
```

POST exact body `{request_id,question_hash,consent:true}` and receipt exact:
`{schema_version:1,unit:"worker_question_dismissal",request_id,task_id,
 question_id,question_hash,state:"applied",created_at}`.
Dismiss admits only a pending question with no prepared/active/unknown answer
or other competing operation. It calls no model. Loss reconciles by original
receipt GET; 404 is not proof of absence. Preserve duplicate/conflicting request
semantics and do not automatically replay POSTs.
The Task-scoped receipt GET deliberately needs no current pending-question ID:
an applied dismissal removes that question from the pending listing. The
receipt itself returns its exact question identity; bind task_id/request_id
before admitting it. No fallback lookup or resubmission is needed after reload.

All endpoint/query/body schemas are strict. Owner authority only; a device
cookie cannot use these endpoints or fall back to owner authority. No device
pairing, control, new remote access or delegated question mutation is added.

## Admission, Restart And Unknown

At most one unresolved question chain per Task. A prepared job, pending question,
active Run or uncertain job blocks ordinary research/TaskTurn/coding/Pi/
suggestions/recovery/C02, device execution grants and flat/nested plan edits.
Message save and exact owner read remain available. The exact answer job may
bypass only its own pending-question/own-job gate, never another lock or stale
Task/model/scope. Known prepared answer discard restores the still-pending
question; it cannot discard unknown execution. Dismissal clears only the known
question gate and cannot erase a provider uncertainty lock.

Fresh answer prepare/execute atomically validates the question source job,
source candidate, successful source Call, one question row, current Task/
Project/model/scope, absence of another answer and exact frozen reply.
Admission sets answered and answer IDs in the same transaction that creates
the one continuation Run. Repeated execute returns original control identity.
Different answer, hash, source question or request ownership rejects.

Queued never-attempted work may be claimed once after restart. Persisted Call
start is an at-most-once boundary; no restart/generic resume/retry/attempt2 or
remaining model call is automatic. Complete Call but missing result settlement
must fail conservatively or recover its already recorded bounded text without
calling the provider again; never infer a question from missing raw output.
Unconfirmed started Call makes sticky unknown, including5xx/408/499/native
ambiguity. Queued/pre-call cancel with no attempt remains known, does not lock
the Task forever. Pending known questions survive restart without model calls.

## Run Projection And UI

New mode alone uses execution projection schema_version3, same projection keys
as C02, harness{id:"question-worker-v1",version:1}, tool_scope:"none", text
invocation, actions pause/resume/close unsupported, cancel local_request.
Do not widen schema1 or schema2 enums or infer support from missing capability.
Run context.question_run exact:
`{stage,config,snapshot,candidate_hash}`; context.models has full frozen binding.
snapshot.input_hash binds actual messages and is checked before provider Call.

Run detail adds an exact projection:

```text
question_run:{
 schema_version:1,unit:"question_run",request_id,task_id,run_id,stage,
 candidate_hash,input_hash,outcome_unknown,agent_id:null|string,
 call_id:null|string,
 result:null|{type:"question",question_id}|{type:"report",artifact_id},
 question:null|Question
}
```

The source Run keeps its original question result forever; its separately
advancing question DTO can show answered/dismissed. Answer Run links its source
question and its own report. No fictional Planning/Synthesis stages.
Bind all Task/Project/Run/candidate/Agent/Call/model/input/result identities at
the API and strict frontend parser before controls are admitted.

Use one Task/Run business tree and existing Astryx wrappers/themes. A lazy
initial dialog selects explicit worker title/objective/model/files/budget.
Task pending-question panel shows exact worker/Call/question/reason and owner
Answer/Dismiss. Answer dialog shows frozen original manifests, actual question,
editable answer and explicit new budget, then preview/prepare/fresh consent.
Draft, busy, response-loss, stale/capability/model drift, hardauth and dirty
navigation share existing guard rules. One exclusive URL request marker
`taskQuestionRequest` for jobs, or `taskQuestionDismissRequest` for an unresolved
dismissal receipt, alongside existing candidate markers. These markers and all
previous execution markers are mutually exclusive; malformed/conflicting
markers fail closed. Both carry only the original request ID. A pending known
question may open answer by exact question ID in component state (history stays
separate). No full answer/body in URLs, local preferences or event payloads.
Reloading an unresolved dismissal performs only the Task-scoped original receipt
GET, retains its marker on404/error, blocks replacement writes and does not
invent the unavailable original question or dismiss candidate.
Unknown original request keeps its lock/marker and offers a new-tab recorded
Run link without announcing success or allowing resend/discard.

## Verification And Activation

Backend focused tests plus independent actual FastAPI/SQLite/Engine/port fixture:
report directly; question then zero-call human wait across restart; exact
answer freeze/one admission/one continuation; original file changed after prepare
does not alter frozen bodies; sibling/history isolation; stale model/scope,
malformed JSON/duplicate keys/second question, report acceptance/dependencies;
response loss/404/replay/conflict/all cross-mode and structural/device gates;
queued cancel known vs attempted uncertainty; sources/events safe.

Frontend strict DTO/client/component tests and actual built production browser:
initial -> question -> refresh -> answer prepare -> fresh consent -> independent
new Run/report -> normal human review, plus original-ID loss/unknown/dismiss,
dirty/busy/keyboard/auth/capability, exact links and three styles/both modes/
English1440/Chinese390, computed colors/geometry and correctly sized screenshots.
Use deterministic owned model responses; no paid calls or installs.
Port ownership/preflight and startup/exit/port cleanup must be proven. Preserve
failed rounds distinctly; no source presence, fake POSTs or mixed screenshots
substituting for actual UI flow.

Local activation is separate: idle checks including all new tables, consistent
private backup, Store migration on a copy, original-column/row comparison,
proven old process shutdown/lock release, same command/cwd/env new process,
GET-only primary desktop/mobile and comparison again. No primary fixtures,
formal model request or original-project write is implied.

## Delivery Evidence

The [delivery record](../CORE_WORKER_QUESTIONS_PLAN_2026-11-30.md) retains the
initial full-suite failures and their scoped repairs separately. The
[final production browser pass](../../frontend/evidence/worker-questions-2026-11-30/final/README.md)
passed 18 checks, 48 geometry samples and 54 viewport screenshots against the
same 160 product-source hashes. Actual Chat JSON, pinned Pi SSE and Pi503
loopback requests were independently verified; the model text remains fixture
data, not paid-model quality evidence.

Local activation used an idle consistent backup, Store migration on a copy,
graceful process shutdown and original-column/row comparisons. All six original
schema1 Run projections remained unchanged, all three new tables stayed empty,
and eight primary desktop/Chinese-mobile checks made only GET requests.
This delivers the single-worker question/answer slice, not C02 parallel-worker
questions, long-lived sessions or a complete C03 package.
