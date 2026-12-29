// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import "@/test-utils/testEnv";
import { jest } from "@jest/globals";
import type {
  AutomationCoverage,
  TestScenarioSummary,
  TestScenarioResponse,
} from "@/types/testScenarios";

const projectExistsMock = jest.fn<() => Promise<boolean>>();
const automationCoverageMock =
  jest.fn<() => Promise<AutomationCoverage | null>>();
const suiteBelongsToProjectMock = jest.fn<() => Promise<boolean>>();
const priorityCountsMock = jest.fn<(...args: never[]) => Promise<{ low: number; medium: number; high: number; unprioritized: number }>>();
const createMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioResponse | null>>();
const listSummariesMock =
  jest.fn<
    (
      ...args: never[]
    ) => Promise<{ scenarios: TestScenarioSummary[]; total: number }>
  >();
const findManySummariesMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioSummary[]>>();
const countMock = jest.fn<(...args: never[]) => Promise<number>>();
const findByIdMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioResponse | null>>();
const updateMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioResponse | null>>();
const appendStepMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioResponse | null>>();
const updateStepMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioResponse | null>>();
const deleteStepMock =
  jest.fn<(...args: never[]) => Promise<TestScenarioResponse | null>>();
const reorderStepsMock = jest.fn<(...args: never[]) => Promise<unknown>>();
const deleteMock = jest.fn<(...args: never[]) => Promise<number>>();
const resolveSelectionMock = jest.fn<(...args: never[]) => Promise<string[]>>();

jest.mock("@/models/projectModel", () => ({
  projectModel: { exists: projectExistsMock },
}));
jest.mock("@/models/testScenarioModel", () => ({
  testScenarioModel: {
    automationCoverage: automationCoverageMock,
    create: createMock,
    listSummaries: listSummariesMock,
    suiteBelongsToProject: suiteBelongsToProjectMock,
    listScenarioPriorityCounts: priorityCountsMock,
    resolveSelection: resolveSelectionMock,
    findManySummaries: findManySummariesMock,
    count: countMock,
    findById: findByIdMock,
    update: updateMock,
    appendStep: appendStepMock,
    updateStep: updateStepMock,
    deleteStep: deleteStepMock,
    reorderSteps: reorderStepsMock,
    delete: deleteMock,
  },
}));

import { testScenarioService } from "@/services/testScenarioService";
import {
  TestScenarioNotFoundError,
  TestScenarioValidationError,
} from "@/types/testScenarios";

