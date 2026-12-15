// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { z } from "zod/v3";
import type * as schemas from "@/mcp/schemas/scenarioTagSchemas";
import {
  deleteScenarioTags,
  previewTagDeletion,
  undoScenarioTagDeletion,
} from "@/models/scenarioTagDeletion";
import {
  listProjectTags,
  requireScenarioWrite,
  saveProjectTag,
} from "@/services/scenarioTagService";
import { testScenarioService } from "@/services/testScenarioService";

export function createScenarioTagHandlers(actorId: string) {
  return {
    list: ({
      projectId,
      search,
    }: z.infer<typeof schemas.listProjectTagsSchema>) =>
      listProjectTags(projectId, search),
    async create({
      projectId,
      ...fields
    }: z.infer<typeof schemas.createProjectTagSchema>) {
      await requireScenarioWrite(actorId);
      return await saveProjectTag(projectId, fields);
    },
    async update({
      projectId,
      tagId,
      ...fields
    }: z.infer<typeof schemas.updateProjectTagSchema>) {
      await requireScenarioWrite(actorId);
      return await saveProjectTag(projectId, fields, tagId);
    },
    preview: ({
      projectId,
      tagIds,
    }: z.infer<typeof schemas.previewProjectTagDeletionSchema>) =>
      previewTagDeletion(projectId, tagIds),
    async remove({
      projectId,
      tagIds,
      revision,
      operationId,
    }: z.infer<typeof schemas.deleteProjectTagsSchema>) {
      await requireScenarioWrite(actorId);
      return await deleteScenarioTags(
        projectId,
        actorId,
        tagIds,
        revision,
        operationId,
      );
    },
    async undo({
      projectId,
      operationId,
    }: z.infer<typeof schemas.undoProjectTagDeletionSchema>) {
      await requireScenarioWrite(actorId);
      await undoScenarioTagDeletion(projectId, actorId, operationId);
      return { restored: true as const };
    },
    async change({
      projectId,
      scenarioId,
      tags,
      operation,
    }: z.infer<typeof schemas.changeScenarioTagsSchema>) {
      await requireScenarioWrite(actorId);
      return await testScenarioService.updateScenario({
        projectId,
        scenarioId,
        actorId,
        tagChange: { tags, operation },
      });
    },
  };
}
