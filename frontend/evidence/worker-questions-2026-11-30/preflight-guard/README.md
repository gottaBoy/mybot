# C03 Port Preflight Guard

Executed 2026-11-30T17:09:48.809Z. Result: passed.

Command: `MYBOT_BROWSER_FIXTURE=1 WORKER_QUESTIONS_FINAL_BUILD_READY=1 WORKER_QUESTIONS_BUILD_HASH=8cadd9399f60986b8479bf50d724bf2f5baa6768b42898961e940185c0851d6b node frontend/scripts/verify-worker-questions-preflight.mjs`.

The test owned an otherwise empty 5195 listener, invoked the exact production browser runner, verified refusal before any fixture startup, confirmed the original listener stayed alive, and verified the refused runner did not claim cleanup. It then closed only its own listener and checked 4195/5195 were closed. The inner expected-refusal directory is deliberate negative evidence, separate from the final browser acceptance.
