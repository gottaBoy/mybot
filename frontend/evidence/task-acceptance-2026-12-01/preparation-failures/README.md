# Superseded API Harness Preparation

These runs did not execute a browser or establish product acceptance.

- First run: 4 passed, 10 failed. The new deterministic provider did not return
  the legacy planner JSON, so most source Runs failed before any final report.
  The new coding assertion also selected the oldest test artifact.
- Second run: 11 passed, 3 failed. Remaining test mistakes were an invalid
  synthetic plan fixture, oldest-first test selection, and using an unsupported
  Store list helper for events.
- Third run: 13 passed, 1 failed. The report-review helper retained the pre-write
  artifact decision in its local dictionary.
- Corrected and expanded review: 39 passed; expanded final prepared suite:
  51 passed. These results do not claim production browser verification.

The initial direct `.venv/bin/pytest` command also exposed its moved-workspace
shebang; the valid no-install command is `.venv/bin/python -m pytest`.
