// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import "@/test-utils/testEnv";
import { randomUUID } from "node:crypto";
import { jest } from "@jest/globals";
import { Prisma } from "@prisma/client";
import express from "express";
import request from "supertest";
import { dbClient } from "@/prisma/client";
import {
  hashTestScenarioMarkdown,
  renderTestScenarioMarkdown,
} from "@/lib/testScenarioMarkdown";
import { createActionCatalog } from "@/mcp/actionCatalog";
import { executeAction } from "@/mcp/actionExecution";
import { findAction } from "@/mcp/actionDiscovery";
import { specService } from "@/services/specService";
import { testScenarioModel } from "@/models/testScenarioModel";
import { testScenarioService } from "@/services/testScenarioService";
import { mcpTestScenarioHandler } from "@/handlers/mcpTestScenarioHandler";
import { manualTestRunCreationModel } from "@/models/manualTestRunCreationModel";
import { testScenarioOrganizationService as organization } from "@/services/testScenarioOrganizationService";
import { projectModel } from "@/models/projectModel";
import { TestScenarioNotFoundError } from "@/types/testScenarios";
import { jwtService } from "@/services/jwtService";
import organizationRouter from "@/routes/test-scenario-organization";
import scenarioRouter from "@/routes/test-scenarios";
import type {
  CreateTestScenarioParams,
  TestScenarioResponse,
} from "@/types/testScenarios";

// Run explicitly against an isolated PostgreSQL database with:
// TEST_DATABASE_URL="..." npm run test:integration -- --runTestsByPath __tests__/test-scenarios/testScenarioPostgresIntegration.test.ts
const postgresIntegrationEnabled =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1";
const describePostgres = postgresIntegrationEnabled ? describe : describe.skip;
const databaseUrl = process.env.DATABASE_URL ?? "";
const userId = randomUUID();
const projectId = randomUUID();
const otherUserId = randomUUID();
const otherProjectId = randomUUID();

async function createScenario(
  data: Omit<CreateTestScenarioParams, "projectId" | "createdById">,
): Promise<TestScenarioResponse> {
  const scenario = await testScenarioModel.create({
    projectId,
    createdById: userId,
    ...data,
  });

  if (!scenario) {
    throw new Error("Failed to create PostgreSQL integration scenario");
  }

  return scenario;
}

async function createScenarioFor(
  scopedProjectId: string,
  scopedUserId: string,
  data: Omit<CreateTestScenarioParams, "projectId" | "createdById">,
): Promise<TestScenarioResponse> {
  const scenario = await testScenarioModel.create({
    projectId: scopedProjectId,
    createdById: scopedUserId,
    ...data,
  });

  if (!scenario) {
    throw new Error("Failed to create scoped PostgreSQL integration scenario");
  }

  return scenario;
}

async function getScenario(scenarioId: string): Promise<TestScenarioResponse> {
  const scenario = await testScenarioModel.findById(scenarioId, projectId);
  if (!scenario) {
    throw new Error(`Scenario ${scenarioId} was not found`);
  }

  return scenario;
}

async function expectProjectionConsistency(
  scenario: TestScenarioResponse,
): Promise<void> {
  const expectedContent = renderTestScenarioMarkdown({
    title: scenario.title,
    details: scenario.details,
    priority: scenario.priority,
    relatedIssueUrl: scenario.relatedIssueUrl,
    preconditions: scenario.preconditions,
    testData: scenario.testData,
    steps: scenario.steps,

  });
  const persistedScenario = await dbClient.testScenario.findUnique({
    where: { id: scenario.id },
  });
  const persistedSteps = await dbClient.testScenarioStep.findMany({
    where: { testScenarioId: scenario.id },
    orderBy: { position: "asc" },
  });

  expect(scenario.contentMd).toBe(expectedContent);
  expect(scenario.contentMdHash).toBe(
    hashTestScenarioMarkdown(expectedContent),
  );
  expect(scenario.contentMdFormatVersion).toBe(1);
  expect(persistedScenario?.contentMd).toBe(expectedContent);
  expect(persistedScenario?.contentMdHash).toBe(
    hashTestScenarioMarkdown(expectedContent),
  );
  expect(persistedScenario?.contentMdFormatVersion).toBe(1);
  expect(
    persistedSteps.map(({ id, position, action, expectedResult }) => ({
      id,
      position,
      action,
      expectedResult,
    })),
  ).toEqual(scenario.steps);
}

