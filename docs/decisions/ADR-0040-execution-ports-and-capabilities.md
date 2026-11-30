# ADR-0040: Execution Ports And Capability Admission

- Date: 2026-11-30, Asia/Singapore
- Status: Accepted; verified and locally activated
- Scope: C01 local execution contract, existing four modes and three providers

## Decision

Use actual HarnessPort and ModelPort adapters/registries on the Engine execution
path. Support only the existing local research, isolated coding, planning
suggestion and Pi snapshot-tools modes. Missing legacy `context.mode` selects
local research; a present unknown, empty or malformed mode fails closed.
Do not add external Harnesses, sessions, Dispatch workers, shell/file/network
permissions, implicit history or automatic model calls.

A pure shared capability contract resolves the Harness, permitted controls and
required model invocation without importing Engine/Store or opening resources.
Engine dispatch, Run detail projection and Store control admission use it.
Provider routing admits only absent legacy kind (Chat Completions) or explicitly
supported Chat/Codex/Pi kinds. Unknown kinds cannot silently use Chat.
The runtime invokes real adapters, retaining each mode's budget, Call audit,
cancellation and unknown-outcome protections. Native Pi step remains distinct
from text completion and has no text fallback.

The frozen Run config/context and prepared candidates remain unchanged. Resolve
bindings from recorded model references/config, not current model configuration
or agent presentation labels. No historic candidate/hash/receipt migration or
backfill is implied. Corrupt required bindings fail before a model request.
Coding/suggestion retain a required full `candidate.model` in their recorded
context. Existing Pi Run context intentionally contains only
`candidate_hash/config/snapshot`, with public `snapshot.model`; its durable job
holds the full private model. Validate that public snapshot against the recorded
model projection and keep the existing job/run-candidate equality checks for
private execution identity. Do not add missing private fields to historic Pi Runs.

## Public Projection

Bootstrap explicitly advertises `execution_contract_v1: true`.
`GET /api/runs/{id}` adds `execution`:

```json
{
  "schema_version": 1,
  "harness": {"id": "local-superagent", "version": 1},
  "actions": {
    "pause": "boundary",
    "cancel": "local_request",
    "resume": "explicit_replay",
    "close": "unsupported"
  },
  "tool_scope": "none",
  "models": [
    {"model_id": "recorded-model-id", "provider": "chat_completions", "invocation": "text"}
  ]
}
```

Exact enums:

- Harness `id`: `local-superagent`, `isolated-coding`, `plan-suggestion-v1`,
  `pi-tools-v1`; version is exactly1.
- `pause`: `boundary` or `unsupported`; `cancel`: `local_request`;
  `resume`: `explicit_replay` or `unsupported`; `close`: `unsupported`.
- `tool_scope`: `none`, `isolated_tests`, `frozen_read_search`.
- model `provider`: `chat_completions`, `codex_cli`, `pi_sdk`;
  `invocation`: `text` or `native_tools`.

Research supports cooperative pause and explicit replay admission. Coding,
suggestion and Pi-tools support local cancel requests only. Coding scope is
`isolated_tests`; Pi scope is `frozen_read_search`; other scopes are `none`.
Only Pi-tools uses native_tools and requires pi_sdk.
Models are unique and sorted by model_id, from the exact configured bindings:
research Run coordinator/researcher/reviewer; other modes recorded candidate
config.model_id, agreeing with the Run's three role fields.
Do not include endpoints, credentials, prompts or source bodies in this projection.
Existing `harness` graph fields remain compatible and derive support flags from
the same contract. A capability denotes a supported operation, not its current
state admission, provider termination, cost settlement or model reachability.

## Controls And Browser

Store enforces the capability contract in addition to legal status transitions,
plan scopes, prepared/unknown locks and fresh replay consent. Preserve existing
coding/Pi error codes; suggestion gets a specific unsupported-control error.
Reject unknown modes instead of accepting a generic control path. Cancellation
continues to mean a local request; upstream work/usage may remain unknown.

The existing Run workspace consumes the projection with strict DTO, identity,
mode and model-reference validation, and shows the execution/tool scope through
project-owned Astryx components. Actions require both supported capability and
legal current state; no new close control. When Bootstrap advertises the
contract, absent or malformed projection blocks controls. Older servers without
the capability retain the documented legacy path; present malformed projection
always fails closed. Hard auth/missing errors clear private data and controls.
Keep one component tree and the current navigation/dirty-state guards.

## Verification

Test real registry dispatch through all four modes, default legacy research,
unknown modes/kinds, frozen bindings, wrong invocation and native tool denial.
Exercise unsupported control mutations and prove zero status/events/calls change;
retain existing cancel/replay/unknown and frozen receipt tests.

Use local owned fixtures only, no paid Provider or main DB writes. Browser
verification covers capability rendering and controls, missing/malformed contract,
same Task identity, refresh, keyboard and narrow Chinese layout across three
styles and both modes. Record fixture model text separately from actual
HTTP/SQLite/Worker/SDK/test behavior. Main local activation, if performed, needs
the existing idle/consistent-backup/copy-rehearsal/original-row-comparison process.

## Delivered Evidence

Engine now invokes the registered HarnessPort and text/native ModelPort
adapters. The pure resolver admits frozen bindings before claim/invocation,
projects controls/tool scope for Run detail and feeds Store control/recovery
admission. Unknown provider kinds have no Chat fallback. No schema/candidate/
receipt backfill was needed. Existing Pi public Run snapshots and private job
identity checks remain separate.

Root review corrected missing per-call timeout forwarding, malformed mode type
handling, provider fallback and duplicated action authority. The old restart
test had created a Run without frozen models; its setup now records the actual
model snapshot while keeping the original interruption/consent assertions.
Pi claim retains its original inconsistency error. A malformed queued Run cannot
terminate the worker or prevent a later valid Run from executing.

Backend focused checks passed214. Root full Python passed1770 with the existing
Starlette warning. After the final unused-import cleanup,61 affected checks
passed again. Frontend full2775 passed before the last frozen-model hardening;
123 final focused checks, TypeScript and the final production build passed.
The owned fixture production browser passed8 checks,12 geometry samples across
three styles, both modes and1440/390 widths; screenshots are correctly1440px
and390px wide. Model responses/native-step answers are deterministic fixtures;
HTTP, SQLite, worker, coding tests and browser behavior are actual. Full Python
includes the existing pinned SDK protocol tests; the browser native fixture is
not an SDK or paid-model quality certification.

Initial mislabelled390px desktop evidence is retained as superseded. The fixture
runner now checks strict ports and process-group teardown, including startup
failure cleanup. Root confirmed no fixture listeners remain. See
[verification evidence](../../frontend/evidence/execution-contracts-2026-11-30/README.md).

After idle checks, consistent private backup, copy rehearsal and original-row
comparison, primary4180 was updated from988307 to3168126 with the same command/
cwd/environment. Existing5173 stayed running. All6 original Run projections and
8 GET-only desktop/mobile checks passed. Original1Project/1Task/6Run/1Model/
18Agent/17Call/6Artifact/157Event and the Workflow draft remain unchanged;
no primary model/test/Run was started. Private backups/row hashes and primary
content/screenshots are not included in Git.
