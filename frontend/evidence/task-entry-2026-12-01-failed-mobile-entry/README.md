# Superseded Task Entry Round

The desktop entry path completed, but the mobile list had no visible workspace
link. The retained mobile failure screenshot established the missing product
entry; the mobile row was then fixed without removing its inspector command.

The runner also mishandled a signal-terminated child: `exitCode` stayed null
while `signalCode` was set, and an unnecessary second group kill raised ESRCH,
preventing the JSON report from being written. The current runner checks both
fields and explicitly verifies port closure. Orca subsequently confirmed both
4195 and 5195 closed, with the primary services unchanged.

This interrupted round is not acceptance or model-call-count evidence. Its
screenshots are not mixed with the new complete pass.
