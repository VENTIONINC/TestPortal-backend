// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { generateOpenAPISpec } from "@/lib/openapi";

describe("structured Test Scenario OpenAPI contract", () => {
  it("keeps retained step expected results separate from scenario metadata", () => {
    const schemas = generateOpenAPISpec().components?.schemas;
    for (const name of [
      "CreateTestScenarioStep",
      "AppendTestScenarioStepRequest",
      "UpdateTestScenarioStepRequest",
    ]) {
      const schema = schemas?.[name] as {
        properties?: Record<string, unknown>;
        required?: string[];
      };
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        "action",
        "expectedResult",
      ]);
      expect(schema.required ?? []).not.toContain("expectedResult");
      expect(schema.properties?.expectedResult).toEqual(
        expect.objectContaining({
          type:
            name === "UpdateTestScenarioStepRequest"
              ? ["string", "null"]
              : "string",
        }),
      );
      if (name === "UpdateTestScenarioStepRequest")
        expect(schema.required ?? []).not.toContain("action");
    }
  });
  it("documents coverage filters, counts and scoped errors", () => {
    const spec = generateOpenAPISpec();
    const read =
      spec.paths?.["/api/v2/test-scenarios/automation-coverage"]?.get;
    expect(Object.keys(read?.responses ?? {})).toEqual([
      "200",
      "400",
      "401",
      "403",
      "404",
    ]);
    expect(
      read?.parameters?.map((p) => ("name" in p ? p.name : "")).sort(),
    ).toEqual([
      "createdByIds",
      "folderId",
      "includeDescendants",
      "period",
      "priority",
      "projectId",
      "suiteId",
      "tagIds",
    ]);
    expect(
      spec.paths?.["/api/v2/test-scenarios/authors"]?.get?.parameters,
    ).toContainEqual(expect.objectContaining({ name: "period", in: "query" }));
    expect(spec.components?.schemas?.AutomationCoverage).toMatchObject({
      required: ["total", "automated", "manual"],
    });
  });

  it.each([
    "/api/v2/test-scenarios/automation-coverage",
    "/api/v2/test-suites/options",
  ])("documents the inactive account response for GET %s", (path) => {
    const read = generateOpenAPISpec().paths?.[path]?.get;
    expect(
      read?.responses?.["403"]?.content?.["application/json"]?.schema,
    ).toEqual({ $ref: "#/components/schemas/ErrorResponse" });
  });

  it("publishes non-null priority", () => {
    const schemas = generateOpenAPISpec().components?.schemas;
    for (const name of [
      "TestScenario",
      "CreateTestScenarioRequest",
      "UpdateTestScenarioRequest",
    ]) {
      const schema = schemas?.[name] as {
        properties?: Record<string, unknown>;
        required?: string[];
      };
      expect(schema.properties?.priority).toEqual(
        expect.objectContaining({
          type: "string",
          enum: ["low", "medium", "high"],
        }),
      );
      expect(schema.properties?.isAutomated).toMatchObject({ type: "boolean" });
      expect(schema.required?.includes("isAutomated") ?? false).toBe(name === "TestScenario");
      expect(schema.properties?.relatedIssueUrl).toBeDefined();
      for (const field of ["objective", "expectedResult", "notes"])
        expect(schema.properties).not.toHaveProperty(field);
    }
    const listQuery = schemas?.TestScenarioListQuery as { properties?: Record<string, unknown> };
    expect(listQuery.properties?.priority).toEqual(expect.objectContaining({ type: "string", pattern: "^(low|medium|high)(,(low|medium|high))*$" }));
  });
  it("publishes folder, suite, membership, and bulk organization operations", () => {
    const spec = generateOpenAPISpec();
    const paths = spec.paths ?? {};
    for (const [path, method] of [
      ["/api/v2/test-scenario-folders", "get"],
      ["/api/v2/test-scenario-folders", "post"],
      ["/api/v2/test-scenario-folders/{folderId}", "patch"],
      ["/api/v2/test-scenario-folders/{folderId}", "delete"],
      ["/api/v2/test-scenario-folders/restoration", "post"],
      ["/api/v2/test-scenarios/folder-restoration", "post"],
      ["/api/v2/test-suites", "get"],
      ["/api/v2/test-suites/options", "get"],
      ["/api/v2/test-suites", "post"],
      ["/api/v2/test-suites/{suiteId}", "get"],
      ["/api/v2/test-suites/{suiteId}", "patch"],
      ["/api/v2/test-suites/{suiteId}", "delete"],
      ["/api/v2/test-suites/{suiteId}/members", "post"],
      ["/api/v2/test-suites/{suiteId}/members", "delete"],
      ["/api/v2/test-suites/{suiteId}/members/order", "put"],
      ["/api/v2/test-suites/{suiteId}/membership-changes", "post"],
      ["/api/v2/test-suites/{suiteId}/membership-restoration", "post"],
      ["/api/v2/test-suites/moves", "post"],
      ["/api/v2/test-suites/move-restoration", "post"],
      ["/api/v2/test-scenarios/bulk-folder", "patch"],
    ] as const) {
      const operation = paths[path]?.[method];
      expect(operation).toBeDefined();
      expect(operation?.tags).toContain("Test Scenarios");
      expect(operation?.security).toEqual([{ BearerAuth: [] }]);
      expect(
        operation?.responses?.[
          method === "post" &&
          (path === "/api/v2/test-scenario-folders" ||
            path === "/api/v2/test-suites")
            ? "201"
            : "200"
        ]?.content?.["application/json"]?.schema,
      ).toBeDefined();
    }
    expect(paths["/api/v2/test-suites/{suiteId}/members"]?.delete?.requestBody).toBeDefined();
    const memberOrderRequest = paths["/api/v2/test-suites/{suiteId}/members/order"]?.put?.requestBody;
    expect(memberOrderRequest).toBeDefined();
    const memberOrderBody = memberOrderRequest && "content" in memberOrderRequest
      ? memberOrderRequest.content?.["application/json"]?.schema as { required?: string[] }
      : undefined;
    expect(memberOrderBody?.required).toEqual(expect.arrayContaining(["projectId", "scenarioIds"]));
    expect(memberOrderBody?.required).not.toContain("expectedMembershipRevision");
    expect(memberOrderBody?.required).not.toContain("expectedScenarioIds");
    expect(paths["/api/v2/test-scenario-folders/{folderId}"]?.delete?.parameters).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: "disposition", in: "query" })]));
    expect(paths["/api/v2/test-scenario-folders/restoration"]?.post?.requestBody).toBeDefined();
    expect(paths["/api/v2/test-scenarios/folder-restoration"]?.post?.requestBody).toBeDefined();
    const deleteResponse = paths["/api/v2/test-scenario-folders/{folderId}"]?.delete?.responses?.["200"]?.content?.["application/json"]?.schema;
    expect(deleteResponse?.properties?.restoreData).toBeDefined();
    const bulkFolderResponse = paths["/api/v2/test-scenarios/bulk-folder"]?.patch?.responses?.["200"]?.content?.["application/json"]?.schema;
    expect(bulkFolderResponse?.properties?.restoreData).toBeDefined();
    expect(bulkFolderResponse?.properties?.restoreData?.minItems ?? 0).toBe(0);
    const folderSchema = spec.components?.schemas?.TestScenarioFolderResponse as { properties?: Record<string, unknown> };
    expect(folderSchema.properties?.description).toEqual({ type: ["string", "null"] });
    const query = generateOpenAPISpec().components?.schemas?.TestScenarioListQuery as { properties?: Record<string, unknown> };
    expect(query.properties?.folderId).toBeDefined();
    expect(query.properties?.includeDescendants).toBeDefined();
    expect(query.properties?.suiteId).toBeDefined();
  });

  it("publishes project-scoped author discovery and all-result UUID resolution", () => {
    const spec = generateOpenAPISpec();
    expect(spec.paths?.["/api/v2/test-scenarios/authors"]?.get).toBeDefined();
    expect(spec.paths?.["/api/v2/test-scenarios/priority-counts"]?.get).toBeDefined();
    expect(spec.paths?.["/api/v2/test-scenarios/selection"]?.get).toBeDefined();
    const selectionQuery = spec.components?.schemas?.TestScenarioSelectionQuery as { properties?: Record<string, unknown> };
    expect(selectionQuery.properties).toHaveProperty("priority");
    expect(selectionQuery.properties).not.toHaveProperty("page");
    expect(selectionQuery.properties).not.toHaveProperty("sortField");
  });

  it("publishes CRUD and all four authenticated step operations", () => {
    const spec = generateOpenAPISpec();
    const paths = spec.paths ?? {};
    const expected = [
      ["/api/v2/test-scenarios", "post"],
      ["/api/v2/test-scenarios", "get"],
      ["/api/v2/test-scenarios/{scenarioId}", "get"],
      ["/api/v2/test-scenarios/{scenarioId}", "patch"],
      ["/api/v2/test-scenarios/{scenarioId}", "delete"],
      ["/api/v2/test-scenarios/{scenarioId}/steps", "post"],
      ["/api/v2/test-scenarios/{scenarioId}/steps/{stepId}", "patch"],
      ["/api/v2/test-scenarios/{scenarioId}/steps/{stepId}", "delete"],
      ["/api/v2/test-scenarios/{scenarioId}/steps/order", "put"],
    ] as const;

    for (const [path, method] of expected) {
      const operation = paths[path]?.[method];
      expect(operation).toBeDefined();
      expect(operation?.tags).toContain("Test Scenarios");
      expect(operation?.security).toEqual([{ BearerAuth: [] }]);
      expect(operation?.responses?.["400"]).toBeDefined();
      expect(operation?.responses?.["401"]).toBeDefined();
    }
  });

  it("distinguishes writable structured fields from generated detail metadata", () => {
    const schemas = generateOpenAPISpec().components?.schemas ?? {};
    const scenario = schemas.TestScenario as {
      required?: string[];
      properties?: Record<string, unknown>;
    };
    const create = schemas.CreateTestScenarioRequest as {
      properties?: Record<string, unknown>;
      additionalProperties?: boolean;
    };
    const update = schemas.UpdateTestScenarioRequest as {
      properties?: Record<string, unknown>;
      additionalProperties?: boolean;
    };
    const summary = schemas.TestScenarioSummary as {
      properties?: Record<string, unknown>;
    };

    expect(scenario.required).toEqual(
      expect.arrayContaining([
        "contentMd",
        "contentMdHash",
        "contentMdFormatVersion",
        "steps",
        "createdById",
      ]),
    );
    expect(scenario.properties?.contentMdHash).toBeDefined();
    expect(create.properties?.contentMd).toBeUndefined();
    expect(create.properties?.createdById).toBeUndefined();
    expect(create.properties?.steps).toBeDefined();
    expect(create.additionalProperties).toBe(false);
    expect(update.properties?.contentMd).toBeUndefined();
    expect(update.properties?.steps).toBeDefined();
    expect(update.additionalProperties).toBe(false);
    expect(summary.properties?.contentMd).toBeUndefined();
    for (const response of [scenario, summary]) {
      const field = response.properties?.scenarioKey as { pattern: string };
      const pattern = new RegExp(field.pattern);
      for (const key of ["TMS-1", "QAT-42", "ABC-500"])
        expect(pattern.test(key)).toBe(true);
      for (const key of [
        "qat-1", "A-1", "QA-42", "ABCD-1", "ABCDE-500", "QA1-1", "QAT-0", "QAT-01",
      ])
        expect(pattern.test(key)).toBe(false);
    }
    expect(create.properties?.scenarioKey).toBeUndefined();
    expect(update.properties?.scenarioKey).toBeUndefined();
    expect(summary.properties?.steps).toBeUndefined();
    expect(summary.properties).not.toHaveProperty("isAutomated");
    expect(summary.properties?.priority).toEqual({ anyOf: expect.arrayContaining([{ type: "string", enum: ["low", "medium", "high"] }, { type: "null" }]) });
  });

  it("documents title and key search on the REST catalog operation", () => {
    const operation =
      generateOpenAPISpec().paths?.["/api/v2/test-scenarios"]?.get;
    const description = operation?.description ?? "";
    const querySchema = generateOpenAPISpec().components?.schemas
      ?.TestScenarioListQuery as {
      properties?: Record<string, { description?: string }>;
    };

    expect(description).toContain("title or scenarioKey");
    expect(querySchema.properties?.search?.description).toContain(
      "title or scenarioKey",
    );
    expect(querySchema.properties?.search?.description).toContain(
      "backslash are literal",
    );
    expect(querySchema.properties).toEqual(
      expect.objectContaining({
        sortField: expect.any(Object),
        sortDirection: expect.any(Object),
        scenarioKey: expect.any(Object),
        title: expect.any(Object),
        details: expect.any(Object),
        folder: expect.any(Object),
        createdBy: expect.any(Object),
      }),
    );
    expect(description).toContain("folder-path");
    expect(description).toContain("cannot be combined with sortField");
  });

  it("preserves integration evidence operations and deletion envelopes", () => {
    const paths = generateOpenAPISpec().paths ?? {};
    for (const operation of [
      paths["/api/v2/test-scenarios/{scenarioId}/spec-links"]?.post,
      paths["/api/v2/test-scenarios/{scenarioId}/spec-links"]?.get,
      paths["/api/v2/test-scenarios/{scenarioId}/spec-links/{specId}"]?.delete,
      paths["/api/v2/test-scenarios/{scenarioId}/results"]?.get,
      paths["/api/v2/test-scenarios/{scenarioId}/issues"]?.get,
    ]) {
      expect(operation).toBeDefined();
      expect(operation?.tags).toContain("Test Scenarios");
      expect(operation?.responses?.["404"]).toBeDefined();
    }
    expect(
      paths["/api/v2/test-scenarios/{scenarioId}"]?.delete?.responses?.["204"],
    ).toBeDefined();
  });
});
