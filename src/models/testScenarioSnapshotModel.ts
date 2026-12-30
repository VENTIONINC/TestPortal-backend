// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { Prisma } from "@prisma/client";
import { dbClient } from "@/prisma/client";
import { renderScenarioStructuredText } from "@/models/scenarioStructuredText";

interface ScenarioSnapshotRecord {
  projectId: string;
  scenarioId: string;
  revision: number;
  scenarioKey: string;
  folderId: string | null;
  suiteIds: string[];
  contentMd: string;
  structuredText?: string;
}

export interface ScenarioSnapshot {
  projectId: string;
  snapshotTime: Date;
  scenarios: ScenarioSnapshotRecord[];
}

export async function readTestScenarioSnapshot(
  projectId: string,
  includeStructuredText = false,
): Promise<ScenarioSnapshot | null> {
  return dbClient.$transaction(
    async (transaction) => {
      const [clock] = await transaction.$queryRaw<{ snapshotTime: Date }[]>`
        SELECT statement_timestamp() AS "snapshotTime"
      `;
      if (!clock) throw new Error("Could not read the database snapshot time");

      const project = await transaction.project.findUnique({
        where: { id: projectId },
        select: { id: true },
      });
      if (!project) return null;

      const scenarios = await transaction.testScenario.findMany({
        where: { projectId: project.id },
        orderBy: { id: "asc" },
        select: {
          id: true,
          projectId: true,
          revision: true,
          scenarioKey: true,
          folderId: true,
          contentMd: true,
          title: includeStructuredText,
          details: includeStructuredText,
          preconditions: includeStructuredText,
          testData: includeStructuredText,
          steps: includeStructuredText && {
            orderBy: { position: "asc" },
            select: { action: true, expectedResult: true },
          },
          suiteMemberships: {
            where: { suite: { projectId: project.id } },
            orderBy: { suiteId: "asc" },
            select: { suiteId: true },
          },
        },
      });

      return {
        projectId: project.id,
        snapshotTime: clock.snapshotTime,
        scenarios: scenarios.map(
          ({
            id,
            suiteMemberships,
            title,
            details,
            preconditions,
            testData,
            steps,
            ...scenario
          }) => ({
            ...scenario,
            scenarioId: id,
            suiteIds: suiteMemberships.map(({ suiteId }) => suiteId),
            ...(includeStructuredText
              ? {
                  structuredText: renderScenarioStructuredText({
                    title,
                    details,
                    preconditions,
                    testData,
                    steps,
                  }),
                }
              : {}),
          }),
        ),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function listSnapshotProjects(): Promise<string[]> {
  const projects = await dbClient.project.findMany({
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return projects.map(({ id }) => id);
}
