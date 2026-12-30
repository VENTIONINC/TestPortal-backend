# TP-80 decision

**Feasible. Pilot a server-side Test Portal SDK with reads and writes, including bulk scenario updates.** Preserve Find and Execute as the only public MCP tools. A client discovers the SDK contract and submits JavaScript as text. QuickJS runs on the backend. No client runtime, third tool or separate client extension is needed.

## Feasibility check on the Test Portal backend

The local proof used the existing MCP registration, the SDK client and server linked by in-memory transport, and an isolated PostgreSQL database. The test discovered both actions through Find and fetched the contract through Execute. A single additional Execute ran JavaScript that read three pages of suite members and wrote 12 distinct scenario titles through `testportal.scenarios.updateMany`. The test checked each row's title, revision and editor in the database. It exercised the registered catalog without a replacement update handler.

- All 12 edits committed. Repeating the original revisions applied zero more writes. A mixed batch returned two failures (stale revision and wrong project) and one success. A separate single-scenario update also persisted.
- Duplicate targets, malformed edits, an injected actor and an oversized batch failed validation before any dispatch. There was no universal action dispatcher in the guest. The SDK contract is derived from the session catalog. [Reproduction](sdk-check.mjs).
- In the scaling fixture a program read four pages of 25, computed different fields for 100 scenarios and invoked the SDK batch once. One external Execute sufficed. All 100 changes and the untouched control were checked in PostgreSQL. That harness wraps the existing handler to restrict the fixture's edits. [Measurements](writes.json).
- One call saves round trips while retaining a separate transaction for each record. Use a typed action when the caller already knows the complete patch list. Code Mode is useful when selection, joins and transformation depend on intermediate data.

The read measurements and six model-driven edit sessions below are historical TP-80 baselines from before the named SDK. They measure execution location and tool choice. The SDK checks above used deterministic JavaScript. No timing or token improvement from SDK naming has been established.

## Latest outcomes and recovery queries

Direct sessions could execute only the three fixture reads. Server sessions could execute only testportal-code. All four server sessions completed programs with successful reads and zero direct fallback. See [execution evidence](evidence.json).

Mode | Verified correct | Mean input tokens | Mean output tokens | Mean MCP calls | Mean ms
---|---:|---:|---:|---:|---:
direct | 4/4 | 582694.50 | 1765.75 | 20.00 | 65401.50
server | 4/4 | 167905.50 | 996.75 | 7.50 | 30185.25

Fixture expectations cover both prompts. The summary contained 12 cases, 7 passes, 3 failures with run links and 2 missing histories. The recovery filter returned the seven previously failing cases that passed on day two. We checked route strings against the client route pattern and compared parsed answers in memory. See [summary](summary.json) and [recovered](recovered.json) for the individual measurements.

Codex CLI 0.164.0 used the account default model with user configuration ignored, low reasoning effort and a new ephemeral session per attempt. The model identifier was not pinned or captured. Each query ran twice per mode in rotated order with the same synthetic caller and database. Two observations per cell cannot establish a stable latency ranking. Aggregate input usage includes cached tokens. Tool counts measure backend Find and Execute calls. Internal handler invocations stay outside those totals. Server execution still queries the database for each dependent read.

Latest means the greatest scenario resultAt across matching run snapshots, breaking ties by greater run ID. History pages sort by run updatedAt then ID descending, so the first row alone cannot decide the outcome. The fixed fixture has at most two runs per scenario. The extra run-detail action supplies individual results absent from history counts. Links use the existing /manual-test-runs/:runId route.

## Updating 12 scenarios with a model

Six fresh CLI sessions received the same 12 synthetic UUIDs and the same transformation. Give each scenario a different numbered title and alternate priority between low and high. Each mode had a separate tool schema confined to its assigned path. The observer checked the final count, every target field, exactly one revision increment per target and 89 unchanged controls. All six sessions passed. [Session measurements](write-sessions.json) and [database checks](write-evidence.json).

Path | Verified | Mean input tokens | Mean output tokens | Mean Execute calls | Mean seconds
---|---:|---:|---:|---:|---:
direct | 2/2 | 54,472.0 | 175.5 | 12.0 | 11.03
server | 2/2 | 70,104.5 | 776.5 | 2.0 | 21.80
batch | 2/2 | 48,821.5 | 152.5 | 1.0 | 9.33

The direct path used the existing update action. Server programs issued updates sequentially in QuickJS. The batch prototype accepted distinct edits in one typed request. Both server sessions used two Execute calls. We did not retain program bodies or error transcripts, so the reason for the second call is unknown. A single generated program can perform the same operation in one call in the scripted experiment below.

For this short, explicitly specified task the model spent more time generating and running code than issuing individual edits. Batch had the lowest mean time. Only two samples per path were collected. Sessions used the CLI default model at low effort in fresh contexts with a fixture-only gateway. They started with known IDs and operation schemas. Time includes CLI startup and final response, excludes target discovery and human approval. Counts include attempts reaching the adapter. Token totals include initial context and cached inputs. These sessions and the read benchmark have different tool catalogs and tasks.

## Scaling writes without the model

