// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import type { Prisma } from "@prisma/client";
import argon2 from "argon2";
import { z } from "zod";

import {
  hashTestScenarioMarkdown,
  renderTestScenarioMarkdown,
  TEST_SCENARIO_MARKDOWN_FORMAT_VERSION,
} from "@/lib/testScenarioMarkdown";
import { testScenarioModel } from "@/models/testScenarioModel";
import { dbClient } from "@/prisma/client";

const nonblank = z.string().trim().min(1);
const namedRecord = z.object({ id: nonblank, name: nonblank });
const datasetSchema = z.object({
  version: z.literal("v1"),
  project: z.object({ name: nonblank, description: nonblank }),
  owner: z.object({
    name: nonblank,
    email: z.string().email().endsWith(".test"),
  }),
  folders: z.array(namedRecord),
  suites: z.array(namedRecord),
  scenarios: z
    .array(
      z.object({
        id: nonblank,
        key: nonblank,
        title: nonblank,
        details: nonblank.optional(),
        testData: nonblank.optional(),
        folderId: nonblank,
        suiteIds: z.array(nonblank),
        steps: z
          .array(z.object({ action: nonblank, expectedResult: nonblank }))
          .min(1),
      }),
    )
    .length(50),
});

type Dataset = z.infer<typeof datasetSchema>;

function validateReferences(dataset: Dataset): void {
  for (const [label, rows] of [
    ["folder", dataset.folders],
    ["suite", dataset.suites],
  ] as const) {
    for (const field of ["id", "name"] as const) {
      assert.equal(
        new Set(rows.map((row) => row[field])).size,
        rows.length,
        `Duplicate ${label} ${field}`,
      );
    }
  }

  const folderIds = new Set(dataset.folders.map(({ id }) => id));
  const suiteIds = new Set(dataset.suites.map(({ id }) => id));
  assert.equal(
    new Set(dataset.scenarios.map(({ id }) => id)).size,
    dataset.scenarios.length,
    "Duplicate scenario dataset ID",
  );
  for (const [index, scenario] of dataset.scenarios.entries()) {
    assert.equal(
      scenario.key,
      `TMS-${index + 1}`,
      `Unexpected generated key for ${scenario.id}`,
    );
    assert(
      folderIds.has(scenario.folderId),
      `Unknown folder for ${scenario.id}`,
    );
    assert.equal(
      new Set(scenario.suiteIds).size,
      scenario.suiteIds.length,
      `Duplicate suite for ${scenario.id}`,
    );
    assert(
      scenario.suiteIds.every((id) => suiteIds.has(id)),
      `Unknown suite for ${scenario.id}`,
    );
  }
}

async function resolveOrganization(
  tx: Prisma.TransactionClient,
  projectId: string,
  dataset: Dataset,
  create: boolean,
) {
  if (create) {
    await tx.testScenarioFolder.createMany({
      data: dataset.folders.map(({ name }, position) => ({
        name,
        position,
        projectId,
      })),
    });
    await tx.testSuite.createMany({
      data: dataset.suites.map(({ name }) => ({ name, projectId })),
    });
  }
  const folders = await tx.testScenarioFolder.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
  });
  const suites = await tx.testSuite.findMany({
    where: { projectId },
    orderBy: { name: "asc" },
  });
  assert.deepEqual(
    folders.map(({ name, parentId, position }) => ({
      name,
      parentId,
      position,
    })),
    dataset.folders.map(({ name }, position) => ({
      name,
      parentId: null,
      position,
    })),
    "Benchmark folders differ from the dataset",
  );
  assert.deepEqual(
    suites.map(({ name }) => name).sort(),
    dataset.suites.map(({ name }) => name).sort(),
    "Benchmark suites differ from the dataset",
  );

  const idsByDatasetId = (
    rows: { id: string; name: string }[],
    expected: { id: string; name: string }[],
  ) => {
    const byName = new Map(rows.map(({ name, id }) => [name, id]));
    return new Map(
      expected.map(({ id, name }) => {
        const uuid = byName.get(name);
        assert(uuid, `Missing benchmark organization record ${name}`);
        return [id, uuid];
      }),
    );
  };

  return {
    folders: idsByDatasetId(folders, dataset.folders),
    suites: idsByDatasetId(suites, dataset.suites),
  };
}

