// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";

export const database = "postgresql://postgres:postgres@127.0.0.1:55880/tp80";
export const key = (n) =>
  "00000080-0000-4000-8000-" + String(n).padStart(12, "0");

export async function seed(url) {
  if (url !== database) throw Error("Expected dedicated TP80 database");
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    await db.$transaction(async (tx) => {
      const [identity] = await tx.$queryRaw`SELECT current_database() AS name`;
      if (identity.name !== "tp80") throw Error("Wrong database");
      for (const i of [1, 2]) {
        const ownerId = key(i);
        const projectId = key(i + 10);
        const email = `tp80-${i}@example.invalid`;
        const name = "TP80-" + i;
        await tx.project.deleteMany({
          where: { id: projectId, ownerId, name },
        });
        await tx.user.deleteMany({ where: { id: ownerId, email } });
        await tx.user.create({ data: { id: ownerId, name, email } });
        const count = i === 1 ? 12 : 1;
        await tx.project.create({
          data: { id: projectId, ownerId, name, lastScenarioNumber: count },
        });
        const suiteId = key(20 + i);
        await tx.testSuite.create({ data: { id: suiteId, projectId, name } });
        for (let position = 1; position <= count; position++) {
          const id = key(i * 100 + position);
          await tx.testScenario.create({
            data: {
              id,
              projectId,
              createdById: ownerId,
              title: name + " case " + position,
              scenarioNumber: position,
              scenarioKey: "TMS-" + position,
              contentMd: "Check",
              contentMdHash: createHash("sha256").update("Check").digest("hex"),
            },
          });
          await tx.testSuiteMember.create({
            data: { suiteId, testScenarioId: id, position },
          });
        }
      }
      const projectId = key(11);
      await tx.testSuite.create({
        data: {
          id: key(23),
          name: "Shared",
          projectId,
          members: { create: { testScenarioId: key(101), position: 1 } },
        },
      });
      for (const day of [1, 2]) {
        const startedAt = new Date(Date.UTC(2026, 10, day));
        const manualTestRunId = key(30 + day);
        await tx.manualTestRun.create({
          data: {
            id: manualTestRunId,
            projectId,
            title: "Day " + day,
            startedAt,
            executedById: key(1),
          },
        });
        for (let position = 1; position <= 10; position++) {
          const result = day === 1 || position % 3 === 0 ? "failed" : "passed";
          const resultAt = new Date(+startedAt + position * 1000);
          await tx.manualTestRunScenario.create({
            data: {
              id: key(1000 * day + position),
              manualTestRunId,
              projectId,
              position,
              title: "TP80-1 case " + position,
              sourceScenarioId: key(100 + position),
              sourceScenarioKey: "TMS-" + position,
              result,
              resultAt,
              resultById: key(1),
              resultHistory: { create: { result, resultAt } },
            },
          });
        }
      }
    });
  } finally {
    await db.$disconnect();
  }
}
