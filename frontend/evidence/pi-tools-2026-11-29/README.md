# Pi Restricted Tools Browser Acceptance

Date: 2026-11-29, America/Los_Angeles.
Scope: isolated owner UI, actual pinned Pi SDK 1.5.0, native read/search
transcripts, durable application HTTP/SQLite/worker behavior and existing
human report review. Model responses are deterministic localhost SSE fixtures.

## Results

| Fresh Fixture | Checks | Screenshots | Geometry Samples | Actual SDK Requests | Page Errors | External Browser HTTP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Development, including StrictMode | 10 | 21 | 12 | 4 | 0 | 0 |
| Production bundle | 10 | 24 | 12 | 4 | 0 | 0 |

These are two complete independent runs, with distinct Task, candidate,
request and Run IDs. The final result is 20 executed checks, 45 screenshots
and 24 geometry samples, not a combination of partial failed attempts.

- [Development verification](browser-development/verification.json).
- [Production verification](browser-production/verification.json).
- [Production safe tool events](browser-production/safe-tool-audit.json).
- [Production SDK request counts and source hashes](browser-production/sdk-request-counts.json).
- [Chinese 390px prepared consent/actions](browser-production/prepared-zira-dark-actions.png).
- [Chinese 390px Run and audit](browser-production/run-y2k-dark.png).

The production pass uses existing Playwright 1.56.1, installed headless
Chrome 154.0.8037.57 and Node v24.21.0. Desktop is 1440x1100 in English;
mobile is 390x1100 in Chinese,
with reduced motion. Neutral, Zira and Y2K each render both light and dark
using the same business components. Computed color/font/token signatures
differ; document and metadata/hash bounds stay within the viewport.
Additional scrolled production screenshots show the bottom hash, unchecked
consent and disabled execution control remain reachable on mobile.

## Verified Behavior

Saving one Project, three explicit Pi model configurations and four Tasks
starts zero SDK requests. The Pi dialog starts with no selected model or
files. Keyboard selection is explicit. Preview and preparation create zero
Runs and zero Calls. The reviewed defaults are 4 model calls, 8 tool calls,
65536 cumulative result bytes, 1800 output tokens per Call, 120 seconds per
Call and 5 total minutes.

The successful scenario loses the prepare response after the real POST
commits, then reloads the exclusive `taskPiToolRequest` URL and recovers by
original-ID GET with fresh unchecked consent. It similarly loses the
execute response after authorization, reloads, and navigates to the same
Task's work Run through its exact receipt. Both original paths have exactly
one POST, and reconciliation never replays either POST.

The actual SDK makes two upstream localhost requests. The first sends
Task/Project metadata and the selected file manifest, with no source body.
It returns native `read_selected_file` and literal `search_selected_text`
calls; the second request has native assistant/tool/tool messages with both
frozen tool results. The final Run has two Calls, four safe started/completed
tool events and one ordinary pending report. A separate explicit UI review
accepts that report. Each successful Call records one request, process
cleanup and SDK 1.5.0 diagnostics. Fixture usage is input 20/output 7;
native input 15/cache-read 3/cache-write 2 are subsets of input, not extras.

The audit event schema is exact and contains names, sequence, Call/tool IDs,
hashes, status, byte counts and error codes. No raw tool arguments, prompt
or source sentinel enters the audit or public Run context. The UI exposes
neither pause nor retry for this mode.

A separate known prepared candidate is reopened from independent Task lock
hydration without relying on a URL marker. Reopen restores its original ID
and unchecked execution consent. Discard requires explicit confirmation;
Escape returns and restores the trigger's focus. No SDK request is made by
this prepare/reopen/discard path.

Two further Runs use the real SDK against deliberately delayed or
disconnected localhost responses. A real ten-second call deadline and a
connection loss each produce one failed Call, no report and a persisted
`outcome_unknown` lock. Arrange is disabled, discard is absent, original-ID
GET does not create another SDK request, and each execute path has one POST.
The disconnected scenario additionally intercepts an original-request GET
with a synthetic 404 and proves that the marker remains locked before a
subsequent actual GET. This 404 is a browser fixture response, not a claim
that the real persisted job disappeared.

Each fresh final fixture ends with exactly 1 Project, 4 Tasks, 3 Models,
3 Runs, 4 Calls, 1 Artifact, 43 Events and 4 Pi jobs. One job is discarded;
two applied jobs remain unknown. Both source files retain their initial
SHA-256 and read-only modes. The fixture writes no selected source.

## Fix And Validation

