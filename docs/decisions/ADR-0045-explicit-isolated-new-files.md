# ADR-0045: Explicit New Files In Isolated Coding

- Date: 2026-12-02, America/Los_Angeles
- Status: Implemented, fixture-verified and locally activated
- Baseline: `44db251`
- Scope: C05 file-creation slice within the existing isolated coding authority

## User Outcome

An implementation can create an explicitly named module in the private code
copy, run the existing immutable tests and continue that work from a trusted
checkpoint. Original project files remain unchanged. This slice does not install
dependencies, delete/rename files, create Git worktrees, execute custom commands,
apply patches or make paid model requests automatically.

## Frozen Scope

Explicit capability `coding_new_files:true` admits optional nonempty
`config.new_files`, at most five distinct project-relative paths. Each must
also appear in `writable`, must be absent from Task-selected files, and must
be absent from the original project when preview/prepare reads its inputs.
The combined selected-file and declared-new-file count remains at most ten.
Existing 32KiB/file and 64KiB-total limits still apply. Tests remain selected,
existing, immutable files. New test paths, hidden/sensitive/generated paths,
symlinks, special files, traversal and file/directory-prefix collisions fail.

Absence is checked through no-follow directory descriptors without crawling.
Missing ancestors are allowed after all lexical path checks. Existing paths of
any type, including dangling symlinks, block admission. The check is a captured
observation, not a filesystem lease. After preparation, execution uses the
frozen copy and never writes or revalidates original-project absence.

New candidates alone include `snapshot.absent_files`, exactly the ordered
`config.new_files`. Existing candidates/configs retain absent optional fields,
original hashes and schema1 checkpoints without normalization or backfill.
Initial starting files contain only selected existing records; declaration
does not fabricate an empty file. The actual baseline must execute at least
one selected test. Collection/runner failure never becomes a passing baseline
or permission to skip verification.

The model receives the explicit new-file list alongside existing file contents.
Only the trusted writer creates files inside its fresh private directory.
Unlisted paths and deletion-shaped/null contents fail; empty UTF-8 content is
a valid newly created file. Multiple rounds preserve newly created files.
No-change detection distinguishes absent from present-empty.

## Diff And Checkpoint

Existing-file Diff output stays unchanged. New-file patches use `/dev/null`
and a Git new-file header, including an explicit empty-file patch when needed.
Cumulative and incremental Diff distinguish the original base and inherited
code. A patch is review/export data, never an instruction executed by mybot.

Only new-file coding Runs emit checkpoint schema2: the schema1 fields plus
`absent_files`, exactly their frozen declared-new-file list. File records
retain original selected order, followed by created new paths in declared order.
New paths may remain uncreated. The checkpoint must contain the full original
selected set; every extra path and every change is within the source writable
scope, and the source candidate, absence list, origin hash and Artifact digest
must all agree.

Ordinary continuation from schema2 requires the same ordered new-file declaration,
the exact original selected records and freshly observed original-path absence.
Inherited changed/new files must be writable again. Every new Run executes a
fresh baseline; passing inherited tests are not reused. A new genuine change
is required. A source schema1 checkpoint cannot acquire new-file authority
through this slice.

ADR-0034 reconciliation keeps its fixed identical-path contract. New-file
configurations/schema2 sources are explicitly rejected by that comparison
and resolution path. They cannot silently fall back to schema1 or an empty
baseline. A future source-set reconciliation needs its own contract.

## UI And Receipts

Use the same owner coding dialog and project-owned Astryx controls. Show the
explicit new-file paths in the editable form and frozen preview/Run context.
Changing paths invalidates preview and consent. The new capability must be
explicit; losing it blocks preview/prepare/execute but retains exact-ID reads
and explicit discard of a known preparation. Prepared inputs remain frozen;
unknown outcomes keep the same request and GET reconciliation without a
second POST. Devices gain no new access.

## Verification

Verify real failed baseline -> module creation -> test success, multi-round
repair, empty files, cumulative/incremental patch applicability, schema2
continuation with fresh tests, rejected source drift/scope/corruption and
legacy schema1 identity. Verify no-follow absence, sensitive paths and limits,
preview/prepare races and frozen execution after subsequent host changes.
Exercise the real dialog, reload/original-ID recovery, capability loss, dirty
navigation and desktop/mobile themes in an owned disposable fixture.
Keep local activation, fixtures and real model/environment certification distinct.

## Delivered Evidence

The final frontend suite passes 113 files / 3253 tests and the production
build passes with the existing large-chunk warning. Backend batches are kept
separate: 226 coding-profile/Task-acceptance checks; 166 creation/legacy
coding/continuation/reconciliation/Node-runner checks; three additional
filename/patch-applicability cases. No new backend-wide all-green claim.

The final Orca production-browser round covers six workflow checks, twelve
applied-theme/desktop/mobile samples and twelve PNGs. Real isolated tests
fail before module creation, fail with a multiplication implementation and
pass after repair. The real checkpoint picker starts another Run, executes
its inherited baseline and yields a genuine incremental Diff. Three local
fixture responses across two Runs; original tests and new-path absence
remain unchanged. Original-ID lost-prepare recovery retains fresh consent.
Source, build and verifier hashes match before/after, and port4198 is closed.
Earlier incomplete/failed/narrower rounds remain separate.

Primary4180 was idled, consistently backed up, Store-copy rehearsed and
compared by original columns/rows before a graceful restart from2069102 to
3785175 with the same command/cwd/environment. Primary5173 stays in place.
The original business data is unchanged; no primary model/test/Run was started.
See [delivery plan](../CORE_NEW_FILES_PLAN_2026-12-02.md) and
[final browser evidence](../../frontend/evidence/coding-new-files-2026-12-02/round-06/README.md).
