// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { ScenarioTagSummary } from "@/types/testScenarios";

export type ManualTestRunStatus = "in_progress" | "completed";
export type ManualTestRunScenarioResult =
  | "untested"
  | "passed"
  | "failed"
  | "blocked"
  | "skipped";
export type ManualTestRunStepStatus = ManualTestRunScenarioResult;

export type RemovedManualTestRunResults = Record<
  Exclude<ManualTestRunScenarioResult, "untested">,
  number
>;
export const MAX_MANUAL_RUN_SCENARIOS = 10_000;

export interface ManualTestRunRemovalConfirmation {
  confirmResultRemoval?: boolean | undefined;
}

export interface ChangeManualTestRunMembershipParams {
  projectId: string;
  runId: string;
  scenarioIds: string[];
}

export interface ManualTestRunMembershipResponse extends ManualTestRunResponse {
  removedResultCounts?: RemovedManualTestRunResults;
}

export const MANUAL_TEST_RUN_STATUSES = [
  "in_progress",
  "completed",
] as const satisfies readonly ManualTestRunStatus[];

export const MANUAL_TEST_RUN_SCENARIO_RESULTS = [
  "untested",
  "passed",
  "failed",
  "blocked",
  "skipped",
] as const satisfies readonly ManualTestRunScenarioResult[];
export const MANUAL_TEST_RUN_STEP_STATUSES = MANUAL_TEST_RUN_SCENARIO_RESULTS;

export const MANUAL_TEST_RUN_TERMINAL_STATUSES = ["completed"] as const;

export interface ManualTestRunUser {
  id: string;
  name: string;
  email: string;
}

export interface ManualTestRunScenarioStepResponse {
  id: string;
  position: number;
  action: string;
  expectedResult: string | null;
  comment: string | null;
  failedFlag: boolean;
  failedComment: string | null;
  blockedFlag: boolean;
  blockedComment: string | null;
}

export interface ManualRunEnvironmentProperty {
  name: string;
  value: string;
}

export interface ManualTestRunRequirementContext {
  type: "requirement" | "ticket";
  reference: string;
  title: string;
  url: string | null;
}

export interface ManualTestRunScenarioResponse {
  id: string;
  tags: ScenarioTagSummary[];
  sourceScenarioId: string;
  sourceScenarioKey: string;
  title: string;
  position: number;
  details: string | null;
  preconditions: string | null;
  testData: string | null;
  folderPath: string | null;
  priority: "low" | "medium" | "high";
  requirementContext: ManualTestRunRequirementContext[];
  result: ManualTestRunScenarioResult;
  executionComment: string | null;
  defectReference: string | null;
  assigneeId: string | null;
  assignee: ManualTestRunUser | null;
  resultById: string | null;
  resultBy: ManualTestRunUser | null;
  resultAt: Date | null;
  resultHistory: Array<{
    id: number;
    result: ManualTestRunScenarioResult;
    resultById: string | null;
    resultBy: ManualTestRunUser | null;
    resultAt: Date;
  }>;
  steps: ManualTestRunScenarioStepResponse[];
}

export interface ManualRunEnvironmentSnapshot {
  browser: string | null;
  operatingSystem: string | null;
  device: string | null;
  apiEnvironment: string | null;
  build: string | null;
  deployment: string | null;
  environmentProperties: ManualRunEnvironmentProperty[];
}

export interface ManualTestRunResponse extends ManualRunEnvironmentSnapshot {
  id: string;
  projectId: string;
  executedById: string | null;
  executedBy: ManualTestRunUser | null;
  status: ManualTestRunStatus;
  startedAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  completedById: string | null;
  completedBy: ManualTestRunUser | null;
  skippedAtCompletion: number;
  title: string;
  hasBeenReopened: boolean;
  scenarios: ManualTestRunScenarioResponse[];
}

export interface ManualTestRunSummary extends ManualRunEnvironmentSnapshot {
  id: string;
  projectId: string;
  executedById: string | null;
  executedBy: ManualTestRunUser | null;
  status: ManualTestRunStatus;
  startedAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  completedDay: string | null;
  title: string;
  hasBeenReopened: boolean;
  scenarioCount: number;
  untestedCount: number;
  passedCount: number;
  failedCount: number;
  blockedCount: number;
  skippedCount: number;
}

