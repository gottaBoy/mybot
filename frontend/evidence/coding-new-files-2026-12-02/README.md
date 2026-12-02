# Explicit Isolated New Files

Final evidence: [round06](round-06/README.md).

The final production-build fixture uses the actual owner dialog, HTTP APIs,
SQLite, coding harness and confined tests. The model responses are deterministic
local text; no paid provider or physical mobile device was tested.

Round01 has an interrupted verifier cleanup. Round02 retained the initial
unauthenticated UI after fixture API sign-in until a full reload. Round03's
verifier assumed an explicit role attribute instead of the native dialog
element. Round04 found an Orca result-decoding difference for primitive strings.
Those are verifier/setup failures, not completed product acceptance. Round05
passed the initial five-check flow but is narrower than round06's real UI
checkpoint continuation and applied-theme verification.

No round is merged with another to claim success. All final source/build/
verifier identities are recorded in round06/verification.json.
