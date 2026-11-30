# C03 Independent Verification

The accepted browser evidence is the single complete pass in [final](final/README.md).
It recorded **18 checks, 48 geometry samples and 54 viewport PNGs**, with
`acceptanceComplete=true`. Earlier rounds are retained separately and are not
combined with the final screenshots or counts.

The independent API suite passed **20 tests** with actual loopback Chat JSON,
pinned Pi SSE and native Pi 503 requests; see [API round 2](api-round-2/README.md).
The root separately reran these tests with its own final API tests. The root's
broader backend test results are outside this worker's verification count.

## Final Evidence

| Evidence | Result |
| --- | --- |
| Final production browser | 18 checks, 48 geometry, 54 PNGs; no unresolved scope gap |
| Real fixture ledger | 10 provider requests, 10 Runs, 10 Agents, 10 Calls, 5 report Artifacts |
| Main question chain | One question Call without a report; one separately authorized answer Run/Call/report |
| Human review | The answer report started pending and was accepted through the actual UI |
| Scope setup | Four additional reports were accepted through explicit fixture API setup for nested-scope checks |
| Frozen sources | Original selected file hashes unchanged; no excluded file or seeded unselected Task-message body reached any request |
| Source history | Original Run/Agent/Call/Artifact/Event ledger hashes identical before and after the answer |
| Unknown execution | One actual UI POST, response aborted, uninterrupted original marker, GET-only reconciliation, real new-tab Call |
| Network | Zero external HTTP and zero unexpected browser errors in the final pass |
| Cleanup | Both owned fixture process groups exited; 4195/5195 closed for IPv4 and IPv6 |
| Occupied port | Expected refusal preserved an existing owned listener and made no false cleanup claim |
| Artifact audit | 160 product sources, 2 verifier sources, 561 built files and all PNG hashes/dimensions verified |

The build index hash is
`8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b`.
The worker used the root's existing production build and made no product,
primary-runtime, primary-data, build, dependency, commit or push changes.

Exact request IDs, candidate/input hashes, original question identities, Run,
Call and report IDs, actual HTTP request counts, source/build hashes, computed
theme values and cleanup receipts are in [verification.json](final/verification.json).
The final audit is [artifact-audit.json](final/artifact-audit.json).
The separate [port guard](preflight-guard/README.md) is negative preflight
evidence and is not a failed business flow.

The appearance matrix covers initial/answer dialogs and question/answer Runs,
each across Neutral/Zira/Gothic, both modes, English 1440x1000 and Chinese
390x844, with reduced motion. Styles produce distinct computed fonts/colors/
radii. Neutral and Zira change colors across modes; pinned Gothic defines a
fixed scalar palette in both modes, matching the existing C02 behavior, while
the actual mode and computed color-scheme are independently checked.
Question/answer content is scrolled into view; screenshots are viewport PNGs.
Representative final desktop/mobile, light/dark, answer and unknown screenshots
were also opened for visual inspection.

## Retained Rounds

| Directory | Executed result and reason it is not final evidence |
| --- | --- |
| api-round-1 | WIP source: 2 passed/9 failed; most target assertions were never reached |
| api-round-2 | 20 passed; includes corrected SSE fixture and actual native diagnostics |
| browser-round-1 | Empty-selector placeholder expectation differed from Astryx's actual `Select...` rendering |
| browser-round-2 | Owner auth session was lost at app restart; explicit fixture reauthentication was added |
| browser-round-3 | Markdown collapsed whitespace; display assertion was corrected |
| browser-round-4 | Keep-editing locator matched both the close icon and visible button |
| browser-round-5 | Unhandled held-route race crashed Node; exact owned process group required guarded manual cleanup, recorded there |
| browser-round-6 | Conflict URL was entered from an already locked unknown dialog; guard retained the original form |
| browser-round-7 | Actual `ERR_NETWORK_CHANGED` and dynamic-module failure; 23 geometry samples, not accepted |
| browser-round-8 | All 48 geometry samples; verifier incorrectly required six palettes despite Gothic's fixed palette |
| browser-round-9 | Actual `ERR_NETWORK_CHANGED` during reload; 28 geometry samples, not accepted |
| browser-round-10 | Full geometry/drift prefix passed; verifier read the unknown job before execute POST returned |
| browser-round-11 | Earlier complete pass; superseded by the final uninterrupted unknown-response-loss proof |
| final | Sole final whole pass with all 18 checks, 48 geometry samples and 54 PNGs |

Network failures remain real failures, separate from deliberate 404/409 and
aborted-response console diagnostics. No critical failure was ignored to mark
the final pass complete. The runner performs no model/mutation retries.

Model text is deterministic owned fixture text. Paid-provider quality, physical
phone/Safari behavior, remote access, local primary activation and user visual
approval are not certified.
