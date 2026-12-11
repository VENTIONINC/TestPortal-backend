// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { testScenarioOrganizationService as service } from "@/services/testScenarioOrganizationService";
import type { ScenarioSelection } from "@/services/testScenarioService";

type ActorScope = { projectId: string; updatedById?: string };
type MembershipSelection = ActorScope & ScenarioSelection & { suiteId: string };

function changeMembers(
  { scenarioIds, filters, ...input }: MembershipSelection,
  operation: "add" | "remove",
) {
  return scenarioIds
    ? service.mutateMembers({ ...input, scenarioIds, operation })
    : service.mutateFilteredMembers({ ...input, operation }, { filters });
}

export const mcpTestScenarioOrganizationHandler = {
  listFolders: (input: { projectId: string }) =>
    service.listFolders(input.projectId),
  createFolder: service.createFolder,
  updateFolder: service.updateFolder,
  async deleteFolder(
    input: Parameters<typeof service.deleteFolder>[0],
  ): Promise<{ deleted: true }> {
    const { deleted } = await service.deleteFolder(input);
    return { deleted };
  },
  async moveScenarios({
    scenarioIds,
    filters,
    ...input
  }: ActorScope & ScenarioSelection & { folderId: string | null }): Promise<{
    moved: number;
  }> {
    const { moved } = scenarioIds
      ? await service.moveScenarios({ ...input, scenarioIds })
      : await service.moveFilteredScenarios(input, { filters });
    return { moved };
  },
  listSuites: (input: { projectId: string }) =>
    service.listSuites(input.projectId),
  getSuite: (input: { projectId: string; suiteId: string }) =>
    service.getSuite(input.projectId, input.suiteId),
  createSuite: service.createSuite,
  updateSuite: service.updateSuite,
  deleteSuite: (
    input: { projectId: string; suiteId: string },
    updatedById?: string,
  ) => service.deleteSuite(input.projectId, input.suiteId, updatedById),
  addMembers: (input: MembershipSelection) => changeMembers(input, "add"),
  removeMembers: (input: MembershipSelection) => changeMembers(input, "remove"),
  reorderMembers: service.reorderMembers,
};
