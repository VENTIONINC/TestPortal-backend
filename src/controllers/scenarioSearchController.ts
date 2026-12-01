// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { Response } from "express";
import { z } from "zod";

import getLogger from "@/lib/logger";
import {
  type RelatedScenarioMatch,
  ScenarioSearchUnavailableError,
  scenarioBenchmarkRequestSchema,
} from "@/lib/scenarioSearchClient";
import type { AuthenticatedRequest } from "@/middleware/authMiddleware";
import {
  benchmarkScenarios,
  getRelatedScenarios,
} from "@/services/scenarioSearchService";
import { UserServiceError } from "@/services/userService";
import { TestScenarioNotFoundError } from "@/types/testScenarios";

const logger = getLogger("scenario-search-controller");
const relatedRequest = z
  .object({
    projectId: z.string().uuid(),
    sourceScenarioId: z.string().uuid(),
  })
  .strict();

export async function relatedScenarios(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const parsed = relatedRequest.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Expected projectId and sourceScenarioId UUIDs" });
    return;
  }

  const { projectId, sourceScenarioId } = parsed.data;
  await respondToSearch(res, "Failed to find related scenarios", () =>
    getRelatedScenarios(req.user, projectId, sourceScenarioId),
  );
}

export async function runScenarioBenchmark(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const parsed = scenarioBenchmarkRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error:
        "Expected a projectId, representation, ranker, and exactly one sourceScenarioId or nonblank text",
    });
    return;
  }
  await respondToSearch(res, "Failed to run scenario benchmark", () =>
    benchmarkScenarios(req.user, parsed.data),
  );
}

async function respondToSearch(
  res: Response,
  failureMessage: string,
  search: () => Promise<RelatedScenarioMatch[]>,
): Promise<void> {
  try {
    const matches = await search();
    res.status(200).json(matches);
  } catch (error) {
    if (error instanceof TestScenarioNotFoundError) {
      res.status(404).json({ error: "Source scenario or project not found" });
      return;
    }
    if (error instanceof UserServiceError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ScenarioSearchUnavailableError) {
      logger.warn("Scenario search is unavailable", error.cause);
      res.status(503).json({ error: error.message });
      return;
    }
    logger.error(failureMessage, error);
    res.status(500).json({ error: failureMessage });
  }
}
