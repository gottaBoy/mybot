# Mybot Pi Text Runtime

This private dependency boundary uses `@earendil-works/pi-coding-agent` `1.5.0`.
Install only this locked runtime, without package lifecycle scripts:

```sh
npm ci --ignore-scripts --no-audit --no-fund
```

Node.js `>=22.19.0` is required. Installation is separate from starting or testing
a configured model. `node_modules/` is ignored by Git; the lockfile records all
resolved dependency versions and integrity values. Nothing is installed globally
and this runtime does not share the frontend dependency tree.

`bridge.mjs` is an original, one-request SDK adapter. It exposes no interactive
CLI, RPC command forwarding, bash, file tools, extension API or session restore.
The Python caller supplies the configured endpoint, model, optional API key,
confirmed messages and token limit over stdin in a clean isolated process.
The bridge uses memory-only auth/settings/session, an empty resource loader and
an empty tool list. Model requests disable retries, compaction and cache warming.
It rejects redirects and rejects any second model request or tool-call result.

The pinned SDK remains trusted dependency code. Tool suppression and isolated
configuration are not an operating-system capability sandbox. Actual source
writes and tests stay in mybot's separate trusted coding runner.
Internal model context metadata is a bridge bound, not verification of a remote
model's context capacity. The configured endpoint still needs an explicit test.

Package identity and licensing:

- Registry package: `@earendil-works/pi-coding-agent@1.5.0`.
- npm integrity: `sha512-xNDZ5kqowO6Z03FS2gwAkPEGk1ssxVcYKQ6qZId84mFEvwACvvyc2l0vAMOS+c5zvxLRMLBE9r4y44IGYkMJaQ==`.
- npm SHA-1: `5b3ae91e479299ad5c46be8c843f61d92ceb6044`.
- Upstream repository: `https://github.com/earendil-works/pi`.
- Source analysis snapshot: `085c84e98e7f4c950f2be606466fff4f75d8fe7c`.
- The registry did not supply `gitHead`; the source snapshot is not claimed to
  prove the published tarball's build commit.
- Published package metadata declares MIT. The installed Pi-family packages
  likewise declare MIT. This repository does not copy their source.
- The resolved dependency lock includes MIT, Apache-2.0, BSD-3-Clause, ISC,
  BlueOak-1.0.0, 0BSD and Unlicense declarations. Keep dependency notices when
  redistributing an installed runtime; the Pi package license does not replace
  third-party package licenses. Native assets and optional libraries remain
  dependencies, not copied product assets.

See `docs/PI_INTEGRATION_CURRENT.md` for the verified behavior and limits.

## Native Tool Steps

`workbench.pi_tool_provider.PiToolStepProvider.step(model, messages, max_tokens)`
is an independent async interface. `pi_tools_available()` checks pinned local
package presence and Node compatibility, without testing provider reachability.
The existing text adapter above retains its separate contract.

Initial messages use Pi's native system/user shape, including `timestamp: 0`.
The result contains `message`, `text`, `tool_calls` (`id`, `name`, `arguments`),
`input_tokens`, `output_tokens`, `truncated`, `model` and safe `diagnostics`.
`message` is a validated native assistant message with reasoning and opaque
provider metadata removed. The host appends it and every matching native
`PiToolExecution.tool_result_message()` before requesting another step. Unmatched,
duplicate, incomplete or foreign-model transcripts fail closed.

`bridge-tools.mjs` calls the installed `ModelRuntime.streamSimple` exactly once
with the two declarations supplied by `pi_harness.tool_declarations()`. It
creates no agent session, discovers no tools/resources and executes no tools.
Unknown tool names and schema-invalid object arguments return to the host for
explicit harness rejection; malformed JSON, excessive arguments/IDs and duplicate
IDs fail closed. There is no automatic loop, replay, retry, redirect, compaction
or shared session. Every step starts with fresh private cwd/Home and clean env.

Stdin, stdout and upstream SSE are each capped at 1 MiB. Visible text is capped
at 32768 UTF-8 bytes, arguments at 16 KiB, tool IDs at 160 characters, tool names
at 80 characters, and one response at 16 tool calls. Native usage preserves Pi's
required numeric shape, including SDK-synthesized zeros; only nullable public
wire counters and diagnostics are usage evidence. Public input includes cache,
and native/cache diagnostics are subsets that must never be added again.

Failures raise `ProviderError` with bounded codes and diagnostics, including
`outcome_unknown` once a POST may have been issued. Timeout and cancellation
terminate and reap the process group; cancellation preserves `CancelledError`
with safe `.detail`. The caller must persist unknown outcomes and never replay.
This process/configuration boundary is not an operating-system sandbox.

Verification against the already installed SDK and an owned localhost SSE mock:

```sh
.venv/bin/python -m pytest tests/test_pi_tool_provider.py tests/test_pi_provider.py -q
```
