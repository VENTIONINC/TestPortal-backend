// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { writeFile } from "node:fs/promises";
import { database, key, seed } from "./fixture.mjs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod/v3";

Object.assign(process.env, {
  DATABASE_URL: database,
  JWT_SECRET: crypto.randomUUID(),
  MCP_SECRET: crypto.randomUUID(),
  AUTH_PROVIDER: "local",
  NODE_ENV: "development",
  TP80_CODE: "0",
});
const { dbClient: db } = await import("../../dist/prisma/client.js");
const { createActionCatalog } = await import(
  "../../dist/src/mcp/actionCatalog.js"
);

const { registerActionTools } = await import("../../dist/src/mcp/server.js");
const { runProgram } = await import("../../dist/src/mcp/codeMode.js");
const { TestScenarioConflictError } = await import(
  "../../dist/src/types/testScenarios.js"
);
const { testScenarioModel } = await import(
  "../../dist/src/models/testScenarioModel.js"
);
const { requireScenarioWrite } = await import(
  "../../dist/src/services/scenarioTagService.js"
);
const projectId = key(11),
  actorId = key(1),
  tagId = key(91);
const update = "testportal-update-test-scenario",
  bulk = "testportal-bulk-add-test-scenario-tag";
const list = "testportal-list-test-suite-scenarios";
const code = "testportal-code",
  batch = "tp80-apply-reviewed-edits";
const catalog = createActionCatalog(actorId);
const reply = (value) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
const targets = Array.from({ length: 101 }, (_, i) => key(i + 301));
const snapshot = () =>
  db.testScenario.findMany({
    where: { projectId, id: { in: targets } },
    orderBy: { scenarioNumber: "asc" },
    select: { id: true, title: true, revision: true, priority: true },
  });
const argsFor = (scenarioId, index) => ({
  projectId,
  scenarioId,
  title: "Reviewed " + (index + 1),
  priority: index % 2 ? "high" : "low",
});
// Only this in-memory server receives a write capability. The optional session adapter accepts programs on loopback.
let approved = new Map();
let dispatched = 0;
const original = catalog.get(update);
const restricted = new Map([
  [
    update,
    [
      ...original.slice(0, 3),
      async (args) => {
        assert.deepEqual(args, approved.get(args.scenarioId));
        approved.delete(args.scenarioId);
        dispatched++;
        return original[3](args);
      },
    ],
  ],
]);
restricted.set(list, [
  ...catalog.get(list).slice(0, 3),
  async (args) => {
    assert.equal(args.projectId, projectId);
    assert.equal(args.suiteId, key(24));
    return catalog.get(list)[3](args);
  },
]);
const reviewedPatch = ({ scenarioId, title, priority }) => ({
  scenarioId,
  title,
  priority,
  expectedRevision: 1,
});
const loop =
  "const keys=[]; for (const edit of params.edits) keys.push((await execute(params.action,edit)).id); return keys";
catalog.set(code, [
  code,
  "Fixture only",
  z.object({ source: z.string(), params: z.record(z.unknown()) }).strict(),
  async ({ source, params }) => {
    try {
      return reply(
        JSON.parse(
          await runProgram(
            { source, params },
            restricted,
            new Set(restricted.keys()),
          ),
        ),
      );
    } catch (error) {
      return { ...reply(error.message), isError: true };
    }
  },
]);
const patch = z
  .object({
    scenarioId: z.string().uuid(),
    expectedRevision: z.number().int().positive(),
    title: z.string().trim().min(1),
    priority: z.enum(["low", "high"]),
  })
  .strict();
const batchSchema = z
  .object({
    projectId: z.literal(projectId),
    edits: z.array(patch).min(1).max(100),
  })
  .strict();
catalog.set(batch, [
  batch,
  "Fixture revision check",
  batchSchema,
  async ({ edits }) => {
    const requested = new Set();
    for (const { scenarioId, expectedRevision, title, priority } of edits) {
      if (
        requested.has(scenarioId) ||
        expectedRevision !== 1 ||
        !isDeepStrictEqual(approved.get(scenarioId), {
          scenarioId,
          projectId,
          title,
          priority,
        })
      )
        return { ...reply("Unapproved edit"), isError: true };
      requested.add(scenarioId);
    }
    const statuses = [];
    for (const { scenarioId, expectedRevision, title, priority } of edits) {
      const args = { scenarioId, projectId, title, priority };
      assert.deepEqual(args, approved.get(scenarioId));
      approved.delete(scenarioId);
      await requireScenarioWrite(actorId);
      try {
        const saved = await testScenarioModel.update(scenarioId, projectId, {
          title,
          priority,
          expectedRevision,
          actorId,
        });
        statuses.push(saved ? "updated" : "missing");
      } catch (e) {
        if (!(e instanceof TestScenarioConflictError)) throw e;
        statuses.push("conflict");
      }
    }
    return reply(statuses);
  },
]);
restricted.set(batch, catalog.get(batch));
const derive = `
 const edits=[]
 for(let page=1;page<=params.pages;page++){
 const {scenarios}=await execute(params.list,{projectId:params.projectId,suiteId:params.suiteId,page,limit:params.limit})
 for(const row of scenarios){
 const n=Number(row.scenarioKey.split("-")[1])-300
 edits.push({scenarioId:row.id,title:"Reviewed "+n,priority:n%2?"low":"high",expectedRevision:1})
 }
 }
 return await execute(params.batch,{projectId:params.projectId,edits})
`;
const server = new McpServer({ name: "tp80-write", version: "1" });
registerActionTools(server, actorId, catalog);
const client = new Client({ name: "tp80-fixture", version: "1" });
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(a);
await client.connect(b);
let calls = 0,
  bytes = 0;
