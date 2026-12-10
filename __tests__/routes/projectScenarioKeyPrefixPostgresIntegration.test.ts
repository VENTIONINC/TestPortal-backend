// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { dbClient } from "@/prisma/client";
import projects from "@/routes/projects";
import { jwtService } from "@/services/jwtService";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

describePostgres("project scenario prefix API", () => {
  const app = express().use(express.json()).use(projects);
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const projectId = randomUUID();
  const listPath = "/v2/projects";
  const detailPath = `${listPath}/${projectId}`;
  const token = `Bearer ${jwtService.generateAccessToken({
    userId: memberId,
    email: `${memberId}@example.test`,
  })}`;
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
    await dbClient.project.deleteMany({ where: { id: projectId } });
    await dbClient.user.deleteMany({
      where: { id: { in: [ownerId, memberId] } },
    });
    await dbClient.$disconnect();
  });

  it.each([
    ["a", "A"],
    ["qa", "QA"],
    ["AbCdE", "ABCDE"],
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
    await update({ scenarioKeyPrefix: "Q" }).expect(200);
    expect(
      (await update({ name: `${projectId}-renamed` }).expect(200)).body,
    ).toMatchObject({ scenarioKeyPrefix: "Q" });
    await request(app)
      .put(detailPath)
      .send({ scenarioKeyPrefix: "BAD" })
      .expect(401);
    expect((await read()).body).toMatchObject({ scenarioKeyPrefix: "Q" });
  });

  it("rejects malformed raw prefixes before changing any project fields", async () => {
    await update({ name: projectId, scenarioKeyPrefix: "q" }).expect(200);
    for (const invalid of [
      "",
      "ABCDEF",
      "A1",
      "A-B",
      " QA",
      "QA ",
      "QA\n",
      "A\rB",
      "ß",
      "ı",
      null,
      123,
      [],
      {},
    ]) {
      const response = await update({
        name: `${projectId}-invalid`,
        scenarioKeyPrefix: invalid,
      }).expect(400);
      expect(response.body.error).toContain("scenarioKeyPrefix");
      expect((await read()).body).toMatchObject({
        name: projectId,
        scenarioKeyPrefix: "Q",
      });
    }
  });
});
