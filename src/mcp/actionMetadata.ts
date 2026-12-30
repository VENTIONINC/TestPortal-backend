// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { zodToJsonSchema } from "zod-to-json-schema";
import { normalizeActionSchema } from "@/mcp/actionSchemas";
import type { ActionTool } from "@/mcp/actionCatalog";

export type ActionArea = "core" | "tms";
export interface ActionDefinition {
  actionId: string;
  areas: ActionArea[];
  description: string;
  inputSchema: object;
  constraints: string[];
  effects: string[];
  responseSummary: string;
  relatedActionIds: string[];
}

/** Search vocabulary stays private and does not inflate returned contracts. */
export const actionKeywords = (id: string): string[] => {
  const words: string[] = [];
  if (id.includes("test-scenario"))
    words.push("test case", "test cases", "scenario");
  if (id.includes("manual-test-run") || id.includes("manual-runs"))
    words.push("manual execution", "manual run", "record outcome");
  if (id.includes("manual-test-run-step"))
    words.push("manual step outcome", "record step result");
  if (id.includes("folder"))
    words.push("folder", "folders", "hierarchy", "unfiled");
  if (id.includes("suite")) words.push("suite", "suites", "membership");
  if (id.includes("environment-profile")) words.push("environment", "profile");
  if (id === "testportal-list-specs")
    words.push(
      "automated specs",
      "automation",
      "test coverage",
      "discover specs",
    );
  if (id.includes("test-scenario-spec-link"))
    words.push(
      "scenario automation links",
      "automated specs",
      "coverage association",
      "link automated test",
    );
  if (id === "testportal-get-available-projects")
    words.push("projects", "project discovery", "available projects");
  return words;
};

const shared = new Set([
  "testportal-check-status",
  "testportal-current-time",
  "testportal-get-available-projects",
  "testportal-list-specs",
]);
const core = new Set([
  "testportal-get-issues",
  "testportal-get-issue-by-id",
  "testportal-create-issue",
  "testportal-get-results",
  "testportal-get-result-by-id",
  "testportal-get-results-stats",
  "testportal-create-assumption",
  "testportal-update-assumption",
  "testportal-get-assumption-by-id",
  "testportal-get-execution-by-id",
  "testportal-assign-issue-to-result-error",
  "testportal-review-result-error",
  "testportal-bulk-review-result-errors",
  "testportal-get-result-error-by-id",
  "testportal-get-spec-by-id",
]);
const tms = new Set([
  "testportal-code",
  "testportal-get-sdk-contract",
  "testportal-list-test-scenario-spec-links",
  "testportal-add-test-scenario-spec-link",
  "testportal-remove-test-scenario-spec-link",
  "testportal-list-test-scenario-folders",
  "testportal-create-test-scenario-folder",
  "testportal-update-test-scenario-folder",
  "testportal-delete-test-scenario-folder",
  "testportal-move-test-scenarios-to-folder",
  "testportal-list-test-suites",
  "testportal-get-test-suite",
  "testportal-create-test-suite",
  "testportal-update-test-suite",
  "testportal-delete-test-suite",
  "testportal-add-test-suite-members",
  "testportal-remove-test-suite-members",
  "testportal-reorder-test-suite-members",
  "testportal-create-test-scenario",
  "testportal-clone-test-scenario",
  "testportal-list-test-scenarios",
  "testportal-get-test-scenario",
  "testportal-update-test-scenario",
  "testportal-delete-test-scenario",
  "testportal-append-test-scenario-step",
  "testportal-update-test-scenario-step",
  "testportal-delete-test-scenario-step",
  "testportal-reorder-test-scenario-steps",
  "testportal-start-manual-test-run",
  "testportal-get-manual-test-run",
  "testportal-update-manual-test-run",
  "testportal-add-manual-test-run-scenarios",
  "testportal-remove-manual-test-run-scenarios",
  "testportal-update-manual-test-run-step",
  "testportal-update-manual-test-run-scenario-result",
  "testportal-update-manual-test-run-scenario-evidence",
  "testportal-complete-manual-test-run",
  "testportal-reopen-manual-test-run",
  "testportal-list-project-scenario-tags",
  "testportal-change-test-scenario-tags",
  "testportal-list-test-scenario-tag-states",
  "testportal-bulk-add-test-scenario-tag",
  "testportal-bulk-remove-test-scenario-tag",
  "testportal-create-project-scenario-tag",
  "testportal-update-project-scenario-tag",
  "testportal-preview-project-scenario-tag-deletion",
  "testportal-delete-project-scenario-tags",
  "testportal-undo-project-scenario-tag-deletion",
  "testportal-reorder-manual-test-run-scenarios",
  "testportal-bulk-update-manual-test-run-scenario-assignees",
  "testportal-bulk-update-manual-test-run-scenario-results",
  "testportal-delete-manual-test-run",
  "testportal-list-manual-test-runs",
  "testportal-list-manual-test-run-scenarios",
  "testportal-list-test-suite-scenarios",
  "testportal-list-test-scenario-manual-runs",
  "testportal-list-active-users",
  "testportal-reassign-manual-test-run-executor",
  "testportal-create-manual-run-environment-profile",
  "testportal-list-manual-run-environment-profiles",
  "testportal-update-manual-run-environment-profile",
  "testportal-delete-manual-run-environment-profile",
]);
const mutation =
  /testportal-(?:create|update|delete|append|reorder|add|remove|move|start|complete|reopen|clone|change|undo|reassign|assign|review|bulk-(?:review|update|add|remove))-/;
