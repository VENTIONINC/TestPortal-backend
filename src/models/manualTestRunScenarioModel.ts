// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { Prisma } from "@prisma/client";

import {
  mapScenarioEvidence,
  mapStepEvidence,
} from "@/lib/manualTestRunResponseMapper";
import { dbClient } from "@/prisma/client";
import type {
  GetManualTestRunParams,
  ManualTestRunScenarioFilters,
  ManualTestRunScenarioResponse,
  ManualTestRunScenarioResult,
} from "@/types/manualTestRuns";
import type { ScenarioTagSummary } from "@/types/testScenarios";

export const runScenarioInclude = {
  assignee: { select: { id: true, name: true, email: true } },
  resultBy: { select: { id: true, name: true, email: true } },
  resultHistory: {
    orderBy: { id: "desc" as const },
    include: {
      resultBy: { select: { id: true, name: true, email: true } },
    },
  },
  steps: { orderBy: { position: "asc" as const } },
} satisfies Prisma.ManualTestRunScenarioInclude;

type RunScenarioRecord = Prisma.ManualTestRunScenarioGetPayload<{
  include: typeof runScenarioInclude;
}>;

export async function mapRunScenarios(
  client: Prisma.TransactionClient,
  projectId: string,
  scenarios: RunScenarioRecord[],
): Promise<ManualTestRunScenarioResponse[]> {
  if (!scenarios.length) return [];

  const assignments = await client.scenarioTagAssignment.findMany({
    where: {
      projectId,
      scenarioId: {
        in: scenarios.map((scenario) => scenario.sourceScenarioId),
      },
    },
    select: {
      scenarioId: true,
      tag: { select: { id: true, name: true, description: true } },
    },
    orderBy: { tag: { position: "asc" } },
  });
  const liveTags = new Map<string, ScenarioTagSummary[]>();
  for (const { scenarioId, tag } of assignments) {
    const tags = liveTags.get(scenarioId);
    if (tags) tags.push(tag);
    else liveTags.set(scenarioId, [tag]);
  }
  return scenarios.map((scenario) => ({
    ...scenario,
    tags: liveTags.get(scenario.sourceScenarioId) ?? [],
    ...mapScenarioEvidence(scenario),
    steps: scenario.steps.map((step) => ({
      ...step,
      ...mapStepEvidence(step),
    })),
  }));
}

function runScope({ projectId, runId }: GetManualTestRunParams): Prisma.Sql {
  return Prisma.sql`s."projectId" = ${projectId}::uuid AND s."manualTestRunId" = ${runId}::uuid`;
}

const liveTagAssignment = Prisma.sql`a."projectId" = s."projectId" AND a."scenarioId" = s."sourceScenarioId"`;

function scenarioWhere(
  scope: GetManualTestRunParams,
  filters: ManualTestRunScenarioFilters,
): Prisma.Sql {
  const conditions = [runScope(scope)];
  const search = filters.search?.trim();
  if (search)
    conditions.push(
      Prisma.sql`strpos(lower(s."title" || ' ' || s."sourceScenarioKey"), lower(${search})) > 0`,
    );
  if (filters.results?.length)
    conditions.push(
      Prisma.sql`s."result" = ANY(${filters.results}::"ManualTestRunScenarioResult"[])`,
    );
  if (filters.folderPaths?.length) {
    const paths = filters.folderPaths.filter((path) => path !== null);
    conditions.push(
      Prisma.sql`(s."folderPath" = ANY(${paths}::text[]) OR (${filters.folderPaths.includes(null)} AND s."folderPath" IS NULL))`,
    );
  }
  if (filters.assigneeIds?.length) {
    const ids = filters.assigneeIds.filter((id) => id !== null);
    conditions.push(
      Prisma.sql`(s."assigneeId" = ANY(${ids}::uuid[]) OR (${filters.assigneeIds.includes(null)} AND s."assigneeId" IS NULL))`,
    );
  }
  if (filters.tagIds?.length)
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "ScenarioTagAssignment" a
      WHERE ${liveTagAssignment} AND a."tagId" = ANY(${filters.tagIds}::uuid[])
    )`);
  return Prisma.join(conditions, " AND ");
}

export interface ManualRunScenarioPage {
  scenarios: ManualTestRunScenarioResponse[];
  total: number;
  tagCounts: Record<string, number>;
  progress: Record<ManualTestRunScenarioResult | "total", number>;
}

export const manualTestRunScenarioModel = {
  async findPage(
    scope: GetManualTestRunParams,
    filters: ManualTestRunScenarioFilters,
    page: number,
    limit: number,
  ): Promise<ManualRunScenarioPage | null> {
    return await dbClient.$transaction(
      async (tx) => {
        const { projectId, runId } = scope;
        const run = await tx.manualTestRun.findFirst({
          where: { projectId, id: runId },
          select: { id: true },
        });
        if (!run) return null;

        const { tagIds, ...contextFilters } = filters;
        const contextWhere = scenarioWhere(scope, contextFilters);
        const where = tagIds?.length
          ? scenarioWhere(scope, filters)
          : contextWhere;
        const [totals, tags, resultCounts] = await Promise.all([
          tx.$queryRaw<Array<{ total: number }>>`
          SELECT count(*)::int AS total FROM "ManualTestRunScenario" s WHERE ${where}
        `,
          tx.$queryRaw<Array<{ tagId: string; count: number }>>`
          SELECT a."tagId", count(*)::int AS count
          FROM "ManualTestRunScenario" s
          JOIN "ScenarioTagAssignment" a ON ${liveTagAssignment}
          WHERE ${contextWhere}
          GROUP BY a."tagId"
        `,
          tx.manualTestRunScenario.groupBy({
            by: ["result"],
            where: { projectId, manualTestRunId: runId },
            _count: { _all: true },
          }),
        ]);

        const progress = {
          total: 0,
          untested: 0,
          passed: 0,
          failed: 0,
          blocked: 0,
          skipped: 0,
        };
        for (const { result, _count } of resultCounts) {
          progress[result] = _count._all;
          progress.total += _count._all;
        }
        const total = totals[0]?.total ?? 0;
        const offset = (page - 1) * limit;
        const rows =
          offset < total
            ? await tx.$queryRaw<Array<{ id: string }>>`
            SELECT s."id" FROM "ManualTestRunScenario" s
            WHERE ${where}
            ORDER BY s."position"
            OFFSET ${offset} LIMIT ${limit}
          `
            : [];
        const scenarios = rows.length
          ? await tx.manualTestRunScenario.findMany({
              where: {
                projectId,
                manualTestRunId: runId,
                id: { in: rows.map(({ id }) => id) },
              },
              orderBy: { position: "asc" },
              include: runScenarioInclude,
            })
          : [];
        return {
          scenarios: await mapRunScenarios(tx, projectId, scenarios),
          total,
          tagCounts: Object.fromEntries(
            tags.map(({ tagId, count }) => [tagId, count]),
          ),
          progress,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },

  async findUpdateTargets(
    tx: Prisma.TransactionClient,
    scope: GetManualTestRunParams,
    filters: ManualTestRunScenarioFilters,
  ): Promise<Array<{ id: string; result: ManualTestRunScenarioResult }>> {
    return await tx.$queryRaw`
      SELECT s."id", s."result" FROM "ManualTestRunScenario" s
      WHERE ${scenarioWhere(scope, filters)}
    `;
  },
};
