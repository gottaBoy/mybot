# ADR-0039: Durable Pi Tool Runs

- Date: 2026-11-29, Asia/Singapore
- Status: Accepted; verified and locally activated
- Scope: owner-confirmed, frozen-snapshot Pi research

## Decision

Expose ADR-0038 through an independent `pi-tools-v1` execution mode. Keep
ADR-0033's text provider unchanged. The only tools remain
`read_selected_file` and `search_selected_text`; both operate on the explicit
frozen snapshot in host memory. The SDK bridge handles a single native model
step per process. The host owns the loop, so every upstream request has a
separate persisted Call, budget check and outcome.

The user explicitly selects a configured Pi model, Task file subset and
finite model/tool/result/token/time budgets. Preview builds the exact
candidate and source manifest; preparation persists it without a Run or model
request. A second consent queues that same immutable request ID atomically
with its Run. Saved configuration, queue authorization, provider completion,
report creation and human report acceptance remain separate facts.

The candidate binds exact Task/Project metadata, selected model execution
identity, source contents and hashes, fixed toolset, budgets and any nested
execution scope. Public candidate DTOs contain a file manifest, not duplicate
source bodies. Execution uses frozen files and verifies current admission,
Task/Project/model identities and plan scope. It does not reopen the host
files or inherit Task messages, prior reports, skills or sessions.

## Durability

An additive job table records the request ID, full private candidate, input
and candidate hashes, queue authorization, Run identity and unknown-outcome
lock. Exact same-input replay returns the original receipt before new
admission checks. Conflicting input never replaces an existing candidate.
Worker claim must validate the queued identity and current execution scope.

Job state `applied` confirms queue authorization only. The read DTO separately
exposes Run status, error and `outcome_unknown`. Lost responses and unknown
provider outcomes use GET of the original request. A 404 does not establish
termination. Known prepared candidates may be explicitly discarded; unknown
executions cannot be discarded, replayed, replaced, resumed or retried through
another execution path.

Prepared and unknown jobs participate in ordinary/TaskTurn/coding/recovery/
device/structural admission locks. Restart preserves unknown Call evidence
and locks. A queued Run with no model attempt may be claimed once after
restart; an interrupted model request is never automatically replayed.

## Evidence

Each tool invocation has durable started/completed events, bound to the
model Call, candidate, snapshot, ordinal and tool-call ID. Safe payloads
contain the validated tool name, argument hash, status, output bytes and
fixed error code. Raw arguments, prompts and file contents never enter the
audit list. Validate a tool request before access; denied or oversized
results fail the Run and do not produce a success report.

Result bytes are cumulative across the Run. Calls, tools and elapsed time
have finite limits. Cancellation is checked before requests, tools and final
publication. A final bounded answer creates an ordinary report and uses the
existing manual review criterion. Intermediate tool text and successful
individual Calls do not imply Task acceptance.

## Verification

Use the pinned SDK against owned loopback SSE fixtures to verify native
toolCall -> host read/search -> toolResult -> final answer. Check exact
requests/token limits, cache/unknown usage, process cleanup, no implicit
resources and no retries. API tests must cover zero-call preparation, exact
replay, model/scope changes, every cross-path lock, budgets, denial,
cancel/timeout/restart and lost-response GET reconciliation.

The same Task/Run UI uses project-owned Astryx wrappers, explicit capability
admission and an exclusive URL request marker. Test dirty/busy navigation,
fresh unchecked consent, malformed receipt identity, capability loss,
keyboard focus, narrow Chinese layout and multiple themes. Source/provider
fixture text, actual protocol/persistence behavior and primary local
activation must be recorded separately.

The coordinator full Python suite passed1742 checks before the final planning
admission correction. That correction passed167 related regressions; the
coordinator then passed97 final Pi Run/suggestion/browser-fixture checks.
Frontend2658 checks across92 files, TypeScript and production build passed.
Two independent browser fixtures passed10 checks each,45 final screenshots,
24 geometry samples, three styles and both modes, English desktop and Chinese
390px. Each used four actual pinned-SDK requests to an owned SSE fixture:
two for read/search/report, one timeout and one connection-loss request.
Model text is fixture data; protocol, process, HTTP, SQLite, worker and
immutable-source behavior are actual.

Independent review reproduced and corrected unchecked Run model projection
and first flat-plan lock bypass. Planning mutexes were separated from
execution readiness so suggestions can prepare and claim while prerequisites
or container children await acceptance. Pi unknown/prepared locks still apply.
Development browser verification also found and fixed StrictMode aborted
reconciliation retaining its in-memory operation flag.

The stopped primary backend was recovered after consistent private backup,
Store migration rehearsal and original-column/row comparison. Four GET API
checks and desktop/mobile shell checks preserved all original records and
left the new job table empty. No primary model/test/Run was started.
See [delivery evidence](../../frontend/evidence/pi-tools-2026-11-29/README.md).
