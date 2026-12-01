# ADR-0043 question dispatch verification

The complete schema4 `question-workers-v1` production pass is in
[`final/verification.json`](final/verification.json) and
[`final/README.md`](final/README.md). It passed 16 workflow checks and 48 geometry
samples, with 148 viewport PNGs from one complete round. The build index SHA256
is `4b34cf40b290c027c8ac32ba777524b38f82cadced9b914a66bccfcc56addc3b`.

The main chain used the actual initial two-worker form, two durable questions,
an owned backend restart without replay, two actual answer dialogs and exactly
four model Calls across three Runs. Both exact answer reports were human
accepted through the real report UI. A real dependent remained blocked after
the first acceptance, was admitted after both, opened the real preview, and
blocked again after a real UI withdrawal. Main source Run
`d4a3f9e957cc4bdabfa2ddb3dc8a4ff7` retained the identical immutable ledger hash
before and after; the separate `retry_runs` read projection correctly contains
the two actual answer Runs.

The complete fixture recorded 20 local provider requests, 11 Runs, 20 Calls and
14 report Artifacts. The eight reports used to establish and then change the
nested scope were accepted through API-only fixture setup; they are not
additional UI review evidence. The main two UI reviews remain separately
identified. The secondary report/question fixture exercised stale answer
blocking and real UI dismissal with lost response, original-ID 404/reload and
Task-scoped receipt recovery. Both held original execute/discard requests were
observed at `GET prepared` before release, with action-marker/reload locks and
no second UI POST. The unknown sibling preserved its successful report and
exact Call through the real new-tab link while the original page stayed locked.

All 289 product source hashes, 563 build hashes and two verifier hashes matched
before and after. External HTTP and unexpected browser errors were zero;
deliberately aborted responses and injected 404s are separately recorded.
Owned backend process groups `2674411` and `2675023` exited, and both IPv4/IPv6
checks confirmed ports 4195/5195 closed.

Independent API verification ran
`tests/test_question_dispatch_review.py`: 15 passed with one existing Starlette
deprecation warning. This includes actual owned ephemeral loopback Chat
nonstream JSON and pinned Pi `stream=true` SSE, exact two HTTP POSTs per group,
frozen message hashes, token/cache subsets, an ambiguous Pi 503 sibling and
GET-only restart without replay. There were no skips or paid requests.

Failed/superseded rounds are retained separately:

- `smoke-auth-failed`: owned proxy origin mismatch, before model calls.
- `failed-setup-bootstrap`: fixture setup models had not refreshed Bootstrap.
- `failed-dialog-close-locator` and `failed-keep-editing-locator`: runner locators.
- `failed-obsolete-poll-handler`: obsolete Playwright route was already handled;
  `INTERRUPTED.md` records exact owned process-group cleanup after the unhandled
  runner rejection.
- `failed-token-probe`: runner queried obsolete product variables instead of
  actual scoped Astryx semantic tokens.
- `failed-flat-scope-fixture`: runner incorrectly expected nested scope metadata
  on a flat plan.
- `failed-source-read-projection-comparison`: runner incorrectly treated the
  intentionally growing answer-Run read projection as immutable source data.

No PNGs or assertions from those rounds are mixed into `final/`.

The fixture uses FastAPI, SQLite, the real Engine/Worker, and deterministic
loopback model text. It owns ports `4195` (backend) and `5195` (same-origin
frontend proxy), refuses occupied listeners, and never contacts a paid model or
the primary `4180`/`5173` services.
