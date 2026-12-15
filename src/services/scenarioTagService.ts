// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { projectModel } from "@/models/projectModel";
import { scenarioTagModel } from "@/models/scenarioTagModel";
import { OrganizationError } from "@/models/testScenarioOrganizationErrors";
import type { tagFields } from "@/schemas/scenarioTagSchemas";
import { userService } from "@/services/userService";
import {
  assignScenarioTag,
  selectionTagCounts,
} from "@/models/scenarioTagAssignment";
import { withScenarioTransaction } from "@/models/testScenarioTransactions";
import {
  resolveScenarioIds,
  type ScenarioSelection,
} from "@/services/testScenarioService";

export async function requireScenarioWrite(actorId: string): Promise<void> {
  userService.assertActiveUser(await userService.getUserById(actorId));
}

export async function listProjectTags(projectId: string, search?: string) {
  if (!(await projectModel.exists(projectId)))
    throw new OrganizationError("Project not found", 404);
  return scenarioTagModel.list(projectId, search);
}

export async function listScenarioTagStates(
  projectId: string,
  selection: ScenarioSelection,
) {
  return await withScenarioTransaction(async (tx) => {
    const ids = await resolveScenarioIds(projectId, selection, tx);
    const counts = await selectionTagCounts(projectId, ids, tx);
    const tags = await scenarioTagModel.list(projectId, undefined, tx);
    return {
      selectionCount: ids.length,
      tags: tags.map((tag) => {
        const selectedCount = counts[tag.id] ?? 0;
        const state =
          selectedCount === 0
            ? "none"
            : selectedCount === ids.length
              ? "all"
              : "some";
        return { ...tag, selectedCount, state };
      }),
    };
  });
}

export async function changeBulkScenarioTag(
  projectId: string,
  actorId: string,
  selection: ScenarioSelection,
  tagId: string,
  present: boolean,
) {
  await requireScenarioWrite(actorId);
  return await withScenarioTransaction(async (tx) => {
    const scenarioIds = await resolveScenarioIds(projectId, selection, tx);
    const tag = await assignScenarioTag(
      projectId,
      { scenarioIds, tagId, present },
      tx,
      !present,
    );
    return {
      ...tag,
      selectionCount: scenarioIds.length,
      state: present ? "all" : "none",
    };
  });
}

export async function saveProjectTag(
  projectId: string,
  fields: z.infer<typeof tagFields>,
  tagId?: string,
) {
  const { name, description } = fields;
  try {
    if (tagId)
      return await scenarioTagModel.edit(projectId, tagId, name, description);
    return await scenarioTagModel.create(projectId, name, description ?? "");
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
    if (error.code === "P2002") {
      const duplicate = await scenarioTagModel.matchingName(projectId, name);
      throw new OrganizationError(
        `A tag named "${duplicate ?? name}" already exists. Tag names are not case-sensitive.`,
        409,
      );
    }
    if (error.code === "P2025" || error.code === "P2003")
      throw new OrganizationError("Project or tag not found", 404);
    throw error;
  }
}
