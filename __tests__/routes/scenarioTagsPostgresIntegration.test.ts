// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { jsonBodyParser } from "@/middleware/json-body";
import { dbClient as db } from "@/prisma/client";
import { createActionCatalog } from "@/mcp/actionCatalog";
import { executeAction } from "@/mcp/actionExecution";
import scenarios from "@/routes/test-scenarios";
import { manualTestRunCreationModel } from "@/models/manualTestRunCreationModel";
import routes from "@/routes/scenario-tags";
import { jwtService } from "@/services/jwtService";

const integration =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;
integration("Project scenario tag API", () => {
  const app = express().use(express.json()).use(routes).use(scenarios);
  const projectId = randomUUID();
  const otherId = randomUUID();
  const mcpProjectId = randomUUID();
  const actor = randomUUID();
  const blockedActor = randomUUID();
  const token = (id: string) =>
    `Bearer ${jwtService.generateAccessToken({
      userId: id,
      email: `${id}@example.test`,
    })}`;
  const path = (id: string) => `/v2/projects/${id}/scenario-tags`;
  beforeAll(async () => {
    await db.user.createMany({
      data: [actor, blockedActor].map((id) => ({
        id,
        name: id,
        email: `${id}@example.test`,
        status: id === actor ? "active" : "suspended",
      })),
    });
    await db.project.createMany({
      data: [projectId, otherId, mcpProjectId].map((id) => ({
        id,
        name: id,
        ownerId: actor,
      })),
    });
  });
  afterAll(async () => {
    await db.project.deleteMany({
      where: { id: { in: [projectId, otherId, mcpProjectId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [actor, blockedActor] } } });
    await db.$disconnect();
  });
  test("MCP manages tags and restores confirmed deletion only for the deleting actor", async () => {
    const anotherActor = await db.user.create({
      data: { name: "Other actor", email: `${randomUUID()}@example.test` },
    });
    const call = async (
      action: string,
      args: Record<string, unknown> = {},
      actorId: string = actor,
      error = false,
    ) => {
      const result = await executeAction(createActionCatalog(actorId), {
        actionId: `testportal-${action}`,
        arguments: { projectId: mcpProjectId, ...args },
      });
      expect(result.isError === true).toBe(error);
      const content = result.content[0];
      if (content?.type !== "text")
        throw new Error("Expected MCP text response");
      return error ? content.text : JSON.parse(content.text);
    };
    try {
      const create = "create-project-scenario-tag";
      const edit = "update-project-scenario-tag";
      const preview = "preview-project-scenario-tag-deletion";
      const remove = "delete-project-scenario-tags";
      const undo = "undo-project-scenario-tag-deletion";
      const first = await call(create, {
        name: " Alpha ",
        description: " Note ",
      });
      const second = await call(create, { name: "Zulu" });
      await call(create, { name: "alpha" }, actor, true);
      await call(
        edit,
        { tagId: first.id, name: "Blocked" },
        blockedActor,
        true,
      );
      expect(
        await call("list-project-scenario-tags", { search: " nOtE " }),
      ).toEqual([
        { id: first.id, name: "Alpha", description: "Note", usageCount: 0 },
      ]);
      expect(await call("list-project-scenario-tags")).toMatchObject([
        { id: first.id },
        { id: second.id },
      ]);
      const tagIds = [first.id, second.id];
      const stale = await call(preview, { tagIds });
      const scenario = await db.testScenario.create({
        data: {
          projectId: mcpProjectId,
          title: "Tagged",
          scenarioKey: "TMS-900",
          scenarioNumber: 900,
          createdById: actor,
          contentMd: "",
          contentMdHash: "",
        },
      });
      await db.scenarioTagAssignment.createMany({
        data: tagIds.map((tagId) => ({
          projectId: mcpProjectId,
          scenarioId: scenario.id,
          tagId,
        })),
      });
      const operationId = randomUUID();
      await call(
        remove,
        { tagIds, revision: stale.revision, operationId },
        actor,
        true,
      );
      expect(
        await call(edit, { tagId: first.id, name: "Renamed" }),
      ).toMatchObject({ id: first.id, usageCount: 1 });
      const reviewed = await call(preview, { tagIds });
      expect(reviewed.affectedCount).toBe(1);
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(
          await call(remove, {
            tagIds,
            revision: reviewed.revision,
            operationId,
          }),
        ).toEqual({ operationId, affectedCount: 1 });
      }
      await call(undo, { operationId }, anotherActor.id, true);
      await call(undo, { operationId }, blockedActor, true);
      expect(await call(undo, { operationId })).toEqual({ restored: true });
      expect(await call("list-project-scenario-tags")).toMatchObject([
        { id: first.id, name: "Renamed", usageCount: 1 },
        { id: second.id, name: "Zulu", usageCount: 1 },
      ]);
    } finally {
      await db.user.delete({ where: { id: anotherActor.id } });
    }
  });
  test("MCP scenario tag changes reuse names, preserve omissions, and roll back invalid writes", async () => {
    const call = async (
      action: string,
      args: Record<string, unknown>,
      error = false,
      actorId = actor,
    ) => {
      const result = await executeAction(createActionCatalog(actorId), {
        actionId: `testportal-${action}`,
        arguments: { projectId: mcpProjectId, ...args },
      });
      expect(result.isError === true).toBe(error);
      const content = result.content[0];
      if (content?.type !== "text")
        throw new Error("Expected MCP text response");
      return error ? content.text : JSON.parse(content.text);
    };
    const create = "create-test-scenario";
    const update = "update-test-scenario";
    const change = "change-test-scenario-tags";
    const initial = await call(create, {
      title: "Assigned via MCP",
      tags: [{ name: " Inline " }],
    });
    expect(initial.tags).toMatchObject([{ name: "Inline", description: "" }]);
    const [existing] = initial.tags;
    const scenarioId = initial.id;
    expect(
      await call(update, {
        scenarioId,
        tags: [{ name: "INLINE" }, { name: "Second" }],
      }),
    ).toMatchObject({
      tags: [{ id: existing.id, name: "Inline" }, { name: "Second" }],
    });
    expect(
      await call(update, { scenarioId, title: "Assigned then renamed" }),
    ).toMatchObject({
      tags: [{ id: existing.id }, { name: "Second" }],
    });
    await call(change, {
      scenarioId,
      operation: "remove",
      tags: [{ name: "SECOND" }],
    });
    await call(change, {
      scenarioId,
      operation: "add",
      tags: [{ name: "Third" }],
    });
    await call(
      change,
      { scenarioId, operation: "set", tags: [] },
      true,
      blockedActor,
    );
    await call(
      update,
      {
        scenarioId,
        title: "Should roll back",
        tags: [{ name: "Rollback update" }, { tagId: randomUUID() }],
      },
      true,
    );
    await call(
      create,
      {
        title: "Should roll back",
        tags: [{ name: "Rollback create" }, { tagId: randomUUID() }],
      },
      true,
    );
    expect(
      await db.scenarioTag.count({
        where: { projectId: mcpProjectId, name: { startsWith: "Rollback " } },
      }),
    ).toBe(0);
    expect(
      await db.testScenario.count({
        where: { projectId: mcpProjectId, title: "Should roll back" },
      }),
    ).toBe(0);
    expect(
      await call(change, { scenarioId, operation: "set", tags: [] }),
    ).toMatchObject({
      title: "Assigned then renamed",
      tags: [],
    });
    expect(
      await db.scenarioTag.count({
        where: { projectId: mcpProjectId, id: existing.id },
      }),
    ).toBe(1);
  });
  test("MCP bulk tag selection spans pages and rejects removing a mixed assignment", async () => {
    const ids = Array.from({ length: 31 }, () => randomUUID());
    await db.testScenario.createMany({
      data: ids.map((id, index) => ({
        id,
        projectId: mcpProjectId,
        title: `Bulk MCP row ${index}`,
        scenarioKey: `TMS-${950 + index}`,
        scenarioNumber: 950 + index,
        createdById: actor,
        contentMd: "",
        contentMdHash: "",
      })),
    });
    const tag = await db.scenarioTag.create({
      data: { projectId: mcpProjectId, name: "Bulk MCP" },
    });
    const catalog = createActionCatalog(actor);
    const call = async (
      actionId: string,
      args: Record<string, unknown>,
      error = false,
    ) => {
      const result = await executeAction(catalog, {
        actionId: `testportal-${actionId}`,
        arguments: { projectId: mcpProjectId, ...args },
      });
      expect(result.isError === true).toBe(error);
      const content = result.content[0];
      if (content?.type !== "text")
        throw new Error("Expected MCP text response");
      return error ? content.text : JSON.parse(content.text);
    };
    const filters = { search: "Bulk MCP row" };
    const states = "list-test-scenario-tag-states";
    const add = "bulk-add-test-scenario-tag";
    const remove = "bulk-remove-test-scenario-tag";
    const tagId = tag.id;
    for (const [phase, selectedCount] of [
      ["none", 0],
      ["some", 1],
    ] as const) {
      const state = await call(states, { filters });
      expect(state.selectionCount).toBe(ids.length);
      expect(state.tags).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: tagId, state: phase, selectedCount }),
        ]),
      );
      if (phase === "none")
        await call(add, { tagId, scenarioIds: ids.slice(0, 1) });
    }
    await call(remove, { tagId, filters }, true);
    expect(await db.scenarioTagAssignment.count({ where: { tagId } })).toBe(1);
    expect(await call(add, { tagId, filters })).toMatchObject({
      state: "all",
      selectionCount: ids.length,
    });
    expect(await db.scenarioTagAssignment.count({ where: { tagId } })).toBe(
      ids.length,
    );
    expect(await call(remove, { tagId, filters })).toMatchObject({
      state: "none",
      selectionCount: ids.length,
    });
    expect(await db.scenarioTagAssignment.count({ where: { tagId } })).toBe(0);
  });
  test("MCP clone preserves associations and allocates an independent scenario key and steps", async () => {
    const folder = await db.testScenarioFolder.create({
      data: { projectId: mcpProjectId, name: "Clone folder" },
    });
    const suite = await db.testSuite.create({
      data: { projectId: mcpProjectId, name: "Clone suite" },
    });
    const catalog = createActionCatalog(actor);
    const call = async (action: string, args: Record<string, unknown>) => {
      const result = await executeAction(catalog, {
        actionId: `testportal-${action}`,
        arguments: { projectId: mcpProjectId, ...args },
      });
      expect(result.isError).not.toBe(true);
      const content = result.content[0];
      if (content?.type !== "text")
        throw new Error("Expected MCP text response");
      return JSON.parse(content.text);
    };
    const scenario = await call("create-test-scenario", {
      title: "Clone source",
      folderId: folder.id,
      priority: "high",
      relatedIssueUrl: "https://example.test/issue/1",
      tags: [{ name: "Clone tag" }],
      steps: [{ action: "Take action", expectedResult: "Observe result" }],
    });
    await call("add-test-suite-members", {
      suiteId: suite.id,
      scenarioIds: [scenario.id],
    });
    const before = await call("get-test-scenario", { scenarioId: scenario.id });
    const clone = await call("clone-test-scenario", {
      scenarioId: scenario.id,
    });
    expect(clone.id).not.toBe(scenario.id);
    expect(clone.scenarioKey).not.toBe(scenario.scenarioKey);
    expect(clone.steps[0].id).not.toBe(scenario.steps[0].id);
    expect(clone).toMatchObject({
      folderId: folder.id,
      priority: "high",
      relatedIssueUrl: "https://example.test/issue/1",
      tags: scenario.tags,
      suites: [{ id: suite.id, name: suite.name }],
      steps: [{ action: "Take action", expectedResult: "Observe result" }],
    });
    expect(
      await call("get-test-scenario", { scenarioId: scenario.id }),
    ).toEqual(before);
  });
  test("MCP table reads combine tag filters and keep contextual counts and live run tags", async () => {
    const catalog = createActionCatalog(actor);
    async function call(action: string, args: Record<string, unknown> = {}) {
      const result = await executeAction(catalog, {
        actionId: `testportal-${action}`,
        arguments: { projectId: mcpProjectId, ...args },
      });
      expect(result.isError).not.toBe(true);
      const content = result.content[0];
      if (content?.type !== "text")
        throw new Error("Expected MCP text response");
      return JSON.parse(content.text);
    }
    const tags = await Promise.all(
      ["Table A", "Table B", "Table C"].map((name) =>
        call("create-project-scenario-tag", { name }),
      ),
    );
    const [a, b, c] = tags;
    const sources = [];
    for (const [title, tagIds] of [
      ["Scoped example one", [a.id]],
      ["Scoped example two %_", [b.id]],
      ["Scoped example three", [c.id]],
      ["Other scenario", [a.id, b.id]],
    ] as const) {
      sources.push(
        await call("create-test-scenario", {
          title,
          steps: [{ action: title }],
          tags: tagIds.map((tagId) => ({ tagId })),
        }),
      );
    }
    const suite = await call("create-test-suite", { name: "Table read suite" });
    const sourceIds = sources.map(({ id }) => id);
    await call("add-test-suite-members", {
      suiteId: suite.id,
      scenarioIds: sourceIds,
    });
    for (const [action, scope] of [
      ["list-test-scenarios", {}],
      ["list-test-suite-scenarios", { suiteId: suite.id }],
    ] as const) {
      const table = await call(action, {
        ...scope,
        search: "Scoped example",
        tagIds: `${a.id},${b.id}`,
        limit: 1,
      });
      expect(table).toMatchObject({
        total: 2,
        totalPages: 2,
        tagCounts: { [a.id]: 1, [b.id]: 1, [c.id]: 1 },
      });
      expect(table.scenarios).toHaveLength(1);
      expect(table.scenarios[0].tags[0]).toMatchObject({
        id: expect.any(String),
        name: expect.any(String),
        description: "",
      });
    }
    expect(
      await call("get-test-scenario", { scenarioId: sources[0].id }),
    ).toMatchObject({
      scenario: { tags: [{ id: a.id, name: a.name, description: "" }] },
    });
    const run = await call("start-manual-test-run", { scenarioIds: sourceIds });
    const runId = run.id;
    await call("complete-manual-test-run", { runId });
    await call("change-test-scenario-tags", {
      scenarioId: sources[0].id,
      operation: "set",
      tags: [{ tagId: b.id }],
    });
    let rows = await call("list-manual-test-run-scenarios", {
      runId,
      search: "Scoped example",
      tagIds: [a.id, b.id],
      limit: 1,
    });
    expect(rows).toMatchObject({
      total: 2,
      tagCounts: { [b.id]: 2, [c.id]: 1 },
      progress: { total: 4, skipped: 4 },
      scenarios: [
        {
          sourceScenarioId: sources[0].id,
          result: "skipped",
          tags: [{ id: b.id }],
        },
      ],
    });
    expect(rows.tagCounts[a.id]).toBeUndefined();
    const tableFilters = {
      runId,
      search: "Scoped example",
      tagIds: [a.id, b.id],
      limit: 1,
    };
    const secondPage = await call("list-manual-test-run-scenarios", {
      ...tableFilters,
      page: 2,
    });
    expect(secondPage).toMatchObject({
      page: 2,
      total: 2,
      totalPages: 2,
      tagCounts: rows.tagCounts,
      progress: rows.progress,
      scenarios: [
        {
          sourceScenarioId: sources[1].id,
          steps: [{ action: "Scoped example two %_" }],
          resultHistory: [{ result: "skipped" }],
        },
      ],
    });
    expect(secondPage.scenarios).toHaveLength(1);
    expect(
      await call("list-manual-test-run-scenarios", {
        ...tableFilters,
        page: 3,
      }),
    ).toMatchObject({
      scenarios: [],
      total: 2,
      tagCounts: rows.tagCounts,
      progress: rows.progress,
    });
    expect(
      await call("list-manual-test-run-scenarios", { runId, search: "%_" }),
    ).toMatchObject({
      total: 1,
      scenarios: [{ sourceScenarioId: sources[1].id }],
    });
    await call("delete-test-scenario", { scenarioId: sources[0].id });
    rows = await call("list-manual-test-run-scenarios", {
      runId,
      search: "Scoped example one",
    });
    expect(rows).toMatchObject({
      total: 1,
      tagCounts: {},
      progress: { total: 4, skipped: 4 },
      scenarios: [
        { sourceScenarioId: sources[0].id, result: "skipped", tags: [] },
      ],
    });
  });
  test("MCP filtered folder and suite writes match table scope across all pages", async () => {
    const ids = Array.from({ length: 102 }, () => randomUUID());
    const unmatchedId = ids.at(-1);
    if (!unmatchedId) throw new Error("Missing unmatched fixture");
    await db.testScenario.createMany({
      data: ids.map((id, index) => ({
        id,
        projectId: mcpProjectId,
        scenarioKey: `TMS-${1200 + index}`,
        scenarioNumber: 1200 + index,
        title:
          index === 101 ? "No filter match" : `Filtered organization ${index}`,
        createdById: actor,
        contentMd: "",
        contentMdHash: "",
      })),
    });
    const catalog = createActionCatalog(actor);
    async function call(
      action: string,
      args: Record<string, unknown>,
      error = false,
    ) {
      const result = await executeAction(catalog, {
        actionId: `testportal-${action}`,
        arguments: { projectId: mcpProjectId, ...args },
      });
      expect(result.isError === true).toBe(error);
      const content = result.content[0];
      if (content?.type !== "text")
        throw new Error("Expected MCP text response");
      return error ? content.text : JSON.parse(content.text);
    }
    const folder = await call("create-test-scenario-folder", {
      name: "Filtered destination",
    });
    const suite = await call("create-test-suite", {
      name: "Filtered membership",
    });
    const filters = { search: "Filtered organization" };
    const hit = await call("list-test-scenarios", { ...filters, limit: 100 });
    expect(hit).toMatchObject({ total: 101, totalPages: 2 });
    const move = "move-test-scenarios-to-folder";
    await call(move, { filters, folderId: randomUUID() }, true);
    expect(
      await db.testScenario.count({
        where: { id: { in: ids }, folderId: { not: null } },
      }),
    ).toBe(0);
    await call(
      move,
      { filters, scenarioIds: ids.slice(-1), folderId: folder.id },
      true,
    );
    expect(await call(move, { filters, folderId: folder.id })).toEqual({
      moved: hit.total,
    });
    expect(
      await db.testScenario.findUnique({ where: { id: unmatchedId } }),
    ).toMatchObject({ folderId: null });
    expect(
      await call("add-test-suite-members", {
        suiteId: suite.id,
        filters: { folderId: folder.id },
      }),
    ).toHaveLength(hit.total);
    expect(
      await call("remove-test-suite-members", {
        suiteId: suite.id,
        filters: { suiteId: suite.id, ...filters },
      }),
    ).toEqual([]);
    expect(
      await call("add-test-suite-members", {
        suiteId: suite.id,
        scenarioIds: [unmatchedId],
      }),
    ).toMatchObject([{ testScenarioId: unmatchedId }]);
  });
  test("concurrent creates, project scope, stable rename and denied writes", async () => {
    const project = path(projectId);
    const create = (url: string, name: string) =>
      request(app)
        .post(url)
        .set("Authorization", token(actor))
        .send({ name, description: " note " });
    const attempts = await Promise.all([
      create(project, " AC-6 "),
      create(project, "ac-6"),
    ]);
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 409]);
    const tag = attempts.find((r) => r.status === 201)?.body;
    expect(tag).toMatchObject({
      name: tag.name.trim(),
      description: "note",
      usageCount: 0,
    });
    expect(attempts.find((r) => r.status === 409)?.body.error).toContain(
      `"${tag.name}"`,
    );
    await create(path(otherId), tag.name).expect(201);
    const edit = (base: string, id: string) =>
      request(app)
        .patch(`${base}/${tag.id}`)
        .set("Authorization", token(id))
        .send({ name: " Changed " });
    await edit(path(otherId), actor).expect(404);
    expect((await edit(project, actor).expect(200)).body).toMatchObject({
      id: tag.id,
      name: "Changed",
      description: "note",
    });
    await request(app).post(project).send({ name: "new" }).expect(401);
    await request(app)
      .post(project)
      .set("Authorization", token(blockedActor))
      .send({ name: "new" })
      .expect(403);
    await edit(project, blockedActor).expect(403);
    const list = await request(app)
      .get(project)
      .set("Authorization", token(actor))
      .expect(200);
    expect(list.body).toEqual([
      { id: tag.id, name: "Changed", description: "note", usageCount: 0 },
    ]);
  });
  test("deletion previews distinct impact, rejects stale and unauthorized requests, and restores as one unit", async () => {
    const project = path(projectId.toUpperCase());
    const second = await db.user.create({
      data: { name: "second", email: `${randomUUID()}@example.test` },
    });
    try {
      const first = await db.scenarioTag.create({
        data: { projectId, name: "first" },
      });
      const last = await db.scenarioTag.create({
        data: { projectId, name: "last" },
      });
      const tagIds = [first.id.toUpperCase(), last.id.toUpperCase()];
      const scenario = await db.testScenario.create({
        data: {
          projectId,
          title: "Existing",
          scenarioKey: "TS-1",
          scenarioNumber: 1,
          createdById: actor,
          contentMd: "",
          contentMdHash: "",
        },
      });
      const post = (suffix: string, body: object, id: string = actor) =>
        request(app)
          .post(`${project}/deletion${suffix}`)
          .set("Authorization", token(id))
          .send(body);
      const empty = await post("/preview", { tagIds }).expect(200);
      expect(empty.body.affectedCount).toBe(0);
      await db.scenarioTagAssignment.createMany({
        data: tagIds.map((tagId) => ({
          tagId,
          scenarioId: scenario.id,
          projectId,
        })),
      });
      const operationId = randomUUID();
      await post("", {
        tagIds,
        operationId,
        revision: empty.body.revision,
      }).expect(409);
      const current = await post("/preview", { tagIds }).expect(200);
      expect(current.body.affectedCount).toBe(1);
      const list = await request(app)
        .get(project)
        .set("Authorization", token(actor))
        .expect(200);
      expect(
        list.body
          .filter((t: { id: string }) => tagIds.includes(t.id.toUpperCase()))
          .map((t: { usageCount: number }) => t.usageCount),
      ).toEqual([1, 1]);
      const confirmation = {
        tagIds,
        operationId,
        revision: current.body.revision,
      };
      await post("", confirmation, blockedActor).expect(403);
      expect(
        await db.scenarioTagAssignment.count({ where: { projectId } }),
      ).toBe(2);
      await Promise.all([
        post("", confirmation).expect(200),
        post("", confirmation).expect(200),
      ]);
      await post("", confirmation).expect(200);
      await post("/undo", { operationId }, second.id).expect(404);
      await post("/undo", { operationId }, blockedActor).expect(403);
      const conflict = await db.scenarioTag.create({
        data: { projectId, name: "LAST" },
      });
      await post("/undo", { operationId }).expect(409);
      expect(
        await db.scenarioTag.count({ where: { id: { in: tagIds } } }),
      ).toBe(0);
      expect(
        await db.scenarioTagAssignment.count({ where: { projectId } }),
      ).toBe(0);
      await db.scenarioTag.delete({ where: { id: conflict.id } });
      await Promise.all([
        post("/undo", { operationId }).expect(204),
        post("/undo", { operationId }).expect(204),
      ]);
      await post("/undo", { operationId }).expect(204);
      expect(
        await db.scenarioTagAssignment.count({ where: { projectId } }),
      ).toBe(2);
    } finally {
      await db.user.delete({ where: { id: second.id } });
    }
  });
  test("confirmation returns 404 if the project was deleted after preview", async () => {
    const project = await db.project.create({
      data: { name: "Temporary", ownerId: actor },
    });
    const tag = await db.scenarioTag.create({
      data: { projectId: project.id, name: "Temporary" },
    });
    const tagIds = [tag.id];
    const endpoint = `${path(project.id)}/deletion`;
    const preview = await request(app)
      .post(`${endpoint}/preview`)
      .set("Authorization", token(actor))
      .send({ tagIds })
      .expect(200);
    await db.project.delete({ where: { id: project.id } });
    await request(app)
      .post(endpoint)
      .set("Authorization", token(actor))
      .send({
        tagIds,
        operationId: randomUUID(),
        revision: preview.body.revision,
      })
      .expect(404);
  });
  test("bulk desired state covers all selected identities and rolls back mixed projects", async () => {
    const project = path(projectId);
    const scenarios = Array.from({ length: 27 }, (_, i) => ({
      id: randomUUID(),
      projectId: i === 26 ? otherId : projectId,
      title: "Bulk",
      scenarioKey: `TS-${10 + i}`,
      scenarioNumber: 10 + i,
      createdById: actor,
      contentMd: "",
      contentMdHash: "",
    }));
    await db.testScenario.createMany({ data: scenarios });
    const ids = scenarios.map((s) => s.id);
    const assign = (body: object, id: string = actor) =>
      request(app)
        .put(`${project}/assignment`)
        .set("Authorization", token(id))
        .send(body);
    const inline = (name: string, id: string = actor) =>
      request(app)
        .post(`${project}/inline`)
        .set("Authorization", token(id))
        .send({ name });
    await inline("forbidden", blockedActor).expect(403);
    await assign(
      { name: "forbidden", present: true, scenarioIds: ids.slice(0, 26) },
      blockedActor,
    ).expect(403);
    await assign({
      name: "mixed projects",
      present: true,
      scenarioIds: ids,
    }).expect(404);
    expect(
      await db.scenarioTag.count({
        where: { projectId, name: { in: ["forbidden", "mixed projects"] } },
      }),
    ).toBe(0);
    const tag = (await inline("Shared").expect(200)).body;
    expect((await inline("shared").expect(200)).body.id).toBe(tag.id);
    await assign({
      name: " SHARED ",
      present: true,
      scenarioIds: ids.slice(0, 3),
    }).expect(200);
    const all = { tagId: tag.id, present: true, scenarioIds: ids.slice(0, 26) };
    await assign(all).expect(200);
    await assign(all).expect(200);
    expect(
      await db.scenarioTagAssignment.count({ where: { tagId: tag.id } }),
    ).toBe(26);
    await assign({ ...all, present: false, scenarioIds: ids }).expect(404);
    expect(
      await db.scenarioTagAssignment.count({ where: { tagId: tag.id } }),
    ).toBe(26);
    await assign({ ...all, present: false }).expect(200);
    await assign({ ...all, present: false }).expect(200);
    expect(
      await db.scenarioTagAssignment.count({ where: { tagId: tag.id } }),
    ).toBe(0);
  });
  test("editor creation is atomic and editor updates preserve independent assignments", async () => {
    await db.project.update({
      where: { id: projectId },
      data: { lastScenarioNumber: 100 },
    });
    const tag = await db.scenarioTag.create({
      data: { projectId, name: "Editor" },
    });
    const create = (title: string, tagIds: string[]) =>
      request(app)
        .post("/v2/test-scenarios")
        .set("Authorization", token(actor))
        .send({ projectId, title, tagIds });
    const original = (await create("Source", [tag.id]).expect(201)).body;
    expect(original.tags.map((t: { id: string }) => t.id)).toEqual([tag.id]);
    for (const title of ["Clone", "Create another"]) {
      const copy = (
        await create(
          title,
          original.tags.map((t: { id: string }) => t.id),
        ).expect(201)
      ).body;
      expect(copy.id).not.toBe(original.id);
      expect(copy.tags).toEqual(original.tags);
    }
    await create("Failed draft", [tag.id, randomUUID()]).expect(404);
    expect(
      await db.testScenario.count({
        where: { projectId, title: "Failed draft" },
      }),
    ).toBe(0);
    const remove = request(app)
      .put(`${path(projectId)}/assignment`)
      .set("Authorization", token(actor))
      .send({ tagId: tag.id, scenarioIds: [original.id], present: false });
    const save = request(app)
      .patch(`/v2/test-scenarios/${original.id}`)
      .query({ projectId })
      .set("Authorization", token(actor))
      .send({
        title: "Edited",
        steps: [],
        suiteIds: [],
        newSuites: [],
        expectedRevision: original.revision,
      });
    await Promise.all([remove.expect(200), save.expect(200)]);
    expect(
      await db.scenarioTagAssignment.count({
        where: { scenarioId: original.id },
      }),
    ).toBe(0);
  });
  test("suite filtering, selection and full-precision Updated ordering across pages", async () => {
    const suite = await db.testSuite.create({
      data: { projectId, name: "Sort suite" },
    });
    const createTag = (name: string) =>
      db.scenarioTag.create({ data: { projectId, name } });
    const [a, b, c] = await Promise.all([
      createTag("Filter A"),
      createTag("Filter B"),
      createTag("Filter C"),
    ]);
    const fixtures = [
      { number: 210, date: "2024-01-01T23:30:52Z", tags: [a, b] },
      { number: 202, date: "2024-01-01T22:30Z", tags: [b] },
      { number: 203, date: "2024-01-01T23:30:08Z", tags: [c] },
      { number: 204, date: "2023-01-01T12:00Z", tags: [a] },
    ].map((fixture) => ({ ...fixture, id: randomUUID() }));
    const ids = fixtures.map((fixture) => fixture.id);
    await db.testScenario.createMany({
      data: fixtures.map(({ id, number, date }) => ({
        id,
        projectId,
        scenarioNumber: number,
        scenarioKey: `TMS-${number}`,
        createdById: actor,
        title: `Criteria ${number}`,
        updatedAt: new Date(date),
        contentMd: "",
        contentMdHash: "",
      })),
    });
    await db.testSuiteMember.createMany({
      data: ids.map((testScenarioId, i) => ({
        testScenarioId,
        suiteId: suite.id,
        position: i,
      })),
    });
    await db.scenarioTagAssignment.createMany({
      data: fixtures.flatMap(({ id, tags }) =>
        tags.map((tag) => ({ projectId, scenarioId: id, tagId: tag.id })),
      ),
    });
    const scope = {
      projectId,
      suiteId: suite.id,
      search: "Criteria",
      priority: "medium",
      createdById: actor,
    };
    const get = (suffix: string, query: object) =>
      request(app)
        .get(`/v2/test-scenarios${suffix}`)
        .query({ ...scope, ...query })
        .set("Authorization", token(actor));
    const tagIds = `${a.id},${b.id}`;
    const page = (await get("", { tagIds, limit: 2 }).expect(200)).body;
    expect(page.scenarios.map((s: { id: string }) => s.id)).toEqual(
      ids.slice(0, 2),
    );
    expect(page.total).toBe(3);
    expect(page.tagCounts).toEqual({
      [a.id]: 2,
      [b.id]: 2,
      [c.id]: 1,
    });
    expect(
      (await get("/selection", { tagIds }).expect(200)).body.scenarioIds.sort(),
    ).toEqual([ids[0], ids[1], ids[3]].sort());
    const sorted = async (query: object) =>
      (await get("", query).expect(200)).body.scenarios.map(
        (s: { id: string }) => s.id,
      );
    expect(
      await sorted({
        sortField: "updatedAt",
        timeZone: "Europe/Bratislava",
        limit: 1,
      }),
    ).toEqual([ids[0]]);
    expect(
      await sorted({
        sortField: "updatedAt",
        timeZone: "Europe/Bratislava",
        limit: 1,
        page: 2,
      }),
    ).toEqual([ids[2]]);
    expect(
      await sorted({
        sortField: "updatedAt",
        sortDirection: "asc",
        timeZone: "UTC",
      }),
    ).toEqual([ids[3], ids[1], ids[2], ids[0]]);
    expect(
      await sorted({ sortField: "updatedAt", timeZone: "+01:00" }),
    ).toEqual([ids[0], ids[2], ids[1], ids[3]]);
    expect(await sorted({ sort: "recently_updated" })).toEqual([
      ids[0],
      ids[2],
      ids[1],
      ids[3],
    ]);
    await db.testScenario.updateMany({
      where: { projectId, id: { in: ids } },
      data: { updatedAt: new Date("2024-01-01T23:30:30Z") },
    });
    for (const sortDirection of ["asc", "desc"]) {
      expect(await sorted({ sortField: "updatedAt", sortDirection })).toEqual([
        ids[1],
        ids[2],
        ids[3],
        ids[0],
      ]);
    }
  });
  test("completed run uses live tags, retains result, assignee and captured steps when its source disappears", async () => {
    const source = await db.testScenario.create({
      data: {
        projectId,
        scenarioNumber: 700,
        scenarioKey: "TMS-700",
        createdById: actor,
        title: "Live tags",
        contentMd: "",
        contentMdHash: "",
      },
    });
    const run = await db.manualTestRun.create({
      data: {
        projectId,
        title: "Completed",
        status: "completed",
        completedAt: new Date(),
        startedAt: new Date(Date.now() - 1000),
        completedById: actor,

        executedById: actor,
      },
    });
    const row = await db.manualTestRunScenario.create({
      data: {
        projectId,
        manualTestRunId: run.id,
        sourceScenarioId: source.id,
        sourceScenarioKey: source.scenarioKey,
        title: source.title,
        position: 0,
        result: "passed",
        assigneeId: actor,
        steps: { create: { position: 0, action: "Captured" } },
      },
    });
    const read = async () =>
      (await manualTestRunCreationModel.findById(projectId, run.id))
        ?.scenarios[0];
    for (const name of ["M1", "M2"]) {
      await db.scenarioTagAssignment.deleteMany({
        where: { scenarioId: source.id },
      });
      const tag = await db.scenarioTag.create({ data: { projectId, name } });
      await db.scenarioTagAssignment.create({
        data: { projectId, scenarioId: source.id, tagId: tag.id },
      });
      expect(await read()).toMatchObject({
        id: row.id,
        result: "passed",
        assigneeId: actor,
        tags: [{ name }],
        steps: [{ action: "Captured" }],
      });
    }
    await db.testScenario.delete({ where: { id: source.id } });
    expect(await read()).toMatchObject({
      id: row.id,
      result: "passed",
      assigneeId: actor,
      tags: [],
      steps: [{ action: "Captured" }],
    });
  });
  test("full catalog selection passes through the production JSON parser above the Prisma bind limit", async () => {
    const appWithApiPrefix = express().use(jsonBodyParser).use("/api", routes);
    const rows = Array.from({ length: 32768 }, (_, index) => ({
      id: randomUUID(),
      projectId,
      scenarioNumber: index + 1000,
      scenarioKey: `TMS-${index + 1000}`,
      createdById: actor,
      title: "Large selection",
      contentMd: "",
      contentMdHash: "",
    }));
    await db.testScenario.createMany({ data: rows });
    await db.$executeRaw`ANALYZE "TestScenario"`;
    const scenarioIds = rows.map((row) => row.id);
    const scopedPath = `/api${path(projectId)}`;
    const applied = await request(appWithApiPrefix)
      .put(`${scopedPath}/assignment`)
      .set("Authorization", token(actor))
      .send({ name: "Entire catalog", scenarioIds, present: true })
      .expect(200);
    const counts = await request(appWithApiPrefix)
      .post(`${scopedPath}/selection-counts`)
      .set("Authorization", token(actor))
      .send({ scenarioIds })
      .expect(200);
    expect(counts.body[applied.body.id]).toBe(scenarioIds.length);
    await request(appWithApiPrefix)
      .put(`${scopedPath}/assignment`)
      .set("Authorization", token(actor))
      .send({ tagId: applied.body.id, scenarioIds, present: false })
      .expect(200);
    expect(
      await db.scenarioTagAssignment.count({
        where: { tagId: applied.body.id },
      }),
    ).toBe(0);
  }, 30000);
});
