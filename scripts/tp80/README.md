# TP-80 local experiment

Use the backend repository root, Docker Compose with override support, Node 22 and a signed-in Codex CLI. The benchmark sends synthetic records to the model and consumes account usage. Run on a machine with a free loopback port 55880. Use a fresh disposable volume. The fixture replaces TP80 records inside that database.

```sh
npm ci
npm run build
docker compose -p tp80 -f docker-compose.yml -f compose.tp80.yml up -d --wait postgres
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55880/tp80 node_modules/.bin/prisma migrate deploy
node --input-type=module -e 'import {seed,database} from "./scripts/tp80/fixture.mjs"; await seed(database)'
node --test scripts/tp80/paths.test.mjs
node scripts/tp80/check.mjs
node scripts/tp80/sdk-check.mjs
node scripts/tp80/benchmark.mjs --pilot
node scripts/tp80/benchmark.mjs
node scripts/tp80/writes.mjs
node scripts/tp80/writes.mjs --sessions
docker compose -p tp80 -f docker-compose.yml -f compose.tp80.yml down -v
```

The pilot runs one direct query. A full run replaces summary.json and recovered.json. The separate evidence.json records each session in measurement order. Prompt 0 is the summary and prompt 1 is the recovery filter. Each success requires exact fixture equality and a verified execution path. Run one benchmark at a time. If interrupted before credential cleanup, reseed the isolated fixture before retrying.

The harness starts the backend MCP router on loopback. Both modes expose Find. Direct Execute permits only the three fixture reads. Server Execute allows contract discovery and testportal-code. Sessions run serially so the diagnostics subscriber observes one caller at a time. A completed worker publishes its read count after JSON validation. Failed workers contribute no successful reads. Server sessions require a successful program, positive completed reads and zero direct reads. The direct mode requires direct reads and zero completed programs. The model receives the same data task with separate execution instructions. The adapter measures calls crossing into the backend, including discovery, excluding transport handshakes and local computation. Each tool retry that reaches the backend counts. Session duration includes CLI startup, model time, MCP calls and final response generation. Input totals include cached tokens across model turns.

The code action requires development mode, TP80_CODE=1 and the exact fixture URL at catalog creation. Keep the listener bound to loopback. Run from the repository root after compiling the worker. End enabled sessions when switching off the flag. The benchmark closes each client and clears its temporary caller token on exit.


## Write lab

Both write commands replace the isolated data on startup. Run them sequentially. The first runs the deterministic scaling and failure checks and writes writes.json and write-faults.json. The second uses six ephemeral Codex sessions, writes write-sessions.json and write-evidence.json, and consumes account usage. The write adapter exposes only the assigned tool on a random loopback path. Each run uses a synthetic actor, preselected edits and a disposable database. Do not expose this adapter externally.

The write lab supplies its own in-memory catalog to the worker. A restricted parent handler checks each exact approved edit. The opt-in code action exposes the named server SDK, including scenario updates. Only the comparison batch and edit filter are specific to the lab. The scripts do not register a new public tool or require client-side JavaScript. See RESULTS.md for the decision and failure cases.


## Server SDK feasibility check

The sdk-check command resets the fixture. Run it before the write experiments. It exercises both MCP tools using the registered catalog. Only the dedicated local TP-80 database and development flag enable the experiment. No production rollout is configured.

1. Find the action `testportal-get-sdk-contract`. Execute it with `{}` or `{"namespace":"scenarios"}` to obtain method names, argument schemas, limits and effects.
2. Find `testportal-code`. Execute it with the following arguments, replacing the project and scenario IDs and revisions with fixture values.

```json
{
  "source": "return await testportal.scenarios.updateMany(params)",
  "params": {
    "projectId": "PROJECT_UUID",
    "edits": [
      {"scenarioId": "FIRST_UUID", "expectedRevision": 1, "priority": "high"},
      {"scenarioId": "SECOND_UUID", "expectedRevision": 3, "title": "Check the receipt"}
    ]
  }
}
```

Programs receive only params and named methods on testportal. Calls are sequential. The batch validates the list before dispatch and then processes each item independently through the caller's scenario action. Inspect each result status. Include expectedRevision for optimistic concurrency. If a timeout interrupts the program, inspect persisted revisions before retrying. No implicit rollback occurs. This research branch is for disposable data only.
