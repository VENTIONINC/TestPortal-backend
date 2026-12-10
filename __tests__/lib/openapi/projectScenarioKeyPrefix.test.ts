// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { generateOpenAPISpec } from "@/lib/openapi";

test("publishes an optional mixed-case prefix for updates and a required uppercase prefix on project reads", () => {
  const schemas = generateOpenAPISpec().components?.schemas;
  expect(schemas?.UpdateProjectRequest).toMatchObject({
    properties: {
      scenarioKeyPrefix: { type: "string", pattern: "^[A-Za-z]{1,5}$" },
    },
  });
  expect(schemas?.UpdateProjectRequest).not.toMatchObject({
    required: expect.arrayContaining(["scenarioKeyPrefix"]),
  });
  expect(schemas?.Project).toMatchObject({
    properties: {
      scenarioKeyPrefix: { type: "string", pattern: "^[A-Z]{1,5}$" },
    },
    required: expect.arrayContaining(["scenarioKeyPrefix"]),
  });
});
