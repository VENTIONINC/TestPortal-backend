// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { dbClient } from "@/prisma/client";
import { createActionCatalog } from "@/mcp/actionCatalog";
import { executeAction } from "@/mcp/actionExecution";
import { manualTestRunCreationModel } from "@/models/manualTestRunCreationModel";
import { manualTestRunHistoryModel } from "@/models/manualTestRunHistoryModel";
import { manualTestRunMutationModel } from "@/models/manualTestRunMutationModel";
import { manualTestRunLifecycleModel } from "@/models/manualTestRunLifecycleModel";
import { ManualTestRunConflictError } from "@/types/manualTestRuns";

const enabled = process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1";
const describePostgres = enabled ? describe : describe.skip;
const userId = randomUUID();
const assigneeId = randomUUID();
const projectId = randomUUID();
const foreignProjectId = randomUUID();

async function createScenario(input: {
  title: string;
  scenarioKey: string;
  scenarioNumber: number;
  folderId?: string;
  steps: Array<{ action: string; expectedResult?: string | null }>;
}) {
  return await dbClient.testScenario.create({
    data: {
      title: input.title,
      scenarioKey: input.scenarioKey,
      scenarioNumber: input.scenarioNumber,
      projectId,
      createdById: userId,
      ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
      details: null,
      preconditions: "",
      testData: null,
      contentMd: "content must not be copied",
      contentMdHash: "a".repeat(64),
      steps: {
        create: input.steps.map((step, position) => ({
          position,
          action: step.action,
          expectedResult: step.expectedResult ?? null,
        })),
      },
    },
    include: { steps: true },
  });
}

