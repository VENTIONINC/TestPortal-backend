// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { Router } from "express";
import {
  testScenarioController,
  type TestScenarioCreationRequest,
} from "@/controllers/testScenarioController";
import {
  relatedScenarios,
  runScenarioBenchmark,
} from "@/controllers/scenarioSearchController";
import { authMiddleware } from "@/middleware/authMiddleware";

const router = Router();

router.post("/internal/v1/scenarios/related", authMiddleware, relatedScenarios);
router.post(
  "/internal/v1/scenarios/benchmark",
  authMiddleware,
  runScenarioBenchmark,
);

router.post("/v2/test-scenarios", authMiddleware, (req, res) =>
  testScenarioController.create(req as TestScenarioCreationRequest, res),
);
router.get("/v2/test-scenarios", authMiddleware, testScenarioController.list);
router.get(
  "/v2/test-scenarios/authors",
  authMiddleware,
  testScenarioController.listAuthors,
);
router.get(
  "/v2/test-scenarios/priority-counts",
  authMiddleware,
  testScenarioController.listPriorityCounts,
);
router.get(
  "/v2/test-scenarios/selection",
  authMiddleware,
  testScenarioController.resolveSelection,
);
router.post(
  "/v2/test-scenarios/:scenarioId/spec-links",
  authMiddleware,
  testScenarioController.addSpecLink,
);
router.get(
  "/v2/test-scenarios/:scenarioId/spec-links",
  authMiddleware,
  testScenarioController.listSpecLinks,
);
router.delete(
  "/v2/test-scenarios/:scenarioId/spec-links/:specId",
  authMiddleware,
  testScenarioController.removeSpecLink,
);
router.get(
  "/v2/test-scenarios/:scenarioId/results",
  authMiddleware,
  testScenarioController.getResults,
);
router.get(
  "/v2/test-scenarios/:scenarioId/issues",
  authMiddleware,
  testScenarioController.getIssues,
);
router.post(
  "/v2/test-scenarios/:scenarioId/steps",
  authMiddleware,
  testScenarioController.appendStep,
);
router.put(
  "/v2/test-scenarios/:scenarioId/steps/order",
  authMiddleware,
  testScenarioController.reorderSteps,
);
router.patch(
  "/v2/test-scenarios/:scenarioId/steps/:stepId",
  authMiddleware,
  testScenarioController.updateStep,
);
router.delete(
  "/v2/test-scenarios/:scenarioId/steps/:stepId",
  authMiddleware,
  testScenarioController.deleteStep,
);
router.patch(
  "/v2/test-scenarios/:scenarioId",
  authMiddleware,
  testScenarioController.update,
);
router.get(
  "/v2/test-scenarios/:scenarioId",
  authMiddleware,
  testScenarioController.getById,
);
router.delete(
  "/v2/test-scenarios/:scenarioId",
  authMiddleware,
  testScenarioController.delete,
);

export default router;