export type ManualTestRunShowFilter = "in_progress" | "completed" | "all";
export type ManualTestRunPeriod =
  | "recent"
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "this_month"
  | "last_month"
  | "any_time"
  | "custom";

export interface ManualTestRunPage {
  runs: ManualTestRunSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export type ManualTestRunSource =
  | { scenarioIds: string[]; suiteId?: never }
  | { suiteId: string; scenarioIds?: never };

export type CreateManualTestRunParams = ManualTestRunSource & {
  [K in keyof ManualRunEnvironmentSnapshot]?:
    | ManualRunEnvironmentSnapshot[K]
    | undefined;
} & {
  projectId: string;
  executedById: string;
  title?: string | undefined;
  environmentProperties?: ManualRunEnvironmentProperty[] | undefined;
};

export interface GetManualTestRunParams {
  projectId: string;
  runId: string;
}

export interface UpdateManualTestRunDetailsParams {
  projectId: string;
  runId: string;
  title: string;
  scenarioIds: string[];
  environmentProperties: ManualRunEnvironmentProperty[];
}

export interface ManualTestRunScenarioStepEvidenceInput {
  id: string;
  comment?: string | null | undefined;
  failedFlag?: boolean | undefined;
  failedComment?: string | null | undefined;
  blockedFlag?: boolean | undefined;
  blockedComment?: string | null | undefined;
}

export interface UpdateManualTestRunScenarioEvidenceParams {
  projectId: string;
  runId: string;
  scenarioId: string;
  executionComment?: string | null | undefined;
  defectReference?: string | null | undefined;
  steps?: ManualTestRunScenarioStepEvidenceInput[] | undefined;
}

export interface ListManualTestRunsParams {
  projectId: string;
  sourceScenarioId?: string;
  page?: number;
  limit?: number;
  search?: string | undefined;
  show?: ManualTestRunShowFilter;
  period?: ManualTestRunPeriod;
  timeZone?: string;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export interface UpdateManualTestRunScenarioResultParams {
  projectId: string;
  runId: string;
  scenarioId: string;
  result: ManualTestRunScenarioResult;
  resultById: string;
}

export interface UpdateManualTestRunScenarioAssigneeParams {
  projectId: string;
  runId: string;
  scenarioId: string;
  assigneeId: string | null;
}

export interface ReorderManualTestRunScenariosParams {
  projectId: string;
  runId: string;
  scenarioIds: string[];
}

export interface BulkUpdateManualTestRunScenariosParams {
  projectId: string;
  runId: string;
  scenarioIds?: string[] | undefined;
  filters?: ManualTestRunScenarioFilters | undefined;
  result?: ManualTestRunScenarioResult;
  assigneeId?: string | null;
  resultById?: string;
}

export interface ManualTestRunScenarioFilters {
  search?: string | undefined;
  results?: ManualTestRunScenarioResult[] | undefined;
  folderPaths?: Array<string | null> | undefined;
  assigneeIds?: Array<string | null> | undefined;
  tagIds?: string[] | undefined;
}

export interface CompleteManualTestRunParams {
  projectId: string;
  runId: string;
  completedById: string;
  requireAllMarked?: boolean;
}

export interface ReopenManualTestRunParams {
  projectId: string;
  runId: string;
  reopenedById: string;
}

export class ManualTestRunValidationError extends Error {
  readonly code = "MANUAL_TEST_RUN_VALIDATION_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "ManualTestRunValidationError";
  }
}

export class ManualTestRunNotFoundError extends Error {
  readonly code = "MANUAL_TEST_RUN_NOT_FOUND" as const;

  constructor(message: string) {
    super(message);
    this.name = "ManualTestRunNotFoundError";
  }
}

export class ManualTestRunConflictError extends Error {
  readonly code = "MANUAL_TEST_RUN_CONFLICT" as const;

  constructor(message: string) {
    super(message);
    this.name = "ManualTestRunConflictError";
  }
}

export class ManualTestRunRemovalConfirmationError extends Error {
  readonly code = "MANUAL_TEST_RUN_REMOVAL_CONFIRMATION_REQUIRED" as const;

  constructor(readonly removedResultCounts: RemovedManualTestRunResults) {
    super(
      `Removing these scenarios will discard recorded results. Set confirmResultRemoval to true to proceed. removedResultCounts: ${JSON.stringify(removedResultCounts)}`,
    );
    this.name = "ManualTestRunRemovalConfirmationError";
  }
}
