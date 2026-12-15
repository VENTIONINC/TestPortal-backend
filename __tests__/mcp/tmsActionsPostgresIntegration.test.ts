// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import express from "express";
import { generateMcpToken } from "@/lib/mcp-token";
import { jsonBodyParser } from "@/middleware/json-body";
import { dbClient } from "@/prisma/client";
import type { ManualTestRunResponse } from "@/types/manualTestRuns";

const postgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

postgres("authenticated TMS MCP workflow", () => {
  const userId = randomUUID();
  const secret = randomUUID();
  const token = generateMcpToken(userId, secret);
  const priorSecret = process.env.MCP_SECRET;
  const client = new Client({
    name: "tms-workflow-integration",
    version: "1.0.0",
  });
  const server = createServer();
  let projectId: string;

  beforeAll(async () => {
    process.env.MCP_SECRET = secret;
    await dbClient.user.create({
      data: {
        id: userId,
        name: "MCP tester",
        email: `${userId}@example.test`,
        mcpToken: token,
      },
    });
    const interval = jest.spyOn(globalThis, "setInterval");
    try {
      const { default: router } = await import("@/mcp/server");
      const app = express().use(jsonBodyParser).use("/api", router);
      server.on("request", app);
    } finally {
      for (const [index, call] of interval.mock.calls.entries()) {
        if (call[1] === 60_000)
          clearInterval(interval.mock.results[index]?.value);
      }
      interval.mockRestore();
    }
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/api/v2/mcp`),
      { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
    );
    await client.connect(transport);
  }, 15_000);

  beforeEach(async () => {
    projectId = randomUUID();
    await dbClient.project.create({
      data: { id: projectId, name: projectId, ownerId: userId },
    });
  });

  afterEach(async () => {
    if (projectId)
      await dbClient.project.deleteMany({ where: { id: projectId } });
  });

  afterAll(async () => {
    await client.close();
    if (server.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
    if (priorSecret === undefined) delete process.env.MCP_SECRET;
    else process.env.MCP_SECRET = priorSecret;
    await dbClient.user.deleteMany({ where: { id: userId } });
    await dbClient.$disconnect();
  });

  function callAction(name: string, args: Record<string, unknown>) {
    return client.callTool({
      name: "testportal-execute-action",
      arguments: {
        actionId: `testportal-${name}`,
        arguments: { projectId, ...args },
      },
    });
  }

  async function execute(
    name: string,
    args: Record<string, unknown>,
    error = false,
  ) {
    const actionId = `testportal-${name}`;
    const discovered = await client.callTool({
      name: "testportal-find-action",
      arguments: { actionId },
    });
    const discovery = discovered.content[0];
    if (discovery?.type !== "text")
      throw new Error("Expected MCP discovery text");
    const fields = Object.fromEntries(
      Object.keys(args).map((field) => [field, expect.any(Object)]),
    );
    const definition = JSON.parse(discovery.text).actions[0];
    expect(definition.actionId).toBe(actionId);
    const alternatives = definition.inputSchema.anyOf ?? [
      definition.inputSchema,
    ];
    expect(alternatives).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          properties: expect.objectContaining(fields),
        }),
      ]),
    );
    const result = await callAction(name, args);
    const content = result.content[0];
    if (content?.type !== "text")
      throw new Error("Expected MCP execution text");
    if (error) {
      expect(result.isError).toBe(true);
      return content.text;
    }
    if (result.isError) throw new Error(content.text);
    return JSON.parse(content.text);
  }

  it("discovers and executes tag, filter, run lifecycle and cleanup actions", async () => {
    expect(
      (await client.listTools()).tools.map(({ name }) => name).sort(),
    ).toEqual(["testportal-execute-action", "testportal-find-action"]);

    const tag = await execute("create-project-scenario-tag", {
      name: "Release smoke",
    });
    const scenario = await execute("create-test-scenario", {
      title: "Verify checkout",
      steps: [{ action: "Submit order" }],
    });
    await execute("change-test-scenario-tags", {
      scenarioId: scenario.id,
      operation: "add",
      tags: [{ tagId: tag.id }],
    });
    const list = await execute("list-test-scenarios", { tagIds: tag.id });
    expect(list).toMatchObject({
      total: 1,
      scenarios: [{ id: scenario.id, tags: [{ id: tag.id }] }],
    });
    const run = await execute("start-manual-test-run", {
      scenarioIds: [scenario.id],
    });
    const runId = run.id;
    const scenarioId = run.scenarios[0].id;
    const stepId = run.scenarios[0].steps[0].id;
    await execute("update-manual-test-run-step", {
      runId,
      scenarioId,
      stepId,
      comment: "Order confirmed",
    });
    await execute("update-manual-test-run-scenario-evidence", {
      runId,
      scenarioId,
      executionComment: "Confirmed on staging",
      defectReference: "RUN-1",
    });
    await execute("update-manual-test-run-scenario-result", {
      runId,
      scenarioId,
      result: "passed",
    });
    expect(
      await execute("complete-manual-test-run", {
        runId,
        requireAllMarked: true,
      }),
    ).toMatchObject({ status: "completed" });
    expect(
      await execute(
        "update-manual-test-run-scenario-evidence",
        { runId, scenarioId, executionComment: null },
        true,
      ),
    ).toContain("runs are locked");
    expect(await execute("reopen-manual-test-run", { runId })).toMatchObject({
      status: "in_progress",
      scenarios: [
        {
          id: scenarioId,
          result: "passed",
          resultById: userId,
          executionComment: "Confirmed on staging",
          defectReference: "RUN-1",
          steps: [{ id: stepId, comment: "Order confirmed" }],
        },
      ],
    });
    await execute("update-manual-test-run-scenario-result", {
      runId,
      scenarioId,
      result: "failed",
    });
    expect(await execute("get-manual-test-run", { runId })).toMatchObject({
      status: "in_progress",
      scenarios: [
        {
          id: scenarioId,
          result: "failed",
          resultById: userId,
          executionComment: "Confirmed on staging",
          defectReference: "RUN-1",
          steps: [{ id: stepId, comment: "Order confirmed" }],
          resultHistory: [
            { result: "failed", resultById: userId },
            { result: "passed", resultById: userId },
          ],
        },
      ],
    });
    expect(await execute("delete-manual-test-run", { runId })).toEqual({
      deleted: true,
    });
    expect(await execute("get-manual-test-run", { runId }, true)).toContain(
      "not found",
    );
    expect(
      await execute("get-test-scenario", { scenarioId: scenario.id }),
    ).toMatchObject({
      scenario: { id: scenario.id, tags: [{ id: tag.id }] },
    });
  }, 15_000);

  it.each(["update-manual-test-run", "remove-manual-test-run-scenarios"])(
    "%s returns structured impact and requires explicit removal confirmation",
    async (actionId) => {
      const first = await execute("create-test-scenario", {
        title: "Keep scenario",
      });
      const second = await execute("create-test-scenario", {
        title: "Remove scenario",
      });
      const run: ManualTestRunResponse = await execute(
        "start-manual-test-run",
        {
          scenarioIds: [first.id, second.id],
        },
      );
      const [retained, removed] = run.scenarios;
      if (!retained || !removed)
        throw new Error("Missing run snapshot fixture");
      const runId = run.id;
      await execute("update-manual-test-run-scenario-result", {
        runId,
        scenarioId: removed.id,
        result: "failed",
      });
      const before: ManualTestRunResponse = await execute(
        "get-manual-test-run",
        { runId },
      );
      const args =
        actionId === "update-manual-test-run"
          ? {
              runId,
              title: "Rename after confirmation",
              scenarioIds: [retained.sourceScenarioId],
              environmentProperties: before.environmentProperties,
            }
          : { runId, scenarioIds: [removed.id] };
      const removedResultCounts = {
        passed: 0,
        failed: 1,
        blocked: 0,
        skipped: 0,
      };
      for (const confirmation of [{}, { confirmResultRemoval: false }]) {
        const response = await callAction(actionId, {
          ...args,
          ...confirmation,
        });
        expect(response).toMatchObject({
          isError: true,
          content: [
            {
              type: "text",
              text: expect.stringContaining("Set confirmResultRemoval to true"),
            },
          ],
          structuredContent: {
            code: "MANUAL_TEST_RUN_REMOVAL_CONFIRMATION_REQUIRED",
            removedResultCounts,
          },
        });
        expect(await execute("get-manual-test-run", { runId })).toEqual(before);
      }

      const confirmed = await execute(actionId, {
        ...args,
        confirmResultRemoval: true,
      });
      expect(confirmed).toMatchObject({
        removedResultCounts,
        scenarios: [retained],
      });
      expect(await execute("get-manual-test-run", { runId })).toMatchObject({
        scenarios: [retained],
      });
    },
  );

  it("renames a 101-scenario suite run without replacing its ordered snapshots or evidence", async () => {
    const sources = Array.from({ length: 101 }, (_, index) => ({
      id: randomUUID(),
      projectId,
      createdById: userId,
      title: `Suite scenario ${index + 1}`,
      scenarioKey: `TMS-${index + 1}`,
      scenarioNumber: index + 1,
      contentMd: "",
      contentMdHash: "",
    }));
    await dbClient.testScenario.createMany({ data: sources });
    const suiteSourceIds = sources.map(({ id }) => id).reverse();
    const lastSourceId = suiteSourceIds.at(-1);
    if (!lastSourceId) throw new Error("Missing suite scenario fixture");
    await dbClient.testScenarioStep.create({
      data: {
        testScenarioId: lastSourceId,
        position: 0,
        action: "Inspect order",
      },
    });
    const suite = await dbClient.testSuite.create({
      data: {
        projectId,
        name: "Large suite",
        members: {
          createMany: {
            data: suiteSourceIds.map((testScenarioId, position) => ({
              testScenarioId,
              position,
            })),
          },
        },
      },
    });
    const environmentProperties = [
      { name: "browser", value: "Firefox" },
      { name: "region", value: "EU" },
    ];
    const run: ManualTestRunResponse = await execute("start-manual-test-run", {
      suiteId: suite.id,
      environmentProperties,
    });
    expect(
      run.scenarios.map(({ sourceScenarioId }) => sourceScenarioId),
    ).toEqual(suiteSourceIds);
    const snapshot = run.scenarios.at(-1);
    const step = snapshot?.steps[0];
    if (!snapshot || !step) throw new Error("Missing saved suite step");
    const before: ManualTestRunResponse = await execute(
      "update-manual-test-run-step",
      {
        runId: run.id,
        scenarioId: snapshot.id,
        stepId: step.id,
        comment: "Order inspected",
        failedFlag: true,
        failedComment: "Total differs",
      },
    );
    const title = "Renamed large suite run";
    await execute("update-manual-test-run", {
      runId: run.id,
      title,
      scenarioIds: suiteSourceIds,
      environmentProperties: before.environmentProperties,
    });
    const saved: ManualTestRunResponse = await execute("get-manual-test-run", {
      runId: run.id,
    });
    expect(saved).toMatchObject({ title, environmentProperties });
    expect(
      saved.scenarios.map(({ id, position }) => ({ id, position })),
    ).toEqual(run.scenarios.map(({ id, position }) => ({ id, position })));
    expect(saved.scenarios.at(-1)).toMatchObject({
      id: snapshot.id,
      steps: [
        {
          id: step.id,
          comment: "Order inspected",
          failedFlag: true,
          failedComment: "Total differs",
        },
      ],
    });
  }, 15_000);

  it("preserves step evidence when an edit races run completion", async () => {
    const scenario = await execute("create-test-scenario", {
      title: "Check order status",
      steps: [{ action: "Inspect status" }],
    });
    const run: ManualTestRunResponse = await execute("start-manual-test-run", {
      scenarioIds: [scenario.id],
    });
    const snapshot = run.scenarios[0];
    const step = snapshot?.steps[0];
    if (!snapshot || !step) throw new Error("Missing race fixture step");
    const scope = { runId: run.id, scenarioId: snapshot.id, stepId: step.id };
    const original: ManualTestRunResponse = await execute(
      "update-manual-test-run-step",
      {
        ...scope,
        comment: "Original observation",
        blockedFlag: true,
        blockedComment: "Waiting for a response",
      },
    );
    const originalStep = original.scenarios[0]?.steps[0];
    const updatedComment = "Observation updated during completion";
    const [edit, completion] = await Promise.all([
      callAction("update-manual-test-run-step", {
        ...scope,
        comment: updatedComment,
      }),
      callAction("complete-manual-test-run", { runId: run.id }),
    ]);
    expect(completion.isError).not.toBe(true);
    if (edit.isError) {
      expect(edit.content[0]).toMatchObject({
        type: "text",
        text: expect.stringContaining("runs are locked"),
      });
    }
    const saved: ManualTestRunResponse = await execute("get-manual-test-run", {
      runId: run.id,
    });
    expect(saved.status).toBe("completed");
    expect(saved.scenarios[0]?.steps[0]).toEqual({
      ...originalStep,
      comment: edit.isError ? "Original observation" : updatedComment,
    });
  });
});
