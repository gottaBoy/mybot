# ADR-0041: Durable Bounded Worker Dispatch

- Date: 2026-11-30, Asia/Singapore
- Status: Accepted; first local slice verified and activated on 2026-11-30
- Scope: C02 first local, owner-confirmed, read-only dispatch slice

## Product Contract

The owner explicitly prepares two named research workers for one Task. Each
worker has its own objective, model and selected Task-file subset. They receive
separate frozen inputs and make exactly one text-model request each. The parent
Run owns admission, total budget and cancellation; each durable Dispatch attempt
owns its claim, Agent/Call, outcome and report. No hidden planner, synthesis,
automatic retry, tools, shared worker transcript or implicit history is added.

This differs from the fixed research Harness: the user confirms both worker
inputs before execution and can reconcile each independently recorded dispatch.
These are bounded local executions, not long-lived CLI agents, remote hosts,
an arbitrary DAG or an OS sandbox. New worker orchestration cannot widen the
existing model adapters' capability ceilings.

Exactly two workers, in a frozen order:

```text
workers: [
  {key, title, objective, model_id, files},
  {key, title, objective, model_id, files}
]
parallel: 1 | 2
max_output_tokens: 256..8192 per worker
call_timeout_seconds: 10..180 per worker
minutes: 1..10 for the parent Run
```

Defaults: parallel2, max_output_tokens1800, call_timeout_seconds120, minutes5.
Worker keys/titles/objectives/models are explicit; files default to empty.

Keys are unique `^[a-z][a-z0-9_-]{0,31}$`; titles1..100 and objectives1..4000
must be nonblank, well-formed UTF-8 without NUL. Models are explicit existing
Chat/Codex/Pi text bindings. Files are unique, explicit subsets of the Task's
allowed files; empty is permitted, each/union at most10. Use the existing
snapshot file/total byte ceilings (32KiB per file,64KiB total), no discovery.
The total model-call limit is exactly2. A Codex binding narrows effective
parallelism to1; advertise requested and effective parallelism separately.
No dependency installation or paid-model verification occurs during development.

## Frozen Candidate And APIs

Capability: `worker_dispatch_v1: true`. Owner APIs:

```text
POST /api/tasks/{task}/worker-dispatches/preview       config
POST /api/tasks/{task}/worker-dispatches/prepare       config + request_id + preview_hash
GET  /api/tasks/{task}/worker-dispatches               {prepared: job|null}
GET  /api/tasks/{task}/worker-dispatches/{request_id}  exact job
POST /api/tasks/{task}/worker-dispatches/{request_id}/execute
POST /api/tasks/{task}/worker-dispatches/{request_id}/discard
```

Execute/discard require exact `candidate_hash` and explicit `consent:true`.
Preview returns the public candidate directly; prepare's `preview_hash` is its
`candidate_hash`, not an inferred separate preview identity.
Reject extra fields/query parameters; request IDs reuse the existing finite
8..100 character contract and global ownership checks across operation tables.
Preparation performs no model request and creates no Run/Dispatch/Call.

Public candidate:

```text
{schema_version:1, unit:"worker_dispatch_candidate", task_id, config,
 snapshot:{task, project, workers:[
   {key,title,objective,model:{id,name,kind,endpoint,model},
    files:[{path,bytes,sha256}],input_hash}
 ], task_plan_scope?},
 candidate_hash}
```

`snapshot.task` is the exact existing full Task DTO
`{id,project_id,title,goal,acceptance,files,created_at}`.
`snapshot.project` is `{id,name,goal,notes}`; the private candidate retains the
full Project record for current-identity checks. Snapshot workers preserve
config order. The complete private candidate is bounded to128KiB.
Store shared source bodies once in the private candidate; construct each input
from scoped references. Two workers selecting the same64KiB union must not
consume the ceiling twice through duplicated internal file bodies.
Use exact frozen Task and selected Project metadata, finite manifests and input
hashes. The private candidate additionally owns full selected source bodies and
execution model identities. Public prepared/job/audit projections must not
duplicate those bodies or credentials. The hash binds all private inputs,
budgets, worker order and nested execution scope. Each input_hash binds the exact
system/user messages for that worker; prove at runtime that only those inputs
reach its model. No worker receives the other's response.
Nor does a worker receive the other's objective or file bodies. Build each
model input from its own selected subset and Task/Project goal metadata, never
the full source union or the full Task file catalog.