const destructive = /testportal-(?:delete-|remove-manual-test-run-scenarios$)/;

const responseSummary = (id: string): string => {
  if (id === "testportal-get-sdk-contract")
    return "Lists SDK methods and their argument schemas.";
  if (id === "testportal-code")
    return "Returns the JSON value returned by the program.";
  if (id === "testportal-list-manual-test-run-scenarios")
    return "Returns paged scenario snapshots, contextual tagCounts and whole-run progress.";
  if (
    id === "testportal-list-test-suite-scenarios" ||
    id === "testportal-list-test-scenarios"
  )
    return "Returns paged scenario summaries with current tags and contextual tagCounts.";
  if (id === "testportal-list-project-scenario-tags")
    return "Returns tags with stable IDs, descriptions and scenario usage counts.";
  if (id === "testportal-preview-project-scenario-tag-deletion")
    return "Returns affectedCount and the revision needed to confirm tag deletion.";
  if (id === "testportal-delete-project-scenario-tags")
    return "Returns affectedCount and operationId.";
  if (id === "testportal-undo-project-scenario-tag-deletion")
    return "Returns confirmation of restoration.";
  if (id === "testportal-list-test-scenario-tag-states")
    return "Returns the selection size and none, some or all assignment state for every tag.";
  if (/testportal-bulk-(add|remove)-test-scenario-tag/.test(id))
    return "Returns the tag, resulting assignment state and selection size.";
  if (id.includes("-project-scenario-tag"))
    return "Returns the saved tag with its stable ID and scenario usage count.";
  if (id === "testportal-list-specs")
    return "Returns a paginated project Spec catalog with UUIDs, keys and normalized metadata.";
  if (id === "testportal-list-test-scenario-spec-links")
    return "Returns a paginated list of Specs linked to the scenario.";
  if (id === "testportal-add-test-scenario-spec-link")
    return "Returns the linked scenarioId and specId.";
  if (id === "testportal-remove-test-scenario-spec-link")
    return "Returns projectId, scenarioId, specId and removed confirmation.";
  if (id === "testportal-get-available-projects")
    return "Returns active projects and their IDs.";
  if (id === "testportal-check-status")
    return "Returns server status and timestamp.";
  if (id === "testportal-current-time")
    return "Returns the current date and timestamp.";
  if (id === "testportal-delete-manual-run-environment-profile")
    return "Returns profile deletion confirmation.";
  if (id === "testportal-list-manual-run-environment-profiles")
    return "Returns shared project profiles.";
  if (id.includes("environment-profile"))
    return "Returns the created or updated profile.";
  if (id === "testportal-list-active-users")
    return "Returns active executor IDs, names and email addresses.";
  if (id === "testportal-delete-manual-test-run")
    return "Returns run deletion confirmation.";
  if (
    id === "testportal-list-manual-test-runs" ||
    id === "testportal-list-test-scenario-manual-runs"
  )
    return "Returns paginated run history.";
  if (
    id === "testportal-update-manual-test-run" ||
    id === "testportal-remove-manual-test-run-scenarios"
  )
    return "Returns the saved run with removedResultCounts for passed, failed, blocked and skipped scenarios.";
  if (id.includes("manual-test-run"))
    return "Returns the saved run with its snapshot and outcomes.";
  if (id === "testportal-list-test-scenario-folders")
    return "Returns the project folder tree with direct scenario counts.";
  if (id === "testportal-move-test-scenarios-to-folder")
    return "Returns the moved scenario count.";
  if (id.includes("test-scenario-folder"))
    return id.includes("delete-")
      ? "Returns folder deletion confirmation."
      : "Returns the created or updated folder.";
  if (id.includes("test-suite-members"))
    return id.includes("reorder-")
      ? "Returns the ordered scenario IDs."
      : "Returns the ordered suite members.";
  if (id.includes("test-suite"))
    return id.includes("delete-")
      ? "Returns suite deletion confirmation."
      : id.includes("list-") || id.includes("get-")
        ? "Returns suite metadata and ordered members."
        : "Returns the created or updated suite metadata.";
  if (id === "testportal-get-test-scenario")
    return "Returns scenario detail and paginated Result and Issue evidence.";
  if (id === "testportal-delete-test-scenario")
    return "Returns scenario deletion confirmation.";
  if (id.includes("test-scenario"))
    return "Returns the complete created or updated scenario.";
  if (id.includes("result-error"))
    return "Returns result-error data or the result of the requested review or assignment.";
  if (id.includes("assumption"))
    return "Returns assumption data or the updated assumption.";
  if (id.includes("issue"))
    return "Returns issue data or paginated issue results.";
  if (id.includes("result"))
    return "Returns result detail, a results page, or statistics.";
  if (id.includes("execution")) return "Returns execution detail.";
  return "Returns Spec detail.";
};

