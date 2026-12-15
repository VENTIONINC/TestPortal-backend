// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { createScenarioTagHandlers } from "@/handlers/mcpScenarioTagHandler";
import { isExpectedDomainError } from "@/lib/domainErrors";
import getLogger from "@/lib/logger";
import {
  createErrorResponse,
  createMcpTool,
  createSuccessResponse,
} from "@/mcp/helpers/mcpHelpers";
import * as schemas from "@/mcp/schemas/scenarioTagSchemas";
import type { MCPToolSchema } from "@/types";
import { z } from "zod/v3";
import {
  oneScenarioSelection,
  scenarioSelectionShape,
} from "@/mcp/schemas/testScenarioSchemas";
import {
  changeBulkScenarioTag,
  listScenarioTagStates,
} from "@/services/scenarioTagService";

const logger = getLogger("mcp-scenario-tags");

const action = <T>(
  name: string,
  description: string,
  schema: MCPToolSchema,
  run: (input: T) => Promise<unknown>,
) =>
  createMcpTool(
    name,
    description,
    schema,
    async (input: T) => {
      try {
        return createSuccessResponse(await run(input));
      } catch (error) {
        if (isExpectedDomainError(error)) {
          return createErrorResponse(name, error);
        }
        logger.error(`Unexpected error in ${name}`, error);
        return createErrorResponse(name, "Internal server error");
      }
    },
    name,
  );

export function createScenarioTagTools(actorId: string) {
  const handler = createScenarioTagHandlers(actorId);
  return [
    action(
      "list-test-scenario-tag-states",
      "Get none, some or all tag state for scenarios selected by explicit scenarioIds or catalog filters across pages.",
      selectionStates,
      ({ projectId, ...selection }: z.infer<typeof selectionStates>) =>
        listScenarioTagStates(projectId, selection),
    ),
    action(
      "bulk-add-test-scenario-tag",
      "Add a project tagId to every scenario selected by explicit scenarioIds or catalog filters across pages.",
      bulkTagChange,
      ({ projectId, tagId, ...selection }: z.infer<typeof bulkTagChange>) =>
        changeBulkScenarioTag(projectId, actorId, selection, tagId, true),
    ),
    action(
      "bulk-remove-test-scenario-tag",
      "Remove a project tagId only when every scenario in the explicit or filtered selection has it.",
      bulkTagChange,
      ({ projectId, tagId, ...selection }: z.infer<typeof bulkTagChange>) =>
        changeBulkScenarioTag(projectId, actorId, selection, tagId, false),
    ),
    action(
      "change-test-scenario-tags",
      "Set, add or remove a scenario's tags using tagId or name selectors. Set replaces the assignment; an empty set clears it. Set and add reuse names ignoring case and create missing names.",
      schemas.changeScenarioTagsSchema,
      handler.change,
    ),
    action(
      "list-project-scenario-tags",
      "List project scenario tags in creation order with usage counts. Optional search matches name or description without case sensitivity.",
      schemas.listProjectTagsSchema,
      handler.list,
    ),
    action(
      "create-project-scenario-tag",
      "Create a project tag with a name of 1–120 characters and optional description. Names are unique ignoring case.",
      schemas.createProjectTagSchema,
      handler.create,
    ),
    action(
      "update-project-scenario-tag",
      "Save a tag name and optional description. The tag ID and its scenario assignments are preserved.",
      schemas.updateProjectTagSchema,
      handler.update,
    ),
    action(
      "preview-project-scenario-tag-deletion",
      "Preview tag deletion and get the distinct affected scenario count and revision required to confirm.",
      schemas.previewProjectTagDeletionSchema,
      handler.preview,
    ),
    action(
      "delete-project-scenario-tags",
      "Delete the previewed tags using the revision and a client-generated operationId. Reuse that operationId to retry or undo.",
      schemas.deleteProjectTagsSchema,
      handler.remove,
    ),
    action(
      "undo-project-scenario-tag-deletion",
      "Restore tags, their original IDs and their assignments to surviving scenarios. The deleting actor supplies the operationId.",
      schemas.undoProjectTagDeletionSchema,
      handler.undo,
    ),
  ] as const;
}

const selectionFields = {
  projectId: schemas.scenarioTagIdSchema,
  ...scenarioSelectionShape,
};
const selectionStates = z
  .object(selectionFields)
  .strict()
  .refine(oneScenarioSelection, "Specify scenarioIds or filters");
const bulkTagChange = z
  .object({ ...selectionFields, tagId: schemas.scenarioTagIdSchema })
  .strict()
  .refine(oneScenarioSelection, "Specify scenarioIds or filters");
