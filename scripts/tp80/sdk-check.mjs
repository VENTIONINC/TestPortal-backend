// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { database, key, seed } from "./fixture.mjs";
import assert from "node:assert/strict";
Object.assign(process.env, {
  DATABASE_URL: database,
  JWT_SECRET: crypto.randomUUID(),
  MCP_SECRET: crypto.randomUUID(),
  AUTH_PROVIDER: "local",
  NODE_ENV: "development",
});
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

await seed(database);
const { dbClient: db } = await import("../../dist/prisma/client.js");
const { registerActionTools } = await import("../../dist/src/mcp/server.js");
const caller = key(1),
  projectId = key(11),
  suiteId = key(21);
const code = "testportal-code",
  contract = "testportal-get-sdk-contract";
const client = new Client({ name: "sdk-check", version: "1" });
const server = new McpServer({ name: "tp80", version: "1" });
process.env.TP80_CODE = "1";
registerActionTools(server, caller);
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(a);
await client.connect(b);
const executeAction = (actionId, args) =>
  client.callTool({
    name: "testportal-execute-action",
    arguments: { actionId, arguments: args },
  });
const program = (source, params = {}) =>
  executeAction(code, { source, params });
const parse = (r) => {
  assert.ok(!r.isError, r.content[0].text.slice(0, 300));
  return JSON.parse(r.content[0].text);
};
const inspect = () =>
  db.testScenario.findMany({
    where: { projectId },
    orderBy: { scenarioNumber: "asc" },
    select: { id: true, title: true, revision: true, updatedById: true },
  });
try {
  const tools = await client.listTools();
  assert.deepEqual(tools.tools.map((t) => t.name).sort(), [
    "testportal-execute-action",
    "testportal-find-action",
  ]);
  for (const actionId of [code, contract]) {
    const found = parse(
      await client.callTool({
        name: "testportal-find-action",
        arguments: { actionId },
      }),
    );
    assert.equal(found.actions[0].actionId, actionId);
  }
  const sdk = parse(await executeAction(contract, {}));
  console.log(sdk.methods.map((m) => m.name));
  const many = sdk.methods.find(
    (m) => m.name === "testportal.scenarios.updateMany",
  );
  assert.equal(many.inputSchema.properties.edits.maxItems, 100);
  assert.ok(many.writes);
  assert.deepEqual(
    parse(
      await program(
        "return [typeof execute,typeof read,typeof testportal.execute,typeof testportal.code,typeof testportal.scenarios.delete]",
      ),
    ),
    Array(5).fill("undefined"),
  );
  const before = await inspect();
  const callMany = "return await testportal.scenarios.updateMany(params)";
  const edits = before.map((s, i) => ({
    scenarioId: s.id,
    title: "SDK " + (i + 1),
    expectedRevision: s.revision,
  }));
  for (const bad of [
    [edits[0], edits[0]],
    [edits[0], { scenarioId: edits[1].scenarioId }],
    [edits[0], { ...edits[1], actorId: key(2) }],
    Array(101).fill(edits[0]),
  ]) {
    assert.ok((await program(callMany, { projectId, edits: bad })).isError);
    assert.deepEqual(await inspect(), before);
  }
  const result = parse(
    await program(
      `
const edits=[]
for(let page=1;page<=3;page++){
 const {scenarios}=await testportal.suites.listScenarios({...params,page,limit:5})
 for(const row of scenarios)edits.push({scenarioId:row.id,title:"SDK "+row.scenarioKey.split("-")[1],expectedRevision:1})
}
return await testportal.scenarios.updateMany({projectId:params.projectId,edits})
`,
      { projectId, suiteId },
    ),
  );
  assert.equal(result.updated, 12, JSON.stringify(result).slice(0, 220));
  assert.equal(result.failed, 0);
  const after = await inspect();
  assert.deepEqual(
    after,
    before.map((r, i) => ({
      ...r,
      title: "SDK " + (i + 1),
      revision: r.revision + 1,
      updatedById: caller,
    })),
  );
  assert.ok(result.results.every((row) => row.revision === 2));
  const replay = parse(await program(callMany, { projectId, edits }));
  assert.equal(replay.failed, 12);
  assert.deepEqual(await inspect(), after);
  const mixed = parse(
    await program(callMany, {
      projectId,
      edits: [
        edits[0],
        { ...edits[1], title: "Changed", expectedRevision: 2 },
        { scenarioId: key(201), title: "Wrong project", expectedRevision: 1 },
      ],
    }),
  );
  assert.deepEqual(
    mixed.results.map((x) => x.status),
    ["failed", "updated", "failed"],
  );
  assert.equal((await inspect())[1].title, "Changed");
  assert.equal(
    (await db.testScenario.findUniqueOrThrow({ where: { id: key(201) } }))
      .revision,
    1,
  );
  const single = parse(
    await program("return (await testportal.scenarios.update(params)).title", {
      projectId,
      scenarioId: key(101),
      title: "Single",
      expectedRevision: 2,
    }),
  );
  assert.equal(single, "Single");
  assert.equal((await inspect())[0].title, "Single");
  console.log(
    "MCP Find/Execute + SDK: 12 edits verified, stale replay, mixed results, identity and input checks passed",
  );
} finally {
  await client.close();
  await server.close();
  await db.$disconnect();
}
process.exit(0);
