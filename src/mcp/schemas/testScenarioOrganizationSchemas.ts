// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod/v3";
import {
  oneScenarioSelection,
  scenarioSelectionShape,
} from "@/mcp/schemas/testScenarioSchemas";

const uuid = z.string().uuid().toLowerCase();
const name = z.string().trim().min(1).max(200);
const folderDescription = z.string().nullable().optional();
const position = z.number().int().nonnegative();
const project = { projectId: uuid };
const folder = { ...project, folderId: uuid };
const suite = { ...project, suiteId: uuid };
const metadata = {
  description: z.string().nullable().optional(),
  purpose: z.string().nullable().optional(),
  release: z.string().nullable().optional(),
};
const ids = z
  .array(uuid)
  .min(1)
  .max(100)
  .refine(
    (values) => new Set(values).size === values.length,
    "scenarioIds must be unique",
  );

export const listOrganizationSchema = z.object(project).strict();
export const createFolderSchema = z
  .object({
    ...project,
    name,
    description: folderDescription,
    parentId: uuid.nullable().optional(),
    position: position.optional(),
  })
  .strict();
export const updateFolderSchema = z
  .object({
    ...folder,
    name: name.optional(),
    description: folderDescription,
    parentId: uuid.nullable().optional(),
    position: position.optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.name !== undefined ||
      v.description !== undefined ||
      v.parentId !== undefined ||
      v.position !== undefined,
    "At least one editable field is required",
  );
export const deleteFolderSchema = z.object(folder).strict();
export const moveScenariosSchema = z
  .object({
    ...project,
    ...scenarioSelectionShape,
    scenarioIds: ids.optional(),
    folderId: uuid.nullable(),
  })
  .strict()
  .refine(oneScenarioSelection, "Specify scenarioIds or filters");
export const getSuiteSchema = z.object(suite).strict();
export const createSuiteSchema = z
  .object({ ...project, name, ...metadata })
  .strict();
export const updateSuiteSchema = z
  .object({ ...suite, name: name.optional(), ...metadata })
  .strict()
  .refine(
    (v) =>
      v.name !== undefined ||
      v.description !== undefined ||
      v.purpose !== undefined ||
      v.release !== undefined,
    "At least one editable field is required",
  );
export const mutateMembersSchema = z
  .object({ ...suite, ...scenarioSelectionShape, scenarioIds: ids.optional() })
  .strict()
  .refine(oneScenarioSelection, "Specify scenarioIds or filters");
export const reorderMembersSchema = z
  .object({
    ...suite,
    scenarioIds: z
      .array(uuid)
      .refine(
        (values) => new Set(values).size === values.length,
        "scenarioIds must be unique",
      ),
  })
  .strict();
