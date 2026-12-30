// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { isLocalRetrieval } from "@/lib/retrievalEnvironment";
import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  listSnapshotProjects,
  readTestScenarioSnapshot,
} from "@/models/testScenarioSnapshotModel";
import { serializeSnapshot } from "@/lib/scenarioSnapshot";

export function isRetrievalEnabled(): boolean {
  return (
    (isLocalRetrieval() || process.env.RETRIEVAL_ENV === "dev") &&
    process.env.NODE_ENV === "development"
  );
}

const router = Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!isRetrievalEnabled()) {
    res.sendStatus(404);
    return;
  }
  const token = process.env.RETRIEVAL_EXPORT_TOKEN;
  const expected = Buffer.from(`Bearer ${token}`);
  const actual = Buffer.from(req.get("authorization") ?? "");
  if (
    !token?.trim() ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  ) {
    res.sendStatus(401);
    return;
  }
  next();
});

router.get("/projects", async (_req, res, next) => {
  try {
    res.json({ projectIds: await listSnapshotProjects() });
  } catch (error) {
    next(error);
  }
});

router.get("/projects/:projectId/snapshot", async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.projectId);
    if (!id.success) {
      res.sendStatus(400);
      return;
    }
    const snapshot = await readTestScenarioSnapshot(id.data, true);
    if (!snapshot) {
      res.sendStatus(404);
      return;
    }
    const { manifest, jsonl } = serializeSnapshot(snapshot, true);
    res
      .type("application/x-ndjson")
      .send(
        `${JSON.stringify({ ...manifest, contentDigest: manifest.sha256 })}\n${
          jsonl
        }`,
      );
  } catch (error) {
    next(error);
  }
});
export default router;
