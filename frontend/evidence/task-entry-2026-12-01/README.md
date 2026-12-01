# Visible Task Entry Verification

The user reported no visible change. The old default task list and production
Run records had intentionally stayed unchanged; schema4 capability activation
alone did not make the new workflow discoverable.

This bounded UI correction adds named workspace links to desktop and mobile
rows, makes the workspace the inspector's primary action, and promotes the
existing two-worker clarification command in the Task. It does not redesign
the workbench or execute any model. Legacy capability fallback and all existing
authorization, preparation and unknown-result gates remain.

`verification.json` records one complete production-build round: 12 paths
cover Neutral/Zira/Gothic, light/dark, English1440/Chinese390, with 24 viewport
PNGs. Actual list selection, inspector navigation, exact Task route, original
dialog opening, unchecked consent, Escape/focus and geometry were exercised.
Provider requests, post-setup business writes, external HTTP and browser errors
were zero. Selected file hashes and UI/build hashes stayed unchanged, and owned
backend/proxy processes plus ports4195/5195 were confirmed closed.

The failed mobile-entry round is retained separately in
`../task-entry-2026-12-01-failed-mobile-entry/`; none of its screenshots are mixed
with this pass.

Frontend full suite3111/108 files and the production build passed. Current
build index SHA256 is
`31e0b5a31966ff7d03d305b72db4bd0de1153fc61da64684e5e45b04a51ca9f7`.
Primary desktop/mobile8 GET-only checks and original-row comparisons were
repeated privately without screenshots, model calls, restart or migration.
The broader ADR-0043 browser evidence belongs to its prior build, not a replay
of the entire model workflow against this navigation-only correction.

This is technical navigation evidence with owned fixture data, not user
acceptance of the whole product, real model quality or physical-phone testing.
