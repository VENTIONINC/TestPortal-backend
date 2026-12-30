// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import "@/test-utils/testEnv";
import express from "express";
import request from "supertest";
import retrieval from "@/routes/retrieval";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serializeSnapshot } from "@/lib/scenarioSnapshot";
import { dbClient } from "@/prisma/client";
import { readTestScenarioSnapshot } from "@/models/testScenarioSnapshotModel";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

describePostgres("project scenario snapshots", () => {
  const userId = randomUUID();
  const projectId = randomUUID();
  const otherProjectId = randomUUID();

  beforeAll(async () => {
    await dbClient.user.create({
      data: {
        id: userId,
        name: "Snapshot test",
        email: `${userId}@example.test`,
      },
    });
    await dbClient.project.createMany({
      data: [projectId, otherProjectId].map((id) => ({
        id,
        ownerId: userId,
        name: `Snapshot ${id}`,
      })),
    });
  });

  afterAll(async () => {
    await dbClient.project.deleteMany({
      where: { id: { in: [projectId, otherProjectId] } },
    });
    await dbClient.user.deleteMany({ where: { id: userId } });
    await dbClient.$disconnect();
  });

  it("returns the exact saved Markdown and organization metadata for one project", async () => {
    expect(await readTestScenarioSnapshot(randomUUID())).toBeNull();
    const empty = await readTestScenarioSnapshot(projectId, true);
    if (!empty) throw new Error("Missing project");
    expect(serializeSnapshot(empty, true)).toMatchObject({
      jsonl: "",
      manifest: {
        scenarioCount: 0,
        sha256: createHash("sha256").digest("hex"),
      },
    });

    const folder = await dbClient.testScenarioFolder.create({
      data: { projectId, name: "Regression" },
    });
    const suite = await dbClient.testSuite.create({
      data: { projectId, name: "Release checks" },
    });
    const saved = {
      projectId,
      title: "Saved snapshot title",
      createdById: userId,
      revision: 3,
      scenarioNumber: 1,
      scenarioKey: "TEST-001",
      folderId: folder.id,
      details: 'Response: "Not authorized"\r\nERR_AUTH',
      relatedIssueUrl: "https://example.test/hidden",
      contentMd: "# Exact markdown\r\n\r\n**Erreur** 🧪  \n",
      contentMdHash: "0".repeat(64),
    };
    const scenario = await dbClient.testScenario.create({ data: saved });
    await dbClient.testScenario.create({
      data: { ...saved, projectId: otherProjectId, folderId: null },
    });
    await dbClient.testSuiteMember.create({
      data: { testScenarioId: scenario.id, suiteId: suite.id, position: 0 },
    });
    await dbClient.testScenarioStep.createMany({
      data: [
        { testScenarioId: scenario.id, position: 2, action: "Retry" },
        {
          testScenarioId: scenario.id,
          position: 1,
          action: "Submit",
          expectedResult: "ERR_AUTH",
        },
      ],
    });

    expect(await readTestScenarioSnapshot(projectId)).toEqual({
      projectId,
      snapshotTime: expect.any(Date),
      scenarios: [
        {
          projectId,
          scenarioId: scenario.id,
          revision: saved.revision,
          scenarioKey: saved.scenarioKey,
          folderId: folder.id,
          suiteIds: [suite.id],
          contentMd: saved.contentMd,
        },
      ],
    });

    const benchmark = await readTestScenarioSnapshot(projectId, true);
    expect(benchmark?.scenarios).toEqual([
      expect.objectContaining({
        scenarioId: scenario.id,
        structuredText: [
          "Title: Saved snapshot title",
          'Details: Response: "Not authorized"\r\nERR_AUTH',
          "Step 1\nAction: Submit\nExpected result: ERR_AUTH",
          "Step 2\nAction: Retry",
        ].join("\n\n"),
      }),
    ]);
    expect(Buffer.from(benchmark?.scenarios[0]?.contentMd ?? "")).toEqual(
      Buffer.from(saved.contentMd),
    );

    if (!benchmark) throw new Error("Missing snapshot");
    const original = serializeSnapshot(benchmark, true);
    expect(original.jsonl).toBe(`${JSON.stringify(benchmark.scenarios[0])}\n`);
    expect(original.manifest.sha256).toBe(
      createHash("sha256").update(original.jsonl).digest("hex"),
    );
    const temp = await mkdtemp(join(tmpdir(), "testportal-snapshot-test-"));
    try {
      for (const formatVersion of [1, 2]) {
        const output = join(temp, `snapshot-${formatVersion}`);
        const benchmarkFormat = formatVersion === 2;
        execFileSync(process.execPath, [
          "--import",
          "tsx",
          "scripts/export-scenario-snapshot.ts",
          "--project-id",
          projectId,
          "--dir",
          output,
          ...(benchmarkFormat ? ["--format", "benchmark"] : []),
        ]);
        const jsonl = await readFile(join(output, "scenarios.jsonl"));
        const manifest = JSON.parse(
          await readFile(join(output, "manifest.json"), "utf8"),
        );
        const records = jsonl
          .toString("utf8")
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line));
        expect(records).toEqual(
          (await readTestScenarioSnapshot(projectId, benchmarkFormat))
            ?.scenarios,
        );
        expect(Buffer.from(records[0].contentMd)).toEqual(
          Buffer.from(saved.contentMd),
        );
        expect(manifest).toEqual({
          formatVersion,
          ...(benchmarkFormat ? { projectionVersion: 1 } : {}),
          projectId,
          snapshotTime: expect.stringMatching(/Z$/),
          scenarioCount: 1,
          sha256: createHash("sha256").update(jsonl).digest("hex"),
        });
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }

    await dbClient.$transaction(async (writer) => {
      await writer.testScenario.update({
        where: { id: scenario.id },
        data: { revision: 4, contentMd: "Edited" },
      });
      await writer.testSuiteMember.deleteMany({
        where: { testScenarioId: scenario.id },
      });
      const during = await readTestScenarioSnapshot(projectId, true);
      if (!during) throw new Error("Missing project");
      expect(serializeSnapshot(during, true).jsonl).toBe(original.jsonl);
    });
    const after = await readTestScenarioSnapshot(projectId, true);
    expect(after?.scenarios[0]).toMatchObject({
      revision: 4,
      suiteIds: [],
      contentMd: "Edited",
    });
  });
  it("restricts discovery and project exports to the dev worker", async () => {
    const app = express().use("/internal/v1/retrieval", retrieval);
    const projects = "/internal/v1/retrieval/projects";
    const snapshot = `${projects}/${projectId}/snapshot`;
    const auth = { Authorization: "Bearer worker-token" };
    const previous = process.env;
    process.env = {
      ...previous,
      NODE_ENV: "development",
      RETRIEVAL_ENV: "dev",
      RETRIEVAL_EXPORT_TOKEN: "worker-token",
    };
    const fresh = randomUUID();
    try {
      for (const path of [projects, snapshot]) {
        await request(app).get(path).expect(401);
        await request(app)
          .get(path)
          .set("Authorization", "Bearer invalid-auth")
          .expect(401);
        await request(app).get(path).set("Cookie", "token=user").expect(401);
      }
      const before = await request(app).get(projects).set(auth).expect(200);
      expect(before.body.projectIds).not.toContain(fresh);
      await request(app)
        .get(`${projects}/${fresh}/snapshot`)
        .set(auth)
        .expect(404);
      await dbClient.project.create({
        data: { id: fresh, name: fresh, ownerId: userId },
      });
      const after = await request(app).get(projects).set(auth).expect(200);
      expect(after.body.projectIds).toContain(fresh);
      const response = await request(app).get(snapshot).set(auth).expect(200);
      const lines = response.text.trimEnd().split("\n");
      expect(JSON.parse(lines[0] ?? "")).toMatchObject({
        projectId,
        scenarioCount: 1,
      });
      expect(JSON.parse(lines[1] ?? "").projectId).toBe(projectId);
      expect(lines).toHaveLength(2);
      process.env.RETRIEVAL_ENV = "prod";
      await request(app).get(projects).set(auth).expect(404);
    } finally {
      process.env = previous;
      await dbClient.project.deleteMany({ where: { id: fresh } });
    }
  });
});
