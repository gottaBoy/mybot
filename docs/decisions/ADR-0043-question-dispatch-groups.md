# ADR-0043: Two-Worker Question Dispatch Groups

- Date: 2026-11-30, America/Los_Angeles
- Status: Implemented, fixture-verified and locally activated; real-model/device quality unverified
- Baseline: `5e8c30e`
- Scope: bounded C02/C03 integration, not long-lived conversations

## Product Contract

The owner explicitly configures two read-only research workers, each with its
own objective, model and selected Task-file subset. The initial Run executes
one text request per worker, with requested parallelism1|2 and Codex narrowing
effective parallelism to1. Each response is a strict report or a strict
question. A question never becomes a report. One worker asking/failing must
not erase or cancel the other independently authorized result.

After the initial Run ends, each pending question can receive one explicitly
prepared answer and one freshly authorized new Run for only that worker. No
model process waits for a person. Answering worker A never calls worker B or
sends B's objective, source bodies, report, question or answer to A.
Both workers may ask; either can be answered first, with at most one prepared
or active continuation per Task. Maximum chain requests:2 initial+1 per asked
worker, at most4. Each answer has separate fresh consent and per-Run budget;
the initial authorization does not authorize those later requests.

A separate group read model joins the two final reports from their actual
initial/answer Runs. No synthesis call, automatic report copying/acceptance,
hot resume, provider retry, attempt2, implicit history or tools are added.
Both valid reports must be human accepted before this group satisfies an
existing Task prerequisite. Question resolution, execution success, review
and Task acceptance remain different facts.

ADR-0041 `bounded-workers-v1`/schema2 and ADR-0042
`question-worker-v1`/schema3, all schema1 modes, their APIs, DTOs, hashes,
receipts, histories and historical absent fields remain unchanged. This is an
explicit opt-in new mode. Do not infer questions in old text reports.

## New Mode And Config

Mode/Harness ID `question-workers-v1`; capability `question_dispatch_v1:true`.
Execution projection **schema4 only for this mode**, same five projection
keys as earlier schemas; harness{id:"question-workers-v1",version:1},
tool_scope:"none", text models and actions pause/resume/close unsupported,
cancel:"local_request". Generic retry/recovery is unsupported.

Initial config exact keys/defaults match C02:

```text
{workers:[{key,title,objective,model_id,files:[]}, {...}],
 parallel:2,max_output_tokens:1800,call_timeout_seconds:120,minutes:5}
```

Same key/text/path/model/budget limits as ADR-0041: exactly2 unique worker
keys, title1..100, objective1..4000, explicit Chat/Codex/Pi text models.
Only explicitly selected Task files, <=10 unique union, <=32KiB/file,
<=64KiB union; empty files and empty selections are permitted.
Private candidate <=128KiB with bodies stored once, including shared files.
Output tokens256..8192, call timeout10..180s, Run minutes1..10.

For an answer the same config DTO has exactly **one** frozen selected worker,
parallel1, with unchanged key/title/objective/model/files. Only the explicit
new output/time budgets may change. The candidate must not contain sibling
body duplicates. Each initial or answer worker gets exactly its own subset.
The Run config materializes max_calls2 initially or1 for an answer; role
compatibility IDs all refer to its first worker, context.models contains
exactly the selected unique full frozen execution models.

Reuse ADR-0042's strict JSON response parser: initial report or question,
answer report only. Reject duplicate/extra keys, fences, malformed UTF-8/NUL,
blank/oversize/truncated reports and a second question. Valid report body
1..32768 UTF-8 bytes; question/reason <=2000/1000 code points. Keep the bounded
JSON envelope separate from decoded body limits. Known completed bad JSON is
a known failure; actual5xx/408/499/native ambiguity remains sticky unknown.
Use ADR-0041's conservative classification, not a weaker new approximation.

## Frozen DTOs

Public candidate exact:

