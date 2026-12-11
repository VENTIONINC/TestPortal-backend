// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import type { assignmentBody } from "@/schemas/scenarioTagSchemas";
import {
  lockScenarios,
  withScenarioTransaction,
} from "@/models/testScenarioTransactions";
import { OrganizationError } from "@/models/testScenarioOrganizationErrors";

import type {
  ScenarioTagChange,
  ScenarioTagSummary,
} from "@/types/testScenarios";

async function requireProjectTag(
  tx: Prisma.TransactionClient,
  projectId: string,
  tagId: string,
): Promise<ScenarioTagSummary> {
  const tag = await tx.scenarioTag.findFirst({
    where: { projectId, id: tagId },
    select: { id: true, name: true, description: true },
  });
  if (!tag) throw new OrganizationError("Tag not found", 404);
  return tag;
}

async function createOrReuse(
  tx: Prisma.TransactionClient,
  projectId: string,
  name: string,
): Promise<ScenarioTagSummary> {
  const rows = await tx.$queryRaw<ScenarioTagSummary[]>(Prisma.sql`
    INSERT INTO "ScenarioTag" (id,"projectId",name) VALUES (${randomUUID()}::uuid,${projectId}::uuid,${name})
    ON CONFLICT ("projectId","normalizedName") DO UPDATE SET name = "ScenarioTag".name
    RETURNING id,name,description
  `);
  const tag = rows[0];
  if (!tag) throw new Error("Tag upsert returned no row");
  return tag;
}
export function inlineScenarioTag(projectId: string, name: string) {
  return withScenarioTransaction(async (tx) => {
    if (
      !(await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true },
      }))
    )
      throw new OrganizationError("Project not found", 404);
    return createOrReuse(tx, projectId, name);
  });
}

export async function changeScenarioTags(
  tx: Prisma.TransactionClient,
  projectId: string,
  scenarioId: string,
  { tags, operation }: ScenarioTagChange,
): Promise<void> {
  const resolved = new Set<string>();
  for (const selector of tags) {
    const tag =
      "tagId" in selector
        ? await requireProjectTag(tx, projectId, selector.tagId)
        : operation === "remove"
          ? (
              await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "ScenarioTag"
            WHERE "projectId" = ${projectId}::uuid AND "normalizedName" = lower(${selector.name})
          `
            )[0]
          : await createOrReuse(tx, projectId, selector.name);
    if (!tag) throw new OrganizationError("Tag not found", 404);
    resolved.add(tag.id);
  }
  const tagIds = [...resolved];
  if (operation === "set" || operation === "remove") {
    await tx.scenarioTagAssignment.deleteMany({
      where: {
        projectId,
        scenarioId,
        tagId: operation === "set" ? { notIn: tagIds } : { in: tagIds },
      },
    });
  }
  if (operation !== "remove" && tagIds.length) {
    await tx.scenarioTagAssignment.createMany({
      data: tagIds.map((tagId) => ({ projectId, scenarioId, tagId })),
      skipDuplicates: true,
    });
  }
}
export function assignScenarioTag(
  projectId: string,
  input: z.infer<typeof assignmentBody>,
  tx?: Prisma.TransactionClient,
  requireAllPresent = false,
) {
  const assign = async (tx: Prisma.TransactionClient) => {
    const scenarioIds = [...new Set(input.scenarioIds)];
    await lockScenarios(tx, projectId, scenarioIds);
    const tag =
      "name" in input
        ? await createOrReuse(tx, projectId, input.name)
        : await requireProjectTag(tx, projectId, input.tagId);
    if (input.present) {
      await tx.$executeRaw`
        INSERT INTO "ScenarioTagAssignment" ("projectId", "scenarioId", "tagId")
        SELECT ${projectId}::uuid, id, ${tag.id}::uuid FROM unnest(${scenarioIds}::uuid[]) AS selected(id)
        ON CONFLICT ("scenarioId", "tagId") DO NOTHING
      `;
    } else {
      const removed = await tx.$executeRaw`
        DELETE FROM "ScenarioTagAssignment"
        WHERE "projectId" = ${projectId}::uuid AND "tagId" = ${tag.id}::uuid
          AND "scenarioId" = ANY(${scenarioIds}::uuid[])
      `;
      if (requireAllPresent && removed !== scenarioIds.length) {
        throw new OrganizationError(
          "Every selected scenario must have this tag before removal",
          409,
        );
      }
    }
    return tag;
  };
  return tx ? assign(tx) : withScenarioTransaction(assign);
}

export function selectionTagCounts(
  projectId: string,
  scenarioIds: string[],
  tx?: Prisma.TransactionClient,
) {
  const count = async (tx: Prisma.TransactionClient) => {
    const ids = [...new Set(scenarioIds)];
    const [selection] = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM "TestScenario"
      WHERE "projectId" = ${projectId}::uuid AND id = ANY(${ids}::uuid[])
    `;
    if (selection?.count !== ids.length)
      throw new OrganizationError("Scenario not found in project", 404);
    const counts = await tx.$queryRaw<Array<{ tagId: string; count: number }>>`
      SELECT "tagId", count(*)::int AS count FROM "ScenarioTagAssignment"
      WHERE "projectId" = ${projectId}::uuid AND "scenarioId" = ANY(${ids}::uuid[])
      GROUP BY "tagId"
    `;
    return Object.fromEntries(counts.map(({ tagId, count }) => [tagId, count]));
  };
  return tx ? count(tx) : withScenarioTransaction(count);
}
