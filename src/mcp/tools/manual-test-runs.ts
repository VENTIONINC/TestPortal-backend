// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { mcpManualTestRunHandler as handler } from "@/handlers/mcpManualTestRunHandler";
import getLogger from "@/lib/logger";
import {
  createErrorResponse,
  createMcpTool,
  createSuccessResponse,
} from "@/mcp/helpers/mcpHelpers";
import * as schemas from "@/mcp/schemas/manualTestRunSchemas";
import type { MCPToolSchema } from "@/types";
import {
  ManualTestRunConflictError,
  ManualTestRunNotFoundError,
  ManualTestRunRemovalConfirmationError,
  ManualTestRunValidationError,
} from "@/types/manualTestRuns";

const logger = getLogger("mcp-manual-test-runs");

const action = <T>(
  name: string,
  description: string,
  schema: MCPToolSchema,
  run: (params: T) => Promise<unknown>,
) =>
  createMcpTool(
    name,
    description,
    schema,
    async (params: T) => {
      try {
        return createSuccessResponse(await run(params));
      } catch (error) {
        if (error instanceof ManualTestRunRemovalConfirmationError) {
          return createErrorResponse(name, error, {
            code: error.code,
            removedResultCounts: error.removedResultCounts,
          });
        }
        if (
          error instanceof ManualTestRunValidationError ||
          error instanceof ManualTestRunNotFoundError ||
          error instanceof ManualTestRunConflictError
        ) {
          return createErrorResponse(name, error);
        }
        logger.error(`Unexpected error in ${name}`, error);
        return createErrorResponse(name, "Internal server error");
      }
    },
    name,
  );

export const createStartManualTestRunTool = (actorId: string) =>
  action(
    "testportal-start-manual-test-run",
    "Start a project-scoped manual run from scenarioIds or a suiteId. The session user starts the run. Returns saved scenario and step snapshots.",
    schemas.startManualTestRunSchema,
    (params: schemas.StartManualTestRunInput) => handler.start(params, actorId),
  );

export const createCompleteManualTestRunTool = (actorId: string) =>
  action(
    "testportal-complete-manual-test-run",
    "Complete an active run. Untested scenarios become skipped unless requireAllMarked is true. The session user is recorded as closer.",
    schemas.completeManualTestRunSchema,
    (params: schemas.CompleteManualTestRunInput) =>
      handler.complete(params, actorId),
  );

export const createUpdateManualTestRunResultTool = (actorId: string) =>
  action(
    "testportal-update-manual-test-run-scenario-result",
    "Record a result on an identified run scenario snapshot. The session user is attributed in result history.",
    schemas.updateManualTestRunResultSchema,
    (params: schemas.UpdateManualTestRunResultInput) =>
      handler.updateResult(params, actorId),
  );

export const createReopenManualTestRunTool = (actorId: string) =>
  action(
    "testportal-reopen-manual-test-run",
    "Reopen a completed manual run. Preserves scenario snapshots, their order, results, evidence, and assignees.",
    schemas.getManualTestRunSchema,
    (params: schemas.GetManualTestRunInput) => handler.reopen(params, actorId),
  );

const bulkSelectionDescription =
  "Supply either snapshot scenarioIds or filters (search by title/key, results, folderPaths, assigneeIds, tagIds). Filters match across pages. Null selects unfiled folders or unassigned scenarios.";

export const createBulkManualRunResultsTool = (actorId: string) =>
  action(
    "testportal-bulk-update-manual-test-run-scenario-results",
    `Set the result on matching scenarios in an active run with session actor attribution. ${bulkSelectionDescription}`,
    schemas.bulkUpdateManualRunResultsSchema,
    (params: schemas.BulkUpdateManualRunResultsInput) =>
      handler.bulkResults(params, actorId),
  );

export const manualTestRunTools = [
  action(
    "testportal-list-manual-test-run-scenarios",
    "List run snapshots with live source tags, contextual tag counts and whole-run progress. Supports search, results, folderPaths, assigneeIds and tagIds with pagination.",
    schemas.listManualRunScenariosSchema,
    handler.listScenarios,
  ),
  action(
    "testportal-reorder-manual-test-run-scenarios",
    "Reorder an active run. Supply every current snapshot scenario ID exactly once, in the desired order.",
    schemas.reorderManualRunScenariosSchema,
    handler.reorder,
  ),
  action(
    "testportal-bulk-update-manual-test-run-scenario-assignees",
    `Set the assignee on matching scenarios in an active run. Supply an active user UUID or null to unassign. ${bulkSelectionDescription}`,
    schemas.bulkUpdateManualRunAssigneesSchema,
    handler.bulkAssignees,
  ),
  action(
    "testportal-get-manual-test-run",
    "Read the saved run and its scenario and step snapshots.",
    schemas.getManualTestRunSchema,
    handler.get,
  ),
  action(
    "testportal-delete-manual-test-run",
    "Permanently delete an active or completed manual run and its execution history. Preserves the source catalog scenarios and suites.",
    schemas.getManualTestRunSchema,
    handler.delete,
  ),
  action(
    "testportal-update-manual-test-run-scenario-evidence",
    "Set or clear executionComment and defectReference on an active run scenario snapshot. Null clears a field, and omission preserves it.",
    schemas.updateManualTestRunScenarioEvidenceSchema,
    handler.updateEvidence,
  ),
  action(
    "testportal-update-manual-test-run",
    "Update the run title, full desired source scenario IDs and environment properties. Removing snapshots with recorded results requires confirmResultRemoval: true. Returns removedResultCounts by status.",
    schemas.updateManualTestRunSchema,
    handler.update,
  ),
  action(
    "testportal-add-manual-test-run-scenarios",
    "Append untested scenarios to an active run in the supplied order. Use project source scenario IDs. Already included scenarios retain their snapshots.",
    schemas.addManualTestRunScenariosSchema,
    handler.addScenarios,
  ),
  action(
    "testportal-remove-manual-test-run-scenarios",
    "Remove run scenario snapshot IDs from an active run, keeping at least one scenario. Recorded results require confirmResultRemoval: true. Returns removedResultCounts by status.",
    schemas.removeManualTestRunScenariosSchema,
    handler.removeScenarios,
  ),
  action(
    "testportal-update-manual-test-run-step",
    "Record evidence on one run scenario step using comments and failure or blocked flags. Supply run snapshot IDs.",
    schemas.updateManualTestRunStepSchema,
    handler.updateStep,
  ),
  action(
    "testportal-list-manual-test-runs",
    "List project-scoped run history with search, status, period, time zone and pagination.",
    schemas.listManualTestRunsSchema,
    handler.list,
  ),
  action(
    "testportal-list-test-scenario-manual-runs",
    "List paginated run history containing snapshots of the supplied source scenario UUID.",
    schemas.listTestScenarioManualRunsSchema,
    handler.listForScenario,
  ),
  action(
    "testportal-list-active-users",
    "List active assignee candidates with id, name and email.",
    schemas.listActiveUsersSchema,
    () => handler.listActiveUsers(),
  ),
  action(
    "testportal-reassign-manual-test-run-executor",
    "Change the assignee of one run scenario snapshot. Use a live user UUID or null to clear.",
    schemas.reassignManualTestRunExecutorSchema,
    handler.reassignExecutor,
  ),
] as const;