export const actionAreas = (actionId: string): ActionArea[] => {
  if ([shared, core, tms].filter((group) => group.has(actionId)).length !== 1) {
    throw new Error(
      `Missing or conflicting area metadata for MCP action: ${actionId}`,
    );
  }
  const areas: ActionArea[] = shared.has(actionId)
    ? ["core", "tms"]
    : core.has(actionId)
      ? ["core"]
      : tms.has(actionId)
        ? ["tms"]
        : [];
  return areas;
};

export const describeAction = ([
  actionId,
  description,
  schema,
]: ActionTool): ActionDefinition => {
  const areas = actionAreas(actionId);
  const constraints: string[] = [];
  if (actionId === "testportal-code")
    constraints.push(
      "Use sequential calls. Up to 100 actions in 10 seconds. Completed writes persist after errors.",
    );
  if (
    /testportal-update-(?:test-scenario|test-scenario-step|manual-test-run-step|manual-run-environment-profile)$/.test(
      actionId,
    )
  )
    constraints.push("At least one editable field is required.");
  if (
    /testportal-list-(?:manual-test-runs|test-scenario-manual-runs)$/.test(
      actionId,
    )
  )
    constraints.push(
      "Custom periods use ordered dateFrom and dateTo in YYYY-MM-DD format.",
    );
  if (/testportal-update-(?:test-scenario-folder|test-suite)$/.test(actionId))
    constraints.push("At least one editable field is required.");
  if (
    /testportal-(?:add|remove)-test-suite-members|testportal-move-test-scenarios-to-folder/.test(
      actionId,
    )
  )
    constraints.push(
      "Provide either 1–100 distinct project scenario UUIDs in scenarioIds or catalog filters across pages.",
    );
  if (actionId === "testportal-reorder-test-suite-members")
    constraints.push(
      "Provide every current member exactly once in the desired order.",
    );
  if (actionId === "testportal-list-test-scenarios")
    constraints.push(
      "sortDirection requires sortField; sort and sortField cannot be combined.",
    );
  if (/manual-test-run/.test(actionId))
    constraints.push(
      "Records manual execution; browser and API tests run on the client.",
    );
  const effects =
    actionId === "testportal-code"
      ? ["Reads data and can create and modify scenarios as the caller."]
      : actionId === "testportal-add-test-scenario-spec-link"
        ? [
            "Creates one scenario–Spec association without creating either record.",
          ]
        : actionId === "testportal-remove-test-scenario-spec-link"
          ? [
              "Removes one association; Specs, execution evidence and other links are preserved.",
            ]
          : actionId === "testportal-update-assumption"
            ? [
                "Changes an assumption; setting isConfirmed to false deletes it.",
              ]
            : mutation.test(actionId)
              ? [destructive.test(actionId) ? "Deletes data." : "Changes data."]
              : ["Reads data without mutation."];

  return {
    actionId,
    areas,
    description,
    inputSchema: zodToJsonSchema(normalizeActionSchema(schema), {
      $refStrategy: "none",
      effectStrategy: "input",
      removeAdditionalStrategy: "strict",
    }),
    constraints,
    effects,
    responseSummary: responseSummary(actionId),
    relatedActionIds:
      actionId === "testportal-list-specs"
        ? [
            "testportal-get-spec-by-id",
            "testportal-list-test-scenario-spec-links",
            "testportal-add-test-scenario-spec-link",
          ]
        : actionId === "testportal-get-spec-by-id"
          ? ["testportal-list-specs", "testportal-add-test-scenario-spec-link"]
          : actionId.includes("test-scenario-spec-link")
            ? [
                "testportal-list-specs",
                "testportal-list-test-scenario-spec-links",
                "testportal-add-test-scenario-spec-link",
                "testportal-remove-test-scenario-spec-link",
                "testportal-get-test-scenario",
              ].filter((id) => id !== actionId)
            : actionId === "testportal-get-test-scenario"
              ? [
                  "testportal-get-result-by-id",
                  "testportal-get-issue-by-id",
                  "testportal-list-test-scenario-spec-links",
                  "testportal-list-specs",
                ]
              : actionId.includes("manual-test-run")
                ? ["testportal-get-test-scenario"]
                : [],
  };
};
