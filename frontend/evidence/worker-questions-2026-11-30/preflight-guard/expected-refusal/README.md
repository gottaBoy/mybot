# Expected Occupied-Port Refusal

Executed 2026-11-30T17:09:48.923Z by the parent preflight-guard script.

The child received this exact command environment:

```sh
MYBOT_BROWSER_FIXTURE=1 WORKER_QUESTIONS_FINAL_BUILD_READY=1 WORKER_QUESTIONS_BUILD_HASH=8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b WORKER_QUESTIONS_EVIDENCE_DIR=/home/my/workspace/ainfra/mywork/mybot/frontend/evidence/worker-questions-2026-11-30/preflight-guard/expected-refusal node frontend/scripts/verify-worker-questions.mjs
```

It exited 1 at the occupied-5195 preflight assertion. No fixture, browser, model
request, temporary root, source/build hash capture or business API was started.
Its verification.json correctly retains `acceptanceComplete=false`,
`frontendClosed=false` and `stopped=false`; the pre-existing listener stayed alive.

The parent then closed only that owned listener and verified 4195/5195 closed.
See the parent's verification.json for the passing guard result and final
cleanup. This expected negative test is separate from final business acceptance.