const projectId = "11111111-1111-1111-1111-111111111111";
const scenarioId = "22222222-2222-2222-2222-222222222222";
const stepId = "33333333-3333-3333-3333-333333333333";
const scenario: TestScenarioResponse = {
  tags: [],
  id: scenarioId,
  projectId,
  createdById: "44444444-4444-4444-4444-444444444444",
  revision: 1,
  createdBy: {
    id: "44444444-4444-4444-4444-444444444444",
    name: "Creator",
    email: "creator@example.com",
  },
  updatedBy: null,
  suites: [],
  title: "Login",
  scenarioKey: "TMS-1",
  details: null,
  preconditions: null,
  testData: null,
  isAutomated: false,
  priority: "medium",
  relatedIssueUrl: null,
  steps: [
    { id: stepId, position: 0, action: "Open login", expectedResult: null },
  ],
  contentMd: "# Login\n",
  contentMdHash: "a".repeat(64),
  contentMdFormatVersion: 1,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

describe("testScenarioService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    projectExistsMock.mockResolvedValue(true);
    suiteBelongsToProjectMock.mockResolvedValue(true);
    createMock.mockResolvedValue(scenario);
    listSummariesMock.mockResolvedValue({ scenarios: [], total: 0 });
    findManySummariesMock.mockResolvedValue([]);
    countMock.mockResolvedValue(0);
    findByIdMock.mockResolvedValue(scenario);
    updateMock.mockResolvedValue(scenario);
    appendStepMock.mockResolvedValue(scenario);
    updateStepMock.mockResolvedValue(scenario);
    deleteStepMock.mockResolvedValue(scenario);
    reorderStepsMock.mockResolvedValue({ kind: "success", scenario });
    deleteMock.mockResolvedValue(1);
  });

  it("rejects selection for a nonexistent project", async () => {
    projectExistsMock.mockResolvedValue(false);
    resolveSelectionMock.mockResolvedValue([]);
    await expect(testScenarioService.resolveScenarioSelection({ projectId })).rejects.toBeInstanceOf(TestScenarioNotFoundError);
  });

  it("rejects coverage for missing projects", async () => {
    automationCoverageMock.mockResolvedValueOnce(null);
    await expect(
      testScenarioService.automationCoverage({ projectId }),
    ).rejects.toBeInstanceOf(TestScenarioNotFoundError);
  });

  it("scopes priority counts to the selected authors", async () => {
    const counts = { low: 1, medium: 0, high: 0, unprioritized: 0 };
    priorityCountsMock.mockResolvedValue(counts);
    await expect(testScenarioService.listScenarioPriorityCounts({ projectId, createdByIds: scenario.createdById })).resolves.toEqual(counts);
    expect(priorityCountsMock).toHaveBeenCalledWith(projectId, { createdByIds: scenario.createdById });
  });

  it("normalizes structured creation and keeps initial step order", async () => {
    await testScenarioService.createScenario({
      projectId,
      folderId: null,
      createdById: scenario.createdById,
      title: "  Login  ",
      details: "  Details  ",
      isAutomated: true,
      priority: "high",
      relatedIssueUrl: " https://example.com/issue/1 ",
      steps: [{ action: "  Open login  ", expectedResult: "  Form appears  " }],
    });
    expect(createMock).toHaveBeenCalledWith({
      projectId,
      folderId: null,
      createdById: scenario.createdById,
      title: "Login",
      details: "Details",
      isAutomated: true,
      priority: "high",
      relatedIssueUrl: "https://example.com/issue/1",
      preconditions: undefined,
      testData: undefined,
      steps: [{ action: "Open login", expectedResult: "Form appears" }],
    });
  });

  it("rejects generated Markdown and invalid creation before persistence", async () => {
    await expect(
      testScenarioService.createScenario({
        projectId,
        createdById: scenario.createdById,
        title: "Login",
        contentMd: "# Client-authored",
      }),
    ).rejects.toBeInstanceOf(TestScenarioValidationError);
    await expect(
      testScenarioService.createScenario({
        projectId,
        createdById: scenario.createdById,
        title: "Login",
        steps: [{ action: "  " }],
      }),
    ).rejects.toBeInstanceOf(TestScenarioValidationError);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("defaults priority to medium and scopes metadata writes and reads", async () => {
    await testScenarioService.createScenario({
      projectId,
      createdById: scenario.createdById,
      title: "Login",
    });
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ priority: "medium", relatedIssueUrl: null, isAutomated: false }),
    );
    const otherProjectId = "99999999-9999-4999-8999-999999999999";
    updateMock.mockResolvedValueOnce(null);
    await expect(
      testScenarioService.updateScenario({
        scenarioId,
        projectId: otherProjectId,
        priority: "medium",
      }),
    ).rejects.toBeInstanceOf(TestScenarioNotFoundError);
    expect(updateMock).toHaveBeenCalledWith(scenarioId, otherProjectId, {
      priority: "medium",
    });
    findByIdMock.mockResolvedValueOnce(null);
    await expect(
      testScenarioService.getScenarioById(scenarioId, otherProjectId),
    ).rejects.toBeInstanceOf(TestScenarioNotFoundError);
    expect(findByIdMock).toHaveBeenCalledWith(scenarioId, otherProjectId);
  });

  it.each([true, false])(
    "passes a flag-only edit (%s) through unchanged",
    async (isAutomated) => {
      await testScenarioService.updateScenario({
        projectId,
        scenarioId,
        isAutomated,
      });
      expect(updateMock).toHaveBeenCalledWith(scenarioId, projectId, {
        isAutomated,
      });
    },
  );

  it("preserves omitted metadata and clears only a supplied field", async () => {
    await expect(
      testScenarioService.updateScenario({
        scenarioId,
        projectId,
        priority: null,
      }),
    ).rejects.toBeInstanceOf(TestScenarioValidationError);
    await testScenarioService.updateScenario({
      scenarioId,
      projectId,
      relatedIssueUrl: " http://example.com/1 ",
    });
    expect(updateMock).toHaveBeenLastCalledWith(scenarioId, projectId, {
      relatedIssueUrl: "http://example.com/1",
    });
  });

  it.each([
    { priority: "urgent" },
    { relatedIssueUrl: "/relative" },
    { relatedIssueUrl: "ftp://example.com" },
    { objective: "removed" },
    { expectedResult: "removed" },
    { notes: "removed" },
  ])(
    "rejects invalid metadata and removed fields before writes: %j",
    async (fields) => {
      await expect(
        testScenarioService.createScenario({
          projectId,
          createdById: scenario.createdById,
          title: "Login",
          ...fields,
        } as unknown as Parameters<
          typeof testScenarioService.createScenario
        >[0]),
      ).rejects.toBeInstanceOf(TestScenarioValidationError);
      await expect(
        testScenarioService.updateScenario({
          scenarioId,
          projectId,
          ...fields,
        } as unknown as Parameters<
          typeof testScenarioService.updateScenario
        >[0]),
      ).rejects.toBeInstanceOf(TestScenarioValidationError);
      expect(createMock).not.toHaveBeenCalled();
      expect(updateMock).not.toHaveBeenCalled();
    },
  );

  it("normalizes list filters and defaults sort before persistence", async () => {
    await testScenarioService.listScenarios({
      projectId,
      page: 2,
      limit: 10,
      search: "  login  ",
      createdById: scenario.createdById,
    });

    expect(listSummariesMock).toHaveBeenCalledWith({
      projectId,
      page: 2,
      limit: 10,
      search: "login",
      createdById: scenario.createdById,
      sort: "recently_created",
    });
  });

  it("uses suite membership order when no sort is requested", async () => {
    await testScenarioService.listScenarios({ projectId, suiteId: scenarioId });
    expect(listSummariesMock).toHaveBeenCalledWith(expect.objectContaining({ suiteId: scenarioId }));
    expect(listSummariesMock.mock.calls[0]?.[0]).not.toHaveProperty("sort");
  });

  it("forwards independent column filters and selected column sorting", async () => {
    await testScenarioService.listScenarios({
      projectId,
      sortField: "createdBy",
      sortDirection: "asc",
      scenarioKey: " KEY ",
      title: " Login ",
      details: "  ",
      folder: " Root / Child ",
      createdBy: " alice@example.test ",
    });
    expect(listSummariesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: "recently_created",
        sortField: "createdBy",
        sortDirection: "asc",
        scenarioKey: "KEY",
        title: "Login",
        folder: "Root / Child",
        createdBy: "alice@example.test",
      }),
    );
    expect(listSummariesMock.mock.calls[0]?.[0]).not.toHaveProperty("details");
  });

  it.each([
    { sortDirection: "asc" },
    { sortField: "title", sort: "recently_created" },
    { sortField: "unknown" },
  ])("rejects ambiguous or unsupported new sorting %#", async (params) => {
    await expect(
      testScenarioService.listScenarios({ projectId, ...params } as never),
    ).rejects.toBeInstanceOf(TestScenarioValidationError);
    expect(listSummariesMock).not.toHaveBeenCalled();
  });

  it.each([
    { search: 42, message: "search" },
    { createdById: "not-a-uuid", message: "Creator ID" },
    { sort: "unsupported", message: "sort" },
  ])(
    "rejects invalid list option %#",
    async ({ search, createdById, sort, message }) => {
      await expect(
        testScenarioService.listScenarios({
          projectId,
          ...(search !== undefined ? { search: search as never } : {}),
          ...(createdById !== undefined ? { createdById } : {}),
          ...(sort !== undefined ? { sort: sort as never } : {}),
        }),
      ).rejects.toThrow(message);
      expect(listSummariesMock).not.toHaveBeenCalled();
    },
  );

  it("treats blank search as omitted", async () => {
    await testScenarioService.listScenarios({ projectId, search: " \t" });
    expect(listSummariesMock).toHaveBeenCalledWith({
      projectId,
      page: 1,
      limit: 30,
      sort: "recently_created",
    });
  });

  it("clears nullable fields and preserves omitted fields on PATCH", async () => {
    await testScenarioService.updateScenario({
      scenarioId,
      projectId,
      relatedIssueUrl: null,
      priority: "low",
    });
    expect(updateMock).toHaveBeenCalledWith(scenarioId, projectId, {
      relatedIssueUrl: null,
      priority: "low",
    });
  });

  it("rejects all caller-supplied labels on create and update", async () => {
    for (const scenarioKey of ["R1", null]) {
      await expect(
        testScenarioService.createScenario({
          projectId,
          createdById: scenario.createdById,
          title: "Login",
          scenarioKey,
        }),
      ).rejects.toBeInstanceOf(TestScenarioValidationError);
      await expect(
        testScenarioService.updateScenario({
          scenarioId,
          projectId,
          scenarioKey,
        }),
      ).rejects.toBeInstanceOf(TestScenarioValidationError);
    }
    expect(createMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("rejects malformed scenario labels before persistence", async () => {
    for (const scenarioKey of [" ", "R1\nR2", "x".repeat(101)]) {
      await expect(
        testScenarioService.createScenario({
          projectId,
          createdById: scenario.createdById,
          title: "Login",
          scenarioKey,
        }),
      ).rejects.toBeInstanceOf(TestScenarioValidationError);
      await expect(
        testScenarioService.updateScenario({
          scenarioId,
          projectId,
          scenarioKey,
        }),
      ).rejects.toBeInstanceOf(TestScenarioValidationError);
    }
    expect(createMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("rejects empty, unknown, and read-only updates", async () => {
    await expect(
      testScenarioService.updateScenario({ scenarioId, projectId }),
    ).rejects.toBeInstanceOf(TestScenarioValidationError);
    await expect(
      testScenarioService.updateScenario({
        scenarioId,
        projectId,
        contentMd: "# no",
      }),
    ).rejects.toBeInstanceOf(TestScenarioValidationError);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("delegates step mutations and complete-order validation", async () => {
    await testScenarioService.appendStep({
      scenarioId,
      projectId,
      action: "  Submit  ",
    });
    await testScenarioService.updateStep({
      scenarioId,
      projectId,
      stepId,
      expectedResult: null,
    });
    await testScenarioService.deleteStep({ scenarioId, projectId, stepId });
    await testScenarioService.reorderSteps({
      scenarioId,
      projectId,
      stepIds: [stepId],
    });
    expect(appendStepMock).toHaveBeenCalledWith({
      scenarioId,
      projectId,
      action: "Submit",
    });
    expect(updateStepMock).toHaveBeenCalledWith({
      scenarioId,
      projectId,
      stepId,
      expectedResult: null,
    });
    expect(deleteStepMock).toHaveBeenCalledWith({
      scenarioId,
      projectId,
      stepId,
    });
    expect(reorderStepsMock).toHaveBeenCalledWith({
      scenarioId,
      projectId,
      stepIds: [stepId],
    });
  });

  it("maps missing project and scenario to not-found errors", async () => {
    projectExistsMock.mockResolvedValue(false);
    await expect(
      testScenarioService.createScenario({
        projectId,
        createdById: scenario.createdById,
        title: "Login",
      }),
    ).rejects.toBeInstanceOf(TestScenarioNotFoundError);
    updateMock.mockResolvedValue(null);
    await expect(
      testScenarioService.updateScenario({
        scenarioId,
        projectId,
        title: "New",
      }),
    ).rejects.toBeInstanceOf(TestScenarioNotFoundError);
  });
});