async function seed(dataset: Dataset, password: string | undefined) {
  const passwordHash = password ? await argon2.hash(password) : null;

  return dbClient.$transaction(
    async (tx) => {
      // All seed invocations for this project serialize before looking for a baseline.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${dataset.project.name}))`;
      const existing = await tx.project.findUnique({
        where: { name: dataset.project.name },
      });
      const owner = await tx.user.upsert({
        where: { email: dataset.owner.email },
        create: { ...dataset.owner, status: "active", passwordHash },
        update: {},
      });
      assert(
        owner.status === "active" && owner.name === dataset.owner.name,
        "Benchmark owner differs from the dataset",
      );
      if (password && owner.passwordHash) {
        assert(
          await argon2.verify(owner.passwordHash, password),
          "The supplied benchmark owner password differs from the stored password",
        );
      } else if (passwordHash) {
        await tx.user.update({
          where: { id: owner.id },
          data: { passwordHash },
        });
      }

      const project =
        existing ??
        (await tx.project.create({
          data: { ...dataset.project, ownerId: owner.id },
        }));
      assert(
        project.ownerId === owner.id &&
          project.isActive &&
          project.description === dataset.project.description,
        "Existing project differs from the benchmark dataset",
      );

      const organization = await resolveOrganization(
        tx,
        project.id,
        dataset,
        !existing,
      );
      const scenarios = dataset.scenarios.map((scenario) => {
        const folderId = organization.folders.get(scenario.folderId);
        assert(folderId);
        const suiteIds = scenario.suiteIds.map((id) => {
          const uuid = organization.suites.get(id);
          assert(uuid);
          return uuid;
        });
        return { ...scenario, folderId, suiteIds };
      });

      if (!existing) {
        for (const scenario of scenarios) {
          const created = await testScenarioModel.create(
            {
              title: scenario.title,
              details: scenario.details,
              testData: scenario.testData,
              folderId: scenario.folderId,
              suiteIds: scenario.suiteIds,
              steps: scenario.steps,
              projectId: project.id,
              createdById: owner.id,
            },
            tx,
          );
          assert(created, `Could not create scenario ${scenario.id}`);
        }
      }

      const stored = await tx.testScenario.findMany({
        where: { projectId: project.id },
        orderBy: { scenarioNumber: "asc" },
        include: {
          steps: { orderBy: { position: "asc" } },
          suiteMemberships: true,
        },
      });
      const savedProject = await tx.project.findUniqueOrThrow({
        where: { id: project.id },
      });
      assert.equal(
        stored.length,
        scenarios.length,
        "Unexpected benchmark scenario count",
      );
      assert.equal(
        savedProject.lastScenarioNumber,
        scenarios.length,
        "Unexpected scenario allocation count",
      );

      const scenarioIds = Object.fromEntries(
        scenarios.map((scenario, index) => {
          const row = stored[index];
          const message = `Benchmark scenario differs from the baseline: ${scenario.id}`;
          assert(row, message);
          assert.deepEqual(
            [
              row.scenarioNumber,
              row.scenarioKey,
              row.revision,
              row.title,
              row.details,
              row.testData,
              row.folderId,
              row.createdById,
              row.updatedById,
            ],
            [
              index + 1,
              scenario.key,
              1,
              scenario.title,
              scenario.details ?? null,
              scenario.testData ?? null,
              scenario.folderId,
              owner.id,
              owner.id,
            ],
            message,
          );
          assert.deepEqual(
            row.steps.map(({ position, action, expectedResult }) => ({
              position,
              action,
              expectedResult,
            })),
            scenario.steps.map((step, position) => ({ ...step, position })),
            message,
          );
          assert.deepEqual(
            row.suiteMemberships.map(({ suiteId }) => suiteId).sort(),
            [...scenario.suiteIds].sort(),
            message,
          );
          const expectedMarkdown = renderTestScenarioMarkdown({
            title: scenario.title,
            details: scenario.details ?? null,
            testData: scenario.testData ?? null,
            preconditions: null,
            relatedIssueUrl: null,
            priority: "medium",
            steps: scenario.steps,
          });
          assert.equal(row.contentMd, expectedMarkdown, message);
          assert.equal(
            row.contentMdHash,
            hashTestScenarioMarkdown(expectedMarkdown),
            message,
          );
          assert.equal(
            row.contentMdFormatVersion,
            TEST_SCENARIO_MARKDOWN_FORMAT_VERSION,
            message,
          );
          return [scenario.id, row.id];
        }),
      );
      return {
        datasetVersion: dataset.version,
        projectId: project.id,
        scenarioIds,
      };
    },
    { maxWait: 30_000, timeout: 60_000 },
  );
}

try {
  const { values } = parseArgs({
    options: {
      dataset: { type: "string" },
      help: { type: "boolean" },
    },
  });
  const usage =
    "Usage: DATABASE_URL=<test database> npm run seed:retrieval-benchmark -- --dataset <corpus.json>";
  if (values.help) {
    console.log(usage);
  } else {
    if (!values.dataset || !process.env.DATABASE_URL) throw new Error(usage);
    const dataset = datasetSchema.parse(
      JSON.parse(await readFile(values.dataset, "utf8")),
    );
    validateReferences(dataset);
    console.log(
      JSON.stringify(
        await seed(dataset, process.env.RETRIEVAL_BENCHMARK_OWNER_PASSWORD),
        null,
        2,
      ),
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await dbClient.$disconnect();
}
