// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import {
  scenarioSearchClient,
  type RelatedScenarioMatch,
  type ScenarioBenchmarkRequest,
} from "@/lib/scenarioSearchClient";
import { projectModel } from "@/models/projectModel";
import { testScenarioService } from "@/services/testScenarioService";
import {
  UserServiceError,
  type UserLifecycleStatus,
} from "@/services/userService";
import { TestScenarioNotFoundError } from "@/types/testScenarios";

async function validateSearchScope(
  caller: { status: UserLifecycleStatus } | undefined,
  projectId: string,
  sourceScenarioId?: string,
): Promise<void> {
  if (!caller) throw new UserServiceError("User is not authenticated", 401);
  if (caller.status !== "active")
    throw new UserServiceError("User is not active", 403);
  if (!(await projectModel.exists(projectId))) {
    throw new TestScenarioNotFoundError("Project not found");
  }

  if (sourceScenarioId) {
    await testScenarioService.getScenarioById(sourceScenarioId, projectId);
  }
}

export async function getRelatedScenarios(
  caller: { status: UserLifecycleStatus } | undefined,
  projectId: string,
  sourceScenarioId: string,
): Promise<RelatedScenarioMatch[]> {
  await validateSearchScope(caller, projectId, sourceScenarioId);
  return scenarioSearchClient.related(projectId, sourceScenarioId);
}

export async function benchmarkScenarios(
  caller: { status: UserLifecycleStatus } | undefined,
  query: ScenarioBenchmarkRequest,
): Promise<RelatedScenarioMatch[]> {
  const sourceScenarioId =
    "sourceScenarioId" in query ? query.sourceScenarioId : undefined;
  await validateSearchScope(caller, query.projectId, sourceScenarioId);
  return scenarioSearchClient.benchmark(query);
}
