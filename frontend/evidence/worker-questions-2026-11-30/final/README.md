# C03 worker question verification

Executed 2026-11-30T17:07:31.750Z.

Command: `MYBOT_BROWSER_FIXTURE=1 WORKER_QUESTIONS_FINAL_BUILD_READY=1 WORKER_QUESTIONS_BUILD_HASH=8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b WORKER_QUESTIONS_EVIDENCE_DIR=/home/my/workspace/ainfra/mywork/mybot/frontend/evidence/worker-questions-2026-11-30/final node frontend/scripts/verify-worker-questions.mjs`.

Result: final; acceptanceComplete=true; 18 checks, 48 geometry samples, 54 viewport PNGs. Source/build hashes, exact original request identities, actual HTTP/SQLite/Engine/Worker records and process/port cleanup are in verification.json. Model text is deterministic owned fixture text; external HTTP count=0.

Physical phone, paid-model quality and user visual approval were not tested. Local primary services/data were not used.

The final pass contains 10 fixture model requests and 10 distinct Calls/Runs.
Only two belong to the main question chain: the first ends in a persistent
question with no report; the second is a new answer Run with one final report,
initially pending review and then accepted through the actual UI. Other Calls
provide separate question/dismissal, real polling, nested-scope and unknown
fixtures. Four scope-setup reports were reviewed through explicit fixture API
setup; they are not four additional UI acceptance actions.

Every prepare path called no model. Initial and answer prepare/execute response
loss each forwarded one actual UI POST, then reconciled original IDs by GET.
Dismissal loss reconciled through the Task-scoped original receipt after the
pending question disappeared. Unknown execution also forwarded exactly one UI
POST and aborted its response; the original marker stayed continuously locked
through exact-ID GET reconciliation and reload, and its recorded Run/Call opened
in a real new tab while the original dialog remained locked.

The source Run, Agent, Call, Artifact and Event ledger hash was unchanged by the
answer. Original selected source file hashes stayed unchanged. A saved but
unselected Task message was seeded; neither its body nor the excluded sibling
file appeared in model requests. The independent nested API test separately
checked that prerequisite report bodies are not implicit input. Actual request
input hashes match the job ledger with multiplicity.

All 48 matrix samples use the same product component tree and actual loaded
theme/mode: 4 surfaces x 3 styles x 2 modes x 2 viewports. Both modes have the
expected computed color-scheme; each style has a distinct computed signature.
Pinned Gothic intentionally keeps its scalar palette in both modes, matching
its installed source and prior C02 evidence. Neutral/Zira mode colors differ.
The Chinese mobile PNGs are 390x844; desktop PNGs are 1440x1000.

The two owned fixture process groups exited and IPv4/IPv6 checks found 4195/5195
closed. The separate occupied-port guard preserved its existing owned listener,
refused startup and did not falsely claim that occupied port was cleaned.
After closing only its listener, both ports were verified closed again.

Artifact audit command:

```sh
node frontend/scripts/verify-worker-questions-artifacts.mjs
```

[artifact-audit.json](artifact-audit.json) verifies all 54 PNG hashes/dimensions,
160 product source hashes, 2 verifier hashes and 561 built-file hashes against
the final pass, plus the occupied-port guard receipt. Earlier incomplete and
superseded rounds are indexed in the parent README and are not mixed into these
counts.
