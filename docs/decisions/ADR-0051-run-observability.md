# ADR-0051: Source-Bound Run Usage And Call Drilldown

- Date: 2026-12-04, America/New_York
- Status: Implemented, verified and available in the existing local frontend
- Baseline: `f0c45b7`
- Scope: C07 first visible aggregation slice, not closure of C07

Reuse the already read RunDetail snapshot. Add Agent, frozen requested Model and
recorded Harness grouping to its Calls view, with exact Call drilldown. This
frontend-only slice does not add another read consumer, API, database migration,
execution permission or model request. A bounded server aggregation API and
cross-Run aggregation remain later C07/C08 work.

Validate Task/Run/Project identity, unique Agent/Call identities and membership.
Present malformed facts as unavailable, never zero or an empty successful result.
Absent legacy Call run/model IDs remain absent; do not hydrate them from current
model configuration. Group models by recorded model ID plus requested model name;
missing model IDs occupy a distinct group. Reused Agents retain zero local Calls;
never import source Run usage.

Sum only nonnegative safe integer metrics, reject overflow, preserve real zeros
and missing values separately and show reporting coverage. Public input tokens
already include Pi cache. Cache read/write diagnostics are optional subsets of
input, not additional tokens; require the recorded subset marker and validate
any available decomposition before displaying them. No raw diagnostics, secrets,
endpoints, prompts, source bodies or speculative prices enter the new projection.
Missing pricing means unknown cost. Recorded Call duration sum is not Run wall
time, queue time, tool time or human waiting; no phase breakdown is inferred.

Grouping/filtering is local presentation state. Keep its exact Run identity,
show a disappeared selection as unavailable and reject stale group/Call clicks
against the latest admitted facts. Reads, filters and Call inspection do not
POST, retry a model, change outcomes or release unknown locks. Existing Call
details, execution and review contracts remain authoritative.

Use existing Astryx-owned wrappers, one product tree and semantic tokens. Verify
metric/identity/cache/overflow edge cases, filter membership, stale actions and
component states, full frontend tests/types/build and production browser behavior
with keyboard, narrow screens, three styles, both modes and reduced motion.
Preserve fixture evidence separately from primary records and genuine Providers.

## Delivered Evidence

Final frontend117 files/3370 tests, typecheck and production build pass, including
64 new projection/view cases. Production round07 passes five flows and twelve
actual theme/mode/locale/size checks with twelve PNGs. Keyboard filtering, exact
Call details/focus restoration, corrupt/empty/removed/401 responses, reduced
motion and mobile Tab access to the offscreen group action are verified.
Read-interaction checks issue zero POSTs; the independent deterministic Provider
counter stays at the three setup Calls. Source/build/verifier hashes match
before/after; the owned4199 process exits.

The original4180/5173 processes remain. Primary GET-only checks admit all six old
Runs/17 Calls and display the new projection at1440/390 without writes. Consistent
original-row comparison, six old Run projections and recovery diagnostics remain
unchanged; no primary model, test, Run, decision or schema migration was created.
No new backend full-suite result, genuine Provider quality, billing reconciliation
or physical-device certification is claimed.

See [delivery](../CORE_RUN_OBSERVABILITY_2026-12-04.md) and
[final evidence](../../frontend/evidence/run-observability-2026-12-04/README.md).