describePostgres(
  "manual test run aggregate creation PostgreSQL integration",
  () => {
    let folderId: string;
    let scenarioOne: Awaited<ReturnType<typeof createScenario>>;
    let scenarioTwo: Awaited<ReturnType<typeof createScenario>>;

    beforeAll(async () => {
      if (!(process.env.DATABASE_URL ?? "").startsWith("postgresql://")) {
        throw new Error(
          "RUN_POSTGRES_INTEGRATION_TESTS=1 requires a PostgreSQL DATABASE_URL",
        );
      }
      await dbClient.user.create({
        data: {
          id: userId,
          name: "TP-59 Run User",
          email: `tp59-${userId}@example.test`,
        },
      });
      await dbClient.user.create({
        data: {
          id: assigneeId,
          name: "TP-59 Run Assignee",
          email: `tp59-assignee-${assigneeId}@example.test`,
        },
      });
      await dbClient.project.create({
        data: {
          id: projectId,
          name: `TP-59 Run Project ${projectId}`,
          ownerId: userId,
        },
      });
      await dbClient.project.create({
        data: {
          id: foreignProjectId,
          name: `TP-59 Foreign Project ${foreignProjectId}`,
          ownerId: userId,
        },
      });
      const folder = await dbClient.testScenarioFolder.create({
        data: { projectId, name: "Authentication" },
      });
      folderId = folder.id;
      scenarioOne = await createScenario({
        title: "Login as member",
        scenarioKey: "TP-SC-1",
        scenarioNumber: 1,
        folderId,
        steps: [{ action: "Open login", expectedResult: "Form shown" }],
      });
      scenarioTwo = await createScenario({
        title: "Reject invalid password",
        scenarioKey: "TP-SC-2",
        scenarioNumber: 2,
        steps: [{ action: "Submit invalid password", expectedResult: null }],
      });
    });

    beforeEach(async () => {
      await dbClient.manualTestRun.deleteMany({ where: { projectId } });
    });

    afterAll(async () => {
      await dbClient.manualTestRun.deleteMany({ where: { projectId } });
      await dbClient.testScenario.deleteMany({ where: { projectId } });
      await dbClient.testScenarioFolder.deleteMany({ where: { projectId } });
      await dbClient.testSuite.deleteMany({ where: { projectId } });
      await dbClient.project.deleteMany({
        where: { id: { in: [projectId, foreignProjectId] } },
      });
      await dbClient.user.deleteMany({ where: { id: userId } });
      await dbClient.user.deleteMany({ where: { id: assigneeId } });
      await dbClient.$disconnect();
    });

    it("deletes only the scoped run and cascades snapshots without deleting source scenarios", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      if (!run) throw new Error("Run was not created");
      const snapshotId = run.scenarios[0]?.id;
      if (!snapshotId) throw new Error("Snapshot was not created");
      expect(
        await manualTestRunLifecycleModel.delete({
          projectId: foreignProjectId,
          runId: run.id,
        }),
      ).toBe(false);
      expect(
        await manualTestRunLifecycleModel.delete({ projectId, runId: run.id }),
      ).toBe(true);
      expect(
        await dbClient.manualTestRun.findUnique({ where: { id: run.id } }),
      ).toBeNull();
      expect(
        await dbClient.manualTestRunScenario.count({
          where: { manualTestRunId: run.id },
        }),
      ).toBe(0);
      expect(
        await dbClient.manualTestRunScenarioStep.count({
          where: { manualTestRunScenarioId: snapshotId },
        }),
      ).toBe(0);
      expect(
        await dbClient.manualTestRunLifecycleInterval.count({
          where: { manualTestRunId: run.id },
        }),
      ).toBe(0);
      expect(
        await dbClient.testScenario.findUnique({
          where: { id: scenarioOne.id },
        }),
      ).not.toBeNull();
    });

    it("creates ordered selected snapshots without source execution content", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioTwo.id, scenarioOne.id],
        title: "Cross browser smoke",
        environmentProperties: [
          { name: "browser", value: "Chrome" },
          { name: "build", value: "42" },
          { name: "region", value: "EU" },
        ],
      });

      expect(run).toMatchObject({
        title: "Cross browser smoke",
        status: "in_progress",
        executedById: userId,
        browser: "Chrome",
        build: "42",
        hasBeenReopened: false,
        environmentProperties: [
          { name: "browser", value: "Chrome" },
          { name: "build", value: "42" },
          { name: "region", value: "EU" },
        ],
      });
      expect(
        run?.scenarios.map(
          ({ sourceScenarioId, position, result, assigneeId }) => ({
            sourceScenarioId,
            position,
            result,
            assigneeId,
          }),
        ),
      ).toEqual([
        {
          sourceScenarioId: scenarioTwo.id,
          position: 0,
          result: "untested",
          assigneeId: null,
        },
        {
          sourceScenarioId: scenarioOne.id,
          position: 1,
          result: "untested",
          assigneeId: null,
        },
      ]);
      expect(run?.scenarios[1]).toMatchObject({
        title: "Login as member",
        folderPath: "Authentication",
        preconditions: "",
        steps: [
          { position: 0, action: "Open login", expectedResult: "Form shown" },
        ],
      });
      expect(run?.scenarios[1]).not.toHaveProperty("contentMd");

      await dbClient.testScenario.update({
        where: { id: scenarioOne.id },
        data: { title: "Changed source" },
      });
      const stored = await manualTestRunCreationModel.findById(
        projectId,
        run!.id,
      );
      expect(stored?.scenarios[1]?.title).toBe("Login as member");
    });

    it("retains each result change, including resets and completion", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
        title: "History",
      });
      if (!run?.scenarios[0] || !run.scenarios[1])
        throw new Error("Missing scenarios");
      const [first, second] = run.scenarios;
      expect(first.resultHistory).toEqual([]);
      for (const result of ["passed", "failed", "untested"] as const) {
        await manualTestRunMutationModel.updateResult({
          projectId,
          runId: run.id,
          scenarioId: first.id,
          result,
          resultById: userId,
        });
      }
      await manualTestRunMutationModel.bulkUpdate({
        projectId,
        runId: run.id,
        scenarioIds: [first.id, second.id],
        result: "untested",
        resultById: userId,
      });
      const completed = await manualTestRunLifecycleModel.complete({
        projectId,
        runId: run.id,
        completedById: userId,
      });
      expect(
        completed?.scenarios[0]?.resultHistory.map((entry) => entry.result),
      ).toEqual(["skipped", "untested", "failed", "passed"]);
      expect(
        completed?.scenarios[1]?.resultHistory.map((entry) => entry.result),
      ).toEqual(["skipped"]);
      expect(
        completed?.scenarios[0]?.resultHistory.every(
          (entry) => entry.resultBy?.id === userId,
        ),
      ).toBe(true);
    });

    it("updates details atomically while preserving retained data and appending new scenarios", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
        title: "Initial run",
      });
      if (!run) throw new Error("Run was not created");
      const retained = run.scenarios[0];
      if (!retained) throw new Error("Initial snapshot is missing");
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: retained.id,
        result: "passed",
        resultById: userId,
      });
      await dbClient.manualTestRunScenario.update({
        where: { id: retained.id },
        data: { executionComment: "Keep this with the retained snapshot" },
      });

      const updated = await manualTestRunMutationModel.updateDetails({
        projectId,
        runId: run.id,
        title: "Renamed run",
        scenarioIds: [scenarioTwo.id, scenarioOne.id],
        environmentProperties: [{ name: "region", value: "EU" }],
      });
      expect(updated).toMatchObject({
        title: "Renamed run",
        environmentProperties: [{ name: "region", value: "EU" }],
      });
      expect(
        updated?.scenarios.map(({ sourceScenarioId, position, result }) => ({
          sourceScenarioId,
          position,
          result,
        })),
      ).toEqual([
        { sourceScenarioId: scenarioOne.id, position: 0, result: "passed" },
        { sourceScenarioId: scenarioTwo.id, position: 1, result: "untested" },
      ]);
      expect(updated?.scenarios[0]?.executionComment).toBe(
        "Keep this with the retained snapshot",
      );

      const removedId = updated?.scenarios[0]?.id;
      const afterRemoval = await manualTestRunMutationModel.updateDetails({
        projectId,
        runId: run.id,
        title: "Renamed run",
        scenarioIds: [scenarioTwo.id],
        environmentProperties: [],
      });
      expect(
        afterRemoval?.scenarios.map(({ sourceScenarioId }) => sourceScenarioId),
      ).toEqual([scenarioTwo.id]);
      expect(
        await dbClient.manualTestRunScenario.findUnique({
          where: { id: removedId! },
        }),
      ).toBeNull();
      expect(
        await dbClient.testScenario.findUnique({
          where: { id: scenarioOne.id },
        }),
      ).not.toBeNull();
    });

    it("guards MCP membership replacement and reports removed results while preserving retained evidence", async () => {
      const additional = await createScenario({
        title: "Record a separate failure",
        scenarioKey: "TP-SC-91",
        scenarioNumber: 91,
        steps: [],
      });
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id, additional.id],
        title: "Before removal",
      });
      if (!run) throw new Error("Run was not created");
      const [retained, target, secondTarget] = run.scenarios;
      if (!retained || !target || !secondTarget)
        throw new Error("Missing snapshots");
      const catalog = createActionCatalog(userId);
      const update = (scenarioIds: string[], confirmResultRemoval?: boolean) =>
        executeAction(catalog, {
          actionId: "testportal-update-manual-test-run",
          arguments: {
            projectId,
            runId: run.id,
            title: "After removal",
            environmentProperties: [{ name: "region", value: "EU" }],
            scenarioIds,
            ...(confirmResultRemoval !== undefined
              ? { confirmResultRemoval }
              : {}),
          },
        });
      const counts = { passed: 1, failed: 1, blocked: 0, skipped: 0 };
      const noRemovals = { passed: 0, failed: 0, blocked: 0, skipped: 0 };
      const safe = await update([scenarioOne.id, additional.id]);
      expect(safe.isError).not.toBe(true);
      const safeContent = safe.content[0];
      if (safeContent?.type !== "text") throw new Error("Expected MCP text");
      expect(JSON.parse(safeContent.text)).toMatchObject({
        removedResultCounts: noRemovals,
      });
      expect(
        await dbClient.manualTestRunScenario.findUnique({
          where: { id: target.id },
        }),
      ).toBeNull();
      const restored = await update([
        scenarioOne.id,
        scenarioTwo.id,
        additional.id,
      ]);
      expect(restored.isError).not.toBe(true);
      const before = await manualTestRunCreationModel.findById(
        projectId,
        run.id,
      );
      const newTarget = before?.scenarios.find(
        ({ sourceScenarioId }) => sourceScenarioId === scenarioTwo.id,
      );
      if (!newTarget) throw new Error("Missing replacement snapshot");
      await manualTestRunMutationModel.updateScenarioEvidence({
        projectId,
        runId: run.id,
        scenarioId: retained.id,
        executionComment: "Keep on the retained scenario",
      });
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: newTarget.id,
        result: "passed",
        resultById: userId,
      });
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: secondTarget.id,
        result: "failed",
        resultById: userId,
      });
      await dbClient.manualTestRun.update({
        where: { id: run.id },
        data: { title: "Before confirmation", environmentProperties: [] },
      });
      const beforeRemoval = await manualTestRunCreationModel.findById(
        projectId,
        run.id,
      );
      for (const confirmation of [undefined, false]) {
        const rejected = await update([scenarioOne.id], confirmation);
        expect(rejected.isError).toBe(true);
        expect(rejected.content[0]).toMatchObject({
          text: expect.stringContaining(JSON.stringify(counts)),
        });
        expect(
          await manualTestRunCreationModel.findById(projectId, run.id),
        ).toEqual(beforeRemoval);
      }

      const confirmed = await update([scenarioOne.id], true);
      expect(confirmed.isError).not.toBe(true);
      const content = confirmed.content[0];
      if (content?.type !== "text") throw new Error("Expected MCP text");
      expect(JSON.parse(content.text)).toMatchObject({
        title: "After removal",
        removedResultCounts: counts,
        scenarios: [
          {
            id: retained.id,
            executionComment: "Keep on the retained scenario",
          },
        ],
      });
    });

    it("checks a result committed before the membership update acquires the run lock", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
      });
      const target = run?.scenarios[1];
      if (!run || !target) throw new Error("Missing run snapshot");
      const pendingUpdates: Array<ReturnType<typeof executeAction>> = [];
      await dbClient.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "ManualTestRun" WHERE "id" = ${run.id}::uuid FOR UPDATE
        `;
        await tx.manualTestRunScenario.update({
          where: { id: target.id },
          data: { result: "blocked", resultById: userId },
        });
        pendingUpdates.push(
          executeAction(createActionCatalog(userId), {
            actionId: "testportal-update-manual-test-run",
            arguments: {
              projectId,
              runId: run.id,
              title: "Racing edit",
              scenarioIds: [scenarioOne.id],
              environmentProperties: [],
            },
          }),
        );
        for (let attempt = 0; attempt < 100; attempt++) {
          const [state] = await tx.$queryRaw<Array<{ blocked: boolean }>>`
            SELECT EXISTS (
              SELECT 1 FROM pg_locks
              WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
            ) AS blocked
          `;
          if (state?.blocked) return;
          await setTimeout(10);
        }
        throw new Error(
          "Expected the membership update to wait on the run lock",
        );
      });
      const [rejected] = await Promise.all(pendingUpdates);
      expect(rejected?.isError).toBe(true);
      expect(rejected?.content[0]).toMatchObject({
        text: expect.stringContaining('"blocked":1'),
      });
      expect(
        await dbClient.manualTestRunScenario.findUnique({
          where: { id: target.id },
        }),
      ).toMatchObject({
        result: "blocked",
      });
    });

    it("appends and removes snapshots through dedicated scoped MCP actions", async () => {
      const additional = await createScenario({
        title: "First appended scenario",
        scenarioKey: "TP-SC-92",
        scenarioNumber: 92,
        steps: [],
      });
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      const first = run?.scenarios[0];
      if (!run || !first) throw new Error("Missing initial snapshot");
      const catalog = createActionCatalog(userId);
      const call = (
        operation: "add" | "remove",
        args: Record<string, unknown>,
      ) =>
        executeAction(catalog, {
          actionId: `testportal-${operation}-manual-test-run-scenarios`,
          arguments: { projectId, runId: run.id, ...args },
        });
      expect(
        (await call("add", { sourceScenarioIds: [first.id] })).isError,
      ).toBe(true);
      expect(
        (await call("remove", { scenarioIds: [scenarioOne.id] })).isError,
      ).toBe(true);
      expect(
        (await call("remove", { scenarioIds: [first.id] })).content[0],
      ).toMatchObject({
        text: expect.stringContaining("at least one"),
      });
      const added = await call("add", {
        sourceScenarioIds: [additional.id, scenarioOne.id, scenarioTwo.id],
      });
      expect(added.isError).not.toBe(true);
      const saved = await manualTestRunCreationModel.findById(
        projectId,
        run.id,
      );
      const target = saved?.scenarios[1];
      if (!target) throw new Error("Missing appended snapshot");
      expect(saved?.scenarios).toMatchObject([
        { id: first.id, sourceScenarioId: scenarioOne.id, result: "untested" },
        { sourceScenarioId: additional.id, result: "untested" },
        { sourceScenarioId: scenarioTwo.id, result: "untested" },
      ]);
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: target.id,
        result: "failed",
        resultById: userId,
      });
      const rejected = await call("remove", { scenarioIds: [target.id] });
      expect(rejected.isError).toBe(true);
      expect(rejected.content[0]).toMatchObject({
        text: expect.stringContaining('"failed":1'),
      });
      const removed = await call("remove", {
        scenarioIds: [target.id],
        confirmResultRemoval: true,
      });
      const content = removed.content[0];
      if (content?.type !== "text") throw new Error("Expected MCP text");
      expect(JSON.parse(content.text)).toMatchObject({
        removedResultCounts: { passed: 0, failed: 1, blocked: 0, skipped: 0 },
        scenarios: [
          { id: first.id, sourceScenarioId: scenarioOne.id },
          { sourceScenarioId: scenarioTwo.id },
        ],
      });
      await manualTestRunLifecycleModel.complete({
        projectId,
        runId: run.id,
        completedById: userId,
      });
      for (const locked of [
        await call("add", { sourceScenarioIds: [additional.id] }),
        await call("remove", {
          scenarioIds: [first.id],
          confirmResultRemoval: true,
        }),
      ]) {
        expect(locked.isError).toBe(true);
        expect(locked.content[0]).toMatchObject({
          text: expect.stringContaining("runs are locked"),
        });
      }
    });

    it("reorders by snapshot ID and applies MCP bulk filters across pages", async () => {
      const bulkProjectId = randomUUID();
      await dbClient.project.create({
        data: { id: bulkProjectId, name: bulkProjectId, ownerId: userId },
      });
      try {
        const sourceIds = Array.from({ length: 31 }, () => randomUUID());
        const unmatchedSourceId = randomUUID();
        const runSourceIds = [...sourceIds, unmatchedSourceId];
        await dbClient.testScenario.createMany({
          data: runSourceIds.map((id, index) => ({
            id,
            projectId: bulkProjectId,
            title:
              id === unmatchedSourceId
                ? "Unmatched scenario"
                : `Bulk match ${index}`,
            contentMd: "",
            contentMdHash: "",
            createdById: userId,
            scenarioNumber: index + 1,
            scenarioKey: `TP-SC-${index + 1}`,
          })),
        });
        const tag = await dbClient.scenarioTag.create({
          data: { projectId: bulkProjectId, name: "Bulk filter" },
        });
        await dbClient.scenarioTagAssignment.createMany({
          data: sourceIds.map((scenarioId) => ({
            projectId: bulkProjectId,
            scenarioId,
            tagId: tag.id,
          })),
        });
        const run = await manualTestRunCreationModel.createFromCatalog({
          projectId: bulkProjectId,
          executedById: userId,
          scenarioIds: runSourceIds,
        });
        if (!run) throw new Error("Missing bulk fixture");
        const ids = run.scenarios.map(({ id }) => id).reverse();
        const catalog = createActionCatalog(assigneeId);
        const call = (actionId: string, args: Record<string, unknown> = {}) =>
          executeAction(catalog, {
            actionId: `testportal-${actionId}`,
            arguments: { projectId: bulkProjectId, runId: run.id, ...args },
          });
        const reorder = "reorder-manual-test-run-scenarios";
        const results = "bulk-update-manual-test-run-scenario-results";
        const assignees = "bulk-update-manual-test-run-scenario-assignees";
        expect(
          (await call(reorder, { scenarioIds: ids.slice(1) })).isError,
        ).toBe(true);
        expect((await call(reorder, { scenarioIds: ids })).isError).not.toBe(
          true,
        );
        expect(
          (
            await call(results, {
              scenarioIds: [unmatchedSourceId],
              result: "failed",
            })
          ).isError,
        ).toBe(true);
        expect(
          (
            await call(assignees, {
              filters: {},
              scenarioIds: ids,
              assigneeId,
            })
          ).isError,
        ).toBe(true);
        expect(
          (
            await call(assignees, {
              filters: {
                search: " BULK match ",
                results: ["untested"],
                folderPaths: [null],
                assigneeIds: [null],
                tagIds: [tag.id],
              },
              assigneeId,
            })
          ).isError,
        ).not.toBe(true);
        expect(
          (
            await call(results, {
              filters: { assigneeIds: [assigneeId] },
              result: "passed",
            })
          ).isError,
        ).not.toBe(true);
        const saved = await manualTestRunCreationModel.findById(
          bulkProjectId,
          run.id,
        );
        expect(saved?.scenarios.map(({ id }) => id)).toEqual(ids);
        expect(
          saved?.scenarios.filter(
            ({ assigneeId: owner, result, resultById }) =>
              owner === assigneeId &&
              result === "passed" &&
              resultById === assigneeId,
          ),
        ).toHaveLength(sourceIds.length);
        expect(saved?.scenarios[0]).toMatchObject({
          sourceScenarioId: unmatchedSourceId,
          result: "untested",
          assigneeId: null,
        });
        expect(
          (await call(assignees, { scenarioIds: ids, assigneeId: null }))
            .isError,
        ).not.toBe(true);
        expect(
          await dbClient.manualTestRunScenario.count({
            where: { manualTestRunId: run.id, assigneeId: null },
          }),
        ).toBe(ids.length);
        await manualTestRunLifecycleModel.complete({
          projectId: bulkProjectId,
          runId: run.id,
          completedById: userId,
        });
        expect(
          (await call(results, { filters: {}, result: "blocked" })).isError,
        ).toBe(true);
      } finally {
        await dbClient.project.delete({ where: { id: bulkProjectId } });
      }
    });

    it("rolls back detail metadata and membership if adding a copied step fails", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
        title: "Before rollback",
      });
      if (!run) throw new Error("Run was not created");
      const suffix = randomUUID().replaceAll("-", "");
      const functionName = `tp60_fail_detail_step_${suffix}`;
      const triggerName = `tp60_fail_detail_step_trigger_${suffix}`;
      await dbClient.$executeRawUnsafe(
        `CREATE FUNCTION "${functionName}"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fixture detail step failure'; END; $$ LANGUAGE plpgsql`,
      );
      await dbClient.$executeRawUnsafe(
        `CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "ManualTestRunScenarioStep" FOR EACH ROW EXECUTE FUNCTION "${functionName}"()`,
      );
      try {
        await expect(
          manualTestRunMutationModel.updateDetails({
            projectId,
            runId: run.id,
            title: "Must roll back",
            scenarioIds: [scenarioTwo.id],
            environmentProperties: [{ name: "region", value: "EU" }],
          }),
        ).rejects.toThrow("fixture detail step failure");
      } finally {
        await dbClient.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS "${triggerName}" ON "ManualTestRunScenarioStep"`,
        );
        await dbClient.$executeRawUnsafe(
          `DROP FUNCTION IF EXISTS "${functionName}"()`,
        );
      }
      const unchanged = await manualTestRunCreationModel.findById(
        projectId,
        run.id,
      );
      expect(unchanged?.title).toBe("Before rollback");
      expect(unchanged?.environmentProperties).toEqual([]);
      expect(
        unchanged?.scenarios.map(({ sourceScenarioId }) => sourceScenarioId),
      ).toEqual([scenarioOne.id]);
    });

    it("persists project-scoped scenario and step evidence across completion and reopen", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      if (!run) throw new Error("Run was not created");
      const scenario = run.scenarios[0];
      const step = scenario?.steps[0];
      if (!scenario || !step)
        throw new Error("Scenario evidence fixture is missing");
      const catalog = createActionCatalog(assigneeId);
      const call = (actionId: string, args: Record<string, unknown> = {}) =>
        executeAction(catalog, {
          actionId: `testportal-${actionId}`,
          arguments: { projectId, runId: run.id, ...args },
        });
      const updateEvidence = (args: Record<string, unknown>) =>
        call("update-manual-test-run-scenario-evidence", {
          scenarioId: scenario.id,
          ...args,
        });
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: scenario.id,
        result: "blocked",
        resultById: userId,
      });
      const set = await updateEvidence({
        executionComment: "Waiting for service",
        defectReference: "BUG-100",
      });
      expect(set.isError).not.toBe(true);
      const saved = await manualTestRunMutationModel.updateScenarioEvidence({
        projectId,
        runId: run.id,
        scenarioId: scenario.id,
        steps: [
          {
            id: step.id,
            comment: "Endpoint returned 503",
            blockedFlag: true,
            blockedComment: "Service unavailable",
          },
        ],
      });
      expect(saved?.scenarios[0]).toMatchObject({
        executionComment: "Waiting for service",
        defectReference: "BUG-100",
        steps: [
          {
            comment: "Endpoint returned 503",
            blockedFlag: true,
            blockedComment: "Service unavailable",
          },
        ],
      });
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: scenario.id,
        result: "failed",
        resultById: userId,
      });
      const withIndependentFlags =
        await manualTestRunMutationModel.updateScenarioEvidence({
          projectId,
          runId: run.id,
          scenarioId: scenario.id,
          steps: [
            {
              id: step.id,
              failedFlag: true,
              failedComment: "Assertion failed",
            },
          ],
        });
      expect(withIndependentFlags?.scenarios[0]?.steps[0]).toMatchObject({
        failedFlag: true,
        failedComment: "Assertion failed",
        blockedFlag: true,
        blockedComment: "Service unavailable",
      });
      await expect(
        manualTestRunMutationModel.updateScenarioEvidence({
          projectId: foreignProjectId,
          runId: run.id,
          scenarioId: scenario.id,
          executionComment: "Must not leak",
        }),
      ).resolves.toBeNull();
      await expect(
        manualTestRunMutationModel.updateScenarioEvidence({
          projectId,
          runId: run.id,
          scenarioId: scenario.id,
          steps: [{ id: randomUUID(), comment: "Outside this scenario" }],
        }),
      ).resolves.toBeNull();
      await manualTestRunLifecycleModel.complete({
        projectId,
        runId: run.id,
        completedById: userId,
      });
      await expect(
        manualTestRunMutationModel.updateScenarioEvidence({
          projectId,
          runId: run.id,
          scenarioId: scenario.id,
          executionComment: "Locked",
        }),
      ).rejects.toBeInstanceOf(ManualTestRunConflictError);
      const locked = await updateEvidence({ executionComment: null });
      expect(locked.isError).toBe(true);
      expect(locked.content[0]).toMatchObject({
        text: expect.stringContaining("runs are locked"),
      });
      const reopened = await call("reopen-manual-test-run");
      expect(reopened.isError).not.toBe(true);
      const reopenedContent = reopened.content[0];
      if (reopenedContent?.type !== "text")
        throw new Error("Expected MCP text");
      expect(JSON.parse(reopenedContent.text)).toMatchObject({
        status: "in_progress",
        scenarios: [
          {
            id: scenario.id,
            result: "failed",
            executionComment: "Waiting for service",
            defectReference: "BUG-100",
            steps: [
              {
                failedFlag: true,
                blockedFlag: true,
                blockedComment: "Service unavailable",
              },
            ],
          },
        ],
      });
      expect(
        (await updateEvidence({ executionComment: null })).isError,
      ).not.toBe(true);
      expect(
        await dbClient.manualTestRunScenario.findUnique({
          where: { id: scenario.id },
        }),
      ).toMatchObject({
        executionComment: null,
        defectReference: "BUG-100",
      });
      expect(
        (await updateEvidence({ defectReference: null })).isError,
      ).not.toBe(true);
      expect(
        await dbClient.manualTestRunScenario.findUnique({
          where: { id: scenario.id },
        }),
      ).toMatchObject({
        executionComment: null,
        defectReference: null,
      });
      const deleted = await call("delete-manual-test-run");
      expect(deleted.isError).not.toBe(true);
      expect(deleted.content[0]).toMatchObject({
        text: expect.stringContaining('"deleted": true'),
      });
      expect(
        await dbClient.manualTestRunScenarioResultHistory.count({
          where: { scenarioId: scenario.id },
        }),
      ).toBe(0);
      expect(
        await dbClient.manualTestRunLifecycleInterval.count({
          where: { manualTestRunId: run.id },
        }),
      ).toBe(0);
      expect(
        await dbClient.manualTestRunScenario.findUnique({
          where: { id: scenario.id },
        }),
      ).toBeNull();
      expect(
        await dbClient.testScenario.findUnique({
          where: { id: scenarioOne.id },
        }),
      ).not.toBeNull();
    });

    it("uses the suite name and ordered suite membership", async () => {
      const suite = await dbClient.testSuite.create({
        data: {
          projectId,
          name: "Release acceptance",
          members: {
            create: [
              { testScenarioId: scenarioTwo.id, position: 0 },
              { testScenarioId: scenarioOne.id, position: 1 },
            ],
          },
        },
      });
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        suiteId: suite.id,
      });

      expect(run?.title).toBe("Release acceptance");
      expect(
        run?.scenarios.map(({ sourceScenarioId }) => sourceScenarioId),
      ).toEqual([scenarioTwo.id, scenarioOne.id]);
    });

    it("rejects a missing or foreign-project source without a partial run", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId: foreignProjectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
      });
      expect(run).toBeNull();
      expect(
        await dbClient.manualTestRun.count({
          where: { projectId: foreignProjectId },
        }),
      ).toBe(0);
    });

    it("rolls back the run and every snapshot when a copied step insert fails", async () => {
      const suffix = randomUUID().replaceAll("-", "");
      const functionName = `tp59_fail_step_${suffix}`;
      const triggerName = `tp59_fail_step_trigger_${suffix}`;
      await dbClient.$executeRawUnsafe(
        `CREATE FUNCTION "${functionName}"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fixture step failure'; END; $$ LANGUAGE plpgsql`,
      );
      await dbClient.$executeRawUnsafe(
        `CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "ManualTestRunScenarioStep" FOR EACH ROW EXECUTE FUNCTION "${functionName}"()`,
      );
      try {
        await expect(
          manualTestRunCreationModel.createFromCatalog({
            projectId,
            executedById: userId,
            scenarioIds: [scenarioOne.id, scenarioTwo.id],
          }),
        ).rejects.toThrow("fixture step failure");
        expect(
          await dbClient.manualTestRun.count({ where: { projectId } }),
        ).toBe(0);
        expect(
          await dbClient.manualTestRunScenario.count({ where: { projectId } }),
        ).toBe(0);
      } finally {
        await dbClient.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS "${triggerName}" ON "ManualTestRunScenarioStep"`,
        );
        await dbClient.$executeRawUnsafe(
          `DROP FUNCTION IF EXISTS "${functionName}"()`,
        );
      }
    });

    it("filters recent runs, isolates projects, paginates, and reports whole-run counts", async () => {
      const now = new Date("2026-11-12T12:00:00.000Z");
      const active = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
      });
      const recentCompleted =
        await manualTestRunCreationModel.createFromCatalog({
          projectId,
          executedById: userId,
          scenarioIds: [scenarioOne.id],
        });
      const oldCompleted = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioTwo.id],
      });
      if (!active || !recentCompleted || !oldCompleted)
        throw new Error("Failed to create history fixture");

      await dbClient.manualTestRun.update({
        where: { id: recentCompleted.id },
        data: {
          status: "completed",
          startedAt: new Date("2026-11-02T12:00:00.000Z"),
          completedAt: new Date("2026-11-09T12:00:00.000Z"),
          completedById: userId,
          updatedAt: new Date("2026-11-09T12:00:00.000Z"),
        },
      });
      await dbClient.manualTestRunLifecycleInterval.updateMany({
        where: { manualTestRunId: recentCompleted.id },
        data: {
          startedAt: new Date("2026-11-02T12:00:00.000Z"),
          endedAt: new Date("2026-11-09T12:00:00.000Z"),
        },
      });
      await dbClient.manualTestRunScenario.updateMany({
        where: { manualTestRunId: recentCompleted.id },
        data: {
          result: "passed",
          resultById: userId,
          resultAt: new Date("2026-11-09T12:00:00.000Z"),
        },
      });
      await dbClient.manualTestRun.update({
        where: { id: oldCompleted.id },
        data: {
          status: "completed",
          startedAt: new Date("2026-10-20T12:00:00.000Z"),
          completedAt: new Date("2026-11-02T12:00:00.000Z"),
          completedById: userId,
          updatedAt: new Date("2026-11-02T12:00:00.000Z"),
        },
      });
      await dbClient.manualTestRunLifecycleInterval.updateMany({
        where: { manualTestRunId: oldCompleted.id },
        data: {
          startedAt: new Date("2026-10-20T12:00:00.000Z"),
          endedAt: new Date("2026-11-02T12:00:00.000Z"),
        },
      });

      const firstPage = await manualTestRunHistoryModel.list(
        {
          projectId,
          show: "all",
          period: "recent",
          timeZone: "UTC",
          page: 1,
          limit: 1,
        },
        now,
      );
      const secondPage = await manualTestRunHistoryModel.list(
        {
          projectId,
          show: "all",
          period: "recent",
          timeZone: "UTC",
          page: 2,
          limit: 1,
        },
        now,
      );
      const completedOnly = await manualTestRunHistoryModel.list(
        { projectId, show: "completed", period: "recent", timeZone: "UTC" },
        now,
      );

      expect(firstPage.total).toBe(2);
      expect(firstPage.totalPages).toBe(2);
      expect(firstPage.runs[0]?.id).not.toBe(secondPage.runs[0]?.id);
      expect([firstPage.runs[0]?.id, secondPage.runs[0]?.id]).toContain(
        active.id,
      );
      expect([firstPage.runs[0]?.id, secondPage.runs[0]?.id]).toContain(
        recentCompleted.id,
      );
      expect(completedOnly.runs.map(({ id }) => id)).toEqual([
        recentCompleted.id,
      ]);
      expect(completedOnly.runs[0]).toMatchObject({
        passedCount: 1,
        untestedCount: 0,
        scenarioCount: 1,
        completedDay: "2026-11-09",
      });
      expect(
        (
          await manualTestRunHistoryModel.list(
            {
              projectId,
              show: "all",
              period: "any_time",
              timeZone: "UTC",
              search: "does not match",
            },
            now,
          )
        ).total,
      ).toBe(0);
      expect(
        await manualTestRunHistoryModel.findById(projectId, active.id),
      ).not.toBeNull();
      expect(
        await manualTestRunHistoryModel.findById(foreignProjectId, active.id),
      ).toBeNull();
      expect(
        (
          await manualTestRunHistoryModel.list(
            {
              projectId: foreignProjectId,
              show: "all",
              period: "any_time",
              timeZone: "UTC",
            },
            now,
          )
        ).total,
      ).toBe(0);
    });

    it("includes runs whose lifecycle interval overlaps a custom period", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      if (!run) throw new Error("Failed to create overlap fixture");
      await dbClient.manualTestRun.update({
        where: { id: run.id },
        data: {
          status: "completed",
          startedAt: new Date("2026-10-19T00:00:00.000Z"),
          completedAt: new Date("2026-10-23T00:00:00.000Z"),
          completedById: userId,
        },
      });
      await dbClient.manualTestRunLifecycleInterval.updateMany({
        where: { manualTestRunId: run.id },
        data: {
          startedAt: new Date("2026-10-19T00:00:00.000Z"),
          endedAt: new Date("2026-10-23T00:00:00.000Z"),
        },
      });
      const page = await manualTestRunHistoryModel.list(
        {
          projectId,
          show: "completed",
          period: "custom",
          timeZone: "UTC",
          dateFrom: "2026-10-20",
          dateTo: "2026-10-22",
        },
        new Date("2026-11-12T12:00:00.000Z"),
      );
      expect(page.runs.map(({ id }) => id)).toContain(run.id);
    });

    it("reorders and updates membership in a run with 10,000 scenarios", async () => {
      const scenarios = Array.from({ length: 10_000 }, (_, index) => ({
        id: randomUUID(),
        projectId,
        createdById: userId,
        title: `Large run scenario ${index}`,
        scenarioKey: `TP-LARGE-${index}`,
        scenarioNumber: index + 100,
        contentMd: "",
        contentMdHash: "a".repeat(64),
      }));
      await dbClient.testScenario.createMany({ data: scenarios });
      const sourceIds = scenarios.map(({ id }) => id);
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: sourceIds,
      });
      if (!run) throw new Error("Failed to create large run fixture");

      const reversedSnapshots = [...run.scenarios].reverse();
      const reordered = await manualTestRunMutationModel.reorder({
        projectId,
        runId: run.id,
        scenarioIds: reversedSnapshots.map(({ id }) => id),
      });
      expect(reordered?.scenarios.map(({ id }) => id)).toEqual(
        reversedSnapshots.map(({ id }) => id),
      );

      // Drop the first snapshot in run order, retain the rest, and append a new one.
      const retainedSnapshots = reversedSnapshots.slice(1);
      const updated = await manualTestRunMutationModel.updateDetails({
        projectId,
        runId: run.id,
        title: "Updated large run",
        scenarioIds: [scenarioOne.id, ...sourceIds.slice(0, -1)],
        environmentProperties: [],
      });
      expect(updated?.scenarios.slice(0, -1).map(({ id }) => id)).toEqual(
        retainedSnapshots.map(({ id }) => id),
      );
      expect(updated?.scenarios.at(-1)).toMatchObject({
        sourceScenarioId: scenarioOne.id,
        position: 9_999,
        result: "untested",
      });
    }, 20_000);

    it("updates independent results, assignments, order, bulk targets, and rejects locked or foreign targets", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
      });
      if (!run) throw new Error("Failed to create mutation fixture");
      const [first, second] = run.scenarios;
      if (!first || !second)
        throw new Error("Mutation fixture is missing scenario snapshots");

      const assigned = await manualTestRunMutationModel.updateAssignee({
        projectId,
        runId: run.id,
        scenarioId: first.id,
        assigneeId,
      });
      const resulted = await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: first.id,
        result: "passed",
        resultById: userId,
      });
      expect(assigned?.scenarios[0]).toMatchObject({ assigneeId });
      expect(resulted?.scenarios[0]).toMatchObject({
        result: "passed",
        resultById: userId,
        assigneeId,
      });

      await dbClient.user.update({
        where: { id: assigneeId },
        data: { status: "suspended" },
      });
      expect(
        await manualTestRunMutationModel.updateAssignee({
          projectId,
          runId: run.id,
          scenarioId: first.id,
          assigneeId,
        }),
      ).toBeNull();
      await dbClient.user.update({
        where: { id: assigneeId },
        data: { status: "active" },
      });

      const otherRun = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      const foreignSnapshot = otherRun?.scenarios[0];
      if (!foreignSnapshot)
        throw new Error("Failed to create out-of-run fixture");
      expect(
        await manualTestRunMutationModel.bulkUpdate({
          projectId,
          runId: run.id,
          scenarioIds: [first.id, foreignSnapshot.id],
          result: "failed",
          resultById: userId,
        }),
      ).toBeNull();
      expect(
        (await manualTestRunCreationModel.findById(projectId, run.id))
          ?.scenarios[0]?.result,
      ).toBe("passed");

      const reordered = await manualTestRunMutationModel.reorder({
        projectId,
        runId: run.id,
        scenarioIds: [second.id, first.id],
      });
      expect(reordered?.scenarios.map(({ id }) => id)).toEqual([
        second.id,
        first.id,
      ]);

      const bulk = await manualTestRunMutationModel.bulkUpdate({
        projectId,
        runId: run.id,
        scenarioIds: [first.id, second.id],
        result: "failed",
        resultById: userId,
        assigneeId: null,
      });
      expect(
        bulk?.scenarios.map(
          ({ result, resultById, assigneeId: assignedTo }) => ({
            result,
            resultById,
            assignedTo,
          }),
        ),
      ).toEqual([
        { result: "failed", resultById: userId, assignedTo: null },
        { result: "failed", resultById: userId, assignedTo: null },
      ]);
      expect(
        await manualTestRunMutationModel.updateResult({
          projectId,
          runId: run.id,
          scenarioId: foreignSnapshot.id,
          result: "passed",
          resultById: userId,
        }),
      ).toBeNull();

      const completedAt = new Date();
      await dbClient.manualTestRun.update({
        where: { id: run.id },
        data: { status: "completed", completedAt, completedById: userId },
      });
      await dbClient.manualTestRunLifecycleInterval.updateMany({
        where: { manualTestRunId: run.id },
        data: { endedAt: completedAt },
      });
      await expect(
        manualTestRunMutationModel.updateAssignee({
          projectId,
          runId: run.id,
          scenarioId: first.id,
          assigneeId: null,
        }),
      ).rejects.toThrow("Completed manual test runs are locked");
      expect(
        (await manualTestRunCreationModel.findById(projectId, run.id))
          ?.scenarios[1]?.result,
      ).toBe("failed");
    });

    it("updates the run timestamp after each successful scenario mutation", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
      });
      if (!run?.scenarios[0] || !run.scenarios[1])
        throw new Error("Missing fixture");
      const first = run.scenarios[0].id;
      const second = run.scenarios[1].id;
      const old = new Date("2020-01-01T00:00:00Z");
      const operations = [
        () =>
          manualTestRunMutationModel.updateResult({
            projectId,
            runId: run.id,
            scenarioId: first,
            result: "passed",
            resultById: userId,
          }),
        () =>
          manualTestRunMutationModel.updateAssignee({
            projectId,
            runId: run.id,
            scenarioId: first,
            assigneeId,
          }),
        () =>
          manualTestRunMutationModel.reorder({
            projectId,
            runId: run.id,
            scenarioIds: [second, first],
          }),
        () =>
          manualTestRunMutationModel.bulkUpdate({
            projectId,
            runId: run.id,
            scenarioIds: [first, second],
            result: "failed",
            resultById: userId,
          }),
      ];
      for (const operation of operations) {
        await dbClient.manualTestRun.update({
          where: { id: run.id },
          data: { updatedAt: old },
        });
        const updated = await operation();
        expect(updated?.updatedAt.getTime()).toBeGreaterThan(old.getTime());
      }
    });

    it("rejects fully-marked completion when a scenario becomes untested and preserves the run", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      if (!run?.scenarios[0])
        throw new Error("Expected a run with one scenario");
      const scenarioId = run.scenarios[0].id;
      await expect(
        manualTestRunLifecycleModel.complete({
          projectId,
          runId: run.id,
          completedById: userId,
          requireAllMarked: true,
        }),
      ).rejects.toBeInstanceOf(ManualTestRunConflictError);
      const unchanged = await manualTestRunCreationModel.findById(
        projectId,
        run.id,
      );
      expect(unchanged?.status).toBe("in_progress");
      expect(unchanged?.scenarios[0]?.result).toBe("untested");
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId,
        result: "passed",
        resultById: userId,
      });
      const completed = await manualTestRunLifecycleModel.complete({
        projectId,
        runId: run.id,
        completedById: userId,
        requireAllMarked: true,
      });
      expect(completed?.status).toBe("completed");
      expect(completed?.skippedAtCompletion).toBe(0);
    });

    it("completes atomically, skips only untested scenarios, and reopens without losing results", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id, scenarioTwo.id],
      });
      if (!run) throw new Error("Failed to create lifecycle fixture");
      const first = run.scenarios[0];
      const second = run.scenarios[1];
      if (!first || !second)
        throw new Error("Lifecycle fixture is missing scenarios");
      await manualTestRunMutationModel.updateResult({
        projectId,
        runId: run.id,
        scenarioId: first.id,
        result: "passed",
        resultById: assigneeId,
      });

      const completed = await manualTestRunLifecycleModel.complete({
        projectId,
        runId: run.id,
        completedById: userId,
      });
      expect(completed).toMatchObject({
        status: "completed",
        hasBeenReopened: false,
        completedById: userId,
        skippedAtCompletion: 1,
      });
      expect(completed?.completedAt).toBeInstanceOf(Date);
      expect(completed?.scenarios.map(({ result }) => result)).toEqual([
        "passed",
        "skipped",
      ]);
      expect(completed?.scenarios[0]).toMatchObject({ resultById: assigneeId });
      expect(completed?.scenarios[1]).toMatchObject({ resultById: userId });
      expect(
        await dbClient.manualTestRunLifecycleInterval.count({
          where: { manualTestRunId: run.id, endedAt: null },
        }),
      ).toBe(0);

      const reopened = await manualTestRunLifecycleModel.reopen({
        projectId,
        runId: run.id,
        reopenedById: assigneeId,
      });
      expect(reopened).toMatchObject({
        status: "in_progress",
        hasBeenReopened: true,
        completedAt: null,
        completedById: null,
        skippedAtCompletion: 0,
      });
      expect(
        reopened?.scenarios.map(({ result, resultById }) => ({
          result,
          resultById,
        })),
      ).toEqual([
        { result: "passed", resultById: assigneeId },
        { result: "skipped", resultById: userId },
      ]);
      expect(
        await dbClient.manualTestRunLifecycleInterval.count({
          where: { manualTestRunId: run.id, endedAt: null },
        }),
      ).toBe(1);
      const completedAgain = await manualTestRunLifecycleModel.complete({
        projectId,
        runId: run.id,
        completedById: userId,
      });
      expect(completedAgain?.hasBeenReopened).toBe(true);
      expect(
        await dbClient.manualTestRunLifecycleInterval.count({
          where: { manualTestRunId: run.id, endedAt: null },
        }),
      ).toBe(0);
      await expect(
        manualTestRunMutationModel.updateDetails({
          projectId,
          runId: run.id,
          title: "Locked edit",
          scenarioIds: [first.id, second.id],
          environmentProperties: [],
        }),
      ).rejects.toBeInstanceOf(ManualTestRunConflictError);
      expect(
        await dbClient.manualTestRunLifecycleInterval.count({
          where: { manualTestRunId: run.id, endedAt: { not: null } },
        }),
      ).toBe(2);
    });

    it("serializes a result write racing with completion", async () => {
      const run = await manualTestRunCreationModel.createFromCatalog({
        projectId,
        executedById: userId,
        scenarioIds: [scenarioOne.id],
      });
      const scenario = run?.scenarios[0];
      if (!run || !scenario)
        throw new Error("Failed to create lifecycle race fixture");
      const outcomes = await Promise.allSettled([
        manualTestRunMutationModel.updateResult({
          projectId,
          runId: run.id,
          scenarioId: scenario.id,
          result: "passed",
          resultById: assigneeId,
        }),
        manualTestRunLifecycleModel.complete({
          projectId,
          runId: run.id,
          completedById: userId,
        }),
      ]);
      expect(outcomes[1]?.status).toBe("fulfilled");
      const finalRun = await manualTestRunCreationModel.findById(
        projectId,
        run.id,
      );
      expect(finalRun?.status).toBe("completed");
      expect(["passed", "skipped"]).toContain(finalRun?.scenarios[0]?.result);
      expect(finalRun?.skippedAtCompletion).toBe(
        finalRun?.scenarios[0]?.result === "skipped" ? 1 : 0,
      );
      if (outcomes[0]?.status === "rejected") {
        expect(outcomes[0].reason).toMatchObject({
          code: "MANUAL_TEST_RUN_CONFLICT",
        });
      }
    });
  },
);
