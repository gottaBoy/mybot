# ADR-0043 Production Browser Verification

Executed 2026-12-01T02:39:47.016Z. Result: passed; acceptanceComplete=true.

16 checks, 48 geometry samples, 148 viewport screenshots. Exact sources, build/verifier hashes before and after, actual fixture calls/Runs/reports, original source ledger, HTTP/errors and owned process/port exits are recorded in verification.json.

This single complete round used build index
`4b34cf40b290c027c8ac32ba777524b38f82cadced9b914a66bccfcc56addc3b`.
The main actual UI chain made exactly four Calls across the initial Run and
two answer Runs; both reports were accepted through UI and the real dependent
gate transitioned from blocked to admitted and back to blocked on withdrawal.
Lost prepare/dismiss writes and held original execute/discard requests recovered
only by their original IDs. Unknown sibling evidence opened through the actual
new-tab link without changing the original locked page.

Fixture totals are 20 local model requests, 11 Runs, 20 Calls and 14 reports.
Eight scope setup reports were accepted by API-only fixture setup; the two main
report reviews were actual UI. All 289 product source hashes, 563 build hashes
and two verifier hashes matched before and after. Both owned backend process
groups exited and both reserved ports were closed on IPv4/IPv6. External HTTP
and unexpected browser errors were zero; injected abort/404 errors are recorded
separately. All six style/mode combinations were measured at 1440 and Chinese390
for group, prepared initial/answer dialogs and answer Run facts. Gothic's fixed
palette is documented separately from mode/color-scheme.

Model text is deterministic owned fixture text. No paid-model quality, physical-phone, primary 4180/5173 or production database evidence is claimed.