Job:

```text
{schema_version:1, unit:"worker_dispatch_job", request_id,task_id,
 candidate_hash,state:"prepared"|"applied"|"discarded",run_id,candidate,
 created_at,run:null|{id,status,error,outcome_unknown},workers:[attempt]}
```

Attempt:

```text
{id,request_id,task_id,run_id,worker_key,attempt:1,input_hash,model_id,
 status:"queued"|"running"|"succeeded"|"failed"|"canceled"|"interrupted",
 owner_instance_id:null|string,agent_id:null|string,call_id:null|string,
 artifact_id:null|string,error:null|string,outcome_unknown:boolean,
 created_at,claimed_at:null|string,started_at:null|string,ended_at:null|string}
```

The two attempt rows are created atomically with queue authorization, the unique
parent Run and the exact applied receipt. `applied` means authorized/queued,
not a model result, test success or human acceptance. A process-liveness or
"online" claim must not be inferred from a running row. This slice records the
local runtime owner's opaque instance ID; general host liveness/leases remain
out of scope.

## Runtime And Outcomes

Mode/Harness: `bounded-workers-v1`, ordinary `run_kind:"execution"`. Register the
real Harness using C01 ports. Extend the pure resolver with a version2 execution
projection only for this new mode; preserve all existing schema1 projections:

```text
schema_version:2
harness:{id:"bounded-workers-v1",version:1}
actions:{pause:"unsupported",cancel:"local_request",
         resume:"unsupported",close:"unsupported"}
tool_scope:"none"
models:[{model_id,provider,invocation:"text"}]   sorted unique
```

Do not widen ADR-0040's frozen schema1 enum. Model bindings come from both frozen
worker configurations and their public snapshot identities, matching recorded
context.models and private job execution identities. Existing legacy resource
role fields may be materialized for Run compatibility but never stand in for the
two actual worker bindings. No historical context/config/hash is rewritten.
New Run `context.worker_dispatch` is exactly
`{candidate_hash,config,snapshot}`; full model/source data remains in the private
job candidate, with selected execution model identities also recorded in
`context.models`. New Run detail must not display a fictitious built-in research
Workflow or planning/synthesis stages for this independently dispatched mode.

Worker claim is transactional and at most once per attempt. Revalidate the exact
candidate, Task/Project/model identity and current nested scope before claim and
before every model call. The runtime uses frozen file contents, never reopens
host source files after prepare. Every worker has one persisted Agent and one
persisted Call when a provider request is attempted. Unknown/denied claims and
pre-call failures do not invent a Call. Preserve actual usage/unknown metrics.
Events correlate job/Run/dispatch/worker/input hash/Call and fixed status/error
codes; no prompts, raw responses or file bodies in event payloads.

One worker failure does not automatically cancel the other authorized request.
Retain each successful bounded report. The Run succeeds only if both workers
succeed; otherwise it fails or reflects the explicit parent cancellation.
Cancellation requests local stop and never proves upstream termination or fee
settlement. Successful reports use ordinary `kind:"report"` and remain pending
human review; reports are1..32768 UTF-8 bytes each, with oversize rejected rather
than silently truncated. Both must be accepted to satisfy the existing Task prerequisite
criterion. A report, worker completion and Task acceptance remain separate.

Restart may claim a fully queued, never-attempted job once. Never automatically
replay an attempted model request, create attempt2, finish the remaining worker
after a partial interrupted Run, or resume/retry through a generic path.
Preserve known completed worker evidence and classify unfinished requests
conservatively. A started request with unconfirmed outcome sets a durable sticky
job/attempt unknown lock. A pre-call interruption with no external attempt may
end as a known failure. State/status/error and no-call proof must agree.
HTTP5xx,408/499 and a bare "provider rejected" label do not prove a request was
unprocessed. Keep those outcomes unknown unless trusted preflight/rejection
evidence establishes otherwise. Do not discard contradictory/absent native
request/status diagnostics to turn ambiguity into a known rejection.
The unknown lock concerns unconfirmed request processing, not merely a missing
price table for an otherwise completed, metered response.

