# Pi Tools Production Slice

Date: 2026-11-29, Asia/Singapore. Status: delivered; final evidence is recorded
in ADR-0039 and `frontend/evidence/pi-tools-2026-11-29/README.md`.

Deliver the ADR-0038 frozen-snapshot tools as an explicit Task execution mode.
Preserve ADR-0033 text execution. No paid calls during verification.

## Shared Contract

- Capability `pi_tools_v1: true` only when the pinned local step runtime is available.
- Mode `pi-tools-v1`, Run kind `execution`. One upstream POST is one Call.
- Fixed tools: `read_selected_file` and literal `search_selected_text`.
- Config: `model_id`, `files` (Task subset, default empty), `max_calls` (2..8),
  `max_tool_calls` (1..16), `max_tool_result_bytes` (256..65536 cumulative),
  `max_output_tokens` (256..8192 per Call), `call_timeout_seconds` (10..180),
  `minutes` (1..10). Defaults 4/8/65536/1800/120/5.
- Candidate: `{schema_version:1,unit:"pi_tool_candidate",task_id,config,snapshot,
  candidate_hash}`. Public snapshot contains exact Task, Project metadata,
  selected file manifest `{path,bytes,sha256}`, selected model public identity,
  toolset `{id:"pi-tool-v1",version:1,tools:[names]}`, optional nested
  `task_plan_scope`. Internal candidate additionally freezes full file contents
  and model execution identity. Candidate hash binds all internal inputs.
- APIs at `/api/tasks/{task}/pi-tools`: POST `/preview` (config), POST `/prepare`
  (config + request_id + preview_hash), GET base (prepared lock or null),
  GET `/{request_id}`, POST `/{request_id}/execute` and `/discard`
  (`candidate_hash`, `consent`). Reject extra parameters and unknown fields.
- Job: `{schema_version:1,unit:"pi_tool_job",request_id,task_id,candidate_hash,
  state:"prepared"|"applied"|"discarded",run_id,candidate,created_at,
  run:null|{id,status,error,outcome_unknown}}`.
- `applied` is the atomic queue authorization receipt, never model success.
  Prepared and outcome-unknown jobs lock all new execution/structural paths.
  Unknown uses original-ID GET only; no discard, replacement or resume/retry.
  Known prepared candidates can be explicitly discarded.
- Prepare creates no Run/Call. Execute verifies frozen candidate, model
  identity and current task/nested scope under one transaction, queues exactly
  one Run and binds the receipt. It does not reread selected host files.
- Worker claim rechecks frozen identity and admission. Partial/interrupted
  model steps become unknown and are never automatically replayed.
- Each tool request and completion enters durable events with safe hashes,
  names, sequence, bytes and status only. No raw arguments/source in audit.
- Final answer produces an ordinary bounded report; tools and intermediate
  text alone never imply report success or acceptance.

## Ownership

Protocol worker owns only `runtime/pi/bridge-tools.mjs`,
`workbench/pi_tool_provider.py`, `tests/test_pi_tool_provider.py`.

Backend worker owns `workbench/pi_tool_runs.py`, `tests/test_pi_tool_runs.py`,
and integration changes to `store.py`, `engine.py`, `app.py`, `coding.py`,
`task_turns.py`, `task_plan_revisions.py`, `plan_suggestions.py`,
fixture schema allowlists and `pi_harness.py` budget corrections.

Frontend worker owns new `pi-tools.ts`, `PiToolRunDialog.tsx`,
`PiToolRunFacts.tsx`, its tests and the TaskWorkspace/RunWorkspace/URL/api
integration. Use lazy loading and project-owned Astryx wrappers.

Coordinator owns ADR, record reconciliation, cross-layer verification,
browser evidence, local activation and commit/push.

Orca Run `run_0e2d45a360d3` coordinates this implementation in the current
shared workspace. Protocol dispatch `ctx_fb3a71e03ca9`, backend dispatch
`ctx_e7925d41be98`, frontend dispatch `ctx_22da4a2e7a21` are ready. These are
development assignments, not mybot product Tasks or execution receipts.

## Validation

Use the real pinned Pi SDK with an owned loopback SSE fixture for native
toolCall -> frozen host read/search -> subsequent POST -> report. Verify
unknown/timeout/cancel/restart, lost prepare/execute receipt, hash/model/scope
changes, tool/output budgets, all cross-path locks, keyboard/mobile/themes and
unchanged original files. No arbitrary shell, source writes, remote services,
implicit credentials, history, external tools or dependency installation.
