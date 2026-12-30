// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { Project, TestScenarioStep, TestSuite } from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { AutomationCoverageQuery } from "@/schemas/testScenarioSchemas";
import { projectModel } from "@/models/projectModel";
import { changeScenarioTags } from "@/models/scenarioTagAssignment";
import { dbClient } from "@/prisma/client";
import {
  hashTestScenarioMarkdown,
  renderTestScenarioMarkdown,
  TEST_SCENARIO_MARKDOWN_FORMAT_VERSION,
} from "@/lib/testScenarioMarkdown";
import type {
  AutomationCoverage,
  AppendTestScenarioStepParams,
  CreateTestScenarioParams,
  DeleteTestScenarioStepParams,
  ListTestScenariosParams,
  ReorderTestScenarioStepsParams,
  TestScenarioResponse,
  TestScenarioSort,
  TestScenarioSortDirection,
  TestScenarioSummary,
  UpdateTestScenarioParams,
  UpdateTestScenarioStepParams,
} from "@/types/testScenarios";
import {
  TestScenarioNotFoundError,
  TestScenarioConflictError,
} from "@/types/testScenarios";

import { withScenarioTransaction } from "@/models/testScenarioTransactions";
import {
  replaceScenarioSteps,
  replaceScenarioSuites,
  validateScenarioActor,
  validateScenarioFolder,
} from "@/models/testScenarioEditorModel";

export interface CreateTestScenarioData extends CreateTestScenarioParams {}

export type UpdateTestScenarioData = Omit<
  UpdateTestScenarioParams,
  "scenarioId" | "projectId"
>;

const safeAuthorSelect = { id: true, name: true, email: true } as const;
const tagAssignments = {
  select: { tag: { select: { id: true, name: true, description: true } } },
  orderBy: { tag: { position: "asc" as const } },
};
const aggregateInclude = {
  tagAssignments,
  steps: { orderBy: { position: "asc" as const } },
  createdBy: { select: safeAuthorSelect },
  updatedBy: { select: safeAuthorSelect },
  suiteMemberships: {
    include: { suite: { select: { id: true, name: true } } },
    orderBy: { suiteId: "asc" as const },
  },
} satisfies Prisma.TestScenarioInclude;
type ScenarioAggregate = Prisma.TestScenarioGetPayload<{
  include: typeof aggregateInclude;
}>;

export type ReorderTestScenarioResult =
  | { kind: "not-found" }
  | { kind: "invalid-order" }
  | { kind: "success"; scenario: TestScenarioResponse };

const summarySelect = {
  tagAssignments,
  id: true,
  projectId: true,
  createdById: true,
  title: true,
  scenarioKey: true,
  details: true,
  priority: true,
  createdAt: true,
  updatedAt: true,
  folderId: true,
  folder: { select: { name: true } },
  createdBy: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} satisfies Prisma.TestScenarioSelect;

type SummaryListParams = Pick<
  ListTestScenariosParams,
  | "projectId"
  | "page"
  | "limit"
  | "search"
  | "createdById"
  | "createdByIds"
  | "priority"
  | "sort"
  | "folderId"
  | "includeDescendants"
  | "timeZone"
  | "tagIds"
  | "suiteId"
  | "sortField"
  | "sortDirection"
  | "scenarioKey"
  | "title"
  | "details"
  | "folder"
  | "createdBy"
> & { _folderIds?: string[] };

type CreationPeriod = Pick<AutomationCoverageQuery, "period">;

type ScenarioAuthorCountFilters = Pick<
  SummaryListParams,
  | "search"
  | "priority"
  | "folderId"
  | "includeDescendants"
  | "tagIds"
  | "suiteId"
  | "scenarioKey"
  | "title"
  | "details"
  | "folder"
  | "createdBy"
>;
type ScenarioPriorityCountFilters = Omit<
  ScenarioAuthorCountFilters,
  "priority"
> &
  Pick<SummaryListParams, "createdById" | "createdByIds">;

interface SummaryPredicate {
  folderCte: Prisma.Sql;
  from: Prisma.Sql;
  where: Prisma.Sql;
}