The scaling measurements were rerun with the named SDK. Medians from three local trials per size, in rotated order, with fresh scenario state per trial. [Raw measurements](writes.json). The same MCP SDK client and server used linked in-memory transports and a local PostgreSQL database. The timer covers Execute through response. Database verification, reset, tool discovery, WAN latency, approval, and model generation are excluded. Bytes are serialized MCP tool results only, excluding request payloads and transport framing.

Path | Scenarios | Execute calls | Median ms | Median response bytes
---|---:|---:|---:|---:
direct | 10 | 10 | 96 | 12352
direct | 100 | 100 | 898 | 123684
server | 10 | 1 | 141 | 450
server | 100 | 1 | 964 | 4140
batch | 10 | 1 | 98 | 160
batch | 100 | 1 | 939 | 1240
compose | 10 | 1 | 148 | 1042
compose | 100 | 1 | 960 | 9683
tag | 10 | 1 | 3 | 196
tag | 100 | 1 | 3 | 197

- **Direct** submits one update per scenario. **Server** calls the same handler once per item from a JavaScript loop, returning IDs. Both perform one scenario transaction per edit.
- **Batch** takes a list of distinct typed patches and returns a status per edit. It uses the existing locked model update with a revision precondition and a fixture-specific validator. It still performs one transaction per item.
- **Compose** discovers targets in pages of 25, derives a title and priority from each scenario key and calls testportal.scenarios.updateMany once through the named SDK. For 100 records this is four page reads and one SDK batch. The benchmark supplies the known initial revision 1. For a live selection, obtain the stored revision before submitting the edits.
- **Tag** uses the existing bulk tag action to assign one shared tag. This separate workload demonstrates a common change that already has a set-based operation. It does less work than individual title edits.

One external call can still mean 100 separate database transactions. Use a typed batch directly for precomputed edits. Use SDK composition when the program needs to select and transform the data first.

## Failure and retry experiments

[Database observations](write-faults.json) after exercising real mutations against isolated fixtures:

- An unauthorized sixth edit stopped the program after five commits. An attempted 101st call exhausted the worker budget after 100 commits. A worker error can hide durable changes. The worker deadline cannot roll back a dispatched write.
- The original MCP patch rejected expectedRevision. The SDK feasibility branch accepts this optional field and passes it through to the existing revision check. A stale patch without it overwrote a newer title. Replaying that patch advanced revision from 3 to 4. Appending the same step twice created two records.
- One intervening change produced one conflict and nine saved edits in the guarded ten-item batch. The other editor's title survived. Replaying the same revisions produced ten conflicts and zero further changes. This prevents a second mutation but cannot recover the previous response.
- Changing one title after fixture approval rejected the entire plan before dispatch. Combining a foreign project scenario with a local scenario in the existing tag action left zero tag assignments. The project parameter scopes selection. Users can access shared projects.

## Follow-up before a production rollout

1. Keep Find and Execute. Use the contract for named server SDK methods. For a bulk change, resolve the exact target IDs, values and revisions first. Preview old and new values and the affected count. Let the server program apply the exact reviewed changes using the SDK.
2. Persist the normalized plan outside the worker. Bind it to caller, project, operation and exact edits. Require one explicit confirmation through a trusted channel. A generated boolean cannot grant approval. Changes to values, target set or principal invalidate the grant. Where the client lacks an approval UI, use an authenticated Test Portal review link.
3. Execute applies the approved plan through a typed handler. Recheck permissions and scope, validate patches with shared service rules, and compare revisions under the existing row lock. Return per-item IDs, status and resulting revision. Support explicit partial success for independent scenarios. For a dependent set use one bounded transaction or reject unsupported atomicity up front.
4. Save an operation ID and payload digest with the commit outcome. A repeat with identical input returns the saved result. Reject changed input under the same ID. Give step appends their own stable operation keys. Persist progress for chunked jobs so clients can resume after disconnects and retry only unresolved items. A conflict requires a fresh preview.
5. Keep credentials, approval and dispatch in the host. Limit guest capabilities to the concrete reviewed operations and return compact results. The lab tests an in-memory approval map, validation and revision checks. Durable approval, idempotency receipts, cancellation during a DB write and production isolation remain unimplemented.

## Execution boundaries

Clients discover actions with Find and use Execute for both direct operations and server programs. The server runs submitted code in a dedicated QuickJS/WASM process behind testportal-code. The caller's session catalog and credential stay in the host. Project IDs select data across shared projects. Both paths use the same validated actions. The worker starts with an empty environment and has no guest filesystem, network or module loader. The original read benchmark exercised suite pages, scenario histories and run details. A fresh process per invocation limits state carryover. This is a local proof of concept without production OS sandbox hardening.

Limits are 10 seconds including waits, 32 MiB guest heap, 512 KiB guest stack, 100 sequential SDK calls, 4 MiB combined bridge payload and 64 KiB each for source, params and output. The parent kills the worker on completion or exhaustion. Already dispatched operations can finish and their late responses are discarded. The named SDK exposes reads and scenario writes. The guest cannot dispatch raw action IDs or recursively run code. The optional CLI harness further restricts edits to synthetic data. Production writes should use explicit approval tied to authenticated caller, project, operation and exact arguments followed by a fresh permission check before dispatch.
