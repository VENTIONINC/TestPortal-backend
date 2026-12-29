// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import {
  assignmentBody,
  inlineTagBody,
  tagFields,
} from "@/schemas/scenarioTagSchemas";

const scenarioIds = ["22222222-2222-4222-8222-222222222222"];

it.each([
  { operation: "create or rename", schema: tagFields, fields: {} },
  { operation: "inline create", schema: inlineTagBody, fields: {} },
  {
    operation: "bulk create and assign",
    schema: assignmentBody,
    fields: { scenarioIds, present: true },
  },
])("limits the trimmed name for $operation", ({ schema, fields }) => {
  const name = "x".repeat(120);
  expect(schema.parse({ ...fields, name: ` ${name} ` })).toMatchObject({
    name,
  });
  const result = schema.safeParse({ ...fields, name: `${name  }x` });
  expect(result.error?.issues[0]?.message).toMatch(/120 characters/);
});
