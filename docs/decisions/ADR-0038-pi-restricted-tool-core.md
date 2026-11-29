# ADR-0038: Pi Restricted Tool Core

- Date: 2026-11-29
- Status: Accepted for isolated core; production Run/API activation deferred
- Scope: frozen-snapshot, read-only Pi tool contract

## Decision

Keep the existing `pi_sdk` text adapter unchanged. Add an independent
`pi-tool-v1` host-stepped core with exactly two tools:

- `read_selected_file({path})`
- `search_selected_text({query,max_matches})`

The host freezes explicitly selected UTF-8 regular files once, using no-follow
file descriptors, and the harness never reopens the workspace. The candidate
binds model identity, prompt, snapshot contents/hashes and finite budgets.
Paths cannot escape the selected snapshot. Source files are limited to ten
files, 32 KiB per file and 64 KiB total. Tool arguments, result bytes and call
count are bounded. Search is literal text only.

Shell, writes, edits, tests, package installation, network, MCP, skills,
extension discovery and arbitrary tool registration are outside this toolset.
Unknown or unapproved tool names fail closed. Safe audit records contain only
tool name, call ID, candidate/snapshot hashes, argument hash, status, output
bytes and a bounded error code; they never contain prompts, source text or raw
arguments.

## Activation boundary

This ADR delivers a pure, tested core module only. It is not advertised as a
Bootstrap capability, does not alter the existing Pi provider, does not create
Runs or Calls, and has no browser or API entry point yet. Production activation
requires a separate durable contract for preview, prepare, execute, discard,
original-request GET reconciliation, Run/Call/Event persistence, cancellation
and unknown outcomes. The browser must never call a tool directly.

## Verification

The isolated test suite covers candidate and snapshot hashes, metadata-only
description, frozen reads, literal bounded search, path traversal, unknown
tools, duplicate IDs, tool budgets, result limits, JSON argument handling,
symlink rejection, invalid UTF-8 and source size limits. The existing plan
suggestion, project reference and workflow regressions remain green after
filtering `plan_suggestion` Runs from execution statistics and removing source
content from public suggestion DTOs and artifacts.
