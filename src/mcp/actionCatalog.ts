// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { MCPToolSchema } from "@/types";
import { actionAreas } from "@/mcp/actionMetadata";
import { sdkContract } from "@/mcp/codeSdk";
import { codeAction } from "@/mcp/codeMode";
import { statusCheck } from "@/mcp/tools/status-check";
import { currentTime } from "@/mcp/tools/current-time";
import { getAvailableProjects } from "@/mcp/tools/projects";
import { getIssues, getIssueById, createIssue } from "@/mcp/tools/issues";
import {
  getResults,
  getResultById,
  getResultsStats,
} from "@/mcp/tools/results";
import {
  createAssumption,
  createUpdateAssumptionTool,
  getAssumptionById,
} from "@/mcp/tools/assumptions";
import { getExecutionById } from "@/mcp/tools/executions";
import {
  assignIssue,
  reviewError,
  bulkReview,
  getResultErrorById,
} from "@/mcp/tools/result-errors";
import { getSpecById, listSpecs } from "@/mcp/tools/specs";
import {
  createTestScenarioTool,
  createCloneTestScenarioTool,
  listTestScenarios,
  listTestSuiteScenarios,
  getTestScenario,
  createUpdateTestScenarioTool,
  deleteTestScenario,
  createAppendTestScenarioStepTool,
  createUpdateTestScenarioStepTool,
  createDeleteTestScenarioStepTool,
  createReorderTestScenarioStepsTool,
} from "@/mcp/tools/test-scenarios";
import {
  createStartManualTestRunTool,
  createCompleteManualTestRunTool,
  createReopenManualTestRunTool,
  createBulkManualRunResultsTool,
  createUpdateManualTestRunResultTool,
  manualTestRunTools,
} from "@/mcp/tools/manual-test-runs";
import {
  createProfileTool,
  profileTools,
} from "@/mcp/tools/manual-run-environment-profiles";

import { createOrganizationTools } from "@/mcp/tools/test-scenario-organization";
import { createScenarioTagTools } from "@/mcp/tools/scenario-tags";
import {
  listTestScenarioSpecLinks,
  addTestScenarioSpecLink,
  removeTestScenarioSpecLink,
} from "@/mcp/tools/test-scenario-spec-links";

export type ActionTool = readonly [
  string,
  string,
  MCPToolSchema,
  (input: never) => Promise<unknown>,
];

/** Explicit allowlist, created separately for each authenticated session. */
export const createActionCatalog = (
  userId: string,
): Map<string, ActionTool> => {
  const tools: ActionTool[] = [
    statusCheck,
    currentTime,
    getAvailableProjects,
    getIssues,
    getIssueById,
    createIssue,
    getResults,
    getResultById,
    getResultsStats,
    createAssumption,
    createUpdateAssumptionTool(userId),
    getAssumptionById,
    getExecutionById,
    assignIssue,
    reviewError,
    bulkReview,
    getResultErrorById,
    getSpecById,
    listSpecs,
    listTestScenarioSpecLinks,
    addTestScenarioSpecLink,
    removeTestScenarioSpecLink,
    createTestScenarioTool(userId),
    createCloneTestScenarioTool(userId),
    listTestScenarios,
    listTestSuiteScenarios,
    getTestScenario,
    createUpdateTestScenarioTool(userId),
    deleteTestScenario,
    createAppendTestScenarioStepTool(userId),
    createUpdateTestScenarioStepTool(userId),
    createDeleteTestScenarioStepTool(userId),
    createReorderTestScenarioStepsTool(userId),
    createStartManualTestRunTool(userId),
    createCompleteManualTestRunTool(userId),
    createReopenManualTestRunTool(userId),
    createBulkManualRunResultsTool(userId),
    createUpdateManualTestRunResultTool(userId),
    ...manualTestRunTools,
    createProfileTool(userId),
    ...profileTools,
    ...createOrganizationTools(userId),
    ...createScenarioTagTools(userId),
  ];
  const catalog = indexActions(tools);
  if (
    process.env.NODE_ENV === "development" &&
    process.env.TP80_CODE === "1" &&
    process.env.DATABASE_URL ===
      "postgresql://postgres:postgres@127.0.0.1:55880/tp80"
  ) {
    catalog.set("testportal-get-sdk-contract", sdkContract(catalog));
    catalog.set("testportal-code", codeAction(catalog));
  }
  for (const id of catalog.keys()) actionAreas(id);
  return catalog;
};

export const indexActions = (
  tools: readonly ActionTool[],
): Map<string, ActionTool> => {
  const actions = new Map<string, ActionTool>();
  for (const tool of tools) {
    if (actions.has(tool[0]))
      throw new Error(`Duplicate MCP action: ${tool[0]}`);
    actions.set(tool[0], tool);
  }
  return actions;
};
