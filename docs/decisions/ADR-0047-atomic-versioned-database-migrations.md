# ADR-0047: Atomic Versioned Database Migrations

- Date: 2026-12-03, America/New_York
- Status: Implemented, verified and locally activated
- Baseline: `7ed6434`
- Scope: C06 database migration and offline recovery preparation

## Problem And Authority

Store currently begins a transaction and then uses sqlite3.executescript for
schema creation. That API can commit the pending transaction before executing
the script. A later failure therefore does not roll back every schema change.
The current additive bootstrap also has no durable version or migration identity.

This slice replaces that bootstrap with an atomic, numbered baseline migration,
read-only status and an explicitly requested private-copy rehearsal. It changes
no model execution, replay, Task gate, candidate, receipt or outcome contract.
It adds no original-project file operations, dependencies or process permissions.
No database restore, downgrade, request replay or unknown-lock clearing is automatic.

## Migration Contract

Version 1 adopts the existing schema and additive columns without rewriting
existing domain rows. The current SCHEMA and additive definitions become the
frozen v1 input; future changes require a new numbered migration.

PRAGMA user_version and an ordered schema_migrations ledger must agree on an
exact supported prefix, name and checksum. Empty databases and recognizable
unversioned legacy workbench databases can enter v1. A future version, missing/
malformed ledger, checksum mismatch or incomplete recorded schema fails closed.
Do not silently rebuild a damaged versioned schema or treat another application's
database as a workbench.

Acquire BEGIN IMMEDIATE before reading/adopting the version. Execute individual
SQLite-complete statements, additive changes, ledger and user_version within that
same transaction. Seed the existing default Workflow within the transaction.
No executescript or intermediate commit is allowed. Roll back on every exception;
an interrupted process must leave either the old database or complete v1.
Enable WAL after successful initialization rather than before rejecting a version.

Schema admission verifies required tables/columns/indexes/triggers. It is a
compatibility check, not a claim to detect every arbitrary external schema edit.
Legacy column order/default/CHECK differences produced by previous additive
initialization remain compatible. Existing serialized bodies and absent optional
fields are not normalized.

## Offline Operations

`python -m workbench.database status --database <file>` opens an existing database
read-only and reports only version/ledger/schema/integrity metadata. It must not
instantiate Store or Engine, create a database or call a Provider.

`rehearse --database <file> --output <new-directory>` takes a consistent SQLite
backup, keeps that baseline and migrates a second private copy. The source is
read-only, the output must be newly created, directories are700/files600, and
the rehearsal compares every original table's original columns and rows.
Report integrity, foreign-key checks and preservation separately. A failure
leaves diagnostic copies and never substitutes them for the source.
Backups contain private workspace data and are excluded from Git.

Rehearsal does not certify execution recovery, upstream cancellation or unknown
cost settlement. Existing Store.recover remains a separate execution operation.

## Verification And Delivery

Verify empty/current/earliest supported legacy databases, exact preservation,
idempotent reopen, concurrent admission, invalid/future/corrupt version rejection,
private permissions and command errors. Inject real process exits during DDL,
additive changes, ledger/version writes, Workflow seed and commit boundaries;
reopen and prove old-or-complete state without duplicate seeds or domain writes.
Run existing recovery and cross-domain regression tests.

Local activation is separate: idle checks, consistent private backup, rehearsal,
original-column/row comparison, graceful stop/lock release and unchanged
command/cwd/environment. Do not call a Provider or clear a historical unknown
operation to demonstrate the feature. This slice does not close the whole C06
package or change the19-package accounting.

## Delivered Evidence

The final backend suite passes2264 tests in517.36s with one existing Starlette
warning. It includes57 database cases,22 DELETE/WAL subprocess interruption
cases and four-process concurrent initialization. Thirteen implementation/test
file digests recorded during the final run match after completion; those files
were not edited after that run started. The first full run's19 browser
seed guard failures are retained separately; both fixtures now validate exact
v1 identity while still rejecting every nonempty business table.

Primary4180 changed from idle PID3785175 to3433244 after a new private backup,
copy rehearsal and original-row checks. A separate run of the new offline
rehearsal preserves48 original tables. Version1, quick_check, zero FK violations,
six original Run projections and the original acceptance blockers are verified.
All original domain records remain unchanged; only the migration ledger is added.
Frontend5173 remains available; no new frontend/build/browser pass is claimed.

See the [delivery record](../CORE_DATABASE_RECOVERY_PLAN_2026-12-03.md) and
[operator procedure](../DATABASE_RECOVERY.md). Broader execution interruption/
replay recovery, paid-model quality and hardware power-loss testing remain outside
this delivery.
