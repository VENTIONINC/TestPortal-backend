// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { Prisma } from "@prisma/client";

import {
  editorStepSchema,
  scenarioSuiteIdsSchema,
  scenarioNewSuitesSchema,
  testScenarioPrioritySchema,
  testScenarioRelatedIssueUrlSchema,
} from "@/schemas/testScenarioSchemas";
import type {
  AutomationCoverageQuery,
  TestScenarioAuthorsQuery,
  TestScenarioPriorityCountsQuery,
  TestScenarioSelectionQuery,
} from "@/schemas/testScenarioSchemas";
import { projectModel } from "@/models/projectModel";
import { testScenarioModel } from "@/models/testScenarioModel";
import {
  TestScenarioNotFoundError,
  TestScenarioValidationError,
  type AutomationCoverage,
  type AppendTestScenarioStepParams,
  type CreateTestScenarioParams,
  type DeleteTestScenarioStepParams,
  type ListTestScenariosParams,
  type ReorderTestScenarioStepsParams,
  TEST_SCENARIO_SORT_VALUES,
  TEST_SCENARIO_SORT_FIELDS,
  type TestScenarioSort,
  type TestScenarioListResponse,
  type TestScenarioResponse,
  type UpdateTestScenarioParams,
  type UpdateTestScenarioStepParams,
} from "@/types/testScenarios";

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const PRIORITY_FILTER_PATTERN = /^(low|medium|high)(,(low|medium|high))*$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCENARIO_FIELDS = [
  "title",
  "details",
  "preconditions",
  "testData",
  "priority",
  "isAutomated",
  "relatedIssueUrl",
] as const;
const IDENTIFIER_FIELDS = ["scenarioId", "projectId"] as const;

function normalizeAutomation(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw new TestScenarioValidationError("isAutomated must be boolean");
  return value;
}

function normalizePriority(
  value: unknown,
): NonNullable<CreateTestScenarioParams["priority"]> {
  const parsed = testScenarioPrioritySchema.safeParse(value);
  if (!parsed.success)
    throw new TestScenarioValidationError(
      "priority must be low, medium or high",
    );
  return parsed.data;
}

function normalizeRelatedIssueUrl(value: unknown): string | null {
  if (value === null) return null;
  const parsed = testScenarioRelatedIssueUrlSchema.safeParse(value);
  if (!parsed.success)
    throw new TestScenarioValidationError(
      "relatedIssueUrl must be an absolute HTTP(S) URL or null",
    );
  return parsed.data;
}

function requireIdentifier(
  value: unknown,
  label: string,
): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TestScenarioValidationError(`${label} is required`);
  }
}

function normalizeNonBlank(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TestScenarioValidationError(`${label} must not be blank`);
  }
  return value.trim();
}

function normalizeCreateOptional(value: unknown, label: string): string | null {
  if (value === undefined) {
    return null;
  }
  return normalizeNonBlank(value, label);
}

function normalizeUpdateOptional(value: unknown, label: string): string | null {
  if (value === null) {
    return null;
  }
  return normalizeNonBlank(value, label);
}

function validatePagination(page: number, limit: number): void {
  if (!Number.isInteger(page) || page < 1) {
    throw new TestScenarioValidationError("page must be a positive integer");
  }

  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new TestScenarioValidationError(
      `limit must be a positive integer no greater than ${MAX_LIMIT}`,
    );
  }
}

function requireUuid(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new TestScenarioValidationError(`${label} must be a valid UUID`);
  }
}

function normalizeCreatorIds(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value) {
    throw new TestScenarioValidationError(
      "Creator IDs must be a comma-separated list of UUIDs",
    );
  }
  const ids = value.split(",");
  ids.forEach((id) => requireUuid(id, "Creator ID"));
  if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) {
    throw new TestScenarioValidationError("Creator IDs must be unique");
  }
  return ids.join(",");
}