Lost prepare/execute responses reconcile by GET of the original request ID.
404/absence does not prove rejection. Same-input prepare/execute replay returns
the exact original control receipt identity/result without new execution.
Job Run/attempt facts are separately advancing projections, not a frozen
byte-for-byte copy of the original response body. Conflicting input is rejected.
Known prepared candidates may be explicitly discarded. Unknown executions cannot
be discarded, replaced, retried, resumed, or bypassed by another Task execution
mode, plan edit or device grant.

Add prepared/unknown locks to all shared admission paths: ordinary/TaskTurn/
coding/Pi/suggestion/recovery, device delegation and flat/nested structural
changes. Preserve old request receipts, history and lock precedence where
required. New device pairing/control authority is not added.

## Read And Frontend

Run detail adds `worker_dispatch` with
`{schema_version:1,unit:"worker_dispatch_run",request_id,task_id,run_id,
candidate_hash,outcome_unknown,workers:[attempt]}` for the new mode. Bind every
row to the exact Task/Run/job/worker/model/input/Agent/Call/report identity;
malformed/missing advertised data fails closed. Other modes remain unchanged.
The graph and worker list derive from persisted dispatch/Agent/Call facts, never
fake agents, percentages or model-online dots.

Use the same Task/Run workspace and project-owned Astryx wrappers. A lazy owner
dialog edits the two workers, previews exact bindings/file manifests/budget,
prepares without execution and then requires fresh unchecked consent. Own one
exclusive request URL marker alongside existing candidate markers; unknown
original-ID reconciliation survives reload. Respect shared dirty/busy navigation.
Display per-worker waiting/running/error/unknown/report/call links and preserve
successful partial results. Capability support and state admission both gate
handlers and buttons. No per-worker stop, pause/resume, UI reordering of execution
status, implied human acceptance or implicit tool authorization.

## Verification Gates

Use owned disposable fixtures and actual HTTP/SQLite/worker execution. Verify:
zero-call prepare; exact receipt replay and response loss; two actual inputs,
models and calls; true bounded overlap and Codex narrowing; separate reports and
human prerequisite acceptance; one failure preserving the other's evidence;
cancel/timeout/disconnect/restart; no replay/attempt2; wrong bindings/hash/scope;
all cross-mode/structural/device locks; source files unchanged; safe DTO/events.
Retain old C01 schema1/default/controls and all prior Pi/coding/suggestion tests.

Browser checks cover global and embedded Run identities, dirty navigation,
fresh consent, unknown reload/original ID, successful partial results, strict
DTO errors, keyboard/focus, Chinese390 and desktop, three styles in both modes,
reduced motion and no overflow. Use built production artifacts with strict
fixture ports and proven cleanup, preserving failed/superseded evidence.
Local activation is separate and uses the existing idle/consistent-backup/
copy-rehearsal/original-row-comparison procedure. Main models/data are not
fixtures. No real paid requests, external services or remote deployment.

This closes only the first local dispatch slice. Multi-instance worker leases,
remote hosts, retries with new attempts, question/answer continuation and
arbitrary workflow scheduling require later explicit contracts; C02 remains
partial while its broader package scope is outstanding.

## Delivery Evidence

The [delivery record](../CORE_WORKER_DISPATCH_PLAN_2026-11-30.md) preserves the
initial full-suite failures, their bounded repairs and subsequent targeted
checks separately. The [final production browser run](../../frontend/evidence/worker-dispatch-2026-11-30/final/README.md)
passed 15 checks and 24 geometry samples with 24 screenshots. Its local
deterministic provider text is fixture data, not paid-model quality evidence.
Local activation preserved every original database row/column, retained all six
schema1 Run projections and left both new dispatch tables empty. Desktop and
Chinese mobile primary checks issued only GET requests.