```text
{schema_version:1,unit:"question_dispatch_candidate",task_id,
 stage:"initial"|"answer",config,
 snapshot:{task,project,workers,reply,task_plan_scope?},candidate_hash}
```

task is the full saved Task including created_at; project exactly
`{id,name,goal,notes}`. Snapshot workers, in frozen config order:

```text
{key,title,objective,model:{id,name,kind,endpoint,model},
 files:[{path,bytes,sha256}],input_hash}
```

Initial has2 workers and reply:null. Answer has1 worker and reply exactly:

```text
{question_id,question_hash,group_request_id,source_run_id,source_attempt_id,
 source_agent_id,source_call_id,worker_key,question,reason,answer}
```

Private jobs retain full Project/model identity and the source bank. Derive
exact messages from that bank and verify each input_hash against actual
messages before starting its persisted Call. Answer uses the original
selected bodies, never rereads host files or adds the sibling's context.
Question/answer and source manifests/budgets are explicitly reviewed.
Task/Project/model/current nested scope must still match at preview, prepare,
execute, queue claim and before Call. Sources are untrusted data, not authority.
Public DTOs/events never duplicate the private source bank, credentials or
prompts. Question and explicit answer are owner-visible data, not URL content.

Job exact:

```text
{schema_version:1,unit:"question_dispatch_job",request_id,group_request_id,
 task_id,stage,candidate_hash,state:"prepared"|"applied"|"discarded",
 run_id,candidate,created_at,
 run:null|{id,status,error,outcome_unknown},workers:[Attempt]}
```

workers=[] before execution/discard, two attempts for initial, one for answer.
Initial group_request_id=request_id; answer group_request_id is its original
initial request. Preview has no caller-chosen group ID. Applied means queue
authorization, not model success or review.

Attempt exact:

```text
{id,request_id,group_request_id,task_id,run_id,worker_key,attempt:1,
 input_hash,model_id,
 status:"queued"|"running"|"succeeded"|"failed"|"canceled"|"interrupted",
 owner_instance_id:null|string,agent_id:null|string,call_id:null|string,
 result:null|{type:"question",question_id}|{type:"report",artifact_id},
 error:null|string,outcome_unknown:boolean,created_at,
 claimed_at:null|string,started_at:null|string,ended_at:null|string}
```

succeeded with a question means a known successful model response, not a
research report. Bind every attempt to its exact Agent/Call/model/input and
result. No call or Agent is invented before admission/claim.

Question exact:

```text
{schema_version:1,unit:"dispatch_question",id,task_id,group_request_id,
 question_hash,worker_key,source_run_id,source_attempt_id,source_agent_id,
 source_call_id,input_hash,model_id,question,reason,
 state:"pending"|"answered"|"dismissed",
 answer_request_id:null|string,answer_run_id:null|string,
 created_at,answered_at:null|string,dismissed_at:null|string}
```

Question hash binds immutable body and all source identities. Unique per
(group_request_id,worker_key). Answered means new Run queue authorization,
not a finished response. A known failed answer cannot be answered again.
A discarded known preparation leaves the question pending. Dismiss preserves
the exact question/history and makes that worker's group outcome incomplete;
it does not manufacture a report.

Report reference exact:

```text
{artifact_id,run_id,agent_id,call_id,model_id,input_hash,
 decision:"pending"|"accepted"|"changes_requested",bytes,sha256}
```

Group exact read model:

```text
{schema_version:1,unit:"question_dispatch_group",request_id,task_id,
 initial_run_id,candidate_hash,outcome_unknown,
 workers:[{key,title,initial_attempt_id,initial_status,
           question:null|Question,report:null|ReportReference}],
 pending_questions,active_run_ids,report_set_hash,
 all_reports_present:boolean,all_reports_accepted:boolean}
```

