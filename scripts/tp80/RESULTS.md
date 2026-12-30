# TP-80 decision

Pilot agent-host execution for suite summaries with failed-run links. It reduced average input context and elapsed time relative to direct reads while keeping generated code on the client. Where a client cannot run JavaScript, retain direct reads. For deployments sensitive to round trips, evaluate server execution separately. It reduced backend calls and requires maintaining a sandbox for submitted code.

## Corrected comparison

The earlier agent adapter rejected arguments before dispatch and program sessions could answer using direct reads. All earlier measurements have been replaced. The new gateway removes direct Execute from agent sessions and restricts server Execute to testportal-code. Success requires an exact answer and verified execution. Each program session completed at least one program with successful reads and zero direct calls to read actions. See [per-session evidence](evidence.json) in the same order as the two five-column files. Reads count only guest calls in completed programs. MCP totals also include discovery and retries.

Mode | Verified correct | Mean input tokens | Mean output tokens | Mean MCP calls | Mean ms
---|---:|---:|---:|---:|---:
direct | 4/4 | 582694.50 | 1765.75 | 20.00 | 65401.50
agent | 4/4 | 127405.00 | 649.50 | 21.00 | 23099.50
server | 4/4 | 167905.50 | 996.75 | 7.50 | 30185.25

Fixture expectations cover both prompts. The summary contained 12 cases, 7 passes, 3 failures with run links and 2 missing histories. The recovery filter returned the seven previously failing cases that passed on day two. We checked route strings against the client route pattern and compared parsed answers in memory. See [summary](summary.json) and [recovered](recovered.json) for the individual measurements.

Codex CLI 0.164.0 used the account default model with user configuration ignored, low reasoning effort and a new ephemeral session per attempt. The model identifier was not pinned or captured. Each query ran twice per mode in rotated order with the same synthetic caller and database. Two observations per cell cannot establish a stable latency ranking. Aggregate input usage includes cached tokens. Tool counts measure backend Find and Execute calls. Internal handler invocations and the agent's local program calls stay outside those totals. Server execution still queries the database for each dependent read.

Latest means the greatest scenario resultAt across matching run snapshots, breaking ties by greater run ID. History pages sort by run updatedAt then ID descending, so the first row alone cannot decide the outcome. The fixed fixture has at most two runs per scenario. The extra run-detail action supplies individual results absent from history counts. Links use the existing /manual-test-runs/:runId route.

## Execution boundaries

Direct clients need only ordinary MCP. The agent host runs generated source in a separate QuickJS/WASM child and forwards reads through authenticated MCP. Server mode uses the same worker behind testportal-code. The caller's session catalog and credential stay in the host. Project IDs select data across shared projects. Both paths use the same validated actions. The worker starts with an empty environment and has no guest filesystem, network or module loader. Its only data bridge accepts suite pages, scenario histories and run details. A fresh process per invocation limits state carryover. This is a local proof of concept without production OS sandbox hardening.

Limits are 10 seconds including waits, 32 MiB guest heap, 512 KiB guest stack, 100 sequential reads, 4 MiB combined bridge payload and 64 KiB each for source, params and output. The parent kills the worker on completion or exhaustion. Already dispatched reads can finish and their late responses are discarded. Writes and recursive calls are rejected. Future writes would require explicit approval tied to authenticated caller, project, operation and exact arguments followed by a fresh permission check before dispatch.
