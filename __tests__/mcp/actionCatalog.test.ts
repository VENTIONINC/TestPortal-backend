// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { createActionCatalog, indexActions } from "@/mcp/actionCatalog";
import {
  actionAreas,
  actionKeywords,
  describeAction,
} from "@/mcp/actionMetadata";

describe("session action catalog", () => {
  it("contains exactly the supported canonical actions", () => {
    expect([...createActionCatalog("actor").keys()].sort()).toEqual([
      "testportal-add-manual-test-run-scenarios",
      "testportal-add-test-scenario-spec-link",
      "testportal-add-test-suite-members",
      "testportal-append-test-scenario-step",
      "testportal-assign-issue-to-result-error",
      "testportal-bulk-add-test-scenario-tag",
      "testportal-bulk-remove-test-scenario-tag",
      "testportal-bulk-review-result-errors",
      "testportal-bulk-update-manual-test-run-scenario-assignees",
      "testportal-bulk-update-manual-test-run-scenario-results",
      "testportal-change-test-scenario-tags",
      "testportal-check-status",
      "testportal-clone-test-scenario",
      "testportal-complete-manual-test-run",
      "testportal-create-assumption",
      "testportal-create-issue",
      "testportal-create-manual-run-environment-profile",
      "testportal-create-project-scenario-tag",
      "testportal-create-test-scenario",
      "testportal-create-test-scenario-folder",
      "testportal-create-test-suite",
      "testportal-current-time",
      "testportal-delete-manual-run-environment-profile",
      "testportal-delete-manual-test-run",
      "testportal-delete-project-scenario-tags",
      "testportal-delete-test-scenario",
      "testportal-delete-test-scenario-folder",
      "testportal-delete-test-scenario-step",
      "testportal-delete-test-suite",
      "testportal-get-assumption-by-id",
      "testportal-get-available-projects",
      "testportal-get-execution-by-id",
      "testportal-get-issue-by-id",
      "testportal-get-issues",
      "testportal-get-manual-test-run",
      "testportal-get-result-by-id",
      "testportal-get-result-error-by-id",
      "testportal-get-results",
      "testportal-get-results-stats",
      "testportal-get-spec-by-id",
      "testportal-get-test-scenario",
      "testportal-get-test-suite",
      "testportal-list-active-users",
      "testportal-list-manual-run-environment-profiles",
      "testportal-list-manual-test-run-scenarios",
      "testportal-list-manual-test-runs",
      "testportal-list-project-scenario-tags",
      "testportal-list-specs",
      "testportal-list-test-scenario-folders",
      "testportal-list-test-scenario-manual-runs",
      "testportal-list-test-scenario-spec-links",
      "testportal-list-test-scenario-tag-states",
      "testportal-list-test-scenarios",
      "testportal-list-test-suite-scenarios",
      "testportal-list-test-suites",
      "testportal-move-test-scenarios-to-folder",
      "testportal-preview-project-scenario-tag-deletion",
      "testportal-reassign-manual-test-run-executor",
      "testportal-remove-manual-test-run-scenarios",
      "testportal-remove-test-scenario-spec-link",
      "testportal-remove-test-suite-members",
      "testportal-reopen-manual-test-run",
      "testportal-reorder-manual-test-run-scenarios",
      "testportal-reorder-test-scenario-steps",
      "testportal-reorder-test-suite-members",
      "testportal-review-result-error",
      "testportal-start-manual-test-run",
      "testportal-undo-project-scenario-tag-deletion",
      "testportal-update-assumption",
      "testportal-update-manual-run-environment-profile",
      "testportal-update-manual-test-run",
      "testportal-update-manual-test-run-scenario-evidence",
      "testportal-update-manual-test-run-scenario-result",
      "testportal-update-manual-test-run-step",
      "testportal-update-project-scenario-tag",
      "testportal-update-test-scenario",
      "testportal-update-test-scenario-folder",
      "testportal-update-test-scenario-step",
      "testportal-update-test-suite",
    ]);
  });

  it("rejects duplicate action IDs", () => {
    const action = [...createActionCatalog("actor").values()][0];
    expect(action).toBeDefined();
    if (!action) throw new Error("Expected a catalog action");
    expect(() => indexActions([action, action])).toThrow(
      "Duplicate MCP action",
    );
    expect(() => actionAreas("testportal-unclassified")).toThrow(
      "Missing or conflicting area metadata",
    );
  });

  it("exports self-contained input contracts for all actions", () => {
    const actions = [...createActionCatalog("actor").values()].map(
      describeAction,
    );
    for (const action of actions) {
      expect(JSON.stringify(action.inputSchema)).not.toContain('"$ref"');
      expect(action.areas.length).toBeGreaterThan(0);
      expect(action.areas.every((area) => ["core", "tms"].includes(area))).toBe(
        true,
      );
      expect(
        action.description && action.effects.length && action.responseSummary,
      ).toBeTruthy();
    }

    for (const id of [
      "testportal-get-available-projects",
      "testportal-check-status",
      "testportal-current-time",
    ]) {
      expect(actions.filter(({ actionId }) => actionId === id)).toHaveLength(1);
      expect(actions.find(({ actionId }) => actionId === id)?.areas).toEqual([
        "core",
        "tms",
      ]);
    }
    expect(actionKeywords("testportal-update-manual-test-run-step")).toContain(
      "manual step outcome",
    );

    const update = actions.find(
      ({ actionId }) => actionId === "testportal-update-manual-test-run",
    );
    expect(JSON.stringify(update?.inputSchema)).not.toContain('"status"');
    const updateSchema = update?.inputSchema as {
      required: string[];
      additionalProperties: boolean;
    };
    expect(updateSchema.required).toEqual(
      expect.arrayContaining([
        "projectId",
        "runId",
        "title",
        "scenarioIds",
        "environmentProperties",
      ]),
    );
    expect(updateSchema.required).not.toContain("notes");
    expect(updateSchema.additionalProperties).toBe(false);

    const core = actions.find(
      ({ actionId }) => actionId === "testportal-get-issues",
    );
    expect(
      (core?.inputSchema as { additionalProperties: boolean })
        .additionalProperties,
    ).toBe(true);
  });
});
