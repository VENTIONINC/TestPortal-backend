// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { isLocalRetrieval } from "@/lib/retrievalEnvironment";
import { z } from "zod";

const relatedMatchesSchema = z
  .array(
    z
      .object({
        scenarioId: z.string().uuid(),
        revision: z.number().int().positive(),
        excerpt: z.string().min(1).max(400),
      })
      .strict(),
  )
  .max(10);

export type RelatedScenarioMatch = z.infer<typeof relatedMatchesSchema>[number];

const benchmarkSelection = z.object({
  projectId: z.string().uuid(),
  representation: z.enum(["markdown", "structured"]),
  ranker: z.enum(["bm25", "dense", "hybrid"]),
});

export const scenarioBenchmarkRequestSchema = z.union([
  benchmarkSelection.extend({ sourceScenarioId: z.string().uuid() }).strict(),
  benchmarkSelection
    .extend({
      text: z.string().refine((text) => text.trim().length > 0),
    })
    .strict(),
]);

export type ScenarioBenchmarkRequest = z.infer<
  typeof scenarioBenchmarkRequestSchema
>;

export class ScenarioSearchUnavailableError extends Error {
  constructor(cause: unknown) {
    super("Scenario search is unavailable", { cause });
    this.name = "ScenarioSearchUnavailableError";
  }
}

async function requestMatches(
  operation: "related" | "benchmark",
  query:
    | { projectId: string; sourceScenarioId: string }
    | ScenarioBenchmarkRequest,
  timeoutMs: number,
): Promise<RelatedScenarioMatch[]> {
  try {
    const baseUrl = process.env.SCENARIO_SEARCH_URL;
    const token = process.env.SCENARIO_SEARCH_TOKEN;
    if (!baseUrl || !token)
      throw new Error("Scenario search is not configured");

    const url = new URL(`/internal/v1/scenarios/${operation}`, baseUrl);
    const localHttp =
      isLocalRetrieval() &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (!localHttp && url.protocol !== "https:") ||
      url.username ||
      url.password
    ) {
      throw new Error("Scenario search requires a credential-free HTTPS URL");
    }

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(query),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Search service returned HTTP ${response.status}`);
    }
    return relatedMatchesSchema.parse(await response.json());
  } catch (error) {
    throw new ScenarioSearchUnavailableError(error);
  }
}

export const scenarioSearchClient = {
  related(
    projectId: string,
    sourceScenarioId: string,
  ): Promise<RelatedScenarioMatch[]> {
    return requestMatches("related", { projectId, sourceScenarioId }, 8_000);
  },
  benchmark(query: ScenarioBenchmarkRequest): Promise<RelatedScenarioMatch[]> {
    const usesGateway = "text" in query && query.ranker !== "bm25";
    return requestMatches("benchmark", query, usesGateway ? 85_000 : 25_000);
  },
};