async function buildSummaryPredicate(
  transaction: Prisma.TransactionClient,
  params: SummaryListParams & CreationPeriod,
): Promise<SummaryPredicate> {
  let folderIds: string[] | undefined;
  if (params.folderId && params.folderId !== "unfiled") {
    if (params.includeDescendants === false) {
      const folder = await transaction.testScenarioFolder.findFirst({
        where: { id: params.folderId, projectId: params.projectId },
        select: { id: true },
      });
      if (!folder) throw new TestScenarioNotFoundError("Folder not found");
      folderIds = [params.folderId];
    } else {
      const rows = await transaction.$queryRaw<
        Array<{ id: string }>
      >(Prisma.sql`
        WITH RECURSIVE folders AS (
          SELECT "id" FROM "TestScenarioFolder" WHERE "id" = ${params.folderId}::uuid AND "projectId" = ${params.projectId}::uuid
          UNION ALL SELECT child."id" FROM "TestScenarioFolder" child JOIN folders parent ON child."parentId" = parent."id" WHERE child."projectId" = ${params.projectId}::uuid
        ) SELECT "id" FROM folders
      `);
      if (!rows.length) throw new TestScenarioNotFoundError("Folder not found");
      folderIds = rows.map(({ id }) => id);
    }
  }
  if (
    params.suiteId &&
    !(await transaction.testSuite.findFirst({
      where: { id: params.suiteId, projectId: params.projectId },
      select: { id: true },
    }))
  )
    throw new TestScenarioNotFoundError("Suite not found");

  const needsFolderPaths = Boolean(
    params.folder || params.sortField === "folder",
  );
  const folderCte = needsFolderPaths
    ? Prisma.sql`WITH RECURSIVE folder_paths AS (
    SELECT f."id", f."projectId", f."parentId", f."name"::text AS path
    FROM "TestScenarioFolder" f WHERE f."projectId" = ${params.projectId}::uuid AND f."parentId" IS NULL
    UNION ALL
    SELECT child."id", child."projectId", child."parentId", (parent.path || ' / ' || child."name")::text
    FROM "TestScenarioFolder" child JOIN folder_paths parent ON child."parentId" = parent."id"
    WHERE child."projectId" = ${params.projectId}::uuid
  )`
    : Prisma.empty;
  const where: Prisma.Sql[] = [
    Prisma.sql`s."projectId" = ${params.projectId}::uuid`,
  ];
  if (params.period !== undefined) {
    const today = Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`;
    const yesterday = params.period === "yesterday";
    const startOffset = yesterday ? -1 : 1 - Number(params.period);
    const endOffset = yesterday ? 0 : 1;
    where.push(Prisma.sql`s."createdAt" >= ${today} + ${startOffset}::int
      AND s."createdAt" < ${today} + ${endOffset}::int`);
  }
  if (params.createdByIds)
    where.push(
      Prisma.sql`s."createdById" IN (${Prisma.join(params.createdByIds.split(",").map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  else if (params.createdById)
    where.push(Prisma.sql`s."createdById" = ${params.createdById}::uuid`);
  if (params.tagIds) {
    const ids = params.tagIds.split(",").map((id) => Prisma.sql`${id}::uuid`);
    where.push(Prisma.sql`EXISTS (SELECT 1 FROM "ScenarioTagAssignment" a
      WHERE a."scenarioId" = s.id AND a."tagId" IN (${Prisma.join(ids)}))`);
  }
  if (params.priority)
    where.push(
      Prisma.sql`s."priority" IN (${Prisma.join(params.priority.split(",").map((value) => Prisma.sql`${value}::"TestScenarioPriority"`))})`,
    );
  if (params.search)
    where.push(
      Prisma.sql`(POSITION(LOWER(${params.search}) IN LOWER(COALESCE(s."title", ''))) > 0 OR POSITION(LOWER(${params.search}) IN LOWER(COALESCE(s."scenarioKey", ''))) > 0)`,
    );
  if (params.scenarioKey)
    where.push(
      Prisma.sql`POSITION(LOWER(${params.scenarioKey}) IN LOWER(COALESCE(s."scenarioKey", ''))) > 0`,
    );
  if (params.title)
    where.push(
      Prisma.sql`POSITION(LOWER(${params.title}) IN LOWER(s."title")) > 0`,
    );
  if (params.details)
    where.push(
      Prisma.sql`POSITION(LOWER(${params.details}) IN LOWER(COALESCE(s."details", ''))) > 0`,
    );
  if (params.createdBy)
    where.push(
      Prisma.sql`(POSITION(LOWER(${params.createdBy}) IN LOWER(COALESCE(u."name", ''))) > 0 OR POSITION(LOWER(${params.createdBy}) IN LOWER(u."email")) > 0)`,
    );
  if (params.folder)
    where.push(
      Prisma.sql`POSITION(LOWER(${params.folder}) IN LOWER(COALESCE(fp.path, 'Unfiled'))) > 0`,
    );
  if (params.folderId === "unfiled")
    where.push(Prisma.sql`s."folderId" IS NULL`);
  else if (folderIds)
    where.push(
      Prisma.sql`s."folderId" IN (${Prisma.join(folderIds.map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  if (params.suiteId)
    where.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "TestSuiteMember" sm WHERE sm."testScenarioId" = s."id" AND sm."suiteId" = ${params.suiteId}::uuid)`,
    );
  const folderJoin = needsFolderPaths
    ? Prisma.sql`LEFT JOIN folder_paths fp ON fp."id" = s."folderId"`
    : Prisma.empty;
  return {
    folderCte,
    from: Prisma.sql`FROM "TestScenario" s JOIN "User" u ON u."id" = s."createdById" ${folderJoin}`,
    where: Prisma.join(where, " AND "),
  };
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function summaryWhere(
  params: SummaryListParams,
): Prisma.TestScenarioWhereInput {
  const organization: Prisma.TestScenarioWhereInput[] = [];
  if (params.folderId === "unfiled") organization.push({ folderId: null });
  else if (params.folderId)
    organization.push({
      folderId: { in: params._folderIds ?? [params.folderId] },
    } as Prisma.TestScenarioWhereInput);
  if (params.suiteId)
    organization.push({
      suiteMemberships: { some: { suiteId: params.suiteId } },
    });
  return {
    projectId: params.projectId,
    ...(params.createdByIds
      ? { createdById: { in: params.createdByIds.split(",") } }
      : params.createdById
        ? { createdById: params.createdById }
        : {}),
    ...(params.priority
      ? {
          priority: {
            in: params.priority.split(",") as ("low" | "medium" | "high")[],
          },
        }
      : {}),
    ...(organization.length ? { AND: organization } : {}),
    ...(params.search
      ? {
          OR: [
            {
              title: {
                contains: escapeLikePattern(params.search),
                mode: "insensitive",
              },
            },
            {
              scenarioKey: {
                contains: escapeLikePattern(params.search),
                mode: "insensitive",
              },
            },
          ],
        }
      : {}),
    ...(params.scenarioKey
      ? {
          scenarioKey: {
            contains: params.scenarioKey,
            mode: "insensitive" as const,
          },
        }
      : {}),
    ...(params.title
      ? { title: { contains: params.title, mode: "insensitive" as const } }
      : {}),
    ...(params.details
      ? { details: { contains: params.details, mode: "insensitive" as const } }
      : {}),
    ...(params.createdBy
      ? {
          createdBy: {
            OR: [
              {
                name: {
                  contains: params.createdBy,
                  mode: "insensitive" as const,
                },
              },
              {
                email: {
                  contains: params.createdBy,
                  mode: "insensitive" as const,
                },
              },
            ],
          },
        }
      : {}),
  };
}

function summaryOrderBy(
  sort: TestScenarioSort = "recently_created",
): Prisma.TestScenarioOrderByWithRelationInput[] {
  switch (sort) {
    case "recently_updated":
      return [{ updatedAt: "desc" }, { id: "desc" }];
    case "title_asc":
      return [{ title: "asc" }, { id: "asc" }];
    case "recently_created":
      return [{ createdAt: "desc" }, { id: "desc" }];
    default: {
      return sort;
    }
  }
}

function toResponse(scenario: ScenarioAggregate): TestScenarioResponse {
  return {
    id: scenario.id,
    projectId: scenario.projectId,
    folderId: scenario.folderId,
    createdById: scenario.createdById,
    title: scenario.title,
    scenarioKey: scenario.scenarioKey,
    details: scenario.details,
    preconditions: scenario.preconditions,
    testData: scenario.testData,
    isAutomated: scenario.isAutomated,
    priority: scenario.priority,
    relatedIssueUrl: scenario.relatedIssueUrl,
    revision: scenario.revision,
    createdBy: scenario.createdBy,
    updatedBy: scenario.updatedBy,
    tags: scenario.tagAssignments.map(({ tag }) => tag),
    suites: scenario.suiteMemberships.map(({ suite }) => suite),
    steps: scenario.steps.map(({ id, position, action, expectedResult }) => ({
      id,
      position,
      action,
      expectedResult,
    })),
    contentMd: scenario.contentMd,
    contentMdHash: scenario.contentMdHash,
    contentMdFormatVersion: scenario.contentMdFormatVersion,
    createdAt: scenario.createdAt,
    updatedAt: scenario.updatedAt,
  };
}

async function findAggregate(
  client: Prisma.TransactionClient | typeof dbClient,
  id: string,
  projectId: string,
): Promise<ScenarioAggregate | null> {
  return await client.testScenario.findFirst({
    where: { id, projectId },
    include: aggregateInclude,
  });
}

async function lockAggregate(
  client: Prisma.TransactionClient,
  id: string,
  projectId: string,
): Promise<ScenarioAggregate | null> {
  const lockedRows = await client.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`
      SELECT "id"
      FROM "TestScenario"
      WHERE "id" = ${id}::uuid AND "projectId" = ${projectId}::uuid
      FOR UPDATE
    `,
  );

  if (lockedRows.length === 0) {
    return null;
  }

  return await findAggregate(client, id, projectId);
}

async function withLockedAggregate<T>(
  id: string,
  projectId: string,
  callback: (
    client: Prisma.TransactionClient,
    scenario: ScenarioAggregate,
  ) => Promise<T>,
  tx?: Prisma.TransactionClient,
  actorId?: string,
): Promise<T | null> {
  if (tx) {
    await validateScenarioActor(tx, actorId);
    const scenario = await lockAggregate(tx, id, projectId);
    return scenario ? await callback(tx, scenario) : null;
  }

  return await withScenarioTransaction(async (transaction) => {
    await validateScenarioActor(transaction, actorId);
    const scenario = await lockAggregate(transaction, id, projectId);
    return scenario ? await callback(transaction, scenario) : null;
  });
}

async function refreshProjection(
  client: Prisma.TransactionClient,
  id: string,
  projectId: string,
  actorId?: string,
  advanceRevision = false,
): Promise<TestScenarioResponse> {
  const aggregate = await findAggregate(client, id, projectId);
  if (!aggregate) {
    throw new Error("Test Scenario disappeared during its transaction");
  }

  const contentMd = renderTestScenarioMarkdown(aggregate);
  const updated = await client.testScenario.update({
    where: { id: aggregate.id },
    data: {
      ...(advanceRevision
        ? { revision: { increment: 1 }, updatedById: actorId ?? null }
        : {}),
      contentMd,
      contentMdHash: hashTestScenarioMarkdown(contentMd),
      contentMdFormatVersion: TEST_SCENARIO_MARKDOWN_FORMAT_VERSION,
    },
  });

  const refreshed = await findAggregate(client, updated.id, projectId);
  if (!refreshed)
    throw new Error("Test Scenario disappeared during projection refresh");
  return toResponse(refreshed);
}

async function compactSteps(
  client: Prisma.TransactionClient,
  scenarioId: string,
  steps: readonly TestScenarioStep[],
): Promise<void> {
  if (steps.length === 0) {
    return;
  }

  const offset =
    Math.max(...steps.map((step) => step.position), 0) + steps.length + 1;
  await client.testScenarioStep.updateMany({
    where: { testScenarioId: scenarioId },
    data: { position: { increment: offset } },
  });

  for (const [position, step] of steps.entries()) {
    await client.testScenarioStep.update({
      where: { id: step.id },
      data: { position },
    });
  }
}

function contentCreateData(
  data: CreateTestScenarioData,
  contentMd: string,
  allocation: Pick<Project, "scenarioKeyPrefix" | "lastScenarioNumber">,
): Prisma.TestScenarioUncheckedCreateInput {
  return {
    projectId: data.projectId,
    folderId: data.folderId ?? null,
    title: data.title,
    scenarioKey: `${allocation.scenarioKeyPrefix}-${allocation.lastScenarioNumber}`,
    scenarioNumber: allocation.lastScenarioNumber,
    updatedById: data.createdById,
    details: data.details ?? null,
    preconditions: data.preconditions ?? null,
    testData: data.testData ?? null,
    isAutomated: data.isAutomated ?? false,
    priority: data.priority ?? "medium",
    relatedIssueUrl: data.relatedIssueUrl ?? null,
    contentMd,
    contentMdHash: hashTestScenarioMarkdown(contentMd),
    contentMdFormatVersion: TEST_SCENARIO_MARKDOWN_FORMAT_VERSION,
    createdById: data.createdById,
  };
}

export const testScenarioModel = {
  async clone(
    projectId: string,
    sourceId: string,
    createdById: string,
  ): Promise<TestScenarioResponse | null> {
    return await withScenarioTransaction(async (tx) => {
      const source = await findAggregate(tx, sourceId, projectId);
      if (!source) return null;
      return await testScenarioModel.create(
        {
          projectId,
          createdById,
          title: source.title,
          folderId: source.folderId,
          details: source.details ?? undefined,
          preconditions: source.preconditions ?? undefined,
          testData: source.testData ?? undefined,
          priority: source.priority,
          relatedIssueUrl: source.relatedIssueUrl,
          steps: source.steps.map(({ action, expectedResult }) => ({
            action,
            expectedResult: expectedResult ?? undefined,
          })),
          tagIds: source.tagAssignments.map(({ tag }) => tag.id),
          suiteIds: source.suiteMemberships.map(({ suiteId }) => suiteId),
        },
        tx,
      );
    });
  },

  async create(
    data: CreateTestScenarioData,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioResponse | null> {
    const createWithinTransaction = async (
      client: Prisma.TransactionClient,
    ): Promise<TestScenarioResponse | null> => {
      const project = await client.project.findUnique({
        where: { id: data.projectId },
        select: { id: true },
      });
      if (!project) {
        return null;
      }

      const allocation = await client.project.update({
        where: { id: data.projectId },
        data: { lastScenarioNumber: { increment: 1 } },
        select: { lastScenarioNumber: true, scenarioKeyPrefix: true },
      });
      await validateScenarioFolder(client, data.projectId, data.folderId);
      const steps = data.steps ?? [];
      const contentMd = renderTestScenarioMarkdown({
        title: data.title,
        details: data.details ?? null,
        preconditions: data.preconditions ?? null,
        testData: data.testData ?? null,
        steps: steps.map((step) => ({
          action: step.action,
          expectedResult: step.expectedResult ?? null,
        })),
        priority: data.priority ?? "medium",
        relatedIssueUrl: data.relatedIssueUrl ?? null,
      });
      const scenario = await client.testScenario.create({
        data: contentCreateData(data, contentMd, allocation),
      });

      if (steps.length > 0) {
        await client.testScenarioStep.createMany({
          data: steps.map((step, position) => ({
            testScenarioId: scenario.id,
            position,
            action: step.action,
            expectedResult: step.expectedResult ?? null,
          })),
        });
      }

      if (data.tagIds?.length) {
        const tagIds = [...new Set(data.tagIds)];
        const count = await client.scenarioTag.count({
          where: { projectId: data.projectId, id: { in: tagIds } },
        });
        if (count !== tagIds.length)
          throw new TestScenarioNotFoundError("Tag not found in project");
        await client.scenarioTagAssignment.createMany({
          data: tagIds.map((tagId) => ({
            tagId,
            projectId: data.projectId,
            scenarioId: scenario.id,
          })),
        });
      }
      if (data.tags !== undefined) {
        await changeScenarioTags(client, data.projectId, scenario.id, {
          tags: data.tags,
          operation: "set",
        });
      }
      if (data.suiteIds !== undefined || data.newSuites !== undefined) {
        await replaceScenarioSuites(
          client,
          data.projectId,
          scenario.id,
          data.suiteIds ?? [],
          data.newSuites ?? [],
        );
      }
      const detail = await findAggregate(client, scenario.id, data.projectId);
      return detail ? toResponse(detail) : null;
    };

    if (tx) {
      return await createWithinTransaction(tx);
    }

    // The project increment serializes new identities without a stale serializable snapshot.
    return await withScenarioTransaction(
      createWithinTransaction,
      Prisma.TransactionIsolationLevel.ReadCommitted,
    );
  },

  async findManySummaries(
    projectId: string,
    page = 1,
    limit = 30,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioSummary[]> {
    const client = tx ?? dbClient;
    const rows = await client.testScenario.findMany({
      where: summaryWhere({ projectId, page, limit }),
      select: summarySelect,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: summaryOrderBy(),
    });
    return rows.map(({ tagAssignments, ...row }) => ({
      ...row,
      tags: tagAssignments.map(({ tag }) => tag),
    }));
  },

  async listSummaries(params: SummaryListParams): Promise<{
    scenarios: TestScenarioSummary[];
    total: number;
    tagCounts: Record<string, number>;
  }> {
    const page = params.page ?? 1;
    const limit = params.limit ?? 30;
    const sortField = params.sortField;
    const direction: TestScenarioSortDirection =
      params.sortDirection ?? (params.sort === "title_asc" ? "asc" : "desc");
    const sortColumn =
      sortField === "scenarioKey"
        ? Prisma.sql`ROW(split_part(s."scenarioKey", '-', 1) COLLATE "C", s."scenarioNumber")`
        : sortField === "title"
          ? Prisma.sql`s."title"`
          : sortField === "details"
            ? Prisma.sql`s."details"`
            : sortField === "folder"
              ? Prisma.sql`COALESCE(fp.path, 'Unfiled')`
              : sortField === "createdBy"
                ? Prisma.sql`COALESCE(u."name", u."email", '')`
                : sortField === "updatedAt" ||
                    (!sortField && params.sort === "recently_updated")
                  ? Prisma.sql`s."updatedAt"`
                  : sortField === "createdAt" ||
                      (!sortField && params.sort !== "title_asc")
                    ? Prisma.sql`s."createdAt"`
                    : Prisma.sql`s."title"`;
    const sqlDirection = Prisma.raw(direction.toUpperCase());
    const tieBreaker =
      sortField === "updatedAt"
        ? Prisma.sql`s."scenarioNumber"`
        : Prisma.sql`s."id"`;
    const orderBy =
      params.suiteId && !sortField && !params.sort
        ? Prisma.sql`ORDER BY (SELECT sm."position" FROM "TestSuiteMember" sm WHERE sm."suiteId" = ${params.suiteId}::uuid AND sm."testScenarioId" = s."id") ASC, s."id" ASC`
        : sortField
          ? Prisma.sql`ORDER BY ${sortColumn} ${sqlDirection}, ${tieBreaker} ASC`
          : params.sort === "title_asc"
            ? Prisma.sql`ORDER BY s."title" ASC, s."id" ASC`
            : params.sort === "recently_updated"
              ? Prisma.sql`ORDER BY s."updatedAt" DESC, s."id" DESC`
              : Prisma.sql`ORDER BY s."createdAt" DESC, s."id" DESC`;

    return await dbClient.$transaction(
      async (transaction) => {
        const predicate = await buildSummaryPredicate(transaction, params);
        const [idRows, totalRows] = await Promise.all([
          transaction.$queryRaw<Array<{ id: string }>>(
            Prisma.sql`${predicate.folderCte} SELECT s."id" ${predicate.from} WHERE ${predicate.where} ${orderBy} OFFSET ${(page - 1) * limit} LIMIT ${limit}`,
          ),
          transaction.$queryRaw<Array<{ total: bigint }>>(
            Prisma.sql`${predicate.folderCte} SELECT COUNT(*) AS total ${predicate.from} WHERE ${predicate.where}`,
          ),
        ]);
        const ids = idRows.map(({ id }) => id);
        const rows = ids.length
          ? await transaction.testScenario.findMany({
              where: { id: { in: ids }, projectId: params.projectId },
              select: summarySelect,
            })
          : [];
        const byId = new Map(
          rows.map(({ folder, tagAssignments, ...row }) => [
            row.id,
            {
              ...row,
              tags: tagAssignments.map(({ tag }) => tag),
              folderName: folder?.name ?? null,
              matchedSuiteId: params.suiteId ?? null,
            },
          ]),
        );
        const scenarios: TestScenarioSummary[] = [];
        for (const id of ids) {
          const row = byId.get(id);
          if (row) scenarios.push(row);
        }
        const total = Number(totalRows[0]?.total ?? 0n);

        const scope = params.tagIds
          ? await buildSummaryPredicate(transaction, {
              ...params,
              tagIds: undefined,
            })
          : predicate;
        const counts = await transaction.$queryRaw<
          Array<{ tagId: string; count: bigint }>
        >(Prisma.sql`
          ${scope.folderCte} SELECT a."tagId", COUNT(*) AS count ${scope.from}
          JOIN "ScenarioTagAssignment" a ON a."scenarioId"=s.id WHERE ${scope.where} GROUP BY a."tagId"
        `);
        return {
          scenarios,
          total,
          tagCounts: Object.fromEntries(
            counts.map((row) => [row.tagId, Number(row.count)]),
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },

  async resolveSelection(
    params: SummaryListParams,
    tx?: Prisma.TransactionClient,
  ): Promise<string[]> {
    const resolve = async (transaction: Prisma.TransactionClient) => {
      const predicate = await buildSummaryPredicate(transaction, params);
      const rows = await transaction.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`${predicate.folderCte} SELECT s."id" ${predicate.from} WHERE ${predicate.where} ORDER BY s."id" ASC`,
      );
      return [...new Set(rows.map(({ id }) => id))];
    };
    return tx
      ? await resolve(tx)
      : await dbClient.$transaction(resolve, {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        });
  },

  async listScenarioAuthors(
    projectId: string,
    filters: ScenarioAuthorCountFilters & CreationPeriod = {},
  ): Promise<
    Array<{ id: string; name: string; email: string; scenarioCount: number }>
  > {
    return await dbClient.$transaction(
      async (transaction) => {
        const predicate = await buildSummaryPredicate(transaction, {
          projectId,
          page: 1,
          limit: 1,
          ...filters,
        });

        return await transaction.$queryRaw<
          Array<{
            id: string;
            name: string;
            email: string;
            scenarioCount: number;
          }>
        >(Prisma.sql`
        ${predicate.folderCte}
        SELECT project_authors.id, project_authors.name, project_authors.email,
          COALESCE(author_counts.total, 0)::int AS "scenarioCount"
        FROM (
          SELECT DISTINCT author."id", author."name", author."email"
          FROM "User" author
          JOIN "TestScenario" project_scenario ON project_scenario."createdById" = author."id"
          WHERE project_scenario."projectId" = ${projectId}::uuid
        ) project_authors
        LEFT JOIN (
          SELECT s."createdById", COUNT(*) AS total
          ${predicate.from}
          WHERE ${predicate.where}
          GROUP BY s."createdById"
        ) author_counts ON author_counts."createdById" = project_authors.id
        ORDER BY project_authors.name ASC, project_authors.id ASC
      `);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },

  async automationCoverage(
    params: AutomationCoverageQuery,
  ): Promise<AutomationCoverage | null> {
    return dbClient.$transaction(
      async (transaction) => {
        if (!(await projectModel.exists(params.projectId, transaction)))
          return null;

        const predicate = await buildSummaryPredicate(transaction, {
          ...params,
          page: 1,
          limit: 1,
        });
        const [counts] = await transaction.$queryRaw<
          Array<{ total: bigint; automated: bigint }>
        >(Prisma.sql`
          ${predicate.folderCte}
          SELECT COUNT(*) AS total,
                 COUNT(*) FILTER (WHERE s."isAutomated") AS automated
          ${predicate.from}
          WHERE ${predicate.where}
        `);
        if (!counts) throw new Error("Missing scenario aggregate");
        const total = Number(counts.total);
        const automated = Number(counts.automated);
        return { total, automated, manual: total - automated };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },

  async listScenarioPriorityCounts(
    projectId: string,
    filters: ScenarioPriorityCountFilters = {},
  ): Promise<{
    low: number;
    medium: number;
    high: number;
    unprioritized: number;
  }> {
    return await dbClient.$transaction(
      async (transaction) => {
        const predicate = await buildSummaryPredicate(transaction, {
          projectId,
          page: 1,
          limit: 1,
          ...filters,
        });
        const rows = await transaction.$queryRaw<
          Array<{ priority: "low" | "medium" | "high" | null; count: number }>
        >(Prisma.sql`
        ${predicate.folderCte}
        SELECT s."priority", COUNT(*)::int AS "count"
        ${predicate.from}
        WHERE ${predicate.where}
        GROUP BY s."priority"
      `);
        const counts = { low: 0, medium: 0, high: 0, unprioritized: 0 };
        for (const row of rows) {
          if (row.priority === null) counts.unprioritized = row.count;
          else counts[row.priority] = row.count;
        }
        return counts;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },

  async folderBelongsToProject(
    folderId: string,
    projectId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    return (
      (await (tx ?? dbClient).testScenarioFolder.findFirst({
        where: { id: folderId, projectId },
        select: { id: true },
      })) !== null
    );
  },

  async listSuiteOptions(
    projectId: string,
  ): Promise<Pick<TestSuite, "id" | "name">[] | null> {
    return dbClient.$transaction(
      async (transaction) => {
        if (!(await projectModel.exists(projectId, transaction))) return null;
        return transaction.testSuite.findMany({
          where: { projectId },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true, name: true },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },

  async suiteBelongsToProject(
    suiteId: string,
    projectId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    return (
      (await (tx ?? dbClient).testSuite.findFirst({
        where: { id: suiteId, projectId },
        select: { id: true },
      })) !== null
    );
  },

  async count(
    projectId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? dbClient;
    return await client.testScenario.count({ where: { projectId } });
  },

  async findById(
    id: string,
    projectId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioResponse | null> {
    if (tx) {
      const aggregate = await findAggregate(tx, id, projectId);
      return aggregate ? toResponse(aggregate) : null;
    }

    return await dbClient.$transaction(
      async (transaction) => {
        const aggregate = await findAggregate(transaction, id, projectId);
        return aggregate ? toResponse(aggregate) : null;
      },
      { isolationLevel: "RepeatableRead" },
    );
  },

  async update(
    id: string,
    projectId: string,
    data: UpdateTestScenarioData,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioResponse | null> {
    return await withLockedAggregate(
      id,
      projectId,
      async (client, scenario) => {
        if (
          data.expectedRevision !== undefined &&
          data.expectedRevision !== scenario.revision
        )
          throw new TestScenarioConflictError();
        await validateScenarioFolder(client, projectId, data.folderId);
        if (data.tagChange) {
          await changeScenarioTags(client, projectId, id, data.tagChange);
        }
        const stepsChanged =
          data.steps !== undefined &&
          (data.steps.length !== scenario.steps.length ||
            data.steps.some((step, index) => {
              const previous = scenario.steps[index];
              return (
                !previous ||
                previous.id !== step.id ||
                previous.action !== step.action ||
                previous.expectedResult !== (step.expectedResult ?? null)
              );
            }));
        if (stepsChanged && data.steps)
          await replaceScenarioSteps(client, id, data.steps);
        if (data.suiteIds !== undefined || data.newSuites !== undefined)
          await replaceScenarioSuites(
            client,
            projectId,
            id,
            data.suiteIds ?? [],
            data.newSuites ?? [],
          );
        const updateData: Prisma.TestScenarioUpdateInput = {
          revision: { increment: 1 },
          updatedBy: data.actorId
            ? { connect: { id: data.actorId } }
            : { disconnect: true },
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.details !== undefined ? { details: data.details } : {}),
          ...(data.preconditions !== undefined
            ? { preconditions: data.preconditions }
            : {}),
          ...(data.testData !== undefined ? { testData: data.testData } : {}),
          ...(data.isAutomated !== undefined
            ? { isAutomated: data.isAutomated }
            : {}),
          ...(data.priority !== undefined
            ? { priority: data.priority ?? "medium" }
            : {}),
          ...(data.relatedIssueUrl !== undefined
            ? { relatedIssueUrl: data.relatedIssueUrl }
            : {}),
          ...(data.folderId !== undefined
            ? {
                folder: data.folderId
                  ? { connect: { id: data.folderId } }
                  : { disconnect: true },
              }
            : {}),
        };
        await client.testScenario.update({
          where: { id: scenario.id },
          data: updateData,
        });
        const contentFields = [
          "title",
          "details",
          "preconditions",
          "testData",
          "priority",
          "relatedIssueUrl",
        ] as const;
        if (
          !stepsChanged &&
          !contentFields.some(
            (field) =>
              data[field] !== undefined && data[field] !== scenario[field],
          )
        ) {
          const updated = await findAggregate(client, id, projectId);
          return updated ? toResponse(updated) : null;
        }
        return await refreshProjection(client, id, projectId);
      },
      tx,
      data.actorId,
    );
  },

  async appendStep(
    params: AppendTestScenarioStepParams,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioResponse | null> {
    return await withLockedAggregate(
      params.scenarioId,
      params.projectId,
      async (client, scenario) => {
        const position =
          scenario.steps.length === 0
            ? 0
            : Math.max(...scenario.steps.map((step) => step.position)) + 1;
        await client.testScenarioStep.create({
          data: {
            testScenarioId: scenario.id,
            position,
            action: params.action,
            expectedResult: params.expectedResult ?? null,
          },
        });
        return await refreshProjection(
          client,
          params.scenarioId,
          params.projectId,
          params.actorId,
          true,
        );
      },
      tx,
      params.actorId,
    );
  },

  async updateStep(
    params: UpdateTestScenarioStepParams,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioResponse | null> {
    return await withLockedAggregate(
      params.scenarioId,
      params.projectId,
      async (client, scenario) => {
        const step = scenario.steps.find(({ id }) => id === params.stepId);
        if (!step) {
          return null;
        }

        await client.testScenarioStep.update({
          where: { id: step.id },
          data: {
            ...(params.action !== undefined ? { action: params.action } : {}),
            ...(params.expectedResult !== undefined
              ? { expectedResult: params.expectedResult }
              : {}),
          },
        });
        return await refreshProjection(
          client,
          params.scenarioId,
          params.projectId,
          params.actorId,
          true,
        );
      },
      tx,
      params.actorId,
    );
  },

  async deleteStep(
    params: DeleteTestScenarioStepParams,
    tx?: Prisma.TransactionClient,
  ): Promise<TestScenarioResponse | null> {
    return await withLockedAggregate(
      params.scenarioId,
      params.projectId,
      async (client, scenario) => {
        const step = scenario.steps.find(({ id }) => id === params.stepId);
        if (!step) {
          return null;
        }

        await client.testScenarioStep.delete({ where: { id: step.id } });
        await compactSteps(
          client,
          scenario.id,
          scenario.steps.filter(({ id }) => id !== step.id),
        );
        return await refreshProjection(
          client,
          params.scenarioId,
          params.projectId,
          params.actorId,
          true,
        );
      },
      tx,
      params.actorId,
    );
  },

  async reorderSteps(
    params: ReorderTestScenarioStepsParams,
    tx?: Prisma.TransactionClient,
  ): Promise<ReorderTestScenarioResult> {
    const result = await withLockedAggregate(
      params.scenarioId,
      params.projectId,
      async (client, scenario): Promise<ReorderTestScenarioResult> => {
        const existingIds = scenario.steps.map(({ id }) => id);
        const requestedIds = params.stepIds;
        const idsAreValid =
          requestedIds.length === existingIds.length &&
          new Set(requestedIds).size === requestedIds.length &&
          requestedIds.every((id) => existingIds.includes(id));

        if (!idsAreValid) {
          return { kind: "invalid-order" };
        }

        const orderedSteps = requestedIds.map(
          (id) =>
            scenario.steps.find((step) => step.id === id) as TestScenarioStep,
        );
        await compactSteps(client, scenario.id, orderedSteps);
        return {
          kind: "success",
          scenario: await refreshProjection(
            client,
            params.scenarioId,
            params.projectId,
            params.actorId,
            true,
          ),
        };
      },
      tx,
      params.actorId,
    );

    return result ?? { kind: "not-found" };
  },

  async delete(
    id: string,
    projectId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await withLockedAggregate(
      id,
      projectId,
      async (client, scenario) => {
        await client.testScenario.delete({ where: { id: scenario.id } });
        return 1;
      },
      tx,
    );

    return result ?? 0;
  },
};