function normalizeSearch(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new TestScenarioValidationError("search must be a string");
  }

  const normalized = value.trim();
  return normalized || undefined;
}

function normalizeSort(value: unknown): TestScenarioSort {
  if (value === undefined) {
    return "recently_created";
  }
  if (
    typeof value !== "string" ||
    !(TEST_SCENARIO_SORT_VALUES as readonly string[]).includes(value)
  ) {
    throw new TestScenarioValidationError(
      `sort must be one of ${TEST_SCENARIO_SORT_VALUES.join(", ")}`,
    );
  }
  return value as TestScenarioSort;
}

function normalizeColumnFilter(
  value: unknown,
  label: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string")
    throw new TestScenarioValidationError(`${label} must be a string`);
  return value.trim() || undefined;
}

function validateKeys(
  params: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const unknownKey = Object.keys(params).find((key) => !allowed.includes(key));
  if (unknownKey) {
    throw new TestScenarioValidationError(`Unknown field '${unknownKey}'`);
  }
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function validateCreateSteps(
  steps: CreateTestScenarioParams["steps"],
): NonNullable<CreateTestScenarioParams["steps"]> {
  if (steps === undefined) {
    return [];
  }
  if (!Array.isArray(steps)) {
    throw new TestScenarioValidationError("steps must be an array");
  }

  return steps.map((step, index) => {
    if (step === null || typeof step !== "object") {
      throw new TestScenarioValidationError(
        `steps[${index}] must be an object`,
      );
    }
    validateKeys(step as unknown as Record<string, unknown>, [
      "action",
      "expectedResult",
    ]);
    const expectedResult = hasOwn(step, "expectedResult")
      ? normalizeNonBlank(step.expectedResult, `steps[${index}].expectedResult`)
      : undefined;
    return {
      action: normalizeNonBlank(step.action, `steps[${index}].action`),
      ...(expectedResult !== undefined ? { expectedResult } : {}),
    };
  });
}

function normalizeSuites(params: {
  suiteIds?: string[] | undefined;
  newSuites?: Array<{ name: string }> | undefined;
}): { suiteIds?: string[]; newSuites?: Array<{ name: string }> } {
  const ids = scenarioSuiteIdsSchema.optional().safeParse(params.suiteIds);
  const names = scenarioNewSuitesSchema.optional().safeParse(params.newSuites);
  if (!ids.success || !names.success)
    throw new TestScenarioValidationError(
      "Invalid suite selection or duplicate suite names",
    );
  return {
    ...(ids.data !== undefined ? { suiteIds: ids.data } : {}),
    ...(names.data !== undefined ? { newSuites: names.data } : {}),
  };
}

async function scenarioWrite<T>(write: () => Promise<T>): Promise<T> {
  return await write();
}

function scenarioNotFound(scenarioId: string): TestScenarioNotFoundError {
  return new TestScenarioNotFoundError(
    `Test scenario with id '${scenarioId}' not found`,
  );
}

export interface ScenarioSelection {
  scenarioIds?: string[] | undefined;
  filters?: Omit<TestScenarioSelectionQuery, "projectId"> | undefined;
}

export async function resolveScenarioIds(
  projectId: string,
  { scenarioIds, filters }: ScenarioSelection,
  tx?: Prisma.TransactionClient,
): Promise<string[]> {
  if ((scenarioIds === undefined) === (filters === undefined)) {
    throw new TestScenarioValidationError("Specify scenarioIds or filters");
  }
  const ids =
    scenarioIds ??
    (
      await testScenarioService.resolveScenarioSelection(
        {
          ...filters,
          projectId,
        },
        tx,
      )
    ).scenarioIds;
  if (!ids.length)
    throw new TestScenarioValidationError("No scenarios match the selection");
  return ids;
}

export const testScenarioService = {
  async cloneScenario(
    projectId: string,
    scenarioId: string,
    createdById: string,
  ): Promise<TestScenarioResponse> {
    const clone = await testScenarioModel.clone(
      projectId,
      scenarioId,
      createdById,
    );
    if (!clone) throw scenarioNotFound(scenarioId);
    return clone;
  },

  async createScenario(
    params: CreateTestScenarioParams,
  ): Promise<TestScenarioResponse> {
    validateKeys(params as unknown as Record<string, unknown>, [
      "projectId",
      "title",
      "folderId",
      "createdById",
      "priority",
      "folderId",
      ...SCENARIO_FIELDS.filter((field) => field !== "title"),
      "tagIds",
      "tags",
      "steps",
      "suiteIds",
      "newSuites",
    ]);
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");
    requireIdentifier(params.createdById, "Creator ID");

    const data: CreateTestScenarioParams = {
      projectId: params.projectId,
      createdById: params.createdById,
      folderId: params.folderId ?? null,
      title: normalizeNonBlank(params.title, "Title"),
      details: normalizeCreateOptional(params.details, "Details") ?? undefined,
      preconditions:
        normalizeCreateOptional(params.preconditions, "Preconditions") ??
        undefined,
      testData:
        normalizeCreateOptional(params.testData, "Test data") ?? undefined,
      isAutomated: normalizeAutomation(
        params.isAutomated === undefined ? false : params.isAutomated,
      ),
      priority: normalizePriority(
        params.priority === undefined ? "medium" : params.priority,
      ),
      relatedIssueUrl: normalizeRelatedIssueUrl(params.relatedIssueUrl ?? null),
      ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
      ...(params.tags !== undefined ? { tags: params.tags } : {}),
      steps: validateCreateSteps(params.steps),
      ...normalizeSuites(params),
    };

    if (!(await projectModel.exists(data.projectId))) {
      throw new TestScenarioNotFoundError(
        `Project with id '${data.projectId}' not found`,
      );
    }

    const scenario = await scenarioWrite(() => testScenarioModel.create(data));
    if (!scenario) {
      throw new TestScenarioNotFoundError(
        `Project with id '${data.projectId}' not found`,
      );
    }
    return scenario;
  },

  async listScenarios(
    params: ListTestScenariosParams,
  ): Promise<TestScenarioListResponse> {
    validateKeys(params as unknown as Record<string, unknown>, [
      "projectId",
      "page",
      "limit",
      "search",
      "createdById",
      "createdByIds",
      "priority",
      "sort",
      "tagIds",
      "timeZone",
      "sortField",
      "sortDirection",
      "scenarioKey",
      "title",
      "details",
      "folder",
      "createdBy",
      "folderId",
      "includeDescendants",
      "suiteId",
    ]);
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");
    const page = params.page ?? DEFAULT_PAGE;
    const limit = params.limit ?? DEFAULT_LIMIT;
    validatePagination(page, limit);
    const search = normalizeSearch(params.search);
    if (params.createdById !== undefined) {
      requireUuid(params.createdById, "Creator ID");
    }
    const createdByIds = normalizeCreatorIds(params.createdByIds);
    if (params.createdById !== undefined && createdByIds !== undefined) {
      throw new TestScenarioValidationError(
        "Use createdById or createdByIds, not both",
      );
    }
    if (
      params.priority !== undefined &&
      !PRIORITY_FILTER_PATTERN.test(params.priority)
    )
      throw new TestScenarioValidationError("priority is invalid");
    if (
      params.sortField !== undefined &&
      !(TEST_SCENARIO_SORT_FIELDS as readonly string[]).includes(
        params.sortField,
      )
    )
      throw new TestScenarioValidationError("sortField is invalid");
    if (
      params.sortDirection !== undefined &&
      params.sortDirection !== "asc" &&
      params.sortDirection !== "desc"
    )
      throw new TestScenarioValidationError(
        "sortDirection must be asc or desc",
      );
    if (params.sortDirection !== undefined && params.sortField === undefined)
      throw new TestScenarioValidationError("sortDirection requires sortField");
    if (params.sortField !== undefined && params.sort !== undefined)
      throw new TestScenarioValidationError(
        "sort cannot be combined with sortField",
      );
    let timeZone = params.timeZone;
    if (timeZone !== undefined) {
      try {
        timeZone = new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions()
          .timeZone;
      } catch {
        throw new TestScenarioValidationError("Unknown time zone");
      }
    }
    const sort = normalizeSort(params.sort);
    const filters = {
      scenarioKey: normalizeColumnFilter(params.scenarioKey, "scenarioKey"),
      title: normalizeColumnFilter(params.title, "title"),
      details: normalizeColumnFilter(params.details, "details"),
      folder: normalizeColumnFilter(params.folder, "folder"),
      createdBy: normalizeColumnFilter(params.createdBy, "createdBy"),
    };
    if (
      params.folderId &&
      params.folderId !== "unfiled" &&
      !(await testScenarioModel.folderBelongsToProject(
        params.folderId,
        params.projectId,
      ))
    ) {
      throw new TestScenarioNotFoundError("Folder not found");
    }
    if (
      params.suiteId &&
      !(await testScenarioModel.suiteBelongsToProject(
        params.suiteId,
        params.projectId,
      ))
    ) {
      throw new TestScenarioNotFoundError("Suite not found");
    }

    const { scenarios, total, tagCounts } =
      await testScenarioModel.listSummaries({
        projectId: params.projectId,
        page,
        limit,
        ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
        ...(search !== undefined ? { search } : {}),
        ...(params.createdById !== undefined
          ? { createdById: params.createdById }
          : {}),
        ...(createdByIds !== undefined ? { createdByIds } : {}),
        ...(params.priority !== undefined ? { priority: params.priority } : {}),
        ...(!params.suiteId || params.sort !== undefined ? { sort } : {}),
        ...(timeZone !== undefined ? { timeZone } : {}),
        ...(params.sortField !== undefined
          ? { sortField: params.sortField }
          : {}),
        ...(params.sortDirection !== undefined
          ? { sortDirection: params.sortDirection }
          : {}),
        ...(filters.scenarioKey ? { scenarioKey: filters.scenarioKey } : {}),
        ...(filters.title ? { title: filters.title } : {}),
        ...(filters.details ? { details: filters.details } : {}),
        ...(filters.folder ? { folder: filters.folder } : {}),
        ...(filters.createdBy ? { createdBy: filters.createdBy } : {}),
        ...(params.folderId !== undefined ? { folderId: params.folderId } : {}),
        ...(params.includeDescendants !== undefined
          ? { includeDescendants: params.includeDescendants }
          : {}),
        ...(params.suiteId !== undefined ? { suiteId: params.suiteId } : {}),
      });

    return {
      scenarios,
      tagCounts,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  },

  async listScenarioAuthors(
    params: TestScenarioAuthorsQuery,
  ): Promise<
    Array<{ id: string; name: string; email: string; scenarioCount: number }>
  > {
    validateKeys(params as unknown as Record<string, unknown>, [
      "projectId",
      "period",
      "tagIds",
      "search",
      "priority",
      "scenarioKey",
      "title",
      "details",
      "folder",
      "createdBy",
      "folderId",
      "includeDescendants",
      "suiteId",
    ]);
    requireIdentifier(params.projectId, "Project ID");
    if (
      params.priority !== undefined &&
      !PRIORITY_FILTER_PATTERN.test(params.priority)
    )
      throw new TestScenarioValidationError("priority is invalid");
    const search = normalizeSearch(params.search);
    const filters = {
      scenarioKey: normalizeColumnFilter(params.scenarioKey, "scenarioKey"),
      title: normalizeColumnFilter(params.title, "title"),
      details: normalizeColumnFilter(params.details, "details"),
      folder: normalizeColumnFilter(params.folder, "folder"),
      createdBy: normalizeColumnFilter(params.createdBy, "createdBy"),
    };
    if (
      params.folderId &&
      params.folderId !== "unfiled" &&
      !(await testScenarioModel.folderBelongsToProject(
        params.folderId,
        params.projectId,
      ))
    ) {
      throw new TestScenarioNotFoundError("Folder not found");
    }
    if (
      params.suiteId &&
      !(await testScenarioModel.suiteBelongsToProject(
        params.suiteId,
        params.projectId,
      ))
    ) {
      throw new TestScenarioNotFoundError("Suite not found");
    }
    if (!(await projectModel.exists(params.projectId)))
      throw new TestScenarioNotFoundError(
        `Project with id '${params.projectId}' not found`,
      );
    return await testScenarioModel.listScenarioAuthors(params.projectId, {
      ...(params.period !== undefined ? { period: params.period } : {}),
      ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
      ...(search !== undefined ? { search } : {}),
      ...(params.priority !== undefined ? { priority: params.priority } : {}),
      ...(filters.scenarioKey ? { scenarioKey: filters.scenarioKey } : {}),
      ...(filters.title ? { title: filters.title } : {}),
      ...(filters.details ? { details: filters.details } : {}),
      ...(filters.folder ? { folder: filters.folder } : {}),
      ...(filters.createdBy ? { createdBy: filters.createdBy } : {}),
      ...(params.folderId !== undefined ? { folderId: params.folderId } : {}),
      ...(params.includeDescendants !== undefined
        ? { includeDescendants: params.includeDescendants }
        : {}),
      ...(params.suiteId !== undefined ? { suiteId: params.suiteId } : {}),
    });
  },

  async automationCoverage(
    params: AutomationCoverageQuery,
  ): Promise<AutomationCoverage> {
    const coverage = await testScenarioModel.automationCoverage(params);
    if (coverage === null)
      throw new TestScenarioNotFoundError("Project not found");
    return coverage;
  },

  async listScenarioPriorityCounts(
    params: TestScenarioPriorityCountsQuery,
  ): Promise<{
    low: number;
    medium: number;
    high: number;
    unprioritized: number;
  }> {
    validateKeys(params as unknown as Record<string, unknown>, [
      "projectId",
      "tagIds",
      "search",
      "scenarioKey",
      "title",
      "details",
      "folder",
      "createdBy",
      "createdById",
      "createdByIds",
      "folderId",
      "includeDescendants",
      "suiteId",
    ]);
    requireIdentifier(params.projectId, "Project ID");
    if (params.createdById !== undefined)
      requireUuid(params.createdById, "Creator ID");
    const createdByIds = normalizeCreatorIds(params.createdByIds);
    if (params.createdById !== undefined && createdByIds !== undefined)
      throw new TestScenarioValidationError(
        "Use createdById or createdByIds, not both",
      );
    const search = normalizeSearch(params.search);
    const filters = {
      scenarioKey: normalizeColumnFilter(params.scenarioKey, "scenarioKey"),
      title: normalizeColumnFilter(params.title, "title"),
      details: normalizeColumnFilter(params.details, "details"),
      folder: normalizeColumnFilter(params.folder, "folder"),
      createdBy: normalizeColumnFilter(params.createdBy, "createdBy"),
    };
    if (
      params.folderId &&
      params.folderId !== "unfiled" &&
      !(await testScenarioModel.folderBelongsToProject(
        params.folderId,
        params.projectId,
      ))
    )
      throw new TestScenarioNotFoundError("Folder not found");
    if (
      params.suiteId &&
      !(await testScenarioModel.suiteBelongsToProject(
        params.suiteId,
        params.projectId,
      ))
    )
      throw new TestScenarioNotFoundError("Suite not found");
    if (!(await projectModel.exists(params.projectId)))
      throw new TestScenarioNotFoundError(
        `Project with id '${params.projectId}' not found`,
      );
    return await testScenarioModel.listScenarioPriorityCounts(
      params.projectId,
      {
        ...(params.createdById !== undefined
          ? { createdById: params.createdById }
          : {}),
        ...(createdByIds !== undefined ? { createdByIds } : {}),
        ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
        ...(search !== undefined ? { search } : {}),
        ...(filters.scenarioKey ? { scenarioKey: filters.scenarioKey } : {}),
        ...(filters.title ? { title: filters.title } : {}),
        ...(filters.details ? { details: filters.details } : {}),
        ...(filters.folder ? { folder: filters.folder } : {}),
        ...(filters.createdBy ? { createdBy: filters.createdBy } : {}),
        ...(params.folderId !== undefined ? { folderId: params.folderId } : {}),
        ...(params.includeDescendants !== undefined
          ? { includeDescendants: params.includeDescendants }
          : {}),
        ...(params.suiteId !== undefined ? { suiteId: params.suiteId } : {}),
      },
    );
  },

  async resolveScenarioSelection(
    params: TestScenarioSelectionQuery,
    tx?: Prisma.TransactionClient,
  ): Promise<{ scenarioIds: string[]; total: number }> {
    requireIdentifier(params.projectId, "Project ID");
    if (params.createdById !== undefined)
      requireUuid(params.createdById, "Creator ID");
    const createdByIds = normalizeCreatorIds(params.createdByIds);
    if (params.createdById !== undefined && createdByIds !== undefined) {
      throw new TestScenarioValidationError(
        "Use createdById or createdByIds, not both",
      );
    }
    if (
      params.priority !== undefined &&
      !PRIORITY_FILTER_PATTERN.test(params.priority)
    )
      throw new TestScenarioValidationError("priority is invalid");
    const search = normalizeSearch(params.search);
    const filters = {
      scenarioKey: normalizeColumnFilter(params.scenarioKey, "scenarioKey"),
      title: normalizeColumnFilter(params.title, "title"),
      details: normalizeColumnFilter(params.details, "details"),
      folder: normalizeColumnFilter(params.folder, "folder"),
      createdBy: normalizeColumnFilter(params.createdBy, "createdBy"),
    };
    if (
      params.folderId &&
      params.folderId !== "unfiled" &&
      !(await testScenarioModel.folderBelongsToProject(
        params.folderId,
        params.projectId,
        tx,
      ))
    )
      throw new TestScenarioNotFoundError("Folder not found");
    if (
      params.suiteId &&
      !(await testScenarioModel.suiteBelongsToProject(
        params.suiteId,
        params.projectId,
        tx,
      ))
    )
      throw new TestScenarioNotFoundError("Suite not found");
    if (!(await projectModel.exists(params.projectId, tx)))
      throw new TestScenarioNotFoundError(
        `Project with id '${params.projectId}' not found`,
      );
    const scenarioIds = await testScenarioModel.resolveSelection(
      {
        projectId: params.projectId,
        ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
        ...(search !== undefined ? { search } : {}),
        ...(params.createdById !== undefined
          ? { createdById: params.createdById }
          : {}),
        ...(createdByIds !== undefined ? { createdByIds } : {}),
        ...(params.priority !== undefined ? { priority: params.priority } : {}),
        ...(filters.scenarioKey ? { scenarioKey: filters.scenarioKey } : {}),
        ...(filters.title ? { title: filters.title } : {}),
        ...(filters.details ? { details: filters.details } : {}),
        ...(filters.folder ? { folder: filters.folder } : {}),
        ...(filters.createdBy ? { createdBy: filters.createdBy } : {}),
        ...(params.folderId !== undefined ? { folderId: params.folderId } : {}),
        ...(params.includeDescendants !== undefined
          ? { includeDescendants: params.includeDescendants }
          : {}),
        ...(params.suiteId !== undefined ? { suiteId: params.suiteId } : {}),
      },
      tx,
    );
    return { scenarioIds, total: scenarioIds.length };
  },

  async getScenarioById(
    scenarioId: string,
    projectId: string,
  ): Promise<TestScenarioResponse> {
    requireIdentifier(scenarioId, "Scenario ID");
    requireIdentifier(projectId, "Project ID");

    const scenario = await testScenarioModel.findById(scenarioId, projectId);
    if (!scenario) {
      throw scenarioNotFound(scenarioId);
    }

    return scenario;
  },

  async updateScenario(
    params: UpdateTestScenarioParams,
  ): Promise<TestScenarioResponse> {
    validateKeys(params as unknown as Record<string, unknown>, [
      ...IDENTIFIER_FIELDS,
      ...SCENARIO_FIELDS,
      "folderId",
      "steps",
      "suiteIds",
      "newSuites",
      "expectedRevision",
      "actorId",
      "tagChange",
    ]);
    requireIdentifier(params.scenarioId, "Scenario ID");
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");

    const supplied = [
      ...SCENARIO_FIELDS.filter((field) => hasOwn(params, field)),
      ...(hasOwn(params, "folderId") ? ["folderId" as const] : []),
    ];
    const editorCount = [
      params.steps,
      params.suiteIds,
      params.newSuites,
    ].filter((value) => value !== undefined).length;
    if (
      (editorCount > 0 &&
        (editorCount !== 3 ||
          !Number.isInteger(params.expectedRevision) ||
          (params.expectedRevision ?? 0) < 1)) ||
      (editorCount === 0 && params.expectedRevision !== undefined)
    )
      throw new TestScenarioValidationError(
        "Editor saves require all collections and a positive expectedRevision",
      );
    if (supplied.length === 0 && editorCount === 0 && !params.tagChange) {
      throw new TestScenarioValidationError(
        "At least one editable field is required",
      );
    }

    const data: Omit<UpdateTestScenarioParams, "scenarioId" | "projectId"> = {
      ...(params.actorId !== undefined ? { actorId: params.actorId } : {}),
      ...(params.tagChange ? { tagChange: params.tagChange } : {}),
      ...(params.expectedRevision !== undefined
        ? { expectedRevision: params.expectedRevision }
        : {}),
      ...normalizeSuites(params),
    };
    if (params.steps !== undefined) {
      const parsed = editorStepSchema.array().safeParse(params.steps);
      if (!parsed.success)
        throw new TestScenarioValidationError("Invalid editor steps");
      const ids = parsed.data.flatMap((step) => (step.id ? [step.id] : []));
      if (new Set(ids).size !== ids.length)
        throw new TestScenarioValidationError("Duplicate step IDs");
      data.steps = parsed.data;
    }
    for (const field of supplied) {
      if (field === "folderId") {
        data.folderId = params.folderId;
      } else if (field === "title") {
        data.title = normalizeNonBlank(params.title, "Title");
      } else if (field === "isAutomated") {
        data.isAutomated = normalizeAutomation(params.isAutomated);
      } else if (field === "priority") {
        data.priority = normalizePriority(params.priority);
      } else if (field === "relatedIssueUrl") {
        data.relatedIssueUrl = normalizeRelatedIssueUrl(params.relatedIssueUrl);
      } else {
        data[field] = normalizeUpdateOptional(params[field], field);
      }
    }

    const scenario = await scenarioWrite(() =>
      testScenarioModel.update(params.scenarioId, params.projectId, data),
    );
    if (!scenario) {
      throw scenarioNotFound(params.scenarioId);
    }
    return scenario;
  },

  async appendStep(
    params: AppendTestScenarioStepParams,
  ): Promise<TestScenarioResponse> {
    validateKeys(params as unknown as Record<string, unknown>, [
      "scenarioId",
      "projectId",
      "action",
      "expectedResult",
      "actorId",
    ]);
    requireIdentifier(params.scenarioId, "Scenario ID");
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");
    const action = normalizeNonBlank(params.action, "Action");
    const expectedResult =
      params.expectedResult === undefined
        ? undefined
        : normalizeNonBlank(params.expectedResult, "Expected result");

    const scenario = await testScenarioModel.appendStep({
      ...(params.actorId !== undefined ? { actorId: params.actorId } : {}),
      scenarioId: params.scenarioId,
      projectId: params.projectId,
      action,
      ...(expectedResult !== undefined ? { expectedResult } : {}),
    });
    if (!scenario) {
      throw scenarioNotFound(params.scenarioId);
    }
    return scenario;
  },

  async updateStep(
    params: UpdateTestScenarioStepParams,
  ): Promise<TestScenarioResponse> {
    validateKeys(params as unknown as Record<string, unknown>, [
      "scenarioId",
      "projectId",
      "stepId",
      "action",
      "expectedResult",
      "actorId",
    ]);
    requireIdentifier(params.scenarioId, "Scenario ID");
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");
    requireIdentifier(params.stepId, "Step ID");
    if (!hasOwn(params, "action") && !hasOwn(params, "expectedResult")) {
      throw new TestScenarioValidationError(
        "At least one step field is required",
      );
    }

    const action = hasOwn(params, "action")
      ? normalizeNonBlank(params.action, "Action")
      : undefined;
    const expectedResult = hasOwn(params, "expectedResult")
      ? normalizeUpdateOptional(params.expectedResult, "Expected result")
      : undefined;
    const scenario = await testScenarioModel.updateStep({
      ...(params.actorId !== undefined ? { actorId: params.actorId } : {}),
      scenarioId: params.scenarioId,
      projectId: params.projectId,
      stepId: params.stepId,
      ...(action !== undefined ? { action } : {}),
      ...(hasOwn(params, "expectedResult") ? { expectedResult } : {}),
    });
    if (!scenario) {
      throw scenarioNotFound(params.scenarioId);
    }
    return scenario;
  },

  async deleteStep(
    params: DeleteTestScenarioStepParams,
  ): Promise<TestScenarioResponse> {
    requireIdentifier(params.scenarioId, "Scenario ID");
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");
    requireIdentifier(params.stepId, "Step ID");
    const scenario = await testScenarioModel.deleteStep({
      ...(params.actorId !== undefined ? { actorId: params.actorId } : {}),
      scenarioId: params.scenarioId,
      projectId: params.projectId,
      stepId: params.stepId,
    });
    if (!scenario) {
      throw scenarioNotFound(params.scenarioId);
    }
    return scenario;
  },

  async reorderSteps(
    params: ReorderTestScenarioStepsParams,
  ): Promise<TestScenarioResponse> {
    requireIdentifier(params.scenarioId, "Scenario ID");
    requireIdentifier(params.projectId, "Project ID");
    if ("actorId" in params && params.actorId !== undefined)
      requireUuid(params.actorId, "Updater ID");
    if (!Array.isArray(params.stepIds) || params.stepIds.some((id) => !id)) {
      throw new TestScenarioValidationError("stepIds must be an array of IDs");
    }

    const result = await testScenarioModel.reorderSteps(params);
    if (result.kind === "not-found") {
      throw scenarioNotFound(params.scenarioId);
    }
    if (result.kind === "invalid-order") {
      throw new TestScenarioValidationError(
        "stepIds must contain every current step exactly once",
      );
    }
    return result.scenario;
  },

  async deleteScenario(scenarioId: string, projectId: string): Promise<void> {
    requireIdentifier(scenarioId, "Scenario ID");
    requireIdentifier(projectId, "Project ID");
    const deletedCount = await testScenarioModel.delete(scenarioId, projectId);
    if (deletedCount === 0) {
      throw scenarioNotFound(scenarioId);
    }
  },
};
