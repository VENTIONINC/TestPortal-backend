// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { scenarioProjectionVersion } from "@/models/scenarioStructuredText";
import type { ScenarioSnapshot } from "@/models/testScenarioSnapshotModel";

export function serializeSnapshot(
  snapshot: ScenarioSnapshot,
  benchmark: boolean,
) {
  const jsonl = snapshot.scenarios
    .map((row) => `${JSON.stringify(row)}\n`)
    .join("");
  const manifest = {
    formatVersion: benchmark ? 2 : 1,
    ...(benchmark ? { projectionVersion: scenarioProjectionVersion } : {}),
    projectId: snapshot.projectId,
    snapshotTime: snapshot.snapshotTime.toISOString(),
    scenarioCount: snapshot.scenarios.length,
    sha256: createHash("sha256").update(jsonl, "utf8").digest("hex"),
  };

  return { manifest, jsonl };
}
