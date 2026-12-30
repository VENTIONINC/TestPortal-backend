// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod/v3";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { ActionTool } from "@/mcp/actionCatalog";
import { executeAction } from "@/mcp/actionExecution";
import { normalizeActionSchema } from "@/mcp/actionSchemas";
import { updateTestScenarioSchema } from "@/mcp/schemas/testScenarioSchemas";
import { createSuccessResponse } from "@/mcp/helpers/mcpHelpers";

const updateId = "testportal-update-test-scenario";
const batchMethod = "scenarios.updateMany";
const methods = new Map([
  ["suites.listScenarios", "testportal-list-test-suite-scenarios"],
  ["scenarios.list", "testportal-list-test-scenarios"],
  ["scenarios.get", "testportal-get-test-scenario"],
  ["scenarios.create", "testportal-create-test-scenario"],
  ["scenarios.update", updateId],
  ["scenarios.appendStep", "testportal-append-test-scenario-step"],
  ["scenarios.updateStep", "testportal-update-test-scenario-step"],
  ["scenarios.reorderSteps", "testportal-reorder-test-scenario-steps"],
  ["scenarios.addTagMany", "testportal-bulk-add-test-scenario-tag"],
  ["scenarios.removeTagMany", "testportal-bulk-remove-test-scenario-tag"],
  ["manualRuns.listForScenario", "testportal-list-test-scenario-manual-runs"],
  ["manualRuns.get", "testportal-get-manual-test-run"],
]);

const patch = updateTestScenarioSchema.innerType().omit({ projectId: true });
const batch = z
  .object({
    projectId: z.string().uuid(),
    edits: z.array(patch).min(1).max(100),
  })
  .strict()
  .superRefine(({ edits, projectId }, ctx) => {
    const seen = new Set<string>();
    edits.forEach((edit, index) => {
      const id = edit.scenarioId.toLowerCase();
      if (seen.has(id))
        ctx.addIssue({
          code: "custom",
          message: "Duplicate scenarioId",
          path: ["edits", index, "scenarioId"],
        });
      seen.add(id);
      const parsed = updateTestScenarioSchema.safeParse({ ...edit, projectId });
      if (!parsed.success)
        for (const issue of parsed.error.issues)
          ctx.addIssue({ ...issue, path: ["edits", index, ...issue.path] });
    });
  });

type Catalog = Map<string, ActionTool>;
type Budget = { remaining: number; active: () => boolean };

export function sdkMethods(
  catalog: Catalog,
  budget: Budget = { remaining: 100, active: () => true },
) {
  const available = new Map<string, ActionTool>();
  for (const [name, id] of methods) {
    const action = catalog.get(id);
    if (!action) continue;
    if (id === updateId) {
      available.set(name, [
        action[0],
        action[1],
        action[2],
        async (input) => {
          if (--budget.remaining < 0) throw Error("Edit limit");
          return action[3](input);
        },
      ]);
    } else available.set(name, action);
  }
  if (available.has("scenarios.update")) {
    available.set(batchMethod, [
      batchMethod,
      "Apply 1–100 different patches in one project. Supply expectedRevision per edit to detect stale data. Validate the entire input before dispatch. One commit per item, in order, with updated or failed status.",
      batch,
      async (input: z.infer<typeof batch>) =>
        applyEdits(available, input, budget),
    ]);
  }
  return available;
}

export const sdkContract = (catalog: Catalog): ActionTool => [
  "testportal-get-sdk-contract",
  "Discover the versioned testportal SDK for testportal-code. Returns method signatures, JSON input schemas, write effects, limits and examples.",
  z
    .object({
      namespace: z
        .enum(["all", "scenarios", "suites", "manualRuns"])
        .default("all"),
    })
    .strict(),
  async ({ namespace }: { namespace: string }) =>
    createSuccessResponse({
      version: "testportal-sdk-v1",
      globals: ["testportal", "params"],
      usage:
        "Run sequential await calls. Return JSON. Single actions throw on failure; catch error.result. Each successful write is committed independently.",
      limits: {
        calls: 100,
        scenarioEdits: 100,
        timeoutMs: 10000,
        outputBytes: 65536,
      },
      methods: [...sdkMethods(catalog)]
        .filter(
          ([name]) => namespace === "all" || name.startsWith(`${namespace}.`),
        )
        .map(([name, tool]) => ({
          name: `testportal.${name}`,
          signature: `await testportal.${name}(args)`,
          description: tool[1],
          inputSchema: zodToJsonSchema(normalizeActionSchema(tool[2]), {
            $refStrategy: "none",
            effectStrategy: "input",
          }),
          returns:
            name === batchMethod
              ? "{updated, failed, results: [{scenarioId,status,revision?,error?}]}"
              : name === "scenarios.get"
                ? "{scenario, resultEvidence, issueEvidence}"
                : name === "suites.listScenarios" || name === "scenarios.list"
                  ? "{scenarios,total,page,limit,totalPages}"
                  : name === "manualRuns.listForScenario"
                    ? "{runs,total,page,limit,totalPages}"
                    : name === "manualRuns.get"
                      ? "Run detail with scenarios[]"
                      : "Decoded action response",
          writes: ![
            "suites.listScenarios",
            "scenarios.list",
            "scenarios.get",
            "manualRuns.listForScenario",
            "manualRuns.get",
          ].includes(name),
        })),
      example:
        "return await testportal.scenarios.updateMany({projectId: params.projectId, edits: params.edits})",
    }),
];

async function applyEdits(
  catalog: Catalog,
  { projectId, edits }: z.infer<typeof batch>,
  budget: Budget,
) {
  if (edits.length > budget.remaining) throw Error("Edit limit");

  const results = [];
  let updated = 0,
    failed = 0;
  for (const edit of edits) {
    if (!budget.active()) throw Error("Timeout");
    const { scenarioId } = edit;
    const result = await executeAction(catalog, {
      actionId: "scenarios.update",
      arguments: { projectId, ...edit },
    });
    const content = result.content[0];
    if (result.isError || content?.type !== "text") {
      failed++;
      results.push({
        scenarioId,
        status: "failed",
        error:
          content?.type === "text"
            ? content.text.slice(0, 240)
            : "Update failed",
      });
      continue;
    }
    const saved = JSON.parse(content.text);
    updated++;
    results.push({ scenarioId, status: "updated", revision: saved.revision });
  }
  return createSuccessResponse({ updated, failed, results });
}