workers are the original two in original order. request_id is the initial
request. initial_status uses Attempt status values. pending_questions0..2;
active_run_ids are actual unfinished group Run IDs, at most1 after the initial
phase. The group retains direct reports and selects the admitted successful
answer report for each originally questioning worker, not arbitrary latest
Task artifacts. Failed/unknown/dismissed/pending workers have no final report.
No fake online state, progress percentage or Task-completed flag.

all_reports_present requires the initial Run succeeded with two valid known
responses, no pending question/active/unknown/failed continuation, and exactly
two distinct valid final report references. all_reports_accepted additionally
requires both exact current decisions accepted. Withdrawn review immediately
changes the aggregate. report_set_hash binds initial candidate, exact current
question decisions, Run/attempt/report identities and current review hashes.
The read model may advance; immutable source Runs/attempts/reports never change
to imply resumed execution.

## APIs And Persistence

Four additive tables, independent of old question-table cardinalities:
`question_dispatch_jobs`, `question_dispatch_attempts`,
`dispatch_questions`, `dispatch_question_dismissals`.
Global operation namespace includes jobs and dismissals, with exact
Task/stage/group/question/candidate/body replay identity. Never exclude both
new operation tables in one admission just to permit a collision.
Strict existing disposable seed table allowlists include exactly these tables
and preserve empty/marker/path/symlink/second-write guards.

Jobs persist a public projection and projection/Run integrity hashes, while
attempts persist response/result/report hashes and report byte counts at
publication. Metadata-only group and dependency reads do not select the private
candidate bank, Agent output or report bodies. Scoped integrity triggers flag
changes to immutable records; normal review decisions remain mutable and change
the computed group scope. Full input/body validation remains at execution
boundaries and exact job/Run reads. These internal columns and triggers do not
extend the four-table/public DTO contract or repair corrupted evidence.

Owner-only initial APIs:

```text
POST /api/tasks/{task}/question-dispatches/preview       initial config
POST /api/tasks/{task}/question-dispatches/prepare       config+request_id+preview_hash
GET  /api/tasks/{task}/question-dispatches               {prepared:job|null,group:group|null}
GET  /api/tasks/{task}/question-dispatches/{request_id}   exact job
POST /api/tasks/{task}/question-dispatches/{request_id}/execute
POST /api/tasks/{task}/question-dispatches/{request_id}/discard
GET  /api/tasks/{task}/question-dispatch-groups/{group_request_id}  exact group
GET  /api/tasks/{task}/dispatch-questions/{question_id}   exact question
```

Listing is bounded: one known prepared/unknown job and latest applied initial
group. Initial prepared group has no group projection until execution. The
latest question group is not automatically the Task's latest execution; a new
legacy Run must not be overridden by an old group for dependency admission.
Group read does not infer new execution or load source bodies.

Owner answer APIs:

```text
POST /api/tasks/{task}/dispatch-questions/{question_id}/preview-answer
POST /api/tasks/{task}/dispatch-questions/{question_id}/prepare-answer
```

Input `{answer,max_output_tokens,call_timeout_seconds,minutes}`, answer
nonblank <=4000 code points; prepare adds request_id/preview_hash. Return
candidate/job above with stage answer. Execute/discard body exactly
`{candidate_hash,consent:true}`. preview_hash=candidate_hash. All preview/
prepare actions call no model and every execute needs new unchecked consent.

Dismiss:

```text
POST /api/tasks/{task}/dispatch-questions/{question_id}/dismiss
GET  /api/tasks/{task}/dispatch-question-dismissals/{request_id}
```

POST `{request_id,question_hash,consent:true}`; exact receipt:
`{schema_version:1,unit:"dispatch_question_dismissal",request_id,task_id,
 group_request_id,question_id,question_hash,state:"applied",created_at}`.
It requires no active/uncertain/prepared group job, binds the current question
and complete source ledger, calls no model. Task-scoped receipt GET works after
the pending question disappears. Lost writes use only original-ID GET;404 is
not evidence a POST failed. No automatic POST replay.