describePostgres("test scenario PostgreSQL aggregate integration", () => {
  beforeAll(async () => {
    if (!databaseUrl.startsWith("postgresql://")) {
      throw new Error(
        "RUN_POSTGRES_INTEGRATION_TESTS=1 requires a PostgreSQL DATABASE_URL",
      );
    }

    await dbClient.user.create({
      data: {
        id: userId,
        name: "Test Scenario PostgreSQL Integration",
        email: `test-scenario-postgres-${userId}@example.test`,
      },
    });
    await dbClient.user.create({
      data: {
        id: otherUserId,
        name: "Other Test Scenario PostgreSQL Integration",
        email: `test-scenario-postgres-${otherUserId}@example.test`,
      },
    });
    await dbClient.project.create({
      data: {
        id: projectId,
        name: `Test Scenario PostgreSQL Integration ${projectId}`,
        ownerId: userId,
      },
    });
    await dbClient.project.create({
      data: {
        id: otherProjectId,
        name: `Other Test Scenario PostgreSQL Integration ${otherProjectId}`,
        ownerId: otherUserId,
      },
    });
  });

  beforeEach(async () => {
    await dbClient.testSuite.deleteMany({ where: { projectId: { in: [projectId, otherProjectId] } } });
    await dbClient.testScenarioFolder.deleteMany({ where: { projectId: { in: [projectId, otherProjectId] } } });
    await dbClient.testScenario.deleteMany({
      where: { projectId: { in: [projectId, otherProjectId] } },
    });
  });

  describe("MCP scenario run history", () => {
    async function historyFor(scenarioId: string): Promise<unknown> {
      const response = await executeAction(createActionCatalog(userId), {
        actionId: "testportal-list-test-scenario-manual-runs",
        arguments: { projectId, scenarioId, show: "all", period: "any_time" },
      });
      expect(response.isError).not.toBe(true);
      const content = response.content[0];
      if (content?.type !== "text") throw new Error("Expected MCP text content");
      return JSON.parse(content.text);
    }

    it("returns the saved run after its source scenario is deleted", async () => {
      const scenario = await createScenario({ title: "Deleted history source" });
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        scenarioIds: [scenario.id],
        executedById: userId,
      });
      if (!run) throw new Error("Expected a manual run");

      await testScenarioService.deleteScenario(scenario.id, projectId);
      expect(await testScenarioModel.findById(scenario.id, projectId)).toBeNull();

      expect(await historyFor(scenario.id)).toMatchObject({
        runs: [expect.objectContaining({ id: run.id, scenarioCount: 1 })],
        total: 1,
        page: 1,
        limit: 30,
        totalPages: 1,
      });
    });

    it("returns a successful empty page for an unknown source UUID", async () => {
      const scenario = await createScenario({ title: "Unrelated run source" });
      await expect(
        manualTestRunCreationModel.createFromCatalog({
          projectId,
          scenarioIds: [scenario.id],
          executedById: userId,
        }),
      ).resolves.not.toBeNull();

      expect(await historyFor(randomUUID())).toEqual({
        runs: [],
        total: 0,
        page: 1,
        limit: 30,
        totalPages: 0,
      });
    });
  });

  it("discovers Specs and preserves persisted evidence and manual runs across dispatcher unlink", async () => {
    const scenario = await createScenario({
      title: "Automation workflow",
      relatedIssueUrl: "https://example.test/authored",
      steps: [{ action: "Check", expectedResult: "Pass" }],
    });
    const otherScenario = await createScenario({ title: "Other association" });

    const stamp = new Date("2026-02-01T00:00:00Z");
    const prefix = `literal-${randomUUID()}`;
    const unused = await dbClient.spec.create({
      data: {
        projectId,
        key: `${prefix}%_\\unused`,
        title: "Unused",
        file: "unused.spec.ts",
        createdAt: stamp,
      },
    });
    const first = await dbClient.spec.create({
      data: {
        projectId,
        key: `${prefix}%_\\first`,
        title: "First",
        file: "first.spec.ts",
        createdAt: stamp,
      },
    });
    const second = await dbClient.spec.create({
      data: {
        projectId,
        key: `${prefix}%_\\second`,
        title: "Second",
        file: "second.spec.ts",
        createdAt: stamp,
      },
    });
    await dbClient.spec.create({
      data: {
        projectId,
        key: `${prefix}XXdecoy`,
        title: "Decoy",
        file: "decoy.spec.ts",
        createdAt: stamp,
      },
    });
    await dbClient.spec.create({
      data: {
        projectId: otherProjectId,
        key: `${prefix}%_\\foreign`,
        title: "Foreign",
        file: "foreign.spec.ts",
        createdAt: stamp,
      },
    });

    const execution = await dbClient.execution.create({
      data: {
        projectId,
        type: "e2e",
        name: prefix,
        environment: "test",
        version: "1",
        startedAt: stamp,
      },
    });
    const issue = await dbClient.issue.create({
      data: { projectId, name: prefix, category: "bug" },
    });
    for (const spec of [first, first, second]) {
      const result = await dbClient.result.create({
        data: {
          specId: spec.id,
          executionId: execution.id,
          retry: 0,
          status: "failed",
          duration: 1,
          startTime: stamp,
        },
      });
      const error = await dbClient.resultError.create({
        data: {
          resultId: result.id,
          type: "failure",
          message: "failed",
          callStack: [],
          location: "test",
        },
      });
      await dbClient.assumption.create({
        data: {
          resultErrorId: error.id,
          issueId: issue.id,
          isConfirmed: true,
          score: 1,
          madeBy: "test",
        },
      });
    }

    const catalog = createActionCatalog(userId);
    const discovery = findAction(catalog, {
      actionId: "testportal-list-specs",
    });
    expect(discovery.isError).not.toBe(true);

    const call = async (actionId: string, args: Record<string, unknown>) => {
      const response = await executeAction(catalog, {
        actionId: `testportal-${actionId}`,
        arguments: args,
      });
      expect(response.isError).not.toBe(true);
      const block = response.content[0];
      if (!block || block.type !== "text")
        throw new Error("Expected text response");
      return JSON.parse(block.text);
    };

    const beforeRuns = await testScenarioModel.automationCoverage({ projectId });
    const run = await call("start-manual-test-run", {
      projectId,
      scenarioIds: [scenario.id],
    });
    expect(run.executedById).toBe(userId);
    const runScenario = run.scenarios[0];
    expect(runScenario.sourceScenarioId).toBe(scenario.id);

    const updatedRun = await call("update-manual-test-run-scenario-result", {
      projectId,
      runId: run.id,
      scenarioId: runScenario.id,
      result: "passed",
    });
    expect(await testScenarioModel.automationCoverage({projectId})).toEqual(beforeRuns);
    expect(updatedRun.scenarios[0]).toMatchObject({
      result: "passed",
      resultById: userId,
    });

    const history = await call("list-test-scenario-manual-runs", {
      projectId,
      scenarioId: scenario.id,
      show: "all",
      period: "any_time",
    });
    expect(history.runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: run.id, passedCount: 1 }),
      ]),
    );

    const search = `${prefix}%_\\`;
    const listing = await call("list-specs", {
      projectId,
      search,
      page: 1,
      limit: 30,
    });
    expect(listing.total).toBe(3);
    expect(listing.specs.map((spec: { id: string }) => spec.id)).toEqual(
      [unused.id, first.id, second.id].sort().reverse(),
    );

    expect(
      (
        await specService.listSpecs({
          projectId,
          search: search.toUpperCase(),
          page: 1,
          limit: 2,
        })
      ).total,
    ).toBe(3);
    expect(
      (await specService.listSpecs({ projectId, search, page: 2, limit: 2 }))
        .specs,
    ).toHaveLength(1);
    expect(
      (await specService.listSpecs({ projectId, search: `${prefix}X` })).total,
    ).toBe(1);
    expect(
      listing.specs.filter((spec: { id: string }) => spec.id === first.id),
    ).toHaveLength(1);

    const ctx = { projectId, scenarioId: scenario.id };
    const initial = await call("get-test-scenario", ctx);
    expect(initial.scenario.relatedIssueUrl).toBe(
      "https://example.test/authored",
    );
    expect(initial.issueEvidence.total).toBe(0);

    for (const spec of [unused, first, second])
      await call("add-test-scenario-spec-link", { ...ctx, specId: spec.id });
    await call("add-test-scenario-spec-link", {
      projectId,
      scenarioId: otherScenario.id,
      specId: first.id,
    });
    expect((await call("list-test-scenario-spec-links", ctx)).total).toBe(3);
    const before = await call("get-test-scenario", ctx);
    expect(before.resultEvidence.total).toBe(3);
    expect(await testScenarioModel.automationCoverage({projectId})).toEqual({
      total: 2, automated: 0, manual: 2,
    });
    expect(before.issueEvidence.total).toBe(1);

    const snapshot = {
      scenarios: await dbClient.testScenario.findMany({
        where: { id: { in: [scenario.id, otherScenario.id] } },
        orderBy: { id: "asc" },
      }),
      specs: await dbClient.spec.findMany({
        where: { id: { in: [unused.id, first.id, second.id] } },
        orderBy: { id: "asc" },
      }),
      results: await dbClient.result.findMany({
        where: { executionId: execution.id },
        orderBy: { id: "asc" },
      }),
      errors: await dbClient.resultError.findMany({
        where: { result: { executionId: execution.id } },
        orderBy: { id: "asc" },
      }),
      assumptions: await dbClient.assumption.findMany({
        where: { issueId: issue.id },
        orderBy: { id: "asc" },
      }),
      issue: await dbClient.issue.findUnique({ where: { id: issue.id } }),
      run: await manualTestRunCreationModel.findById(projectId, run.id),
    };

    await call("remove-test-scenario-spec-link", { ...ctx, specId: first.id });
    const after = await call("get-test-scenario", ctx);
    expect(after.resultEvidence.total).toBe(1);
    expect(after.issueEvidence.total).toBe(1);

    expect(
      await dbClient.testScenario.findMany({
        where: { id: { in: [scenario.id, otherScenario.id] } },
        orderBy: { id: "asc" },
      }),
    ).toEqual(snapshot.scenarios);
    expect(
      await dbClient.spec.findMany({
        where: { id: { in: [unused.id, first.id, second.id] } },
        orderBy: { id: "asc" },
      }),
    ).toEqual(snapshot.specs);

    expect(
      await dbClient.result.findMany({
        where: { executionId: execution.id },
        orderBy: { id: "asc" },
      }),
    ).toEqual(snapshot.results);
    expect(
      await dbClient.resultError.findMany({
        where: { result: { executionId: execution.id } },
        orderBy: { id: "asc" },
      }),
    ).toEqual(snapshot.errors);
    expect(
      await dbClient.assumption.findMany({
        where: { issueId: issue.id },
        orderBy: { id: "asc" },
      }),
    ).toEqual(snapshot.assumptions);
    expect(
      await dbClient.issue.findUnique({ where: { id: issue.id } }),
    ).toEqual(snapshot.issue);

    expect(
      await manualTestRunCreationModel.findById(projectId, run.id),
    ).toEqual(snapshot.run);

    expect(
      await dbClient.testScenarioSpecLink.count({
        where: { testScenarioId: otherScenario.id, specId: first.id },
      }),
    ).toBe(1);
    expect((await call("list-test-scenario-spec-links", ctx)).total).toBe(2);
  });

  it("authors steps through MCP handlers with shared PostgreSQL persistence", async () => {
    const created = await createScenario({
      title: "MCP persisted step lifecycle",
      details: "Preserve scenario metadata",
      preconditions: "User is signed in",
      priority: "high",
      steps: [
        { action: "Open settings", expectedResult: "Settings are visible" },
        { action: "Choose profile" },
      ],
    });

    const spec = await dbClient.spec.create({
      data: {
        projectId,
        key: `MCP-${randomUUID()}`,
        title: "MCP linked evidence spec",
        file: "mcp-linked-evidence.spec.ts",
      },
    });
    await dbClient.testScenarioSpecLink.create({
      data: { testScenarioId: created.id, specId: spec.id },
    });
    const execution = await dbClient.execution.create({
      data: {
        projectId,
        type: "playwright",
        name: `MCP evidence ${randomUUID()}`,
        environment: "integration",
        version: "1",
        startedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    await dbClient.result.create({
      data: {
        specId: spec.id,
        executionId: execution.id,
        retry: 0,
        status: "passed",
        duration: 1,
        startTime: new Date("2026-01-01T00:00:00.000Z"),
      },
    });

    const manualRun = await manualTestRunCreationModel.createFromCatalog({
      projectId,
      scenarioIds: [created.id],
      executedById: userId,
    });
    if (!manualRun)
      throw new Error("Failed to create MCP lifecycle manual run");

    const evidenceBefore = await mcpTestScenarioHandler.getTestScenario({
      projectId,
      scenarioId: created.id,
    });
    const manualRunBefore = await manualTestRunCreationModel.findById(
      projectId,
      manualRun.id,
    );
    if (!manualRunBefore)
      throw new Error("Failed to retrieve MCP lifecycle manual run");

    const marked = await mcpTestScenarioHandler.updateTestScenario({
      projectId, actorId: created.createdById, scenarioId: created.id, isAutomated: true,
    });
    expect(marked.isAutomated).toBe(true);
    expect(await testScenarioModel.automationCoverage({projectId})).toEqual({total:1, automated:1, manual:0});
    const originalIds = created.steps.map(({ id }) => id);
    const firstOriginalId = originalIds[0];
    const secondOriginalId = originalIds[1];
    if (!firstOriginalId || !secondOriginalId) {
      throw new Error("Expected two initial scenario steps");
    }

    const appended = await mcpTestScenarioHandler.appendTestScenarioStep({
      projectId,
      scenarioId: created.id,
      action: "Save changes",
      expectedResult: "Changes are saved",
    });
    const appendedId = appended.steps[2]?.id;
    if (!appendedId) throw new Error("Expected appended step ID");
    expect(appended.isAutomated).toBe(true);
    expect(appended.steps.slice(0, 2).map(({ id }) => id)).toEqual(originalIds);

    const actionEdited = await mcpTestScenarioHandler.updateTestScenarioStep({
      projectId,
      scenarioId: created.id,
      stepId: firstOriginalId,
      action: "Open account settings",
    });
    expect(actionEdited.steps[0]).toMatchObject({
      id: originalIds[0],
      action: "Open account settings",
      expectedResult: "Settings are visible",
    });

    const cleared = await mcpTestScenarioHandler.updateTestScenarioStep({
      projectId,
      scenarioId: created.id,
      stepId: appendedId,
      expectedResult: null,
    });
    expect(cleared.steps[2]).toMatchObject({
      id: appendedId,
      action: "Save changes",
      expectedResult: null,
    });

    const reordered = await mcpTestScenarioHandler.reorderTestScenarioSteps({
      projectId,
      scenarioId: created.id,
      stepIds: [appendedId, secondOriginalId, firstOriginalId],
    });
    const deleted = await mcpTestScenarioHandler.deleteTestScenarioStep({
      projectId,
      scenarioId: created.id,
      stepId: secondOriginalId,
    });

    const persisted = await getScenario(created.id);
    const evidenceAfter = await mcpTestScenarioHandler.getTestScenario({
      projectId,
      scenarioId: created.id,
    });
    const manualRunAfter = await manualTestRunCreationModel.findById(
      projectId,
      manualRun.id,
    );

    expect(reordered.steps.map(({ id, position }) => [id, position])).toEqual([
      [appendedId, 0],
      [originalIds[1], 1],
      [originalIds[0], 2],
    ]);
    expect(deleted.steps.map(({ id, position }) => [id, position])).toEqual([
      [appendedId, 0],
      [originalIds[0], 1],
    ]);

    expect(persisted).toMatchObject({
      title: created.title,
      details: created.details,
      preconditions: created.preconditions,
      priority: created.priority,
    });
    expect(
      await dbClient.testScenarioSpecLink.findMany({
        where: { testScenarioId: created.id },
      }),
    ).toEqual([{ testScenarioId: created.id, specId: spec.id }]);
    expect(evidenceAfter.resultEvidence).toEqual(evidenceBefore.resultEvidence);
    expect(evidenceAfter.scenario).toMatchObject({
      id: created.id,
      steps: persisted.steps,
    });
    expect(manualRunAfter).toEqual(manualRunBefore);
    await expectProjectionConsistency(persisted);

    await expect(
      mcpTestScenarioHandler.appendTestScenarioStep({
        projectId: otherProjectId,
        scenarioId: created.id,
        action: "Wrong project",
      }),
    ).rejects.toThrow();
    expect(await getScenario(created.id)).toEqual(persisted);
  });

  afterAll(async () => {
    await dbClient.testScenario.deleteMany({
      where: { projectId: { in: [projectId, otherProjectId] } },
    });
    await dbClient.project.deleteMany({
      where: { id: { in: [projectId, otherProjectId] } },
    });
    await dbClient.user.deleteMany({
      where: { id: { in: [userId, otherUserId] } },
    });
    await dbClient.$disconnect();
  });

  it("keeps the coverage snapshot when the project is deleted after lookup", async () => {
    const project = await dbClient.project.create({
      data: { name: randomUUID(), ownerId: userId },
    });
    const scope = { projectId: project.id };
    const exists = projectModel.exists;
    const lookup = jest.spyOn(projectModel, "exists");
    try {
      await createScenarioFor(project.id, userId, {
        title: "Automated before deletion",
        isAutomated: true,
      });
      lookup.mockImplementationOnce(async (id, tx) => {
        const found = await exists(id, tx);
        // Commit the deletion on a separate connection before counting.
        await projectModel.deleteWithCascade(project.id);
        return found;
      });

      await expect(
        testScenarioService.automationCoverage(scope),
      ).resolves.toEqual({
        total: 1,
        automated: 1,
        manual: 0,
      });
      await expect(
        testScenarioService.automationCoverage(scope),
      ).rejects.toBeInstanceOf(TestScenarioNotFoundError);
    } finally {
      lookup.mockRestore();
      await dbClient.project.deleteMany({ where: { id: project.id } });
    }
  });

  it("keeps the suite options snapshot when the project is deleted after lookup", async () => {
    const app = express();
    app.use("/api", organizationRouter);
    const token = jwtService.generateAccessToken({
      userId,
      email: `${userId}@example.test`,
    });
    const project = await dbClient.project.create({
      data: { name: randomUUID(), ownerId: userId },
    });
    const read = () =>
      request(app)
        .get("/api/v2/test-suites/options")
        .set("Authorization", `Bearer ${token}`)
        .query({ projectId: project.id });
    const exists = projectModel.exists;
    const lookup = jest.spyOn(projectModel, "exists");
    try {
      await read().expect(200, []);
      const suite = await organization.createSuite({
        projectId: project.id,
        name: "Before deletion",
      });
      lookup.mockImplementationOnce(async (id, tx) => {
        const found = await exists(id, tx);
        // Commit on another connection before the suite query runs.
        await projectModel.deleteWithCascade(project.id);
        return found;
      });

      await read().expect(200, [{ id: suite.id, name: suite.name }]);
      await read().expect(404);
    } finally {
      lookup.mockRestore();
      await dbClient.project.deleteMany({ where: { id: project.id } });
    }
  });

  it("filters coverage and author counts by creation day in UTC, including both calendar boundaries", async () => {
    const app = express();
    app.use("/api", scenarioRouter);
    const token = jwtService.generateAccessToken({
      userId,
      email: `${userId}@example.test`,
    });
    const read = (endpoint: string, filters: Record<string, string>) =>
      request(app)
        .get(`/api/v2/test-scenarios/${endpoint}`)
        .set("Authorization", `Bearer ${token}`)
        .query({ projectId, ...filters });

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const day = 86_400_000;
    const add = async (
      offset: number,
      isAutomated: boolean,
      priority: "high" | "medium" | "low" = "high",
    ) => {
      const scenario = await createScenario({ title: String(offset), isAutomated, priority });
      // Updating a scenario today must not bring an older creation into the period.
      await dbClient.testScenario.update({
        where: { id: scenario.id },
        data: { createdAt: new Date(today.getTime() + offset) },
      });
    };
    await add(0, true);
    await add(-1, true, "medium");
    await add(-6 * day, true);
    await add(-6 * day - 1, false);
    await add(-10 * day, false, "low");
    await add(-29 * day, false);
    await add(-29 * day - 1, true);
    await add(day, false);

    const coverage = (period: string) => read("automation-coverage", { period });
    await coverage("1").expect(200, { total: 1, automated: 1, manual: 0 });
    await coverage("yesterday").expect(200, { total: 1, automated: 1, manual: 0 });
    await coverage("7").expect(200, { total: 3, automated: 3, manual: 0 });
    await coverage("30").expect(200, { total: 6, automated: 3, manual: 3 });
    await coverage("0").expect(400);
    await read("automation-coverage", {}).expect(200, { total: 8, automated: 4, manual: 4 });
    await read("automation-coverage", { period: "7", priority: "low" }).expect(200, {
      total: 0, automated: 0, manual: 0,
    });
    await read("automation-coverage", { period: "yesterday", priority: "high" }).expect(200, {
      total: 0, automated: 0, manual: 0,
    });
    const filters = { period: "30", priority: "high,medium" };
    await read("automation-coverage", { ...filters, createdByIds: userId }).expect(200, {
      total: 5, automated: 3, manual: 2,
    });
    const authors = await read("authors", filters).expect(200);
    expect(authors.body.authors).toEqual([
      expect.objectContaining({ id: userId, scenarioCount: 5 }),
    ]);
  });

  it("counts automation once per matching scenario across pages and memberships", async () => {
    const app = express();
    app.use("/api", scenarioRouter);
    const token = jwtService.generateAccessToken({
      userId,
      email: `${userId}@example.test`,
    });
    const path = "/api/v2/test-scenarios/automation-coverage";
    const read = (filters = {}) =>
      request(app)
        .get(path)
        .set("Authorization", `Bearer ${token}`)
        .query({ projectId, ...filters });
    await request(app).get(path).query({ projectId }).expect(401);
    await request(app)
      .get(path)
      .set("Authorization", `Bearer ${token}`)
      .expect(400);
    await read({ priority: "invalid" }).expect(400);
    await read({ page: 1 }).expect(400);
    await read({
      folderId: (
        await organization.createFolder({
          projectId: otherProjectId,
          name: "Other",
        })
      ).id,
    }).expect(404);
    await read({
      suiteId: (
        await organization.createSuite({
          projectId: otherProjectId,
          name: "Other",
        })
      ).id,
    }).expect(404);
    await createScenarioFor(otherProjectId, otherUserId, {
      title: "Hidden",
      isAutomated: true,
    });
    await read().expect(200, { total: 0, automated: 0, manual: 0 });
    const parent = await organization.createFolder({
      projectId,
      name: "Coverage",
    });
    const child = await organization.createFolder({
      projectId,
      name: "Child",
      parentId: parent.id,
    });
    const suite = await organization.createSuite({
      projectId,
      name: "Coverage",
    });
    const extra = await organization.createSuite({ projectId, name: "Second" });
    const tagIds = [randomUUID(), randomUUID()];
    await dbClient.scenarioTag.createMany({
      data: tagIds.map((id) => ({ id, projectId, name: id })),
    });
    for (let i = 0; i < 5; i++) {
      await createScenario({
        title: `Coverage ${i}`,
        isAutomated: i < 3,
        folderId: child.id,
        priority: i === 0 ? "medium" : "high",
        suiteIds: [suite.id, extra.id],
        tagIds: i === 0 ? tagIds : tagIds.slice(1),
      });
    }
    for (let i = 0; i < 26; i++) {
      await createScenarioFor(projectId, otherUserId, {
        title: `Outside ${i}`,
        priority: "low",
      });
    }
    const five = { total: 5, automated: 3, manual: 2 };
    const authorScope = {
      folderId: parent.id,
      suiteId: suite.id,
      priority: "medium,high",
      tagIds: tagIds.join(","),
    };
    const authors = await request(app)
      .get("/api/v2/test-scenarios/authors")
      .set("Authorization", `Bearer ${token}`)
      .query({ projectId, ...authorScope })
      .expect(200);
    expect(authors.body.authors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: userId, scenarioCount: five.total }),
        expect.objectContaining({ id: otherUserId, scenarioCount: 0 }),
      ]),
    );
    const filters = { ...authorScope, createdByIds: userId };
    await read().expect(200, { total: 31, automated: 3, manual: 28 });
    for (const [key, value] of Object.entries(filters))
      await read({ [key]: value }).expect(200, five);
    await read(filters).expect(200, five);
    await read({ ...filters, createdByIds: otherUserId }).expect(200, {
      total: 0,
      automated: 0,
      manual: 0,
    });
    await read({ folderId: parent.id, includeDescendants: false }).expect(200, {
      total: 0,
      automated: 0,
      manual: 0,
    });
    await read({ folderId: "unfiled" }).expect(200, {
      total: 26,
      automated: 0,
      manual: 26,
    });
  });

  it("filters literal titles within the project and paginates matching totals", async () => {
    const literal = await createScenario({
      title: "Login %_\\\\ markers",
      priority: "high",
    });
    const otherCreator = await createScenarioFor(projectId, otherUserId, {
      title: "Login from another creator",
    });
    await createScenario({
      title: "Mixed Case Checkout",
      details: "login appears only in details",
    });
    await createScenario({
      title: "Checkout action",
      steps: [{ action: "Login is only in a step" }],
    });
    await createScenarioFor(otherProjectId, otherUserId, {
      title: "Login foreign project",
    });

    const titleMatches = await testScenarioService.listScenarios({
      projectId,
      search: "  LOGIN  ",
      page: 1,
      limit: 1,
    });
    expect(titleMatches.total).toBe(2);
    expect(titleMatches.totalPages).toBe(2);
    expect(titleMatches.scenarios).toHaveLength(1);
    expect(
      titleMatches.scenarios.every(
        ({ projectId: resultProjectId }) => resultProjectId === projectId,
      ),
    ).toBe(true);

    const outOfRange = await testScenarioService.listScenarios({
      projectId,
      search: "login",
      page: 3,
      limit: 1,
    });
    expect(outOfRange.scenarios).toEqual([]);
    expect(outOfRange.total).toBe(2);

    const creatorMatches = await testScenarioService.listScenarios({
      projectId,
      search: "login",
      createdById: otherUserId,
    });
    expect(creatorMatches.total).toBe(1);
    expect(creatorMatches.scenarios[0]?.id).toBe(otherCreator.id);
    expect(creatorMatches.scenarios[0]?.createdBy).toEqual({
      id: otherUserId,
      name: "Other Test Scenario PostgreSQL Integration",
      email: `test-scenario-postgres-${otherUserId}@example.test`,
    });

    const literalMatches = await testScenarioService.listScenarios({
      projectId,
      search: "%_\\\\",
    });
    expect(literalMatches.total).toBe(1);
    expect(literalMatches.scenarios[0]?.id).toBe(literal.id);
    expect(literalMatches.scenarios[0]?.priority).toBe("high");

    const summaryKeys = Object.keys(literalMatches.scenarios[0] ?? {}).sort();
    expect(summaryKeys).toEqual([
      "createdAt",
      "createdBy",
      "createdById",
      "details",
      "folderId",
      "folderName",
      "id",
      "matchedSuiteId",
      "priority",
      "projectId",
      "scenarioKey",
      "tags",
      "title",
      "updatedAt",
    ]);
    expect(
      Object.keys(literalMatches.scenarios[0]?.createdBy ?? {}).sort(),
    ).toEqual(["email", "id", "name"]);
  });

  it("persists ordered steps with a generated key and rejects caller keys and null priorities", async () => {
    const catalog = createActionCatalog(userId);
    const createId = "testportal-create-test-scenario";
    const updateId = "testportal-update-test-scenario";
    const getId = "testportal-get-test-scenario";

    const action = (actionId: string, args: Record<string, unknown>) =>
      executeAction(catalog, { actionId, arguments: { projectId, ...args } });
    const read = async (actionId: string, args: Record<string, unknown>) => {
      const result = await action(actionId, args);
      expect(result.isError).not.toBe(true);
      const block = result.content[0];
      if (block?.type !== "text") throw new Error("Expected text response");
      return JSON.parse(block.text);
    };

    const steps = [
      {
        action: "Open checkout",
        expectedResult: "The checkout form is displayed",
      },
      {
        action: "Wait for the session to expire",
        expectedResult: "The session expires",
      },
      { action: "Submit payment", expectedResult: "Payment is rejected" },
    ];
    const args = {
      title: "Expired checkout",
      details: "Guest checkout",
      steps,
    };

    const created = await read(createId, args);
    expect(created).toMatchObject({
      scenarioKey: expect.stringMatching(/^TMS-\d+$/),
      priority: "medium",
    });
    expect(created.steps).toEqual(
      steps.map((step, position) => ({
        ...step,
        position,
        id: expect.any(String),
      })),
    );

    const scenarioId = created.id;
    const updated = await read(updateId, {
      scenarioId,
      title: "Expired checkout session",
    });
    expect(updated).toMatchObject({
      scenarioKey: created.scenarioKey,
      priority: "medium",
      details: args.details,
      steps: created.steps,
    });

    for (const rejected of [
      { scenarioKey: "CHECKOUT-42" },
      { scenarioKey: null },
      { priority: null },
    ]) {
      expect((await action(createId, { ...args, ...rejected })).isError).toBe(
        true,
      );
      expect(
        (
          await action(updateId, {
            scenarioId,
            title: "Should not persist",
            ...rejected,
          })
        ).isError,
      ).toBe(true);
    }

    expect(await dbClient.testScenario.count({ where: { projectId } })).toBe(1);
    expect((await read(getId, { scenarioId })).scenario).toEqual(updated);
  });

  it("attributes discovered field and step edits to the editor and rejects actor overrides", async () => {
    const scenario = await createScenario({
      title: "Checkout",
      details: "Preserve this",
      steps: [{ action: "Open" }, { action: "Submit" }],
    });
    const suite = await organization.createSuite({
      projectId,
      name: "Checkout regression",
    });
    await organization.mutateMembers({
      projectId,
      suiteId: suite.id,
      scenarioIds: [scenario.id],
      operation: "add",
    });

    const catalog = createActionCatalog(otherUserId);
    const editField = "testportal-update-test-scenario";
    const editStep = "testportal-update-test-scenario-step";
    const getDetail = "testportal-get-test-scenario";
    const call = (actionId: string, args: Record<string, unknown> = {}) =>
      executeAction(catalog, {
        actionId,
        arguments: { projectId, scenarioId: scenario.id, ...args },
      });
    const detail = async (): Promise<TestScenarioResponse> => {
      const result = await call(getDetail);
      expect(result.isError).not.toBe(true);
      const block = result.content[0];
      if (block?.type !== "text") throw new Error("Expected text response");
      return JSON.parse(block.text).scenario;
    };

    for (const actionId of [editField, editStep, getDetail]) {
      expect(findAction(catalog, { actionId }).isError).not.toBe(true);
    }

    const initial = await detail();

    expect((await call(editField, { priority: "high" })).isError).not.toBe(
      true,
    );
    const afterField = await detail();
    expect(afterField).toMatchObject({
      createdById: userId,
      updatedBy: { id: otherUserId },
      revision: initial.revision + 1,
      priority: "high",
      details: initial.details,
      steps: initial.steps,
      suites: [{ id: suite.id, name: suite.name }],
    });

    const step = afterField.steps[1];
    if (!step) throw new Error("Expected the saved second step");
    const expectedResult = "Payment is accepted";
    expect(
      (await call(editStep, { stepId: step.id, expectedResult })).isError,
    ).not.toBe(true);
    const afterStep = await detail();
    expect(afterStep).toMatchObject({
      createdById: userId,
      updatedBy: { id: otherUserId },
      revision: afterField.revision + 1,
      priority: "high",
      steps: [afterField.steps[0], { ...step, expectedResult }],
      suites: afterField.suites,
    });
    await expectProjectionConsistency(afterStep);

    expect(
      (await call(editField, { priority: "low", actorId: userId })).isError,
    ).toBe(true);
    expect(
      (
        await call(editStep, {
          stepId: step.id,
          expectedResult: "Rejected",
          updatedById: userId,
        })
      ).isError,
    ).toBe(true);
    expect(await detail()).toEqual(afterStep);
  });

  it("matches REST when the discovered action filters by authors and priorities", async () => {
    const folder = await organization.createFolder({
      projectId,
      name: "Payments",
    });
    const first = await createScenario({
      title: "Checkout A",
      priority: "high",
      folderId: folder.id,
    });
    const second = await createScenarioFor(projectId, otherUserId, {
      title: "Checkout B",
      priority: "medium",
      folderId: folder.id,
    });
    await createScenario({
      title: "Checkout C",
      priority: "low",
      folderId: folder.id,
    });
    await createScenario({ title: "Checkout D", priority: "high" });

    const app = express();
    app.use("/api", scenarioRouter);
    const token = jwtService.generateAccessToken({
      userId,
      email: `test-scenario-postgres-${userId}@example.test`,
    });

    const catalog = createActionCatalog(userId);
    const actionId = "testportal-list-test-scenarios";
    const discovery = findAction(catalog, { actionId });
    expect(discovery.isError).not.toBe(true);
    expect(discovery.content[0]?.text).toContain("createdByIds");
    expect(discovery.content[0]?.text).toContain("priority");

    const filters = {
      projectId,
      folderId: folder.id,
      search: "checkout",
      createdByIds: `${userId},${otherUserId}`,
      priority: "high,medium",
      limit: 1,
    };

    await dbClient.testScenario.update({
      where: { id: first.id },
      data: { updatedAt: new Date("2026-12-07T14:35:08Z") },
    });
    await dbClient.testScenario.update({
      where: { id: second.id },
      data: { updatedAt: new Date("2026-12-07T14:35:52Z") },
    });
    for (const { order, pageNumber, expected } of [
      { order: { sort: "title_asc" }, pageNumber: 1, expected: first },
      { order: { sort: "title_asc" }, pageNumber: 2, expected: second },
      { order: { sortField: "updatedAt" }, pageNumber: 1, expected: second },
      { order: { sortField: "updatedAt" }, pageNumber: 2, expected: first },
    ]) {
      const args = { ...filters, ...order, page: pageNumber };
      const result = await executeAction(catalog, {
        actionId,
        arguments: args,
      });
      expect(result.isError).not.toBe(true);
      const rest = await request(app)
        .get("/api/v2/test-scenarios")
        .set("Authorization", `Bearer ${token}`)
        .query(args)
        .expect(200);
      const block = result.content[0];
      if (block?.type !== "text") throw new Error("Expected text response");
      const page = JSON.parse(block.text);
      expect(page).toEqual(rest.body);
      expect(page).toMatchObject({
        total: 2,
        totalPages: 2,
        scenarios: [{ id: expected.id }],
      });
    }

    for (const invalid of [
      { createdByIds: "bad" },
      { createdByIds: `${userId},${userId.toUpperCase()}` },
      { createdById: userId },
      { priority: "high,urgent" },
    ]) {
      const args = { ...filters, ...invalid };
      expect(
        (await executeAction(catalog, { actionId, arguments: args })).isError,
      ).toBe(true);
      await request(app)
        .get("/api/v2/test-scenarios")
        .set("Authorization", `Bearer ${token}`)
        .query(args)
        .expect(400);
    }
  });

  it("combines column filters and sorts summaries by displayed folder paths before pagination", async () => {
    const root = await organization.createFolder({ projectId, name: "Root" });
    const child = await organization.createFolder({ projectId, name: "Child", parentId: root.id });
    const nested = await createScenario({ title: "Alpha nested", details: "Special detail", folderId: child.id });
    const nestedSecond = await createScenario({ title: "Alpha second", details: "Special detail", folderId: child.id });
    const unfiled = await createScenario({ title: "Beta unfiled", details: "Special detail" });
    await createScenarioFor(otherProjectId, otherUserId, { title: "Alpha foreign", folderId: (await organization.createFolder({ projectId: otherProjectId, name: "Root" })).id });

    const combined = await testScenarioService.listScenarios({
      projectId,
      scenarioKey: "tms-",
      title: "ALPHA",
      details: "special",
      createdBy: "test-scenario-postgres-",
      sortField: "title",
      sortDirection: "asc",
      page: 1,
      limit: 1,
    });
    expect(combined.total).toBe(2);
    expect(combined.totalPages).toBe(2);
    expect(combined.scenarios.map(({ id }) => id)).toEqual([nested.id]);
    const combinedSecondPage = await testScenarioService.listScenarios({ projectId, scenarioKey: "tms-", title: "ALPHA", details: "special", createdBy: "test-scenario-postgres-", sortField: "title", sortDirection: "asc", page: 2, limit: 1 });
    expect(combinedSecondPage.scenarios.map(({ id }) => id)).toEqual([nestedSecond.id]);

    const nestedPath = await testScenarioService.listScenarios({ projectId, folder: "root / child", sortField: "title", sortDirection: "asc" });
    expect(nestedPath.scenarios.map(({ id }) => id)).toEqual([nested.id, nestedSecond.id]);
    const unfiledPath = await testScenarioService.listScenarios({ projectId, folder: " UNFILED " });
    expect(unfiledPath.scenarios.map(({ id }) => id)).toEqual([unfiled.id]);

    const folderOrder = await testScenarioService.listScenarios({ projectId, sortField: "folder", sortDirection: "asc" });
    expect(folderOrder.scenarios.map(({ id }) => id)).toEqual([...([nested.id, nestedSecond.id].sort()), unfiled.id]);
  });

  it("sorts every supported column in both directions with stable defaults", async () => {
    const alphaFolder = await organization.createFolder({ projectId, name: "Alpha folder" });
    const alpha = await createScenario({ title: "Alpha", details: "A detail", folderId: alphaFolder.id });
    const zeta = await createScenarioFor(projectId, otherUserId, { title: "Zeta", details: "Z detail" });
    await dbClient.testScenario.update({ where: { id: alpha.id }, data: { createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-02T00:00:00Z") } });
    await dbClient.testScenario.update({ where: { id: zeta.id }, data: { createdAt: new Date("2026-01-03T00:00:00Z"), updatedAt: new Date("2026-01-04T00:00:00Z") } });

    for (const field of ["scenarioKey", "title", "details", "createdAt", "updatedAt"] as const) {
      const ascending = await testScenarioService.listScenarios({ projectId, sortField: field, sortDirection: "asc" });
      expect(ascending.scenarios.map(({ id }) => id)).toEqual([alpha.id, zeta.id]);
      const descending = await testScenarioService.listScenarios({ projectId, sortField: field, sortDirection: "desc" });
      expect(descending.scenarios.map(({ id }) => id)).toEqual([zeta.id, alpha.id]);
    }
    const creatorAscending = await testScenarioService.listScenarios({ projectId, sortField: "createdBy", sortDirection: "asc" });
    expect(creatorAscending.scenarios.map(({ id }) => id)).toEqual([zeta.id, alpha.id]);
    const creatorDescending = await testScenarioService.listScenarios({ projectId, sortField: "createdBy", sortDirection: "desc" });
    expect(creatorDescending.scenarios.map(({ id }) => id)).toEqual([alpha.id, zeta.id]);
    const folderAscending = await testScenarioService.listScenarios({ projectId, sortField: "folder", sortDirection: "asc" });
    expect(folderAscending.scenarios.map(({ id }) => id)).toEqual([alpha.id, zeta.id]);
    const folderDescending = await testScenarioService.listScenarios({ projectId, sortField: "folder", sortDirection: "desc" });
    expect(folderDescending.scenarios.map(({ id }) => id)).toEqual([zeta.id, alpha.id]);
    const defaultOrder = await testScenarioService.listScenarios({ projectId });
    expect(defaultOrder.scenarios.map(({ id }) => id)).toEqual([zeta.id, alpha.id]);
  });

  it.each([
    {
      name: "numeric keys",
      prefixes: ["TMS", "TMS", "TMS", "TMS", "TMS", "TMS", "TMS"],
      limit: 2,
      selected: [8, 12, 13, 14],
      ascending: [["TMS-8", "TMS-12"], ["TMS-13", "TMS-14"]],
      descending: [["TMS-14", "TMS-13"], ["TMS-12", "TMS-8"]],
    },
    {
      name: "mixed prefixes and numeric keys",
      prefixes: ["TMM", "EMM", "EMM", "TMM", "TMM", "TMM"],
      limit: 3,
      selected: [8, 9, 10, 12, 13],
      ascending: [["EMM-9", "EMM-10", "TMM-8"], ["TMM-12", "TMM-13"]],
      descending: [["TMM-13", "TMM-12", "TMM-8"], ["EMM-10", "EMM-9"]],
    },
  ])("orders $name across filtered pages", async ({
    prefixes, selected, limit, ascending, descending,
  }) => {
    const project = await dbClient.project.create({
      data: {
        name: `Numeric key order ${randomUUID()}`,
        ownerId: userId,
        lastScenarioNumber: 7,
      },
    });

    try {
      let currentPrefix = project.scenarioKeyPrefix;
      for (const [index, prefix] of prefixes.entries()) {
        if (prefix !== currentPrefix) {
          await dbClient.project.update({
            where: { id: project.id },
            data: { scenarioKeyPrefix: prefix },
          });
          currentPrefix = prefix;
        }
        const number = index + 8;
        await createScenarioFor(project.id, userId, {
          title: selected.includes(number) ? `Selected ${number}` : `Excluded ${number}`,
        });
      }

      for (const direction of ["asc", "desc", undefined] as const) {
        const pages = direction === "asc" ? ascending : descending;
        for (const [index, keys] of pages.entries()) {
          const result = await testScenarioService.listScenarios({
            projectId: project.id,
            title: "Selected",
            sortField: "scenarioKey",
            ...(direction && { sortDirection: direction }),
            page: index + 1,
            limit,
          });
          expect(result).toMatchObject({ total: selected.length, totalPages: 2 });
          expect(result.scenarios.map(({ scenarioKey }) => scenarioKey)).toEqual(keys);
        }
      }
    } finally {
      await dbClient.project.delete({ where: { id: project.id } });
    }
  });

  it("orders generated keys and nullable details with stable ID ties", async () => {
    const keyed = await createScenario({ title: "Nullable keyed", details: "Present" });
    const noKey = await createScenario({ title: "Nullable without key" });
    const tiedFirst = await createScenario({ title: "Tie" });
    const tiedSecond = await createScenario({ title: "Tie" });

    const keyAscending = await testScenarioService.listScenarios({ projectId, title: "Nullable", sortField: "scenarioKey", sortDirection: "asc" });
    expect(keyAscending.scenarios.map(({ id }) => id)).toEqual([keyed.id, noKey.id]);
    const keyDescending = await testScenarioService.listScenarios({ projectId, title: "Nullable", sortField: "scenarioKey", sortDirection: "desc" });
    expect(keyDescending.scenarios.map(({ id }) => id)).toEqual([noKey.id, keyed.id]);
    const detailsAscending = await testScenarioService.listScenarios({ projectId, title: "Nullable", sortField: "details", sortDirection: "asc" });
    expect(detailsAscending.scenarios.map(({ id }) => id)).toEqual([keyed.id, noKey.id]);
    const titleTies = await testScenarioService.listScenarios({ projectId, title: "Tie", sortField: "title", sortDirection: "asc" });
    expect(titleTies.scenarios.map(({ id }) => id)).toEqual([tiedFirst.id, tiedSecond.id].sort());
  });

  it("searches generated keys case-insensitively without duplicating overlapping title matches", async () => {
    const keyOnly = await createScenario({ title: "Payment history" });
    const overlap = await createScenario({ title: "Checkout flow" });
    await testScenarioModel.update(overlap.id, projectId, { title: `Checkout ${overlap.scenarioKey} flow` });
    const otherCreator = await createScenarioFor(projectId, otherUserId, { title: "Refund flow" });
    await createScenarioFor(otherProjectId, otherUserId, { title: "Foreign key lookup" });
    const literalTitle = await createScenario({ title: "R%_\\\\-alpha" });
    await createScenario({ title: "Billing details only", details: "PAY-Case-42 appears only in details" });

    const keyMatches = await testScenarioService.listScenarios({ projectId, search: keyOnly.scenarioKey.toLowerCase() });
    expect(keyMatches.scenarios.map(({ id }) => id)).toEqual([keyOnly.id]);
    const overlapMatches = await testScenarioService.listScenarios({ projectId, search: overlap.scenarioKey.toLowerCase() });
    expect(overlapMatches.total).toBe(1);
    expect(overlapMatches.scenarios[0]?.id).toBe(overlap.id);
    const creatorMatches = await testScenarioService.listScenarios({ projectId, search: "TMS-", createdById: otherUserId });
    expect(creatorMatches.total).toBe(1);
    expect(creatorMatches.scenarios[0]?.id).toBe(otherCreator.id);
    const literalMatches = await testScenarioService.listScenarios({ projectId, search: "R%_\\\\" });
    expect(literalMatches.scenarios.map(({ id }) => id)).toEqual([literalTitle.id]);
    const detailsOnly = await testScenarioService.listScenarios({ projectId, search: "PAY-Case-42 appears only in details" });
    expect(detailsOnly.total).toBe(0);
  });

  it("uses deterministic tie-breakers for every supported sort", async () => {
    const first = await createScenario({ title: "Sort first" });
    const second = await createScenario({ title: "Sort second" });
    const sameTimestamp = new Date("2026-01-01T00:00:00.000Z");

    await dbClient.testScenario.updateMany({
      where: { id: { in: [first.id, second.id] } },
      data: { createdAt: sameTimestamp, updatedAt: sameTimestamp },
    });

    const createdOrder = await testScenarioModel.listSummaries({
      projectId,
      search: "Sort",
      sort: "recently_created",
    });
    expect(createdOrder.scenarios.map(({ id }) => id)).toEqual(
      [first.id, second.id].sort().reverse(),
    );

    const updatedOrder = await testScenarioModel.listSummaries({
      projectId,
      search: "Sort",
      sort: "recently_updated",
    });
    expect(updatedOrder.scenarios.map(({ id }) => id)).toEqual(
      [first.id, second.id].sort().reverse(),
    );

    await dbClient.testScenario.updateMany({
      where: { id: { in: [first.id, second.id] } },
      data: { title: "Same sort title" },
    });
    const titleOrder = await testScenarioModel.listSummaries({
      projectId,
      search: "Same sort title",
      sort: "title_asc",
    });
    expect(titleOrder.scenarios.map(({ id }) => id)).toEqual(
      [first.id, second.id].sort(),
    );
  });

  it("serializes concurrent appends into distinct dense positions", async () => {
    const scenario = await createScenario({ title: "Concurrent appends" });
    const actions = [
      "Open login",
      "Enter credentials",
      "Submit form",
      "Verify dashboard",
    ];

    const appendResults = await Promise.all(
      actions.map((action) =>
        testScenarioModel.appendStep({
          scenarioId: scenario.id,
          projectId,
          action,
        }),
      ),
    );

    expect(appendResults.every((result) => result !== null)).toBe(true);
    const finalScenario = await getScenario(scenario.id);
    expect(finalScenario.steps).toHaveLength(actions.length);
    expect(finalScenario.steps.map(({ position }) => position)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(new Set(finalScenario.steps.map(({ id }) => id)).size).toBe(
      actions.length,
    );
    expect(finalScenario.steps.map(({ action }) => action).sort()).toEqual(
      [...actions].sort(),
    );
    await expectProjectionConsistency(finalScenario);
  });

  it("preserves concurrent appends alongside an unrelated scenario-field edit", async () => {
    const scenario = await createScenario({
      title: "Concurrent append and metadata edit",
      steps: [{ action: "Initial" }],
    });

    const [firstAppend, secondAppend, metadataEdit] = await Promise.all([
      testScenarioService.appendStep({
        scenarioId: scenario.id,
        projectId,
        action: "Concurrent one",
      }),
      testScenarioService.appendStep({
        scenarioId: scenario.id,
        projectId,
        action: "Concurrent two",
      }),
      testScenarioService.updateScenario({
        scenarioId: scenario.id,
        projectId,
        details: "Metadata edit survives appends",
      }),
    ]);

    expect(firstAppend.steps.length).toBeGreaterThanOrEqual(2);
    expect(secondAppend.steps.length).toBeGreaterThanOrEqual(2);
    expect(metadataEdit.details).toBe("Metadata edit survives appends");

    const finalScenario = await getScenario(scenario.id);
    expect(finalScenario.details).toBe("Metadata edit survives appends");
    expect(finalScenario.steps).toHaveLength(3);
    expect(finalScenario.steps.map(({ position }) => position)).toEqual([
      0, 1, 2,
    ]);
    expect(finalScenario.steps.map(({ action }) => action).sort()).toEqual([
      "Concurrent one",
      "Concurrent two",
      "Initial",
    ]);
    await expectProjectionConsistency(finalScenario);
  });

  it("keeps append and reorder races lossless", async () => {
    const scenario = await createScenario({
      title: "Reorder versus append",
      steps: [{ action: "First" }, { action: "Second" }, { action: "Third" }],
    });
    const requestedOrder = [...scenario.steps].reverse().map(({ id }) => id);

    const [reorderResult, appendResult] = await Promise.all([
      testScenarioModel.reorderSteps({
        scenarioId: scenario.id,
        projectId,
        stepIds: requestedOrder,
      }),
      testScenarioModel.appendStep({
        scenarioId: scenario.id,
        projectId,
        action: "Appended",
      }),
    ]);

    expect(reorderResult.kind).not.toBe("not-found");
    expect(appendResult).not.toBeNull();
    const finalScenario = await getScenario(scenario.id);
    expect(finalScenario.steps.map(({ position }) => position)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(finalScenario.steps.map(({ action }) => action).sort()).toEqual(
      ["First", "Second", "Third", "Appended"].sort(),
    );
    await expectProjectionConsistency(finalScenario);
  });

  it("rejects stale step membership atomically after a persisted append", async () => {
    const scenario = await createScenario({
      title: "Stale reorder membership",
      steps: [{ action: "Existing" }],
    });
    const staleIds = scenario.steps.map(({ id }) => id);
    const appended = await testScenarioModel.appendStep({
      scenarioId: scenario.id,
      projectId,
      action: "Added after the client read",
    });
    if (!appended) throw new Error("Failed to append stale reorder fixture");

    const beforeRejectedReorder = await getScenario(scenario.id);

    await expect(
      testScenarioModel.reorderSteps({
        scenarioId: scenario.id,
        projectId,
        stepIds: staleIds,
      }),
    ).resolves.toMatchObject({ kind: "invalid-order" });

    const afterRejectedReorder = await getScenario(scenario.id);
    expect(afterRejectedReorder).toEqual(beforeRejectedReorder);
    await expectProjectionConsistency(afterRejectedReorder);
  });

  it("keeps delete and reorder races lossless", async () => {
    const scenario = await createScenario({
      title: "Reorder versus delete",
      steps: [
        { action: "Keep first" },
        { action: "Delete me" },
        { action: "Keep last" },
      ],
    });
    const deletedStepId = scenario.steps[1]?.id;
    if (!deletedStepId) {
      throw new Error("Expected a middle step for the race test");
    }
    const requestedOrder = [...scenario.steps].reverse().map(({ id }) => id);

    const [reorderResult, deleteResult] = await Promise.all([
      testScenarioModel.reorderSteps({
        scenarioId: scenario.id,
        projectId,
        stepIds: requestedOrder,
      }),
      testScenarioModel.deleteStep({
        scenarioId: scenario.id,
        projectId,
        stepId: deletedStepId,
      }),
    ]);

    expect(reorderResult.kind).not.toBe("not-found");
    expect(deleteResult).not.toBeNull();
    const finalScenario = await getScenario(scenario.id);
    expect(finalScenario.steps.map(({ id }) => id)).not.toContain(
      deletedStepId,
    );
    expect(finalScenario.steps.map(({ action }) => action).sort()).toEqual(
      ["Keep first", "Keep last"].sort(),
    );
    expect(finalScenario.steps.map(({ position }) => position)).toEqual([0, 1]);
    await expectProjectionConsistency(finalScenario);
  });

  it("rolls back structured, step, and projection changes after a transaction failure", async () => {
    const scenario = await createScenario({
      title: "Rollback",
      details: "Before",
      steps: [{ action: "Stable" }],
    });
    const before = await getScenario(scenario.id);

    await expect(
      dbClient.$transaction(async (tx) => {
        const updated = await testScenarioModel.appendStep(
          {
            scenarioId: scenario.id,
            projectId,
            action: "Must roll back",
          },
          tx,
        );
        expect(updated?.steps.map(({ action }) => action)).toContain(
          "Must roll back",
        );
        await tx.$executeRaw(Prisma.sql`SELECT 1 / 0`);
      }),
    ).rejects.toThrow();

    const after = await getScenario(scenario.id);
    expect(after).toEqual(before);
    await expectProjectionConsistency(after);
  });

  it("keeps structured fields, ordered steps, generated Markdown, and hash consistent", async () => {
    const scenario = await createScenario({
      title: "Unicode checkout ✅",
      details: "Line one\r\nLine two",
      priority: "high",
      relatedIssueUrl: "https://example.test/issue/20",
      preconditions: "A signed-in customer exists",
      testData: "Card ending in 4242",

      steps: [
        {
          action: "Enter shipping address\r\nusing valid data",
          expectedResult: "Address is accepted",
        },
        {
          action: "Pay with the test card",
          expectedResult: "Payment succeeds",
        },
      ],
    });

    const persisted = await getScenario(scenario.id);
    expect(persisted).toMatchObject({
      title: scenario.title,
      details: "Line one\r\nLine two",
      priority: scenario.priority,
    relatedIssueUrl: scenario.relatedIssueUrl,
      preconditions: scenario.preconditions,
      testData: scenario.testData,

    });
    expect(persisted.steps).toEqual(scenario.steps);
    expect(persisted.contentMd).not.toMatch(/\r/);
    expect(persisted.contentMd.endsWith("\n")).toBe(true);
    await expectProjectionConsistency(persisted);
  });

  it.each(["REST", "MCP"] as const)("enforces folder depth through %s", async (transport) => {
    const app = express();
    app.use(express.json());
    app.use("/api", organizationRouter);
    const token = jwtService.generateAccessToken({
      userId,
      email: `test-scenario-postgres-${userId}@example.test`,
    });
    const api = request(app);
    const catalog = createActionCatalog(userId);
    async function call(
      operation: "create" | "update" | "list",
      args: Record<string, unknown> = {},
      folderId?: string,
      valid = true,
    ) {
      if (transport === "MCP") {
        const action = operation === "list"
          ? "testportal-list-test-scenario-folders"
          : `testportal-${operation}-test-scenario-folder`;
        const result = await executeAction(catalog, {
          actionId: action,
          arguments: { projectId, ...args, ...(folderId ? { folderId } : {}) },
        });
        const first = result.content[0];
        if (first?.type !== "text") throw new Error("Expected MCP text");
        expect(result.isError === true).toBe(!valid);
        if (!valid) {
          expect(first.text).toContain("Folder depth cannot exceed three levels");
          return;
        }
        return JSON.parse(first.text);
      }

      const path = "/api/v2/test-scenario-folders";
      const response = operation === "create"
        ? api.post(path).send({ projectId, ...args })
        : operation === "update"
          ? api.patch(`${path}/${folderId}`).query({ projectId }).send(args)
          : api.get(path).query({ projectId });
      return (await response
        .set("Authorization", `Bearer ${token}`)
        .expect(valid ? (operation === "create" ? 201 : 200) : 400)).body;
    }

    const root = await call("create", { name: "Root" });
    const child = await call("create", { name: "Child", parentId: root.id });
    const third = await call("create", { name: "Third", parentId: child.id });
    expect(third.parentId).toBe(child.id);
    await call("create", { name: "Fourth", parentId: third.id }, undefined, false);

    const moving = await call("create", { name: "Moving" });
    const descendant = await call("create", { name: "Descendant", parentId: moving.id });
    await call("update", { parentId: child.id }, moving.id, false);
    expect(await call("update", { parentId: root.id }, moving.id)).toMatchObject({
      parentId: root.id,
    });

    const legacy = await dbClient.testScenarioFolder.create({
      data: { projectId, name: "Legacy fourth", parentId: third.id },
    });
    expect(await call("update", {
      name: "Still readable",
      parentId: third.id.toUpperCase(),
    }, legacy.id)).toMatchObject({ name: "Still readable", parentId: third.id });
    expect(await call("list")).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: root.id, children: expect.arrayContaining([
        expect.objectContaining({ id: child.id, children: [expect.objectContaining({
          id: third.id,
          children: [expect.objectContaining({ id: legacy.id, name: "Still readable" })],
        })] }),
        expect.objectContaining({ id: moving.id, children: [expect.objectContaining({ id: descendant.id })] }),
      ]) }),
    ]));
  });

  it("executes organization workflows and list filters through the MCP catalog", async () => {
    const catalog = createActionCatalog(otherUserId);
    const call = async (actionId: string, args: Record<string, unknown>) => {
      const result = await executeAction(catalog, {
        actionId: `testportal-${actionId}`,
        arguments: { projectId, ...args },
      });
      const first = result.content[0];
      if (!first || first.type !== "text") throw new Error("Expected MCP text");
      return {
        error: result.isError === true,
        data: result.isError ? first.text : JSON.parse(first.text),
      };
    };

    const folderDescription = "Checkout scenarios for Payments";
    const root = (
      await call("create-test-scenario-folder", {
        name: "MCP root",
        description: `  ${folderDescription}  `,
      })
    ).data;
    expect(root.description).toBe(folderDescription);
    const child = (
      await call("create-test-scenario-folder", {
        name: "Child",
        parentId: root.id,
      })
    ).data;

    expect((await call("list-test-scenario-folders", {})).data).toMatchObject([
      {
        id: root.id,
        description: folderDescription,
        children: [{ id: child.id, description: null }],
      },
    ]);
    expect((await call("update-test-scenario-folder", {
      folderId: root.id,
      description: null,
    })).data).toMatchObject({ description: null });
    expect((await call("list-test-scenario-folders", {})).data).toMatchObject([
      { id: root.id, description: null },
    ]);
    expect(
      (
        await call("update-test-scenario-folder", {
          folderId: child.id,
          name: "Renamed",
          position: 2,
        })
      ).data.name,
    ).toBe("Renamed");
    expect(
      (
        await call("update-test-scenario-folder", {
          folderId: root.id,
          parentId: child.id,
        })
      ).error,
    ).toBe(true);

    const first = await createScenario({
      title: "MCP first",
      folderId: root.id,
    });
    const second = await createScenario({
      title: "MCP second",
      folderId: child.id,
    });
    const third = await createScenario({ title: "MCP unfiled" });

    const suite = (
      await call("create-test-suite", { name: "MCP suite", release: "R1" })
    ).data;
    await call("update-test-suite", {
      suiteId: suite.id,
      description: "Smoke",
      release: null,
    });
    expect(
      (await call("get-test-suite", { suiteId: suite.id })).data,
    ).toMatchObject({ description: "Smoke", release: null });
    expect((await call("list-test-suites", {})).data).toHaveLength(1);
    const unrelated = (await call("create-test-suite", { name: suite.name }))
      .data;
    expect(unrelated.id).not.toBe(suite.id);

    const getDetail = async (
      scenarioId: string,
    ): Promise<TestScenarioResponse> =>
      (await call("get-test-scenario", { scenarioId })).data.scenario;
    const thirdBefore = await getDetail(third.id);
    expect(
      (
        await call("add-test-suite-members", {
          suiteId: unrelated.id,
          scenarioIds: [first.id],
        })
      ).error,
    ).toBe(false);

    const beforeAdd = await getDetail(first.id);
    expect(
      (
        await call("add-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [first.id, second.id],
        })
      ).error,
    ).toBe(false);
    const afterAdd = await getDetail(first.id);
    expect(afterAdd).toMatchObject({
      revision: beforeAdd.revision + 1,
      updatedBy: { id: otherUserId },
      folderId: root.id,
    });
    expect(afterAdd.suites.map(({ id }) => id).sort()).toEqual(
      [suite.id, unrelated.id].sort(),
    );

    expect(
      (
        await call("add-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [first.id],
        })
      ).error,
    ).toBe(false);
    expect(await getDetail(first.id)).toEqual(afterAdd);

    expect(
      (
        await call("remove-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [third.id],
        })
      ).error,
    ).toBe(false);
    expect(await getDetail(third.id)).toEqual(thirdBefore);

    await call("reorder-test-suite-members", {
      suiteId: suite.id,
      scenarioIds: [second.id, first.id],
    });
    expect(
      (
        await call("reorder-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [first.id],
        })
      ).error,
    ).toBe(true);
    const members = (await call("get-test-suite", { suiteId: suite.id })).data
      .members;
    expect(
      members.map((m: { testScenarioId: string }) => m.testScenarioId),
    ).toEqual([second.id, first.id]);

    const subtree = (
      await call("list-test-scenarios", {
        folderId: root.id,
        suiteId: suite.id,
        limit: 1,
      })
    ).data;
    expect(subtree).toMatchObject({ total: 2, limit: 1, totalPages: 2 });
    expect(
      (
        await call("list-test-scenarios", {
          folderId: root.id,
          includeDescendants: false,
        })
      ).data.scenarios.map((v: { id: string }) => v.id),
    ).toEqual([first.id]);
    expect(
      (
        await call("list-test-scenarios", { folderId: "unfiled" })
      ).data.scenarios.map((v: { id: string }) => v.id),
    ).toContain(third.id);

    const foreignFolder = await organization.createFolder({
      projectId: otherProjectId,
      name: "foreign MCP",
    });
    const foreignSuite = await organization.createSuite({
      projectId: otherProjectId,
      name: "foreign MCP",
    });
    for (const args of [
      { folderId: foreignFolder.id },
      { suiteId: foreignSuite.id },
    ])
      expect((await call("list-test-scenarios", args)).error).toBe(true);
    expect(
      (await call("get-test-suite", { suiteId: foreignSuite.id })).error,
    ).toBe(true);
    expect(
      (
        await call("update-test-scenario-folder", {
          folderId: foreignFolder.id,
          name: "no",
        })
      ).error,
    ).toBe(true);

    const foreignScenario = await createScenarioFor(
      otherProjectId,
      otherUserId,
      { title: "foreign" },
    );
    expect(
      (
        await call("add-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [third.id, foreignScenario.id],
        })
      ).error,
    ).toBe(true);

    const beforeMove = await getDetail(second.id);
    for (const input of [
      { folderId: root.id, scenarioIds: [second.id, randomUUID()] },
      { folderId: foreignFolder.id, scenarioIds: [first.id, second.id] },
      { folderId: root.id, scenarioIds: [second.id], updatedById: userId },
    ]) {
      expect((await call("move-test-scenarios-to-folder", input)).error).toBe(
        true,
      );
      expect(await getDetail(second.id)).toEqual(beforeMove);
    }
    expect(
      (
        await call("add-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [third.id, randomUUID()],
        })
      ).error,
    ).toBe(true);
    expect(
      (await call("get-test-suite", { suiteId: suite.id })).data.members,
    ).toHaveLength(2);

    expect(
      (
        await call("move-test-scenarios-to-folder", {
          folderId: null,
          scenarioIds: [first.id, second.id],
        })
      ).data,
    ).toEqual({ moved: 2 });
    const placed = await getDetail(second.id);
    expect(placed).toMatchObject({
      revision: beforeMove.revision + 1,
      updatedBy: { id: otherUserId },
      folderId: null,
      suites: beforeMove.suites,
    });

    expect(
      (
        await call("move-test-scenarios-to-folder", {
          folderId: child.id,
          scenarioIds: [third.id],
        })
      ).error,
    ).toBe(false);
    expect(await getDetail(third.id)).toMatchObject({
      revision: thirdBefore.revision + 1,
      updatedBy: { id: otherUserId },
      folderId: child.id,
    });

    const beforeRemove = await getDetail(first.id);
    expect(
      (
        await call("remove-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [first.id],
          updatedById: userId,
        })
      ).error,
    ).toBe(true);
    expect(await getDetail(first.id)).toEqual(beforeRemove);

    expect(
      (
        await call("remove-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [first.id],
        })
      ).error,
    ).toBe(false);
    const afterRemove = await getDetail(first.id);
    expect(afterRemove).toMatchObject({
      revision: beforeRemove.revision + 1,
      updatedBy: { id: otherUserId },
      folderId: beforeRemove.folderId,
      suites: [{ id: unrelated.id, name: unrelated.name }],
    });

    expect(
      (
        await call("remove-test-suite-members", {
          suiteId: suite.id,
          scenarioIds: [first.id],
        })
      ).error,
    ).toBe(false);
    expect(await getDetail(first.id)).toEqual(afterRemove);

    const beforeFolderDelete = await getDetail(third.id);
    expect(
      (
        await call("delete-test-scenario-folder", {
          folderId: root.id,
        })
      ).data,
    ).toEqual({ deleted: true });
    expect(await getDetail(third.id)).toMatchObject({
      folderId: null,
      revision: beforeFolderDelete.revision + 1,
      updatedBy: { id: otherUserId },
    });

    expect(
      (await call("delete-test-suite", { suiteId: suite.id })).data,
    ).toEqual({ deleted: true });
    expect(await getScenario(first.id)).toBeDefined();
  });

  it("preserves other suite memberships and manual run snapshots across MCP organization changes", async () => {
    const catalog = createActionCatalog(userId);
    const call = async (action: string, args: Record<string, unknown>) => {
      const result = await executeAction(catalog, {
        actionId: `testportal-${action}`,
        arguments: { projectId, ...args },
      });
      expect(result.isError).not.toBe(true);
      return result;
    };

    const root = await organization.createFolder({
      projectId,
      name: "Snapshot root",
    });
    const child = await organization.createFolder({
      projectId,
      name: "Snapshot child",
      parentId: root.id,
    });
    const scenario = await createScenario({
      title: "Scenario with historical evidence",
      folderId: root.id,
      steps: [{ action: "Open the page", expectedResult: "Page opens" }],
    });

    const deletedSuite = await organization.createSuite({
      projectId,
      name: "Suite to delete",
    });
    const retainedSuite = await organization.createSuite({
      projectId,
      name: "Suite to retain",
    });
    for (const suite of [deletedSuite, retainedSuite]) {
      await organization.mutateMembers({
        projectId,
        suiteId: suite.id,
        scenarioIds: [scenario.id],
        operation: "add",
      });
    }

    const run = await manualTestRunCreationModel.createFromCatalog({
      projectId,
      scenarioIds: [scenario.id],
      executedById: userId,
    });
    if (!run) throw new Error("Expected a manual run");
    const snapshot = await manualTestRunCreationModel.findById(
      projectId,
      run.id,
    );
    if (!snapshot?.scenarios[0]?.steps.length)
      throw new Error("Expected a run with snapshot steps");

    const memberships = await dbClient.testSuiteMember.findMany({
      where: { testScenarioId: scenario.id },
      orderBy: { suiteId: "asc" },
    });
    expect(memberships).toHaveLength(2);

    const expectPreserved = async (expectedMemberships: typeof memberships) => {
      expect(
        await dbClient.testSuiteMember.findMany({
          where: { testScenarioId: scenario.id },
          orderBy: { suiteId: "asc" },
        }),
      ).toEqual(expectedMemberships);
      expect(
        await manualTestRunCreationModel.findById(projectId, run.id),
      ).toEqual(snapshot);
    };

    await call("move-test-scenarios-to-folder", {
      folderId: child.id,
      scenarioIds: [scenario.id],
    });
    expect((await getScenario(scenario.id)).folderId).toBe(child.id);
    await expectPreserved(memberships);

    const grandchild = await organization.createFolder({
      projectId,
      name: child.name,
      parentId: child.id,
    });
    await call("delete-test-scenario-folder", {
      folderId: child.id,
    });
    expect(
      await dbClient.testScenarioFolder.findMany({
        where: { id: { in: [root.id, child.id, grandchild.id] } },
        select: { id: true },
      }),
    ).toEqual([{ id: root.id }]);
    expect((await getScenario(scenario.id)).folderId).toBeNull();
    await expectPreserved(memberships);

    const beforeSuiteDelete = await getScenario(scenario.id);
    const suiteDelete = await executeAction(createActionCatalog(otherUserId), {
      actionId: "testportal-delete-test-suite",
      arguments: { projectId, suiteId: deletedSuite.id },
    });
    expect(suiteDelete.isError).not.toBe(true);
    expect(await getScenario(scenario.id)).toMatchObject({
      revision: beforeSuiteDelete.revision + 1,
      updatedBy: { id: otherUserId },
      folderId: null,
    });
    await expectPreserved(
      memberships.filter(({ suiteId }) => suiteId === retainedSuite.id),
    );
  });

  it("keeps folder and suite organization project-scoped and supports ordered membership", async () => {
    const root = await organization.createFolder({ projectId, name: "Product" });
    const child = await organization.createFolder({ projectId, name: "Login", parentId: root.id });
    await organization.updateFolder({ projectId, folderId: child.id, name: "Sign-in", position: 2 });
    const billing = await organization.createFolder({ projectId, name: "Billing", parentId: root.id, position: 1 });
    const alternate = await organization.createFolder({ projectId, name: "Alternate", position: 3 });
    await organization.updateFolder({ projectId, folderId: child.id, parentId: alternate.id });
    await organization.updateFolder({ projectId, folderId: child.id, parentId: root.id });
    const tree = await organization.listFolders(projectId) as Array<{ id: string; children: Array<{ id: string }> }>;
    expect(tree.find(({ id }) => id === root.id)?.children.map(({ id }) => id)).toEqual([billing.id, child.id]);
    await expect(organization.updateFolder({ projectId, folderId: root.id, parentId: child.id })).rejects.toMatchObject({ status: 400 });
    const level3 = await organization.createFolder({ projectId, name: "Level 3", parentId: child.id });
    await expect(organization.createFolder({ projectId, name: "Level 4", parentId: level3.id })).rejects.toMatchObject({ status: 400 });
    const foreignParent = await organization.createFolder({ projectId: otherProjectId, name: "Foreign parent" });
    await expect(organization.createFolder({ projectId, name: "Cross-project child", parentId: foreignParent.id })).rejects.toMatchObject({ status: 404 });
    const first = await createScenario({ title: "Login" });
    const second = await createScenario({ title: "Logout" });
    const third = await createScenario({ title: "Signup", folderId: child.id });
    await organization.moveScenarios({ projectId, scenarioIds: [first.id], folderId: child.id });
    await organization.moveScenarios({ projectId, scenarioIds: [second.id], folderId: root.id });
    expect((await getScenario(third.id)).folderId).toBe(child.id);
    await testScenarioService.updateScenario({ scenarioId: third.id, projectId, title: "Signup updated" });
    const updatedThird = await getScenario(third.id);
    expect(updatedThird.folderId).toBe(child.id);
    await testScenarioService.updateScenario({ scenarioId: third.id, projectId, folderId: null });
    expect(await getScenario(third.id)).toMatchObject({ folderId: null, contentMd: updatedThird.contentMd });
    const foreignAssignment = await organization.createFolder({ projectId: otherProjectId, name: "Not for this project" });
    await expect(testScenarioService.updateScenario({ scenarioId: third.id, projectId, folderId: foreignAssignment.id })).rejects.toBeInstanceOf(TestScenarioNotFoundError);
    await expect(organization.createFolder({ projectId, name: "product" })).rejects.toMatchObject({ status: 409 });
    const suite = await organization.createSuite({ projectId, name: "Smoke", purpose: "Critical route" });
    const duplicateSuite = await organization.createSuite({ projectId, name: "smoke" });
    expect(duplicateSuite.id).not.toBe(suite.id);
    await organization.updateSuite({ projectId, suiteId: duplicateSuite.id, name: "SMOKE" });
    await organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [first.id], operation: "add" });
    expect((await organization.getSuite(projectId, suite.id)).members.map(({ testScenarioId }) => testScenarioId)).toEqual([first.id]);
    expect((await organization.getSuite(projectId, duplicateSuite.id)).members).toEqual([]);
    await organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [first.id, second.id], operation: "add" });
    await organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [first.id], operation: "add" });
    const suiteBeforeOrder = await organization.getSuite(projectId, suite.id);
    await organization.reorderMembers({ projectId, suiteId: suite.id, expectedMembershipRevision: suiteBeforeOrder.membershipRevision, expectedScenarioIds: suiteBeforeOrder.members.map(({ testScenarioId }) => testScenarioId), scenarioIds: [second.id, first.id] });
    const suiteAfterOrder = await organization.getSuite(projectId, suite.id);
    await expect(organization.reorderMembers({ projectId, suiteId: suite.id, expectedMembershipRevision: suiteAfterOrder.membershipRevision, expectedScenarioIds: suiteAfterOrder.members.map(({ testScenarioId }) => testScenarioId), scenarioIds: [first.id] })).rejects.toMatchObject({ status: 400 });
    await Promise.all([
      organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [third.id], operation: "add" }),
      organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [third.id], operation: "add" }),
    ]);
    await expect(organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [first.id, randomUUID()], operation: "add" })).rejects.toMatchObject({ code: "TEST_SCENARIO_NOT_FOUND" });
    const nonMember = await createScenario({ title: "Not in this suite" });
    await organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [nonMember.id], operation: "remove" });

    const filtered = await testScenarioService.listScenarios({ projectId, folderId: root.id, suiteId: suite.id });
    expect(filtered.total).toBe(2);
    expect(filtered.scenarios.map(({ id }) => id).sort()).toEqual([first.id, second.id].sort());
    expect(filtered.scenarios.find(({ id }) => id === first.id)).toMatchObject({ folderId: child.id, folderName: "Sign-in", matchedSuiteId: suite.id });
    await organization.updateSuite({ projectId, suiteId: suite.id, description: "Current smoke selection", release: "R1" });
    expect(await organization.getSuite(projectId, suite.id)).toMatchObject({ description: "Current smoke selection", release: "R1" });
    const direct = await testScenarioService.listScenarios({ projectId, folderId: root.id, includeDescendants: false });
    expect(direct.total).toBe(1);
    expect(direct.scenarios.map(({ id }) => id)).toEqual([second.id]);
    const outOfRange = await testScenarioService.listScenarios({ projectId, folderId: root.id, suiteId: suite.id, page: 3, limit: 1 });
    expect(outOfRange).toMatchObject({ scenarios: [], total: 2, page: 3, limit: 1, totalPages: 2 });
    const suitePageOne = await testScenarioService.listScenarios({ projectId, suiteId: suite.id, page: 1, limit: 1 });
    const suitePageTwo = await testScenarioService.listScenarios({ projectId, suiteId: suite.id, page: 2, limit: 1 });
    expect([...suitePageOne.scenarios, ...suitePageTwo.scenarios].map(({ id }) => id)).toEqual([second.id, first.id]);
    await expect(organization.moveScenarios({ projectId, scenarioIds: [first.id, randomUUID()], folderId: root.id })).rejects.toMatchObject({ code: "TEST_SCENARIO_NOT_FOUND" });
    expect((await getScenario(first.id)).folderId).toBe(child.id);
    const secondBeforeMove = await getScenario(second.id);
    const move = await organization.moveScenarios({
      projectId,
      scenarioIds: [second.id],
      folderId: null,
    });
    expect(move).toEqual({
      moved: 1,
      restoreData: [
        {
          scenarioId: second.id,
          folderId: root.id,
          expectedFolderId: null,
          expectedRevision: secondBeforeMove.revision + 1,
        },
      ],
    });
    expect(await getScenario(second.id)).toMatchObject({
      folderId: null,
      revision: secondBeforeMove.revision + 1,
    });
    const suites = await organization.listSuites(projectId);
    const listedSuite = suites.find(({ id }) => id === suite.id);
    expect(listedSuite?.members.map(({ testScenarioId }) => testScenarioId)).toEqual([
      second.id,
      first.id,
      third.id,
    ]);
    await organization.deleteSuite(projectId, suite.id);
    expect(await dbClient.testScenario.findMany({ where: { id: { in: [first.id, second.id, third.id] } } })).toHaveLength(3);
    const foreign = await organization.createFolder({ projectId: otherProjectId, name: "Foreign" });
    expect(foreign.projectId).toBe(otherProjectId);
    await expect(organization.moveScenarios({ projectId, scenarioIds: [first.id], folderId: foreign.id })).rejects.toMatchObject({ status: 404 });
    const foreignSuite = await organization.createSuite({ projectId: otherProjectId, name: "Foreign suite" });
    await expect(testScenarioService.listScenarios({ projectId, suiteId: foreignSuite.id })).rejects.toBeInstanceOf(TestScenarioNotFoundError);

    await organization.deleteFolder({ projectId, folderId: root.id });
    expect(await dbClient.testScenario.findUnique({ where: { id: first.id }, select: { folderId: true } })).toEqual({ folderId: null });
    expect(await dbClient.testScenario.findUnique({ where: { id: second.id }, select: { folderId: true } })).toEqual({ folderId: null });
    expect(await dbClient.testScenarioFolder.findFirst({ where: { id: child.id }, select: { parentId: true } })).toBeNull();
  });

  it("cascades project deletion through its folders, suites, and memberships only", async () => {
    const folder = await organization.createFolder({ projectId, name: "Delete with project" });
    const foreignFolder = await organization.createFolder({ projectId: otherProjectId, name: "Keep foreign" });
    const scenario = await createScenario({ title: "Project cascade" });
    const suite = await organization.createSuite({ projectId, name: "Delete with project" });
    await organization.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [scenario.id], operation: "add" });

    await projectModel.deleteWithCascade(projectId);

    expect(await dbClient.testScenarioFolder.findFirst({ where: { id: folder.id } })).toBeNull();
    expect(await dbClient.testSuite.findFirst({ where: { id: suite.id } })).toBeNull();
    expect(await dbClient.testScenario.findFirst({ where: { id: scenario.id } })).toBeNull();
    expect(await dbClient.testScenarioFolder.findFirst({ where: { id: foreignFolder.id } })).not.toBeNull();
  });

  it("serves authenticated folder and suite operations and validates organization requests", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", organizationRouter);
    app.use("/api", scenarioRouter);
    const routeProjectId = otherProjectId;
    const token = jwtService.generateAccessToken({ userId: otherUserId, email: `test-scenario-postgres-${otherUserId}@example.test` });

    await request(app).get(`/api/v2/test-scenario-folders?projectId=${routeProjectId}`).expect(401);
    const folder = await request(app).post("/api/v2/test-scenario-folders").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, name: "REST folder", description: "Initial notes" }).expect(201);
    expect(folder.body.description).toBe("Initial notes");
    await request(app).post("/api/v2/test-scenario-folders").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, name: "rest folder" }).expect(409);
    await request(app).post("/api/v2/test-scenario-folders").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, name: "   " }).expect(400);
    await request(app).get(`/api/v2/test-scenario-folders?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).expect(200);
    await request(app).patch(`/api/v2/test-scenario-folders/${folder.body.id}?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).send({ name: "Renamed folder" }).expect(200);
    const preservedFolder = await request(app).patch(`/api/v2/test-scenario-folders/${folder.body.id}?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).send({ description: "   " }).expect(200);
    expect(preservedFolder.body.description).toBeNull();
    const describedFolder = await request(app).patch(`/api/v2/test-scenario-folders/${folder.body.id}?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).send({ description: "Updated notes" }).expect(200);
    expect(describedFolder.body.description).toBe("Updated notes");
    const omittedDescription = await request(app).patch(`/api/v2/test-scenario-folders/${folder.body.id}?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).send({ name: "Final folder" }).expect(200);
    expect(omittedDescription.body.description).toBe("Updated notes");
    await request(app).patch(`/api/v2/test-scenario-folders/${folder.body.id}?projectId=${projectId}`).set("Authorization", `Bearer ${token}`).send({ description: "Cross-project" }).expect(404);
    const suite = await request(app).post("/api/v2/test-suites").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, name: "REST suite", purpose: "API contract", release: "R2" }).expect(201);
    expect(suite.body).toMatchObject({ purpose: "API contract", release: "R2" });
    const duplicateSuite = await request(app).post("/api/v2/test-suites").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, name: "rest suite" }).expect(201);
    expect(duplicateSuite.body.id).not.toBe(suite.body.id);
    const routeScenario = await createScenarioFor(routeProjectId, otherUserId, { title: "REST member" });
    const authors = await request(app).get(`/api/v2/test-scenarios/authors?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(authors.body.authors).toEqual(expect.arrayContaining([expect.objectContaining({ id: otherUserId })]));
    const selection = await request(app).get(`/api/v2/test-scenarios/selection?projectId=${routeProjectId}&search=REST`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(selection.body.total).toBe(selection.body.scenarioIds.length);
    expect(selection.body.scenarioIds).toContain(routeScenario.id);
    await request(app).post(`/api/v2/test-suites/${suite.body.id}/members`).set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, scenarioIds: [routeScenario.id] }).expect(200);
    const optionsPath = "/api/v2/test-suites/options";
    await request(app).get(optionsPath).query({ projectId: routeProjectId }).expect(401);
    await request(app).get(optionsPath).set("Authorization", `Bearer ${token}`).expect(400);
    const options = await request(app)
      .get(optionsPath)
      .set("Authorization", `Bearer ${token}`)
      .query({ projectId: routeProjectId })
      .expect(200);
    expect(options.body).toHaveLength(2);
    expect(options.body).toEqual(expect.arrayContaining([
      { id: suite.body.id, name: suite.body.name },
      { id: duplicateSuite.body.id, name: duplicateSuite.body.name },
    ]));
    await request(app).put(`/api/v2/test-suites/${suite.body.id}/members/order`).set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, scenarioIds: [routeScenario.id] }).expect(200);
    await request(app).delete(`/api/v2/test-suites/${suite.body.id}/members`).set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, scenarioIds: [routeScenario.id] }).expect(200);
    await request(app).get(`/api/v2/test-suites/${suite.body.id}?projectId=${routeProjectId}`).set("Authorization", `Bearer ${token}`).expect(200);
    await request(app).get(`/api/v2/test-suites/${suite.body.id}?projectId=${projectId}`).set("Authorization", `Bearer ${token}`).expect(404);
    await request(app).patch("/api/v2/test-scenarios/bulk-folder").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, scenarioIds: [], folderId: null }).expect(400);
    await request(app)
      .delete(`/api/v2/test-scenario-folders/${randomUUID()}?projectId=${routeProjectId}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
    const assignmentFolder = await organization.createFolder({ projectId: routeProjectId, name: "REST assignment" });
    await request(app).patch("/api/v2/test-scenarios/bulk-folder").set("Authorization", `Bearer ${token}`).send({ projectId: routeProjectId, scenarioIds: [routeScenario.id], folderId: assignmentFolder.id }).expect(200);
    await request(app)
      .delete(`/api/v2/test-scenario-folders/${assignmentFolder.id}?projectId=${routeProjectId}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(
      await testScenarioService.getScenarioById(routeScenario.id, routeProjectId),
    ).toMatchObject({ folderId: null });
  });
});
