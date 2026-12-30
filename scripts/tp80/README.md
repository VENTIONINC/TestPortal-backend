# TP-80 local experiment

Use the backend repository root, Docker Compose with override support, Node 22 and a signed-in Codex CLI. The benchmark sends synthetic records to the model and consumes account usage. Run on a machine with a free loopback port 55880. Use a fresh disposable volume. The fixture replaces TP80 records inside that database.

```sh
npm ci
npm run build
docker compose -p tp80 -f docker-compose.yml -f compose.tp80.yml up -d --wait postgres
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55880/tp80 node_modules/.bin/prisma migrate deploy
node --input-type=module -e 'import {seed,database} from "./scripts/tp80/fixture.mjs"; await seed(database)'
node --test scripts/tp80/bridge.test.mjs
node scripts/tp80/check.mjs
node scripts/tp80/benchmark.mjs --pilot
node scripts/tp80/benchmark.mjs
docker compose -p tp80 -f docker-compose.yml -f compose.tp80.yml down -v
```

The pilot runs one direct query. A full run replaces summary.json and recovered.json. The separate evidence.json records each session in measurement order. Prompt 0 is the summary and prompt 1 is the recovery filter. Each success requires exact fixture equality and a verified execution path. Run one benchmark at a time. If interrupted before credential cleanup, reseed the isolated fixture before retrying.

The harness starts the backend MCP router on loopback. All modes expose Find. Direct Execute permits only the three fixture reads. Server Execute permits only testportal-code. The agent host exposes client_program and forwards each guest read to the authenticated backend using the original argument object. Only the backend validates the domain schema. Sessions run serially so the diagnostics subscriber observes one caller at a time. A completed worker publishes its read count after JSON validation. Failed workers contribute no successful reads. Program modes require a successful program, positive completed reads and zero direct reads. The direct mode requires direct reads and zero completed programs. The model receives the same data task with separate execution instructions. The adapter measures calls crossing into the backend, including discovery, excluding transport handshakes and local computation. Each tool retry that reaches the backend counts. Session duration includes CLI startup, model time, MCP calls and final response generation. Input totals include cached tokens across model turns.

The code action requires development mode, TP80_CODE=1 and the exact fixture URL at catalog creation. Keep the listener bound to loopback. Run from the repository root after compiling the worker. End enabled sessions when switching off the flag. The benchmark closes each client and clears its temporary caller token on exit.