async function call(actionId, args) {
  if (
    process.argv.includes("--sessions") &&
    actionId === update &&
    !isDeepStrictEqual(approved.get(args.scenarioId), args)
  )
    return { ...reply("Outside reviewed fixture"), isError: true };
  if (
    actionId === update &&
    (!targets.includes(args.scenarioId) || args.projectId !== projectId)
  )
    throw Error("Outside fixture");
  calls++;
  const response = await client.callTool({
    name: "testportal-execute-action",
    arguments: { actionId, arguments: args },
  });
  bytes += Buffer.byteLength(JSON.stringify(response));
  return response;
}
async function reset() {
  await db.testScenario.updateMany({
    where: { projectId, id: { in: targets } },
    data: { title: "Before", priority: "medium", revision: 1 },
  });
  await db.scenarioTagAssignment.deleteMany({ where: { projectId, tagId } });
  calls = bytes = dispatched = 0;
}
const rows = [];
async function measure(n, mode) {
  await reset();
  const scenarioIds = targets.slice(0, n);
  const edits = scenarioIds.map(argsFor);
  approved = new Map(edits.map((e) => [e.scenarioId, e]));
  const start = performance.now();
  if (mode === "direct") {
    for (const edit of edits) assert.ok(!(await call(update, edit)).isError);
  } else if (mode === "server") {
    const response = await call(code, {
      source: loop,
      params: { edits, action: update },
    });
    assert.ok(!response.isError, response.content[0].text.slice(0, 100));
    assert.equal(dispatched, n);
  } else if (mode === "compose") {
    const response = await call(code, {
      source: derive,
      params: {
        projectId,
        suiteId: key(24),
        list,
        batch,
        pages: Math.ceil(n / 25),
        limit: Math.min(n, 25),
      },
    });
    assert.ok(!response.isError, response.content[0].text.slice(0, 140));
    assert.deepEqual(
      JSON.parse(response.content[0].text),
      Array(n).fill("updated"),
    );
  } else if (mode === "batch") {
    const response = await call(batch, {
      projectId,
      edits: edits.map(reviewedPatch),
    });
    assert.deepEqual(
      JSON.parse(response.content[0].text),
      Array(n).fill("updated"),
    );
  } else {
    const result = await call(bulk, { projectId, scenarioIds, tagId });
    assert.ok(!result.isError, result.content[0].text.slice(0, 120));
  }
  const elapsedMs = Math.round(performance.now() - start);
  if (mode === "tag")
    assert.equal(
      await db.scenarioTagAssignment.count({ where: { projectId, tagId } }),
      n,
    );
  else {
    const data = await snapshot();
    assert.equal(data.length, 101);
    for (const [i, r] of data.entries()) {
      assert.equal(r.title, i < n ? edits[i].title : "Before");
      assert.equal(r.priority, i < n ? edits[i].priority : "medium");
      assert.equal(r.revision, i < n ? 2 : 1);
    }
  }
  rows.push({ mode, n, calls, bytes, elapsedMs });
}
try {
  await seed(database);
  const localOnly = await runProgram(
    { source: "return 1", params: {} },
    catalog,
  );
  assert.equal(localOnly, "1");
  await assert.rejects(
    runProgram(
      {
        source: loop,
        params: { action: update, edits: [argsFor(targets[0], 0)] },
      },
      catalog,
    ),
    /Forbidden action/,
  );

  const template = await db.testScenario.findUniqueOrThrow({
    where: { id: key(101) },
  });
  await db.testScenario.createMany({
    data: targets.map((id, i) => ({
      id,
      projectId,
      createdById: actorId,
      title: "Before",
      scenarioNumber: 301 + i,
      scenarioKey: "TMS-" + (301 + i),
      contentMd: template.contentMd,
      contentMdHash: template.contentMdHash,
    })),
  });
  await db.testSuite.create({
    data: {
      id: key(24),
      projectId,
      name: "Write lab",
      members: {
        create: targets
          .slice(0, 100)
          .map((testScenarioId, i) => ({ testScenarioId, position: i + 1 })),
      },
    },
  });
  await db.project.update({
    where: { id: projectId },
    data: { lastScenarioNumber: 401 },
  });
  await db.scenarioTag.create({
    data: { id: tagId, projectId, name: "Review" },
  });
  if (process.argv.includes("--sessions")) {
    const { compareSessions } = await import("./write-sessions.mjs");
    const edits = targets.slice(0, 12).map(argsFor);
    await compareSessions({
      call,
      code,
      batch,
      update,
      edits,
      reset: async () => {
        await reset();
        approved = new Map(edits.map((e) => [e.scenarioId, e]));
      },
      verify: async () => {
        const data = await snapshot();
        assert.ok(
          data
            .slice(12)
            .every(
              (r) =>
                r.revision === 1 &&
                r.title === "Before" &&
                r.priority === "medium",
            ),
        );
        return data
          .slice(0, 12)
          .filter(
            (r, i) =>
              r.title === edits[i].title &&
              r.priority === edits[i].priority &&
              r.revision === 2,
          ).length;
      },
    });
  } else {
    const modes = ["direct", "server", "batch", "tag", "compose"];
    for (const n of [10, 100]) {
      for (let round = 0; round < 3; round++) {
        for (let j = 0; j < modes.length; j++)
          await measure(n, modes[(j + round) % modes.length]);
      }
    }

    await reset();
    const edits = targets.map(argsFor);
    const approve = () => {
      approved = new Map(edits.map((e) => [e.scenarioId, e]));
    };
    approve();
    const tooMany = await call(code, {
      source: loop,
      params: { edits, action: update },
    });
    assert.ok(tooMany.isError);
    assert.match(tooMany.content[0].text, /Read limit/);
    const committed = async () =>
      (await snapshot()).filter((s) => s.revision > 1).length;
    const limit = await committed();
    assert.equal(limit, 100);
    await reset();
    approve();
    const partial = await call(code, {
      source: loop,
      params: {
        action: update,
        edits: [
          ...edits.slice(0, 5),
          { ...edits[5], scenarioId: key(999) },
          ...edits.slice(6, 10),
        ],
      },
    });
    assert.ok(partial.isError);
    const prefix = await committed();
    assert.equal(prefix, 5);
    await reset();
    const edit = edits[0];
    const validProgram = await call(code, { source: "return 7", params: {} });
    assert.equal(validProgram.content[0].text, "7");
    assert.ok((await call(update, { ...edit, expectedRevision: 1 })).isError);
    assert.ok(
      !(await call(update, { ...edit, title: "Another editor" })).isError,
    );
    await call(update, edit);
    const overwritten = (await snapshot())[0];
    assert.equal(overwritten.title, edit.title);
    assert.equal(overwritten.revision, 3);
    await call(update, edit);
    const replay = (await snapshot())[0];
    assert.equal(replay.revision, overwritten.revision + 1);
    await reset();
    assert.ok(
      !(await call(update, { ...edit, title: "Another editor" })).isError,
    );
    const guarded = {
      projectId,
      edits: edits.slice(0, 10).map(reviewedPatch),
    };
    approve();
    const first = await call(batch, guarded);
    assert.deepEqual(JSON.parse(first.content[0].text), [
      "conflict",
      ...Array(9).fill("updated"),
    ]);
    const before = await snapshot();
    assert.equal(before[0].title, "Another editor");
    assert.equal(await committed(), 10);
    approve();
    const retry = await call(batch, guarded);
    assert.deepEqual(
      JSON.parse(retry.content[0].text),
      Array(10).fill("conflict"),
    );
    assert.deepEqual(await snapshot(), before);
    await reset();
    const invalid = await call(bulk, {
      projectId,
      scenarioIds: [targets[0], key(201)],
      tagId,
    });
    assert.ok(invalid.isError);
    assert.equal(
      await db.scenarioTagAssignment.count({ where: { projectId, tagId } }),
      0,
    );
    const append = "testportal-append-test-scenario-step";
    const step = {
      projectId,
      scenarioId: targets[0],
      action: "Confirm order",
      expectedResult: "Order saved",
    };
    for (let i = 0; i < 2; i++) assert.ok(!(await call(append, step)).isError);
    const duplicateSteps = await db.testScenarioStep.count({
      where: { testScenarioId: targets[0], action: step.action },
    });
    assert.equal(duplicateSteps, 2);
    await reset();
    approve();
    const changed = structuredClone(guarded);
    changed.edits[5].title = "Unapproved";
    assert.ok((await call(batch, changed)).isError);
    assert.equal(await committed(), 0);
    const failureEvidence = {
      committedBeforeBudgetError: limit,
      committedBeforeDeniedEdit: prefix,
      revisionAfterOverwrite: overwritten.revision,
      revisionAfterReplay: replay.revision,
      duplicateSteps,
      foreignTagAssignments: 0,
      conflicts: 1,
      updates: 9,
      replayChanges: 0,
      unapprovedChanges: 0,
    };
    await writeFile(
      new URL("write-faults.json", import.meta.url),
      JSON.stringify(failureEvidence, null, 2) + "\n",
    );
    console.log(
      "mixed selection",
      invalid.isError,
      await db.scenarioTagAssignment.count({ where: { projectId, tagId } }),
    );
    console.log({
      limit,
      prefix,
      overwritten: overwritten.revision,
      replay: replay.revision,
    });
    await writeFile(
      new URL("writes.json", import.meta.url),
      JSON.stringify(rows, null, 2) + "\n",
    );
  }
} finally {
  await client.close();
  await server.close();
  await db.$disconnect();
}
process.exit(0);
