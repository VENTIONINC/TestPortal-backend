// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { database, key } from "./fixture.mjs";
import assert from "node:assert/strict";
Object.assign(process.env, {
  DATABASE_URL: database,
  JWT_SECRET: crypto.randomUUID(),
  MCP_SECRET: crypto.randomUUID(),
  AUTH_PROVIDER: "local",
  NODE_ENV: "development",
});
const { createActionCatalog } = await import(
  "../../dist/src/mcp/actionCatalog.js"
);
const { executeAction } = await import("../../dist/src/mcp/actionExecution.js");
const { findAction } = await import("../../dist/src/mcp/actionDiscovery.js");
const code = "testportal-code";
const suite = "testportal-list-test-suite-scenarios";
const args = { projectId: key(11), suiteId: key(21), page: 1, limit: 5 };
const call = (actionId, input) =>
  executeAction(cat, { actionId, arguments: input });
const json = (r) => JSON.parse(r.content[0].text);
let cat;
for (const flag of ["0", "1"]) {
  process.env.TP80_CODE = flag;
  cat = createActionCatalog(key(1));
  assert.equal(!!findAction(cat, { actionId: code }).isError, flag === "0");
  assert.equal(
    !!(await call(code, { source: "return 1", params: {} })).isError,
    flag === "0",
  );
  assert.ok(!findAction(cat, { actionId: suite }).isError);
  assert.equal(json(await call(suite, args)).total, 12);
}
console.log("discovery and execution passed");
const program = (source, params = {}) => call(code, { source, params });
const dependent = await program(
  `
const {projectId}=params.args
const page=await testportal.suites.listScenarios(params.args)
const scenarioId=page.scenarios[0].id
const history=await testportal.manualRuns.listForScenario({projectId,scenarioId})
const run=await testportal.manualRuns.get({projectId,runId:history.runs[0].id})
return run.scenarios.find(s=>s.sourceScenarioId===scenarioId).result
`,
  { args },
);
assert.equal(json(dependent), "passed");
console.log("dependent reads passed");
const { runProgram } = await import("../../dist/src/mcp/codeMode.js");
const mock = new Map(cat);
let calls = 0;
let payload = "1";
mock.set(suite, [
  ...cat.get(suite).slice(0, 3),
  async () => {
    calls++;
    return { content: [{ type: "text", text: payload }] };
  },
]);
const read = "await testportal.suites.listScenarios(params.args)";
const run = async (source) => runProgram({ source, params: { args } }, mock);
await assert.rejects(run(" ".repeat(65537)), /Input limit/);
await assert.rejects(run('return "x".repeat(65536)'), /Output limit/);
await assert.rejects(
  run("for(let i=0;i<101;i++) " + read + ";return 0"),
  /Action limit/,
);
assert.equal(calls, 100);
payload = JSON.stringify("a".repeat(4194304));
await assert.rejects(run(read + ";return 1"), /Bridge limit/);
mock.set(suite, [
  ...cat.get(suite).slice(0, 3),
  async () => new Promise(() => {}),
]);
await Promise.all(
  ["while(true){}", read].map(async (source) => {
    await assert.rejects(run(source), /Timeout/);
    assert.equal(json(await call(suite, args)).total, 12);
  }),
);
assert.equal(json(await program("return 42")), 42);
console.log("limits passed");
const both = [args, { ...args, projectId: key(12), suiteId: key(22) }];
const pair = await program(
  "const results=[];for(const a of params.both) results.push(await testportal.suites.listScenarios(a));return results",
  { both },
);
assert.deepEqual(
  json(pair),
  await Promise.all(both.map(async (a) => json(await call(suite, a)))),
);
const shape = await call("testportal-get-sdk-contract", {
  namespace: "scenarios",
});
assert.ok(!shape.isError, shape.content[0].text.slice(0, 200));
assert.ok(
  json(shape).methods.some((m) => m.name === "testportal.scenarios.updateMany"),
);
const bad = { projectId: "bad" };
const direct = await call(suite, bad);
assert.ok(direct.isError);
const caught = await program(
  "try { await testportal.suites.listScenarios(params.bad) } catch(error) { return error.result }",
  { bad },
);
assert.deepEqual(json(json(caught)), {
  ...json(direct),
  actionId: "suites.listScenarios",
});
assert.ok(
  (
    await program("return await testportal.suites.listScenarios(params.bad)", {
      bad,
    })
  ).isError,
);
assert.deepEqual(
  json(
    await program(
      "return [typeof execute,typeof read,typeof testportal.execute,typeof testportal.code,typeof testportal.scenarios.delete]",
    ),
  ),
  Array(5).fill("undefined"),
);
assert.deepEqual(
  json(
    await program(
      "return [typeof process,typeof require,typeof fetch,typeof WebAssembly,typeof console]",
    ),
  ),
  Array(5).fill("undefined"),
);
assert.ok((await program('return await import("node:fs")')).isError);
console.log("access checks passed");