Dismissal is a nonexecuting closure action. A known pending question with an
intact original ledger may be dismissed after current Task/Project/model or
prerequisite evidence changes; current execution readiness is not required.
All other preparation/active/unknown and cross-mode mutexes still apply.
Answer preparation/execution still require exact current resources and scope.
Dismissal neither repairs changed inputs nor makes a group satisfy a dependency.
This rule is exclusive to schema4 and does not change legacy C03 decisions.

All bodies/query fields/DTOs are strict. Invalid/revoked device cookies never
fall back to owner authority; no pairing/delegation scope gains these writes.

## Execution, Failure And Locks

The initial Run's source_run_id is explicitly null. Each answer Run's
source_run_id equals the original initial Run and its context snapshot.reply
source, atomically recorded with question answer authorization and one new
attempt. It never reuses the source Call or changes source context/output/time.
No second answer for a decided question, even after known failure/cancel.

A known question can be answered after the initial Run is terminal known, even
if a sibling failed known. The sibling's failure remains visible and prevents
group acceptance. Any uncertain initial/answer Call locks the whole Task:
questions and already successful reports stay readable, but no additional
answer/initial/dismiss/other mode may bypass that uncertainty. Cancellation
requests local stop and never proves upstream processing or cost settlement.

Transactional at-most-once claims, exact owner instance and Call linkage;
one Call/attempt, all claims/Calls revalidate frozen inputs/current scope.
One failure must not cancel an already authorized sibling. An initial Run
succeeds only when both attempts produced valid known responses; question
responses create no report Artifact. Otherwise Run fails/cancels conservatively.
Successful report content is an ordinary report Artifact pending human review.
Answer Runs require one final report response.

Restart may claim a fully queued untouched Run once. Any attempted request is
never automatically repeated; no attempt2 or remaining worker after partial
interruption. Known completed sibling evidence is preserved. Unconfirmed Call
processing is sticky;5xx/408/499/native ambiguity is not a known rejection.
Completed invalid structured output is a known parser failure, without
inventing an unknown fee. Queued/pre-Call cancel with no attempt remains known
and must not leave the Task permanently locked.

At most one unresolved group per Task, plus at most one prepared/active answer.
Pending questions can coexist only within that group. Answering either one
exempts only the validated same-group pending questions and that own job from
the group gate, never another candidate/Run/mode/scope. Generic execution,
single questions, C02, Pi/coding/suggestions/recovery, device grants/execution,
flat/nested plan edits remain blocked by this group's prepared/pending/active/
unknown states. Owner messages/read remain available.
Known dismissed or resolved group without active/unknown/pending jobs is no
longer an execution mutex, but its incomplete/unaccepted group still cannot
satisfy a Task prerequisite.

Preserve existing permission semantics: do not add an entire TaskTurn mutex
to legacy C02 **preview** or device pairing/claim merely to insert this new
group lock. Their old own-preparation/unknown read paths stay as documented;
execution gates stay intact. Bind any exemption to a validated server-owned
job/group, not an arbitrary supplied request ID.

## Dependency Gate And UI

If the Task's most recent execution Run belongs to this mode, prerequisite
review uses that exact group and both final reports, even when the most recent
Run is one answer with just one Artifact. One accepted report never suffices.
Current reports/decisions and group source identities participate in the
existing nested scope hash, so changed-but-ready evidence invalidates a
prepared dependent. No report bodies are automatically sent downstream.
Non-group/legacy latest Runs retain their exact existing review semantics.

Run context.question_dispatch exact `{stage,config,snapshot,candidate_hash}`.
Run detail adds only for this mode:

```text
question_dispatch:{
 schema_version:1,unit:"question_dispatch_run",request_id,group_request_id,
 task_id,run_id,stage,candidate_hash,outcome_unknown,workers:[Attempt]
}
```

