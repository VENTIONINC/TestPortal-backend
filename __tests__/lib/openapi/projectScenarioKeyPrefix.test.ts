// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { generateOpenAPISpec } from "@/lib/openapi";

test("publishes an optional mixed-case prefix for create/update and a required uppercase prefix on project reads", () => {
  const schemas = generateOpenAPISpec().components?.schemas;
  for (const request of [
    schemas?.CreateProjectRequest,
    schemas?.UpdateProjectRequest,
  ]) {
    expect(request).toMatchObject({
      properties: {
        scenarioKeyPrefix: { type: "string", pattern: "^[A-Za-z]{3}$" },
      },
    });
    expect(request).not.toMatchObject({
      required: expect.arrayContaining(["scenarioKeyPrefix"]),
    });
  }
  expect(schemas?.Project).toMatchObject({
    properties: {
      scenarioKeyPrefix: { type: "string", pattern: "^[A-Z]{3}$" },
    },
    required: expect.arrayContaining(["scenarioKeyPrefix"]),
  });
});
