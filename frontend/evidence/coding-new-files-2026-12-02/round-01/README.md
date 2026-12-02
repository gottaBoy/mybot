# Interrupted Fixture Preparation

The first Orca verification runner exited with an unsettled top-level await
during its own process cleanup. A process terminated by signal retains a null
exitCode, so the old cleanup incorrectly waited for a second exit event.
No completed browser acceptance or product failure is claimed from this round.
Later rounds retain separate receipts and screenshots.
