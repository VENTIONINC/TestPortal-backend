// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod/v3";
import { scenarioTagSelectorSchema } from "@/mcp/schemas/scenarioTagSchemas";
import {
  scenarioCreatorIdsFilterSchema,
  scenarioTagIdsFilterSchema,
  SCENARIO_PRIORITY_FILTER_PATTERN,
  validateScenarioAuthorFilter,
} from "@/schemas/testScenarioSchemas";
import type { MCPToolSchema } from "@/types";
import {
  TEST_SCENARIO_SORT_FIELDS,
  TEST_SCENARIO_SORT_VALUES,
} from "@/types/testScenarios";

const testScenarioPrioritySchema = z.enum(["low", "medium", "high"]);
const testScenarioRelatedIssueUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => /^https?:\/\//i.test(value),
    "Must be an absolute HTTP(S) URL",
  );
export const createTestScenarioSchema = z
  .object({
    projectId: z.string().uuid(),
    folderId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(1),
    tags: z.array(scenarioTagSelectorSchema).optional(),
    details: z.string().trim().min(1).optional(),
    preconditions: z.string().trim().min(1).optional(),
    testData: z.string().trim().min(1).optional(),
    priority: testScenarioPrioritySchema.default("medium"),
    relatedIssueUrl: testScenarioRelatedIssueUrlSchema.nullable().optional(),
    steps: z
      .array(
        z
          .object({
            action: z.string().trim().min(1),
            expectedResult: z.string().trim().min(1).optional(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict() satisfies MCPToolSchema;

const uuid = () => z.string().uuid();
const page = () => z.number().int().min(1);
const limit = () => z.number().int().min(1).max(100);

const catalogScenarioFilters = {
  folderId: z
    .union([uuid(), z.literal("unfiled")])
    .optional()
    .describe(
      "Folder UUID or unfiled; folder UUIDs include descendants by default",
    ),
  includeDescendants: z
    .boolean()
    .optional()
    .describe("Set false to select direct folder assignments only"),
  suiteId: uuid()
    .optional()
    .describe("Filter to members of this project suite"),
  search: z
    .string()
    .optional()
    .describe(
      "Optional case-insensitive literal substring matched against title or scenarioKey; surrounding whitespace is trimmed by the service",
    ),
  createdById: uuid()
    .optional()
    .describe(
      "Optional creator User UUID filter; may identify any user, not only the authenticated user",
    ),
  createdByIds: z
    .string()
    .min(1)
    .refine(
      (value) => scenarioCreatorIdsFilterSchema.safeParse(value).success,
      "Use a comma-separated list of distinct creator UUIDs",
    )
    .optional()
    .describe(
      "Comma-separated creator UUIDs; matches any listed author. Use instead of createdById.",
    ),
  priority: z
    .string()
    .regex(SCENARIO_PRIORITY_FILTER_PATTERN)
    .optional()
    .describe(
      "One or more priorities (low, medium, high), separated by commas; matches any listed priority.",
    ),
  scenarioKey: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  title: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  details: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  folder: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  createdBy: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  tagIds: z
    .string()
    .refine(
      (value) => scenarioTagIdsFilterSchema.safeParse(value).success,
      "Use a comma-separated list of distinct tag UUIDs",
    )
    .optional(),
};

export const catalogScenarioFiltersSchema = z
  .object(catalogScenarioFilters)
  .strict()
  .superRefine(validateScenarioAuthorFilter);
export const scenarioSelectionShape = {
  scenarioIds: z
    .array(uuid().toLowerCase())
    .min(1)
    .refine(
      (ids) => ids.length === new Set(ids).size,
      "Scenario IDs must be unique",
    )
    .optional(),
  filters: catalogScenarioFiltersSchema.optional(),
};

export function oneScenarioSelection({
  scenarioIds,
  filters,
}: {
  scenarioIds?: string[] | undefined;
  filters?: unknown;
}): boolean {
  return (scenarioIds === undefined) !== (filters === undefined);
}

const scenarioListFields = {
  projectId: uuid().describe("The UUID of the project"),
  page: page().default(1),
  limit: limit().default(30),
  sort: z
    .enum(TEST_SCENARIO_SORT_VALUES)
    .optional()
    .describe(
      "Ordering: recently_created (default, createdAt DESC then id DESC), recently_updated (updatedAt DESC then id DESC), or title_asc (title ASC then id ASC under database collation)",
    ),
  timeZone: z.string().optional(),
  sortField: z.enum(TEST_SCENARIO_SORT_FIELDS).optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  ...catalogScenarioFilters,
};

const validateScenarioList = (
  value: z.infer<z.ZodObject<typeof scenarioListFields>>,
  context: z.RefinementCtx,
) => {
  validateScenarioAuthorFilter(value, context);
  if (value.sortDirection && !value.sortField)
    context.addIssue({
      code: "custom",
      path: ["sortDirection"],
      message: "sortDirection requires sortField",
    });
  if (value.sortField && value.sort !== undefined)
    context.addIssue({
      code: "custom",
      path: ["sort"],
      message: "sort cannot be combined with sortField",
    });
};
export const listTestScenariosSchema = z
  .object(scenarioListFields)
  .strict()
  .superRefine(validateScenarioList) satisfies MCPToolSchema;
export const listTestSuiteScenariosSchema = z
  .object({ ...scenarioListFields, suiteId: uuid() })
  .strict()
  .superRefine(validateScenarioList) satisfies MCPToolSchema;

export const getTestScenarioSchema = z
  .object({
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    projectId: uuid().describe("The UUID of the project"),
    resultPage: page().default(1),
    resultLimit: limit().default(30),
    issuePage: page().default(1),
    issueLimit: limit().default(30),
  })
  .strict() satisfies MCPToolSchema;

export const updateTestScenarioSchema = z
  .object({
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    projectId: uuid().describe("The UUID of the project"),
    expectedRevision: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Reject a stale edit if the scenario revision has changed."),
    title: z.string().trim().min(1).optional(),
    tags: z.array(scenarioTagSelectorSchema).optional(),
    details: z.string().trim().min(1).nullable().optional(),
    preconditions: z.string().trim().min(1).nullable().optional(),
    testData: z.string().trim().min(1).nullable().optional(),
    priority: testScenarioPrioritySchema.optional(),
    relatedIssueUrl: testScenarioRelatedIssueUrlSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      Object.keys(value).some(
        (key) =>
          key !== "scenarioId" &&
          key !== "projectId" &&
          key !== "expectedRevision",
      ),
    {
      message: "At least one editable field is required",
    },
  ) satisfies MCPToolSchema;

export const deleteTestScenarioSchema = z
  .object({
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    projectId: uuid().describe("The UUID of the project"),
  })
  .strict() satisfies MCPToolSchema;

export const appendTestScenarioStepSchema = z
  .object({
    projectId: uuid().describe("The UUID of the project"),
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    action: z.string().trim().min(1),
    expectedResult: z.string().trim().min(1).optional(),
  })
  .strict() satisfies MCPToolSchema;

export const updateTestScenarioStepSchema = z
  .object({
    projectId: uuid().describe("The UUID of the project"),
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    stepId: uuid().describe("The UUID of the scenario step"),
    action: z.string().trim().min(1).optional(),
    expectedResult: z.string().trim().min(1).nullable().optional(),
  })
  .strict()
  .refine(
    (value) => value.action !== undefined || value.expectedResult !== undefined,
    { message: "At least one step field is required" },
  ) satisfies MCPToolSchema;

export const deleteTestScenarioStepSchema = z
  .object({
    projectId: uuid().describe("The UUID of the project"),
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    stepId: uuid().describe("The UUID of the scenario step"),
  })
  .strict() satisfies MCPToolSchema;

export const reorderTestScenarioStepsSchema = z
  .object({
    projectId: uuid().describe("The UUID of the project"),
    scenarioId: uuid().describe("The UUID of the Test Scenario"),
    stepIds: z
      .array(uuid())
      .describe("Every current step UUID exactly once, in the desired order"),
  })
  .strict() satisfies MCPToolSchema;
