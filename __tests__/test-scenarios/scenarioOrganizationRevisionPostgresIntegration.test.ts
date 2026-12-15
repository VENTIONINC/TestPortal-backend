// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0
import "@/test-utils/testEnv";
import { randomUUID } from "node:crypto";
import { dbClient } from "@/prisma/client";
import { testScenarioService as scenarios } from "@/services/testScenarioService";
import { testScenarioOrganizationService as service } from "@/services/testScenarioOrganizationService";
const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;
describePostgres("organization scenario revisions", () => {
  const userId = randomUUID(),
    otherUserId = randomUUID(),
    projectId = randomUUID(),
    scenarioId = randomUUID();
  beforeAll(async () => {
    await dbClient.user.create({
      data: { id: userId, name: "Editor", email: `${userId}@example.test` },
    });
    await dbClient.user.create({
      data: { id: otherUserId, name: "Other editor", email: `${otherUserId}@example.test` },
    });
    await dbClient.project.create({
      data: {
        id: projectId,
        name: projectId,
        ownerId: userId,
        lastScenarioNumber: 1,
      },
    });
    await dbClient.testScenario.create({
      data: {
        id: scenarioId,
        projectId,
        createdById: userId,
        title: "Organization",
        scenarioKey: "TMS-1",
        scenarioNumber: 1,
        contentMd: "",
        contentMdHash: "",
      },
    });
  });
  afterAll(async () => {
    await dbClient.project.delete({ where: { id: projectId } });
    await dbClient.user.delete({ where: { id: userId } });
    await dbClient.user.delete({ where: { id: otherUserId } });
    await dbClient.$disconnect();
  });
  it("invalidates only changed memberships, preserves unknown actor and leaves reorder revision intact", async () => {
    const suite = await service.createSuite({ projectId, name: "Suite" });
    const revision = async () =>
      (
        await dbClient.testScenario.findUniqueOrThrow({
          where: { id: scenarioId },
        })
      ).revision;
    await service.mutateMembers({
      projectId,
      suiteId: suite.id,
      scenarioIds: [scenarioId],
      operation: "add",
    });
    expect(await revision()).toBe(2);
    await service.mutateMembers({
      projectId,
      suiteId: suite.id,
      scenarioIds: [scenarioId],
      operation: "add",
    });
    const suiteBeforeOrder = await service.getSuite(projectId, suite.id);
    await service.reorderMembers({
      projectId,
      suiteId: suite.id,
      expectedMembershipRevision: suiteBeforeOrder.membershipRevision,
      expectedScenarioIds: suiteBeforeOrder.members.map(({ testScenarioId }) => testScenarioId),
      scenarioIds: [scenarioId],
    });
    expect(await revision()).toBe(2);
    expect(
      (
        await dbClient.testScenario.findUniqueOrThrow({
          where: { id: scenarioId },
        })
      ).updatedById,
    ).toBeNull();
    await service.deleteSuite(projectId, suite.id);
    expect(await revision()).toBe(3);
  });
  it("attributes moves and folder reassignment, and rejects foreign IDs atomically", async () => {
    const folder = await service.createFolder({ projectId, name: "Folder" });
    const before = await dbClient.testScenario.findUniqueOrThrow({
      where: { id: scenarioId },
    });
    await service.moveScenarios({
      projectId,
      scenarioIds: [scenarioId],
      folderId: folder.id,
      updatedById: userId,
    });
    expect(
      await dbClient.testScenario.findUniqueOrThrow({
        where: { id: scenarioId },
      }),
    ).toMatchObject({
      revision: before.revision + 1,
      updatedById: userId,
      folderId: folder.id,
    });
    await service.moveScenarios({
      projectId,
      scenarioIds: [scenarioId],
      folderId: folder.id,
      updatedById: userId,
    });
    expect(
      (
        await dbClient.testScenario.findUniqueOrThrow({
          where: { id: scenarioId },
        })
      ).revision,
    ).toBe(before.revision + 1);
    await expect(
      service.moveScenarios({
        projectId,
        scenarioIds: [scenarioId, randomUUID()],
        folderId: null,
        updatedById: userId,
      }),
    ).rejects.toThrow();
    expect(
      (
        await dbClient.testScenario.findUniqueOrThrow({
          where: { id: scenarioId },
        })
      ).folderId,
    ).toBe(folder.id);
    await service.deleteFolder({
      projectId,
      folderId: folder.id,
      updatedById: userId,
    });
    expect(
      await dbClient.testScenario.findUniqueOrThrow({
        where: { id: scenarioId },
      }),
    ).toMatchObject({
      revision: before.revision + 2,
      updatedById: userId,
      folderId: null,
    });
  });
  it("deletes and restores a nested folder subtree with scenario placement and revision guards", async () => {
    const root = await service.createFolder({ projectId, name: `Undo root ${randomUUID()}` });
    const child = await service.createFolder({ projectId, name: "Child", parentId: root.id });
    const nested = await service.createFolder({ projectId, name: "Nested", parentId: child.id });
    const scenario = await scenarios.createScenario({ projectId, createdById: userId, title: `Undo ${randomUUID()}`, folderId: nested.id, steps: [{ action: "Retain" }] });
    await expect(service.deleteFolder({ projectId, folderId: randomUUID(), updatedById: userId })).rejects.toMatchObject({ status: 404 });
    expect(await dbClient.testScenarioFolder.count({ where: { id: { in: [root.id, child.id, nested.id] } } })).toBe(3);
    expect((await scenarios.getScenarioById(scenario.id, projectId)).folderId).toBe(nested.id);
    const snapshot = await service.deleteFolder({ projectId, folderId: root.id, updatedById: userId });
    expect(snapshot.restoreData.folders.map((folder) => folder.id)).toEqual(expect.arrayContaining([root.id, child.id, nested.id]));
    expect((await scenarios.getScenarioById(scenario.id, projectId)).folderId).toBeNull();
    await service.restoreFolderDeletion({ projectId, restoreData: snapshot.restoreData, updatedById: userId });
    expect((await scenarios.getScenarioById(scenario.id, projectId)).folderId).toBe(nested.id);
    expect(await dbClient.testScenarioFolder.findMany({ where: { id: { in: [root.id, child.id, nested.id] } } })).toHaveLength(3);
  });
  it("rejects restoring a subtree when its parent has moved too deep", async () => {
    const parent = await service.createFolder({ projectId, name: `Parent ${randomUUID()}` });
    const root = await service.createFolder({ projectId, name: "Restored root", parentId: parent.id });
    const child = await service.createFolder({ projectId, name: "Restored child", parentId: root.id });
    const snapshot = await service.deleteFolder({ projectId, folderId: root.id, updatedById: userId });
    const top = await service.createFolder({ projectId, name: `Top ${randomUUID()}` });
    const middle = await service.createFolder({ projectId, name: "Middle", parentId: top.id });
    await service.updateFolder({ projectId, folderId: parent.id, parentId: middle.id });
    await expect(service.restoreFolderDeletion({ projectId, restoreData: snapshot.restoreData, updatedById: userId })).rejects.toMatchObject({ status: 409 });
    expect(await dbClient.testScenarioFolder.count({ where: { id: { in: [root.id, child.id] } } })).toBe(0);
  });
  it.each([0, 3])("restores an unchanged legacy hierarchy with %i external ancestors", async (externalDepth) => {
    const folders: Array<{ id: string }> = [];
    for (let depth = 1; depth <= 5; depth++) {
      folders.push(await dbClient.testScenarioFolder.create({ data: {
        projectId, name: `Legacy ${depth} ${randomUUID()}`,
        parentId: folders.at(-1)?.id ?? null,
      } }));
    }
    const deletedRoot = folders[externalDepth];
    const leaf = folders.at(-1);
    if (!deletedRoot || !leaf) throw new Error("Missing fixture folder");
    const scenario = await scenarios.createScenario({ projectId, createdById: userId, title: "Legacy Undo", folderId: leaf.id });
    const snapshot = await service.deleteFolder({ projectId, folderId: deletedRoot.id, updatedById: userId });
    expect(snapshot.restoreData.externalAncestors).toHaveLength(externalDepth);
    if (externalDepth > 0) {
      const parent = folders[externalDepth - 1];
      if (!parent) throw new Error("Missing parent fixture");
      await service.updateFolder({ projectId, folderId: parent.id, name: "Renamed ancestor" });
    }
    await service.restoreFolderDeletion({ projectId, restoreData: snapshot.restoreData, updatedById: userId });
    expect((await scenarios.getScenarioById(scenario.id, projectId)).folderId).toBe(leaf.id);
    expect(await dbClient.testScenarioFolder.count({ where: { id: { in: folders.map(({ id }) => id) } } })).toBe(5);
  });
  it("rejects legacy restoration when ancestry changes even at the same depth, without restoring scenarios", async () => {
    const top = await service.createFolder({ projectId, name: `Legacy top ${randomUUID()}` });
    const alternate = await service.createFolder({ projectId, name: `Alternate ${randomUUID()}` });
    const parent = await service.createFolder({ projectId, name: "Parent", parentId: top.id });
    const child = await service.createFolder({ projectId, name: "Child", parentId: parent.id });
    const leaf = await dbClient.testScenarioFolder.create({ data: { projectId, name: "Legacy leaf", parentId: child.id } });
    const scenario = await scenarios.createScenario({ projectId, createdById: userId, title: "Legacy conflict", folderId: leaf.id });
    const snapshot = await service.deleteFolder({ projectId, folderId: child.id, updatedById: userId });
    await service.updateFolder({ projectId, folderId: parent.id, parentId: alternate.id });
    await expect(service.restoreFolderDeletion({ projectId, restoreData: snapshot.restoreData, updatedById: userId })).rejects.toMatchObject({ status: 409 });
    expect(await dbClient.testScenarioFolder.count({ where: { id: { in: [child.id, leaf.id] } } })).toBe(0);
    expect((await scenarios.getScenarioById(scenario.id, projectId)).folderId).toBeNull();
  });
  it("accepts older snapshots within three levels but rejects deeper restoration without ancestry", async () => {
    const root = await service.createFolder({ projectId, name: `Old snapshot ${randomUUID()}` });
    const child = await service.createFolder({ projectId, name: "Child", parentId: root.id });
    const snapshot = await service.deleteFolder({ projectId, folderId: child.id, updatedById: userId });
    const { externalAncestors: _ancestors, ...oldSnapshot } = snapshot.restoreData;
    await service.restoreFolderDeletion({ projectId, restoreData: oldSnapshot, updatedById: userId });
    const deleted = await service.deleteFolder({ projectId, folderId: child.id, updatedById: userId });
    const top = await service.createFolder({ projectId, name: `New top ${randomUUID()}` });
    const middle = await service.createFolder({ projectId, name: "Middle", parentId: top.id });
    await service.updateFolder({ projectId, folderId: root.id, parentId: middle.id });
    const { externalAncestors: _deletedAncestors, ...oldDeepSnapshot } = deleted.restoreData;
    await expect(service.restoreFolderDeletion({ projectId, restoreData: oldDeepSnapshot, updatedById: userId })).rejects.toMatchObject({ status: 409 });
    expect(await dbClient.testScenarioFolder.findUnique({ where: { id: child.id } })).toBeNull();
  });
  it("rejects uppercase self and descendant parents and accepts a valid uppercase move", async () => {
    const root = await service.createFolder({ projectId, name: `Uppercase ${randomUUID()}` });
    const child = await service.createFolder({ projectId, name: "Child", parentId: root.id });
    for (const parentId of [root.id, child.id]) {
      await expect(service.updateFolder({ projectId, folderId: root.id, parentId: parentId.toUpperCase() })).rejects.toMatchObject({ status: 400, message: "Folder cannot be moved into itself or a descendant" });
      expect((await dbClient.testScenarioFolder.findUniqueOrThrow({ where: { id: root.id } })).parentId).toBeNull();
    }
    const destination = await service.createFolder({ projectId, name: `Destination ${randomUUID()}` });
    expect(await service.updateFolder({ projectId, folderId: child.id, parentId: destination.id.toUpperCase() })).toMatchObject({ parentId: destination.id });
    expect(await service.updateFolder({ projectId, folderId: child.id, parentId: null })).toMatchObject({ parentId: null });
  });
  it("restores mixed scenario folder placements atomically and rejects stale revisions", async () => {
    const firstFolder = await service.createFolder({ projectId, name: `Prior A ${randomUUID()}` });
    const secondFolder = await service.createFolder({ projectId, name: `Prior B ${randomUUID()}` });
    const destination = await service.createFolder({ projectId, name: `Destination ${randomUUID()}` });
    const changed = await service.createFolder({ projectId, name: `Changed ${randomUUID()}` });
    const first = await scenarios.createScenario({ projectId, createdById: userId, title: `Move A ${randomUUID()}`, folderId: firstFolder.id, steps: [{ action: "A" }] });
    const second = await scenarios.createScenario({ projectId, createdById: userId, title: `Move B ${randomUUID()}`, folderId: secondFolder.id, steps: [{ action: "B" }] });
    const move = await service.moveScenarios({ projectId, scenarioIds: [first.id, second.id], folderId: destination.id, updatedById: userId });
    await service.restoreScenarioFolders({ projectId, restoreData: move.restoreData, updatedById: userId });
    expect((await scenarios.getScenarioById(first.id, projectId)).folderId).toBe(firstFolder.id);
    expect((await scenarios.getScenarioById(second.id, projectId)).folderId).toBe(secondFolder.id);
    const staleMove = await service.moveScenarios({ projectId, scenarioIds: [first.id, second.id], folderId: destination.id, updatedById: userId });
    await service.moveScenarios({ projectId, scenarioIds: [first.id], folderId: changed.id, updatedById: userId });
    await expect(service.restoreScenarioFolders({ projectId, restoreData: staleMove.restoreData, updatedById: userId })).rejects.toMatchObject({ status: 409 });
    expect((await scenarios.getScenarioById(first.id, projectId)).folderId).toBe(changed.id);
    expect((await scenarios.getScenarioById(second.id, projectId)).folderId).toBe(destination.id);
  });
  it("does not partially restore a deleted tree when a scenario changed after deletion", async () => {
    const root = await service.createFolder({ projectId, name: `Stale root ${randomUUID()}` });
    const child = await service.createFolder({ projectId, name: "Child", parentId: root.id });
    const scenario = await scenarios.createScenario({ projectId, createdById: userId, title: `Stale ${randomUUID()}`, folderId: child.id, steps: [{ action: "Keep current" }] });
    const snapshot = await service.deleteFolder({ projectId, folderId: root.id, updatedById: userId });
    const newer = await service.createFolder({ projectId, name: `Newer ${randomUUID()}` });
    await service.moveScenarios({ projectId, scenarioIds: [scenario.id], folderId: newer.id, updatedById: userId });
    await expect(service.restoreFolderDeletion({ projectId, restoreData: snapshot.restoreData, updatedById: userId })).rejects.toMatchObject({ status: 409 });
    expect((await scenarios.getScenarioById(scenario.id, projectId)).folderId).toBe(newer.id);
    expect(await dbClient.testScenarioFolder.count({ where: { id: { in: [root.id, child.id] } } })).toBe(0);
  });
  it("serializes concurrent membership additions without lost revisions or positions", async () => {
    const suites = await Promise.all(
      ["First", "Second"].map((name) =>
        service.createSuite({ projectId, name }),
      ),
    );
    const before = await dbClient.testScenario.findUniqueOrThrow({
      where: { id: scenarioId },
    });
    await Promise.all(
      suites.map((suite) =>
        service.mutateMembers({
          projectId,
          suiteId: suite.id,
          scenarioIds: [scenarioId],
          operation: "add",
          updatedById: userId,
        }),
      ),
    );
    expect(
      (
        await dbClient.testScenario.findUniqueOrThrow({
          where: { id: scenarioId },
        })
      ).revision,
    ).toBe(before.revision + 2);
    await service.mutateMembers({
      projectId,
      suiteId: suites[0]?.id ?? "",
      scenarioIds: [scenarioId],
      operation: "remove",
      updatedById: userId,
    });
    expect(
      (
        await dbClient.testScenario.findUniqueOrThrow({
          where: { id: scenarioId },
        })
      ).revision,
    ).toBe(before.revision + 3);
  });
  it("stages suite additions and removals atomically and conditionally restores original positions", async () => {
    const suite = await service.createSuite({ projectId, name: "Staged changes" });
    const added = await scenarios.createScenario({ projectId, createdById: userId, title: "Staged addition" });
    await service.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [scenarioId], operation: "add" });
    const before = await service.getSuite(projectId, suite.id);
    const changed = await service.changeSuiteMembership({
      projectId,
      suiteId: suite.id,
      expectedMembershipRevision: before.membershipRevision,
      expectedScenarioIds: before.members.map(({ testScenarioId }) => testScenarioId),
      addScenarioIds: [added.id],
      removeScenarioIds: [scenarioId],
      updatedById: userId,
    });
    expect(changed.scenarioIds).toEqual([added.id]);
    const restored = await service.restoreSuiteMembership({
      projectId,
      suiteId: suite.id,
      expectedMembershipRevision: changed.membershipRevision,
      expectedScenarioIds: changed.scenarioIds,
      restoreData: changed.restoreData,
      updatedById: userId,
    });
    expect(restored.scenarioIds).toEqual([scenarioId]);
    await expect(service.restoreSuiteMembership({
      projectId,
      suiteId: suite.id,
      expectedMembershipRevision: changed.membershipRevision,
      expectedScenarioIds: changed.scenarioIds,
      restoreData: changed.restoreData,
      updatedById: userId,
    })).rejects.toMatchObject({ status: 409 });
    expect((await service.getSuite(projectId, suite.id)).members.map(({ testScenarioId }) => testScenarioId)).toEqual([scenarioId]);
  });
  it("restores a removed member after a no-op legacy reorder", async () => {
    const suite = await service.createSuite({ projectId, name: "No-op reorder undo" });
    const second = await scenarios.createScenario({ projectId, createdById: userId, title: "Second member" });
    const third = await scenarios.createScenario({ projectId, createdById: userId, title: "Third member" });
    await service.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [scenarioId, second.id, third.id], operation: "add" });
    const before = await service.getSuite(projectId, suite.id);
    const changed = await service.changeSuiteMembership({ projectId, suiteId: suite.id, expectedMembershipRevision: before.membershipRevision, expectedScenarioIds: before.members.map(({ testScenarioId }) => testScenarioId), addScenarioIds: [], removeScenarioIds: [second.id] });
    await service.reorderMembers({ projectId, suiteId: suite.id, scenarioIds: changed.scenarioIds });
    const restored = await service.restoreSuiteMembership({ projectId, suiteId: suite.id, expectedMembershipRevision: changed.membershipRevision, expectedScenarioIds: changed.scenarioIds, restoreData: changed.restoreData });
    expect(restored.scenarioIds).toEqual([scenarioId, second.id, third.id]);
  });
  it("moves memberships atomically and restores only destination links created by the move", async () => {
    const [source, destination] = await Promise.all([
      service.createSuite({ projectId, name: "Move source" }),
      service.createSuite({ projectId, name: "Move destination" }),
    ]);
    const second = await scenarios.createScenario({ projectId, createdById: userId, title: "Move second" });
    await service.mutateMembers({ projectId, suiteId: source.id, scenarioIds: [scenarioId, second.id], operation: "add" });
    await service.mutateMembers({ projectId, suiteId: destination.id, scenarioIds: [scenarioId], operation: "add" });
    const [sourceBefore, destinationBefore] = await Promise.all([service.getSuite(projectId, source.id), service.getSuite(projectId, destination.id)]);
    const moved = await service.moveSuiteMembership({
      projectId,
      sourceSuiteId: source.id,
      destinationSuiteId: destination.id,
      scenarioIds: [scenarioId, second.id],
      expectedSourceMembershipRevision: sourceBefore.membershipRevision,
      expectedDestinationMembershipRevision: destinationBefore.membershipRevision,
      expectedSourceScenarioIds: sourceBefore.members.map(({ testScenarioId }) => testScenarioId),
      expectedDestinationScenarioIds: destinationBefore.members.map(({ testScenarioId }) => testScenarioId),
      updatedById: userId,
    });
    expect(moved.alreadyInDestination).toEqual([scenarioId]);
    expect(moved.restoreData.destinationAddedScenarioIds).toEqual([second.id]);
    const restored = await service.restoreSuiteMove({
      projectId,
      expectedSourceMembershipRevision: moved.sourceMembershipRevision,
      expectedDestinationMembershipRevision: moved.destinationMembershipRevision,
      expectedSourceScenarioIds: moved.sourceScenarioIds,
      expectedDestinationScenarioIds: moved.destinationScenarioIds,
      restoreData: moved.restoreData,
      updatedById: userId,
    });
    expect(restored.sourceScenarioIds).toEqual([scenarioId, second.id]);
    expect(restored.destinationScenarioIds).toEqual([scenarioId]);
  });
  it("returns suite-scoped priority and author counts for the active search", async () => {
    const suite = await service.createSuite({ projectId, name: "Facet counts" });
    const [low, high, unrelated] = await Promise.all([
      scenarios.createScenario({ projectId, createdById: userId, title: "Facet low", priority: "low" }),
      scenarios.createScenario({ projectId, createdById: otherUserId, title: "Facet high", priority: "high" }),
      scenarios.createScenario({ projectId, createdById: userId, title: "Other medium", priority: "medium" }),
    ]);
    await service.mutateMembers({ projectId, suiteId: suite.id, scenarioIds: [low.id, high.id], operation: "add" });
    const query = { projectId, suiteId: suite.id, search: "Facet" };
    await expect(scenarios.listScenarioPriorityCounts(query)).resolves.toEqual({ low: 1, medium: 0, high: 1, unprioritized: 0 });
    await expect(scenarios.listScenarioPriorityCounts({ ...query, createdByIds: userId })).resolves.toEqual({ low: 1, medium: 0, high: 0, unprioritized: 0 });
    await expect(scenarios.listScenarioPriorityCounts({ ...query, createdById: otherUserId })).resolves.toEqual({ low: 0, medium: 0, high: 1, unprioritized: 0 });
    await expect(scenarios.listScenarioAuthors(query)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ id: userId, scenarioCount: 1 }), expect.objectContaining({ id: otherUserId, scenarioCount: 1 })]));
    expect((await service.getSuite(projectId, suite.id)).members).toHaveLength(2);
    expect(unrelated.projectId).toBe(projectId);
  });
  it("handles complete selections above 100 while keeping legacy membership requests bounded", async () => {
    const suite = await service.createSuite({ projectId, name: "Large staged set" });
    const scenarioIds = Array.from({ length: 101 }, () => randomUUID());
    await dbClient.testScenario.createMany({
      data: scenarioIds.map((id, index) => ({
        id,
        projectId,
        createdById: userId,
        title: `Large selection ${index}`,
        scenarioKey: `TMS-${100_000 + index}`,
        scenarioNumber: 100_000 + index,
        contentMd: "",
        contentMdHash: "0".repeat(64),
      })),
    });
    const added = await service.changeSuiteMembership({
      projectId,
      suiteId: suite.id,
      expectedMembershipRevision: 0,
      expectedScenarioIds: [],
      addScenarioIds: scenarioIds,
      removeScenarioIds: [],
      updatedById: userId,
    });
    expect(added.scenarioIds).toHaveLength(101);
    expect(added.scenarioIds).toEqual(scenarioIds);
    await expect(service.mutateMembers({ projectId, suiteId: suite.id, scenarioIds, operation: "remove", updatedById: userId })).rejects.toMatchObject({ status: 400 });
    await expect(service.changeSuiteMembership({
      projectId,
      suiteId: suite.id,
      expectedMembershipRevision: added.membershipRevision,
      expectedScenarioIds: added.scenarioIds,
      addScenarioIds: [randomUUID()],
      removeScenarioIds: [scenarioIds[0] ?? ""],
      updatedById: userId,
    })).rejects.toMatchObject({ code: "TEST_SCENARIO_NOT_FOUND" });
    const current = await service.getSuite(projectId, suite.id);
    expect(current.membershipRevision).toBe(added.membershipRevision);
    expect(current.members).toHaveLength(101);
  });
  it.each(["add", "remove", "deleteSuite", "deleteFolder"] as const)(
    "serializes editor save against %s without partial content or unrelated-member damage",
    async (operation) => {
      const suite = await service.createSuite({
        projectId,
        name: `Contention ${operation}`,
      });
      const folder = await service.createFolder({
        projectId,
        name: `Contention ${operation}`,
      });
      const unrelated = await scenarios.createScenario({
        projectId,
        createdById: userId,
        title: "Unrelated",
        suiteIds: [suite.id],
      });
      const original = await scenarios.createScenario({
        projectId,
        createdById: userId,
        title: "Before contention",
        folderId: folder.id,
        steps: [{ action: "Retain" }],
        suiteIds: operation === "add" ? [] : [suite.id],
      });
      const write =
        operation === "deleteSuite"
          ? () => service.deleteSuite(projectId, suite.id, userId)
          : operation === "deleteFolder"
            ? () =>
                service.deleteFolder({
                  projectId,
                  folderId: folder.id,
                          updatedById: userId,
                })
            : () =>
                service.mutateMembers({
                  projectId,
                  suiteId: suite.id,
                  scenarioIds: [original.id],
                  operation,
                  updatedById: userId,
                });
      const results = await Promise.allSettled([
        scenarios.updateScenario({
          projectId,
          scenarioId: original.id,
          actorId: userId,
          expectedRevision: original.revision,
          title: "Committed editor",
          folderId: folder.id,
          steps: [{ id: original.steps[0]?.id, action: "Edited atomically" }],
          suiteIds: original.suites.map((suite) => suite.id),
          newSuites: [],
        }),
        write(),
      ]);
      expect(results[1]?.status).toBe("fulfilled");
      const editor = results[0];
      if (editor?.status === "rejected")
        expect(editor.reason).toMatchObject({ code: "TEST_SCENARIO_CONFLICT" });
      const final = await scenarios.getScenarioById(original.id, projectId);
      const saved = editor?.status === "fulfilled";
      expect(final.title).toBe(
        saved ? "Committed editor" : "Before contention",
      );
      expect(final.steps.map((step) => step.action)).toEqual([
        saved ? "Edited atomically" : "Retain",
      ]);
      expect(final.revision).toBe(original.revision + (saved ? 2 : 1));
      if (operation === "deleteFolder") expect(final.folderId).toBeNull();
      else
        expect(final.suites.map((suite) => suite.id)).toEqual(
          operation === "add" ? [suite.id] : [],
        );
      const other = await scenarios.getScenarioById(unrelated.id, projectId);
      expect(other.title).toBe("Unrelated");
      expect(other.revision).toBe(
        operation === "deleteSuite"
          ? unrelated.revision + 1
          : unrelated.revision,
      );
      expect(other.suites.map((suite) => suite.id)).toEqual(
        operation === "deleteSuite" ? [] : [suite.id],
      );
      const members = await dbClient.testSuiteMember.findMany({
        where: { suiteId: suite.id },
      });
      expect(new Set(members.map((member) => member.position)).size).toBe(
        members.length,
      );
    },
    // PostgreSQL deadlock detection can consume one second per bounded retry.
    15000,
  );
  it.each(["append", "reorder"] as const)(
    "serializes independent step %s against aggregate save",
    async (operation) => {
      const original = await scenarios.createScenario({
        projectId,
        createdById: userId,
        title: `Step ${operation}`,
        steps: [{ action: "First" }, { action: "Second" }],
      });
      const results = await Promise.allSettled([
        scenarios.updateScenario({
          projectId,
          scenarioId: original.id,
          actorId: userId,
          expectedRevision: original.revision,
          title: "Editor title",
          steps: original.steps.map((step) => ({
            id: step.id,
            action: step.action,
          })),
          suiteIds: [],
          newSuites: [],
        }),
        operation === "append"
          ? scenarios.appendStep({
              projectId,
              scenarioId: original.id,
              actorId: userId,
              action: "Appended",
            })
          : scenarios.reorderSteps({
              projectId,
              scenarioId: original.id,
              actorId: userId,
              stepIds: [...original.steps].reverse().map((step) => step.id),
            }),
      ]);
      expect(results[1]?.status).toBe("fulfilled");
      const editor = results[0];
      if (editor?.status === "rejected")
        expect(editor.reason).toMatchObject({ code: "TEST_SCENARIO_CONFLICT" });
      const final = await scenarios.getScenarioById(original.id, projectId);
      expect(final.revision).toBe(
        original.revision + (editor?.status === "fulfilled" ? 2 : 1),
      );
      expect(final.steps.map((step) => step.position)).toEqual(
        final.steps.map((_, index) => index),
      );
      expect(final.steps.map((step) => step.action)).toEqual(
        operation === "append"
          ? ["First", "Second", "Appended"]
          : ["Second", "First"],
      );
      expect(final.title).toBe(
        editor?.status === "fulfilled" ? "Editor title" : original.title,
      );
    },
  );
  it("rejects unknown organization actors even for no-op writes, without mutation", async () => {
    const unknown = randomUUID();
    const suite = await service.createSuite({
      projectId,
      name: "Unknown actor",
    });
    const folder = await service.createFolder({
      projectId,
      name: "Unknown actor",
    });
    const before = await dbClient.testScenario.findUniqueOrThrow({
      where: { id: scenarioId },
    });
    const writes = [
      () =>
        service.moveScenarios({
          projectId,
          scenarioIds: [scenarioId],
          folderId: before.folderId,
          updatedById: unknown,
        }),
      () =>
        service.mutateMembers({
          projectId,
          suiteId: suite.id,
          scenarioIds: [scenarioId],
          operation: "remove",
          updatedById: unknown,
        }),
      () => service.deleteSuite(projectId, suite.id, unknown),
      () =>
        service.deleteFolder({
          projectId,
          folderId: folder.id,
          updatedById: unknown,
        }),
    ];
    for (const write of writes)
      await expect(write()).rejects.toMatchObject({
        code: "TEST_SCENARIO_NOT_FOUND",
      });
    expect(
      await dbClient.testScenario.findUniqueOrThrow({
        where: { id: scenarioId },
      }),
    ).toEqual(before);
    expect(await dbClient.testSuite.count({ where: { id: suite.id } })).toBe(1);
    expect(
      await dbClient.testScenarioFolder.count({ where: { id: folder.id } }),
    ).toBe(1);
  });
  it("returns a stale conflict when the loaded editor folder was subsequently deleted", async () => {
    const folder = await service.createFolder({
      projectId,
      name: "Deleted after load",
    });
    const loaded = await scenarios.createScenario({
      projectId,
      createdById: userId,
      title: "Loaded before deletion",
      folderId: folder.id,
      steps: [{ action: "Preserve" }],
    });
    await service.deleteFolder({
      projectId,
      folderId: folder.id,
      updatedById: userId,
    });
    await expect(
      scenarios.updateScenario({
        projectId,
        scenarioId: loaded.id,
        actorId: userId,
        expectedRevision: loaded.revision,
        folderId: folder.id,
        title: "Stale overwrite",
        steps: loaded.steps.map((step) => ({
          id: step.id,
          action: step.action,
        })),
        suiteIds: [],
        newSuites: [],
      }),
    ).rejects.toMatchObject({ code: "TEST_SCENARIO_CONFLICT" });
    expect(await scenarios.getScenarioById(loaded.id, projectId)).toMatchObject(
      {
        title: "Loaded before deletion",
        folderId: null,
        revision: loaded.revision + 1,
        steps: [{ action: "Preserve" }],
      },
    );
  });
});
