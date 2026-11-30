# Incomplete C03 Browser Round 5

Executed 2026-11-30 with the root production index hash
`8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b`.
This round is incomplete and must not be combined with later screenshots.

Command:

```sh
MYBOT_BROWSER_FIXTURE=1 WORKER_QUESTIONS_FINAL_BUILD_READY=1 WORKER_QUESTIONS_BUILD_HASH=8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b WORKER_QUESTIONS_EVIDENCE_DIR=frontend/evidence/worker-questions-2026-11-30/browser-round-5 node frontend/scripts/verify-worker-questions.mjs
```

The runner printed five passing checks through actual UI human acceptance of the
answer report. Its held-preview route then raised an unhandled Playwright
`Route is already handled!` error. Node exited before the outer finally could
write verification.json or stop its fixture; no automatic cleanup is claimed.
The runner was corrected to enter the busy-navigation scenario through actual
managed Workbench/Task links and await completion of the held route before
unrouting it. Subsequent rounds retain the busy Back check and require a real
preview response before passing.

Manual cleanup was required. Read-only process inspection identified the
remaining fixture as PID/PGID 1140732 with exact arguments
`tests/worker_questions_browser_server.py /tmp/mybot-worker-questions.7DefiA 4195 restart`.
The fixture ownership marker was checked before SIGTERM was sent to that exact
owned process group. The cleanup command verified actual process exit and closed
4195/5195 ports; its generated receipt is manual-cleanup.json.

No primary process was stopped, and no product/build change was made for this
runner failure. The four PNGs are retained diagnostic screenshots, not final
appearance coverage.
