// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { createActionCatalog } from "@/mcp/actionCatalog";
import { executeAction } from "@/mcp/actionExecution";
import { dbClient } from "@/prisma/client";
import manualRuns from "@/routes/manual-test-runs";
import projects from "@/routes/projects";
import scenarios from "@/routes/test-scenarios";
import { jwtService } from "@/services/jwtService";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

describePostgres("scenario key prefix workflow", () => {
  const projectId = randomUUID();
  const userId = randomUUID();
  const email = `${userId}@example.test`;
  const api = request(
    express().use(express.json()).use(projects).use(scenarios).use(manualRuns),
  );
  const authorization = `Bearer ${jwtService.generateAccessToken({ userId, email })}`;
  const catalog = createActionCatalog(userId);
  const scenarioPath = "/v2/test-scenarios";
  const runPath = "/v2/manual-test-runs";
  const projectPath = `/v2/projects/${projectId}`;
  const action = (actionId: string, args: Record<string, unknown>) =>
    executeAction(catalog, { actionId, arguments: { projectId, ...args } });
  const readAction = async (
    actionId: string,
    args: Record<string, unknown>,
  ) => {
    const response = await action(actionId, args);
    expect(response.isError).not.toBe(true);
    const block = response.content[0];
    if (block?.type !== "text") throw new Error("Missing MCP response");
    return JSON.parse(block.text);
  };
  const startRun = (scenarioId: string) =>
    api
      .post(runPath)
      .set("Authorization", authorization)
      .query({ projectId })
      .send({ scenarioIds: [scenarioId] })
      .expect(201);

  beforeAll(async () => {
    await dbClient.user.create({
      data: { id: userId, email, name: "Scenario author" },
    });
    await dbClient.project.create({
      data: { id: projectId, ownerId: userId, name: projectId },
    });
  });
  afterAll(async () => {
    await dbClient.project.deleteMany({ where: { id: projectId } });
    await dbClient.user.deleteMany({ where: { id: userId } });
    await dbClient.$disconnect();
  });

  it("resolves issued keys across adapters and preserves run snapshots across prefix and name edits", async () => {
    const original = (
      await api
        .post(scenarioPath)
        .set("Authorization", authorization)
        .send({ projectId, title: "First scenario" })
        .expect(201)
    ).body;
    expect(original.scenarioKey).toBe("TMS-1");
    const firstRun = (await startRun(original.id)).body;
    await api
      .put(projectPath)
      .set("Authorization", authorization)
      .send({ scenarioKeyPrefix: "qat" })
      .expect(200);
    await api
      .put(projectPath)
      .set("Authorization", authorization)
      .send({ name: `${projectId}-renamed` })
      .expect(200);
    const current = await readAction("testportal-create-test-scenario", {
      title: "Second scenario",
    });
    expect(current.scenarioKey).toBe("QAT-2");

    const oldRun = (await startRun(original.id)).body;
    const newRun = (await startRun(current.id)).body;
    for (const [scenario, runIds] of [
      [original, [firstRun.id, oldRun.id]],
      [current, [newRun.id]],
    ] as const) {
      const expected = { id: scenario.id, scenarioKey: scenario.scenarioKey };
      const list = await api
        .get(scenarioPath)
        .set("Authorization", authorization)
        .query({ projectId, search: scenario.scenarioKey })
        .expect(200);
      expect(list.body.scenarios).toMatchObject([expected]);
      const detail = await api
        .get(`${scenarioPath}/${scenario.id}`)
        .set("Authorization", authorization)
        .query({ projectId })
        .expect(200);
      expect(detail.body).toMatchObject(expected);
      const mcpList = await readAction("testportal-list-test-scenarios", {
        scenarioKey: scenario.scenarioKey,
        sortField: "scenarioKey",
      });
      expect(mcpList.scenarios).toMatchObject([expected]);
      const mcpDetail = await readAction("testportal-get-test-scenario", {
        scenarioId: scenario.id,
      });
      expect(mcpDetail.scenario).toMatchObject(expected);

      const history = await readAction(
        "testportal-list-test-scenario-manual-runs",
        { scenarioId: scenario.id },
      );
      expect(history.runs.map((run: { id: string }) => run.id).sort()).toEqual(
        [...runIds].sort(),
      );
      for (const runId of runIds) {
        const run = await api
          .get(`${runPath}/${runId}`)
          .set("Authorization", authorization)
          .query({ projectId })
          .expect(200);
        expect(run.body.scenarios).toMatchObject([
          {
            sourceScenarioId: scenario.id,
            sourceScenarioKey: scenario.scenarioKey,
          },
        ]);
      }
    }

    for (const scenarioKey of ["QAT-3", null]) {
      const input = { scenarioKey, title: "Invalid edit" };
      await api
        .post(scenarioPath)
        .set("Authorization", authorization)
        .send({ projectId, ...input })
        .expect(400);
      await api
        .patch(`${scenarioPath}/${current.id}`)
        .set("Authorization", authorization)
        .query({ projectId })
        .send(input)
        .expect(400);
      expect(
        (await action("testportal-create-test-scenario", input)).isError,
      ).toBe(true);
      expect(
        (
          await action("testportal-update-test-scenario", {
            scenarioId: current.id,
            ...input,
          })
        ).isError,
      ).toBe(true);
    }
    const last = await dbClient.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    expect(last.lastScenarioNumber).toBe(2);
    expect(
      (
        await readAction("testportal-get-test-scenario", {
          scenarioId: current.id,
        })
      ).scenario,
    ).toMatchObject({ title: current.title, scenarioKey: current.scenarioKey });
  });
});
