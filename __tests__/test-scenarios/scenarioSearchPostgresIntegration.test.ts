// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import "@/test-utils/testEnv";
import { randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";

import { testScenarioModel } from "@/models/testScenarioModel";
import { dbClient } from "@/prisma/client";
import scenarios from "@/routes/test-scenarios";
import { jwtService } from "@/services/jwtService";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

describePostgres("internal related scenario operation", () => {
  const route = "/internal/v1/scenarios/related";
  const benchmarkRoute = "/internal/v1/scenarios/benchmark";
  const projectId = randomUUID();
  const otherProjectId = randomUUID();
  const userId = randomUUID();
  const inactiveId = randomUUID();
  const email = `${userId}@example.test`;
  const inactiveEmail = `${inactiveId}@example.test`;
  const app = express().use(express.json(), scenarios);
  let sourceScenarioId: string;

  beforeAll(async () => {
    await dbClient.user.createMany({
      data: [
        { id: userId, name: "Search verification", email },
        {
          id: inactiveId,
          name: "Blocked verification",
          email: inactiveEmail,
          status: "suspended",
        },
      ],
    });
    await dbClient.project.createMany({
      data: [projectId, otherProjectId].map((id) => ({
        id,
        ownerId: userId,
        name: id,
      })),
    });
    const source = await testScenarioModel.create({
      projectId,
      createdById: userId,
      title: "Internal scenario search source",
    });
    if (!source) throw new Error("Could not create the source scenario");
    sourceScenarioId = source.id;
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await dbClient.project.deleteMany({
      where: { id: { in: [projectId, otherProjectId] } },
    });
    await dbClient.user.deleteMany({
      where: { id: { in: [userId, inactiveId] } },
    });
    await dbClient.$disconnect();
  });

  it("rejects missing credentials, inactive users and wrong projects before calling search", async () => {
    const search = jest.spyOn(globalThis, "fetch");
    const token = jwtService.generateAccessToken({ userId, email });
    const inactiveToken = jwtService.generateAccessToken({
      userId: inactiveId,
      email: inactiveEmail,
    });
    await request(app)
      .post(route)
      .send({ projectId, sourceScenarioId })
      .expect(401);
    await request(app)
      .post(route)
      .set("Authorization", `Bearer ${inactiveToken}`)
      .send({ projectId, sourceScenarioId })
      .expect(403);
    await request(app)
      .post(route)
      .set("Authorization", `Bearer ${token}`)
      .send({ projectId: otherProjectId, sourceScenarioId })
      .expect(404);
    await request(app)
      .post(route)
      .set("Authorization", `Bearer ${token}`)
      .send({ projectId: randomUUID(), sourceScenarioId })
      .expect(404);
    await request(app)
      .post(route)
      .set("Authorization", `Bearer ${token}`)
      .send({ projectId, sourceScenarioId, suiteId: randomUUID() })
      .expect(400);
    expect(search).not.toHaveBeenCalled();
  });

  it("passes through empty results and reports upstream failure as unavailable", async () => {
    const originalEnvironment = process.env;
    process.env = {
      ...originalEnvironment,
      SCENARIO_SEARCH_URL: "https://search.example.test",
      SCENARIO_SEARCH_TOKEN: "test-service-token",
    };
    try {
      const indexed = [{ scenarioId: randomUUID(), revision: 3, excerpt: "Indexed title" }];
      const search = jest
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json(indexed))
        .mockResolvedValueOnce(Response.json([]))
        .mockResolvedValueOnce(Response.json({}, { status: 503 }));
      const token = jwtService.generateAccessToken({ userId, email });
      const query = { projectId, sourceScenarioId };
      await request(app)
        .post(route)
        .set("Authorization", `Bearer ${token}`)
        .send(query)
        .expect(200, indexed);
      await request(app)
        .post(route)
        .set("Authorization", `Bearer ${token}`)
        .send(query)
        .expect(200, []);
      await request(app)
        .post(route)
        .set("Authorization", `Bearer ${token}`)
        .send(query)
        .expect(503, { error: "Scenario search is unavailable" });
      expect(search).toHaveBeenCalledWith(
        new URL("https://search.example.test/internal/v1/scenarios/related"),
        expect.objectContaining({
          method: "POST",
          headers: {
            Authorization: "Bearer test-service-token",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(query),
        }),
      );
    } finally {
      process.env = originalEnvironment;
    }
  });

  it("validates the benchmark caller, query, and source project before delegation", async () => {
    const search = jest.spyOn(globalThis, "fetch");
    const token = jwtService.generateAccessToken({ userId, email });
    const inactiveToken = jwtService.generateAccessToken({
      userId: inactiveId,
      email: inactiveEmail,
    });
    const config = { projectId, representation: "markdown", ranker: "hybrid" };
    const sourceQuery = { ...config, sourceScenarioId };
    await request(app).post(benchmarkRoute).send(sourceQuery).expect(401);
    await request(app)
      .post(benchmarkRoute)
      .set("Authorization", `Bearer ${inactiveToken}`)
      .send(sourceQuery)
      .expect(403);

    for (const input of [
      config,
      { ...sourceQuery, text: "both" },
      { ...config, text: " \n " },
      { ...sourceQuery, projectId: "invalid" },
      { ...sourceQuery, sourceScenarioId: "invalid" },
      { ...sourceQuery, representation: "invalid" },
      { ...sourceQuery, ranker: "invalid" },
    ]) {
      await request(app)
        .post(benchmarkRoute)
        .set("Authorization", `Bearer ${token}`)
        .send(input)
        .expect(400);
    }

    for (const query of [
      { ...sourceQuery, projectId: otherProjectId },
      { ...config, projectId: randomUUID(), text: "search" },
    ]) {
      await request(app)
        .post(benchmarkRoute)
        .set("Authorization", `Bearer ${token}`)
        .send(query)
        .expect(404);
    }
    expect(search).not.toHaveBeenCalled();
  });

  it("forwards both benchmark query types over HTTPS and preserves the search outcome", async () => {
    const originalEnvironment = process.env;
    process.env = {
      ...originalEnvironment,
      SCENARIO_SEARCH_URL: "https://search.example.test",
      SCENARIO_SEARCH_TOKEN: "test-service-token",
    };
    try {
      const matches = [
        { scenarioId: randomUUID(), revision: 7, excerpt: "Indexed text" },
      ];
      const search = jest
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json(matches))
        .mockResolvedValueOnce(Response.json([]))
        .mockResolvedValueOnce(Response.json({}, { status: 503 }));
      const token = jwtService.generateAccessToken({ userId, email });
      const sourceQuery = {
        projectId,
        representation: "markdown",
        ranker: "bm25",
        sourceScenarioId,
      };
      const textQuery = {
        projectId,
        representation: "structured",
        ranker: "hybrid",
        text: " Error text ",
      };
      for (const [query, expected] of [
        [sourceQuery, matches],
        [textQuery, []],
      ] as const) {
        await request(app)
          .post(benchmarkRoute)
          .set("Authorization", `Bearer ${token}`)
          .send(query)
          .expect(200, expected);
        expect(search).toHaveBeenLastCalledWith(
          new URL(
            "https://search.example.test/internal/v1/scenarios/benchmark",
          ),
          expect.objectContaining({
            method: "POST",
            headers: {
              Authorization: "Bearer test-service-token",
              "Content-Type": "application/json",
            },
            body: JSON.stringify(query),
          }),
        );
      }
      await request(app)
        .post(benchmarkRoute)
        .set("Authorization", `Bearer ${token}`)
        .send(textQuery)
        .expect(503, { error: "Scenario search is unavailable" });
    } finally {
      process.env = originalEnvironment;
    }
  });
});