The development browser uncovered a real StrictMode lifecycle defect:
cleanup aborted the initial reconciliation GET but retained the dialog's
operation flag, preventing the second effect from starting its GET. The
dialog cleanup now releases that in-memory flag after aborting. A focused
regression simulates cleanup/re-setup and verifies two GET attempts, the
first aborted, fresh unchecked consent and zero mutation calls.

Validated after that fix:

- `MYBOT_REQUIRE_PI_RUNTIME=1 .venv/bin/python -m pytest -q tests/test_pi_tools_browser_fixture.py`: 6 passed.
- `pnpm test`: 2658 passed across 92 files, including 20 Pi dialog tests.
- `pnpm build`: TypeScript and Vite production build passed.
- `node --check frontend/scripts/verify-pi-tools.mjs` and `git diff --check`: passed.

The existing Starlette/httpx deprecation warning and large optional
Playground/compiler chunk warning remain. No dependencies were installed.
The SDK/native provider/backend implementation was not edited in this
browser task. The only product fix is the frontend cleanup and its test.

## Reproduction

The fixture refuses ports 4180/5173, non-loopback browser origins, incorrect
tokens, symlinks, non-owned or nonempty temporary roots and unapproved model
destinations. The text provider is denied; tool steps use the actual pinned
runtime and only the owned mock endpoint. A missing pinned runtime fails
without a fake provider fallback.

From the repository root, after building `frontend/`, start a fresh fixture:

```sh
pi_fixture_root=$(mktemp -d /tmp/mybot-astryx-workbench.XXXXXXXX)
env PYTHONPATH=. PI_TOOLS_BROWSER_PRODUCTION=1 .venv/bin/python \
  tests/pi_tools_browser_server.py "$pi_fixture_root" 4198 astryx-browser-fixture
```

In a separate shell from `frontend/`:

```sh
env MYBOT_BROWSER_FIXTURE=1 \
  MYBOT_FRONTEND_URL=http://127.0.0.1:4198/ \
  PI_TOOLS_FIXTURE_URL=http://127.0.0.1:4198/ \
  PI_TOOLS_FRONTEND_MODE=production \
  PI_TOOLS_EVIDENCE_DIR=/tmp/mybot-pi-tools-fresh-evidence \
  node scripts/verify-pi-tools.mjs
```

Development used the same fixture API at 4198 with Vite at 5178 and
`MYBOT_BACKEND_URL=http://127.0.0.1:4198`. Final development workspace:
`/tmp/mybot-astryx-workbench.7oZi8k1M`; final production workspace:
`/tmp/mybot-astryx-workbench.4Ba1YAWX`. All temporary services started by this
task were stopped after verification; main services were not controlled.
Temporary databases and source bodies are not evidence exports.

## Retained Failures And Limits

`retained/` preserves five early failed attempts separately: an incorrect
201 creation expectation, the installed Selector's `Select...` placeholder
versus the expected empty-option label, an incorrectly changed assertion
matcher, model ordering in the keyboard script, and the real StrictMode
reopen failure. Those attempts made zero SDK requests and their screenshots
are not counted among the 45 final screenshots. The first server invocation
also omitted `PYTHONPATH=.` and failed before creating a fixture.

This verifies the product's protocol, persistence, browser behavior and
layout with fixture model text. It does not certify paid-provider quality,
provider billing, physical mobile devices, remote TLS/deployment, every
backend admission path, or cancellation/restart/model-scope drift; those
remain separate from this browser acceptance. No main-store activation,
commit or dependency change occurred in this task.

## Coordinator Integration And Primary Activation

This section is separate from the browser worker's fixture evidence.
The coordinator full Python suite passed1742 checks before the final planning
admission correction; that correction passed167 related regressions, and the
coordinator then passed97 final Pi Run/suggestion/browser-fixture checks.
Independent review reproduced and fixed model-map projection drift and a
first flat-plan publication lock bypass. Planning now uses mutual exclusion
and structural currentness without requiring execution prerequisites.

The old primary backend process was already stopped when checked. After a
consistent SQLite backup, a Store rehearsal on its private copy and an
original-column/row comparison, the same command was started as an independent
process on4180 (PID988307). The original5173 frontend remains running.
Four API GET checks plus Orca browser desktop and390px shell reads confirmed
availability, `pi_tools_v1: true`, no document overflow and unchanged original
records:1 Project/1 Task/6 execution Runs/1 Model/18 Agents/17 Calls/
6 Artifacts/157 Events. The new `pi_tool_jobs` table is empty. No primary
candidate, model test, Run or provider call was started.

The consistent backup and service log are private under ignored
`.runtime/backups/before-pi-tools-20261129T135821Z/`, directory700/DB-log600.
Original bodies, screenshots, environment values and row hashes are not
exported into this evidence folder. Capability advertisement proves local
runtime availability only, not model reachability or paid-provider quality.
