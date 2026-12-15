// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod/v3";

export const scenarioTagIdSchema = z.string().uuid().toLowerCase();
export const scenarioTagNameSchema = z.string().trim().min(1).max(120);
export const scenarioTagSelectorSchema = z.union([
  z.object({ tagId: scenarioTagIdSchema }).strict(),
  z.object({ name: scenarioTagNameSchema }).strict(),
]);
const project = { projectId: scenarioTagIdSchema };
const fields = {
  name: scenarioTagNameSchema,
  description: z.string().trim().optional(),
};
const selection = { ...project, tagIds: z.array(scenarioTagIdSchema).min(1) };
export const listProjectTagsSchema = z
  .object({ ...project, search: z.string().trim().optional() })
  .strict();
export const createProjectTagSchema = z
  .object({ ...project, ...fields })
  .strict();
export const updateProjectTagSchema = z
  .object({ ...project, ...fields, tagId: scenarioTagIdSchema })
  .strict();
export const previewProjectTagDeletionSchema = z.object(selection).strict();
export const deleteProjectTagsSchema = z
  .object({
    ...selection,
    revision: z.string().min(1),
    operationId: scenarioTagIdSchema,
  })
  .strict();
export const undoProjectTagDeletionSchema = z
  .object({ ...project, operationId: scenarioTagIdSchema })
  .strict();
export const changeScenarioTagsSchema = z
  .object({
    ...project,
    scenarioId: scenarioTagIdSchema,
    operation: z.enum(["set", "add", "remove"]),
    tags: z.array(scenarioTagSelectorSchema),
  })
  .strict();
