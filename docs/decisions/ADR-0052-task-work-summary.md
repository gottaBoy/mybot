# ADR-0052: Task Work Summary And Source-Bound Next Step

- Date: 2026-12-05, Asia/Tokyo
- Status: Implemented, verified and locally activated
- Baseline: `742dc35`
- Scope: P1 of the approved goal-to-delivery design

Add owner-only GET `/api/tasks/{task}/work-summary`, advertised by explicit
`task_work_summary_v1`. One read-only SQLite snapshot reuses existing
TaskAcceptanceService.current_in and TaskPlanService.read_in. Return the saved
Task, exact current execution/review/acceptance facts, complete blocker checks,
bounded pending observations, active Runs, direct children, evidence references
and a finite navigation recommendation. No file reads, prompts, model calls,
initialization, migrations, execution consent or lock release.

Pending observations cover existing coding/suggestion/Pi/worker/question/group
jobs, prepared Task turns, recovery intents, pending questions and historical
uncertain Calls. Their denominator is observations, not unique requests.
Scan all related uncertainty before selecting the next step; output limits never
prove no blocker. Bound pending/active/evidence/work items to20 and recent event
metadata to10, with totals/has_more. Unknown, prepared, question, active,
prerequisite, result/review and current human acceptance remain separate facts.
Read failures/corruption fail closed. Unknown outcomes retain original IDs.

The recommendation contains only allowlisted action kinds and exact source
identities. It opens existing read/confirmation surfaces and is not permission
to execute. Client validates response shape, Task identity and saved Task content,
action membership and bounds, discards obsolete reads/clicks and blocks stale
recommendations during refresh/error. An advertised failure never falls back to
Bootstrap or client-inferred progress. Legacy absent/false capability retains
the existing surface; capability withdrawal after observation fails closed.

For advertised servers, Task heading first shows saved goal/acceptance summaries.
Move existing execution options behind a native disclosure, retain a prominent
source-bound next action, and present full acceptance editing in the review view.
Keep the four existing Task URLs, precise Run/Artifact/Call links, original
request markers, navigation/draft/busy/auth guards and existing handler checks.
Do not duplicate model execution or infer a new lifecycle state.

Validate read-only/auth/corruption/truncation/unknown priority and all seven
recorded modes, source races and current Task acceptance. Frontend tests and
production browser checks cover actions, zero implicit model requests,
keyboard/focus/drafts, first-viewport goal/progress/action, three styles/two modes,
English desktop1440x900/Chinese mobile390x844 and reduced motion. Local backend
activation requires a fresh idle backup/rehearsal/original-row comparison.
P2 coding report handoff, P3 delivery integration and P4 orchestration remain
separate; P1 is not the complete delivery workflow.

## Delivered Evidence

Final backend2483 tests pass in759.18s with one existing Starlette warning,
including25 new summary cases. Three backend implementation/test hashes remain
unchanged through the final run. A previous full run was deliberately stopped
after876 passes to complete historical-state validation and is not counted as a
full pass. Four independent deterministic state flows additionally verify actual
plan dependency/retirement, queued/paused/known-failed records and confined
final test failure with original files preserved.

Final frontend120 files/3435 tests, typecheck and build pass. Production round04
passes9 flows/12 theme-size samples/12 PNGs, with actual research, a prepared
question, a persisted question, confined failure→pass coding and a deterministic
Provider timeout. Six local fixture responses are explicit setup; read
interactions issue zero POSTs. Source/build/verifier hashes match and owned4199
exits. Earlier focus/timing/source-drift rounds remain separate.

After fresh consistent backup, Store-copy rehearsal, original-row comparison,
graceful shutdown and worker-lock release,4180 changes from1159735 to3630594
with the original command/cwd/environment. Frontend5173 remains1305022.
Two GET-only original-column/row checks preserve six legacy Run projections,
recovery diagnostics, schema v1/ledger, Workflow and all original records.
Primary1440×900/390×844 checks show goal/progress/action in the first viewport;
the historical Task retains unreviewed/unknown/report blockers and its exact
original uncertain Run. No primary model/test/Run/decision is created.

See [delivery](../CORE_TASK_WORK_SUMMARY_2026-12-05.md) and
[browser evidence](../../frontend/evidence/task-work-summary-2026-12-04/README.md).
Technical evidence does not certify user comprehension, paid models or physical
devices. Current18-package and historical119-item counts are unchanged.