All public lineage/Run/worker/Agent/Call/model/input/result fields must agree
before controls. No fictitious planner/synthesis or generic resume.
The exact group panel loads the group read independently and validates its
identity. Same Task/Run business tree and published Astryx wrappers/tokens;
reuse meaningful form/fact primitives rather than theme or page duplicates.

Initial UI explicitly opts into two question-enabled workers; older C02 entry
still means report-only. Show each actual response as report/question/failed/
unknown, original source Call, pending question and answer/dismiss controls.
Answer dialog shows only selected worker facts plus exact question, answer and
new budget; prepare does not call a model, reload clears consent. Group panel
shows both final report references and current human decisions, not a single
newest report as group success. Report and Call commands open the exact Run.

New mutually exclusive URL markers `taskQuestionDispatchRequest`,
`taskQuestionDispatchActionRequest` and `taskQuestionDispatchDismissRequest`,
alongside all old operation markers.
Only original request IDs, no answer/body/credentials in URLs/preferences.
Known exact marker restores by GET; conflicting markers fail closed; unknown
retains original lock and recorded-Run new-tab link without resend/discard.
Dismiss reload reads its Task-scoped receipt without needing a vanished pending
question ID. Shared dirty/busy/navigation/StrictMode/abort/auth/currentness and
late-polling rules from ADR0042 remain applicable.

Before sending execute or discard, replace the preparation marker with
`taskQuestionDispatchActionRequest` carrying the same request ID through the
shared navigation guard. If that marker cannot be admitted, send no POST.
This records client intent, never a server receipt. A lost execute/discard
response or action-marker reload stays unresolved when exact GET returns
`prepared` or404: the GET can precede the original in-flight POST. Keep the
original ID and permit only GET reconciliation and recorded-Run reading;
no execute/discard/new-ID bypass. An exact known applied/discarded receipt
settles the corresponding action; applied unknown remains locked.
By contrast, an ordinary preparation marker can reopen an exact `prepared`
job with fresh unchecked consent, because this UI never sends execute/discard
without first admitting the action marker. Do not reinterpret legacy C03
markers, add business outcomes to History state, or persist bodies/answers.

## Acceptance Gates

Backend own and independent real HTTP/SQLite/Engine tests: one report+one
question, both ask/either order, two reports direct, true bounded overlap and
Codex narrowing, isolated original inputs, zero-call prepare, two sequential
fresh answer consents, max4 actual calls, no sibling/history; wrong source/key/
group/hash/model/scope, known parser vs native uncertainty, cancel/restart/no
replay, namespace and strict DTO/public safety, all cross-mode/structural/device
locks, original C02 preview and old pairing regression. Dependency test must
prove question/no report, one accepted report, one accepted answer and a sibling
pending/unreviewed/dismissed/failed/unknown all block; both exact reports
accepted permit, withdrawal/changed ready scope blocks without implicit text.

Production browser from root's final build: actual two-worker UI -> questions
survive restart -> answer either -> new exact Run/Call/report -> both reports
human review -> dependent admission. Include report+question, unknown sibling
and new-tab readable evidence, known-answer discard, dismiss receipts, lost
prepare/execute/reload/originalGET/404, dirty/busy/latepoll/modelcap/scope/auth,
exact links and strict advertised data. Three styles, both modes,1440/Chinese390,
computed tokens, full meaningful facts and accurate viewport screenshots,
reduced motion/no overflow. Treat Gothic's pinned fixed palette honestly.
Owned ports preflight/refusal, startup/cleanup/process groups/port exits, source
hashes unchanged; preserve failures separately and require one complete final
pass. Local provider text is fixture data, not paid-model or physical-phone
quality evidence.

Root local activation is separate: idle including four new tables, consistent
private backup, Store migration copy rehearsal, original-row/column comparison,
graceful shutdown/lock release/same command-cwd-env, primary GET-only desktop/
mobile, comparison again. No original-project write, paid model request,
dependency installation, remote deployment or automatic acceptance is authorized.
