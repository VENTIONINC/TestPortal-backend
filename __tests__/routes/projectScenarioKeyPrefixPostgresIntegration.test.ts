// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { dbClient } from "@/prisma/client";
import projects from "@/routes/projects";
import scenarios from "@/routes/test-scenarios";
import { jwtService } from "@/services/jwtService";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

describePostgres("project scenario prefix API", () => {
  const app = express().use(express.json()).use(projects).use(scenarios);
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const projectId = randomUUID();
  const listPath = "/v2/projects";
  const detailPath = `${listPath}/${projectId}`;
  const token = `Bearer ${jwtService.generateAccessToken({
    userId: memberId,
    email: `${memberId}@example.test`,
  })}`;
  const create = (body: object) =>
    request(app).post(listPath).set("Authorization", token).send(body);
  const update = (body: object) =>
    request(app).put(detailPath).set("Authorization", token).send(body);
  const read = () =>
    request(app).get(detailPath).set("Authorization", token).expect(200);

  beforeAll(async () => {
    await dbClient.user.createMany({
      data: [ownerId, memberId].map((id) => ({
        id,
        name: id,
        email: `${id}@example.test`,
        status: "active",
      })),
    });
    await dbClient.project.create({
      data: { id: projectId, name: projectId, ownerId },
    });
  });
  afterAll(async () => {
    await dbClient.project.deleteMany({
      where: { ownerId: { in: [ownerId, memberId] } },
    });
    await dbClient.user.deleteMany({
      where: { id: { in: [ownerId, memberId] } },
    });
    await dbClient.$disconnect();
  });

  it.each([
    { settings: {}, prefix: "TMS" },
    { settings: { scenarioKeyPrefix: "qAt" }, prefix: "QAT" },
  ])(
    "creates a project with $prefix and uses it for the first scenario",
    async ({ settings, prefix }) => {
      const { body: project } = await create({
        name: randomUUID(),
        ...settings,
      }).expect(201);
      expect(project.scenarioKeyPrefix).toBe(prefix);
      const { body: scenario } = await request(app)
        .post("/v2/test-scenarios")
        .set("Authorization", token)
        .send({ projectId: project.id, title: "First scenario" })
        .expect(201);
      expect(scenario.scenarioKey).toBe(`${prefix}-1`);
    },
  );

  it.each([
    ["abc", "ABC"],
    ["QAT", "QAT"],
    ["XyZ", "XYZ"],
  ])(
    "persists %s and exposes %s in update, detail, and list",
    async (raw, saved) => {
      expect(
        (await update({ scenarioKeyPrefix: raw }).expect(200)).body,
      ).toMatchObject({ scenarioKeyPrefix: saved });
      expect((await read()).body).toMatchObject({ scenarioKeyPrefix: saved });
      const list = await request(app)
        .get(listPath)
        .set("Authorization", token)
        .expect(200);
      expect(list.body).toContainEqual(
        expect.objectContaining({ id: projectId, scenarioKeyPrefix: saved }),
      );
    },
  );

  it("preserves the prefix on rename and refuses unauthenticated edits", async () => {
    await update({ scenarioKeyPrefix: "QAT" }).expect(200);
    expect(
      (await update({ name: `${projectId}-renamed` }).expect(200)).body,
    ).toMatchObject({ scenarioKeyPrefix: "QAT" });
    await request(app)
      .put(detailPath)
      .send({ scenarioKeyPrefix: "BAD" })
      .expect(401);
    expect((await read()).body).toMatchObject({ scenarioKeyPrefix: "QAT" });
  });

  it("rejects malformed raw prefixes before creating or changing any project", async () => {
    await update({ name: projectId, scenarioKeyPrefix: "qat" }).expect(200);
    for (const invalid of [
      "",
      "A",
      "QA",
      "ABCD",
      "ABCDE",
      "ABCDEF",
      "QA1",
      "A-B",
      " QA",
      "QA ",
      "QA\n",
      "A\rB",
      "Aß",
      "AıB",
      null,
      123,
      [],
      {},
    ]) {
      const name = `${projectId}-invalid`;
      const created = await create({ name, scenarioKeyPrefix: invalid }).expect(
        400,
      );
      expect(created.body.error).toContain("scenarioKeyPrefix");
      expect(await dbClient.project.findUnique({ where: { name } })).toBeNull();
      const response = await update({
        name,
        scenarioKeyPrefix: invalid,
      }).expect(400);
      expect(response.body.error).toContain("scenarioKeyPrefix");
      expect((await read()).body).toMatchObject({
        name: projectId,
        scenarioKeyPrefix: "QAT",
      });
    }
  });
});
