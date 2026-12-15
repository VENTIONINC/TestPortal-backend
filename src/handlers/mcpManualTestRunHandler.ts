// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { manualTestRunCreationService } from "@/services/manualTestRunCreationService";
import { manualTestRunHistoryService } from "@/services/manualTestRunHistoryService";
import { manualTestRunLifecycleService } from "@/services/manualTestRunLifecycleService";
import { manualTestRunMutationService } from "@/services/manualTestRunMutationService";
import { userService } from "@/services/userService";
import type {
  AddManualTestRunScenariosInput,
  BulkUpdateManualRunAssigneesInput,
  BulkUpdateManualRunResultsInput,
  CompleteManualTestRunInput,
  GetManualTestRunInput,
  ListManualTestRunsInput,
  ListManualRunScenariosInput,
  ListTestScenarioManualRunsInput,
  ReassignManualTestRunExecutorInput,
  RemoveManualTestRunScenariosInput,
  ReorderManualRunScenariosInput,
  StartManualTestRunInput,
  UpdateManualTestRunInput,
  UpdateManualTestRunResultInput,
  UpdateManualTestRunScenarioEvidenceInput,
  UpdateManualTestRunStepInput,
} from "@/mcp/schemas/manualTestRunSchemas";

export const mcpManualTestRunHandler = {
  async start(params: StartManualTestRunInput, executedById: string) {
    return await manualTestRunCreationService.createRun({
      ...params,
      executedById,
    });
  },
  async get(params: GetManualTestRunInput) {
    return await manualTestRunHistoryService.getRun(params);
  },
  async listScenarios({
    projectId,
    runId,
    page,
    limit,
    ...filters
  }: ListManualRunScenariosInput) {
    return await manualTestRunHistoryService.listScenarios(
      { projectId, runId },
      filters,
      page,
      limit,
    );
  },
  async reopen(params: GetManualTestRunInput, reopenedById: string) {
    return await manualTestRunLifecycleService.reopenRun({
      ...params,
      reopenedById,
    });
  },
  async delete(params: GetManualTestRunInput) {
    await manualTestRunLifecycleService.deleteRun(params);
    return { deleted: true as const };
  },
  async updateEvidence(params: UpdateManualTestRunScenarioEvidenceInput) {
    return await manualTestRunMutationService.updateScenarioEvidence(params);
  },
  async reorder(params: ReorderManualRunScenariosInput) {
    return await manualTestRunMutationService.reorder(params);
  },
  async bulkResults(
    params: BulkUpdateManualRunResultsInput,
    resultById: string,
  ) {
    return await manualTestRunMutationService.bulkUpdate({
      ...params,
      resultById,
    });
  },
  async bulkAssignees(params: BulkUpdateManualRunAssigneesInput) {
    return await manualTestRunMutationService.bulkUpdate(params);
  },
  async update({ confirmResultRemoval, ...params }: UpdateManualTestRunInput) {
    return await manualTestRunMutationService.updateDetails(params, {
      confirmResultRemoval,
    });
  },
  async addScenarios({
    sourceScenarioIds,
    ...scope
  }: AddManualTestRunScenariosInput) {
    return await manualTestRunMutationService.addScenarios({
      ...scope,
      scenarioIds: sourceScenarioIds,
    });
  },
  async removeScenarios({
    confirmResultRemoval,
    ...params
  }: RemoveManualTestRunScenariosInput) {
    return await manualTestRunMutationService.removeScenarios(params, {
      confirmResultRemoval,
    });
  },
  async updateStep({
    projectId,
    runId,
    scenarioId,
    stepId,
    ...evidence
  }: UpdateManualTestRunStepInput) {
    return await manualTestRunMutationService.updateScenarioEvidence({
      projectId,
      runId,
      scenarioId,
      steps: [{ id: stepId, ...evidence }],
    });
  },
  async updateResult(
    params: UpdateManualTestRunResultInput,
    resultById: string,
  ) {
    return await manualTestRunMutationService.updateResult({
      ...params,
      resultById,
    });
  },
  async complete(
    { requireAllMarked, ...scope }: CompleteManualTestRunInput,
    completedById: string,
  ) {
    return await manualTestRunLifecycleService.completeRun({
      ...scope,
      completedById,
      ...(requireAllMarked !== undefined ? { requireAllMarked } : {}),
    });
  },
  async list(params: ListManualTestRunsInput) {
    return await manualTestRunHistoryService.listRuns(params);
  },
  async listForScenario({
    scenarioId,
    ...params
  }: ListTestScenarioManualRunsInput) {
    return await manualTestRunHistoryService.listRuns({
      ...params,
      sourceScenarioId: scenarioId,
    });
  },
  async listActiveUsers() {
    return await userService.listActiveDirectory();
  },
  async reassignExecutor(params: ReassignManualTestRunExecutorInput) {
    return await manualTestRunMutationService.updateAssignee(params);
  },
};
