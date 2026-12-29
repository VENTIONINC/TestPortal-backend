// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import express from "express";
import request from "supertest";
import { createSuccessResponse } from "@/mcp/helpers/mcpHelpers";
import { normalizeResultPayload } from "@/lib/jsonPayloads";

const annotations = [
  { analysisMetadata: { source: "runner" }, analysisLastError: "runner error" },
];
const now = new Date("2026-12-01T00:00:00Z");
const result = normalizeResultPayload({
  id: "result-1",
  createdAt: now,
  updatedAt: now,
  retry: 0,
  status: "failed",
  duration: 100,
  startTime: now,
  specId: "spec-1",
  executionId: "execution-1",
  analysisMetadata: { source: "internal" },
  analysisLastError: "internal error",
  spec: {
    id: "spec-1",
    createdAt: now,
    updatedAt: now,
    key: "test-key",
    file: "checkout.spec.ts",
    title: "Checkout",
    projectId: "project-1",
    tags: [],
    annotations,
  },
  execution: {
    id: "execution-1",
    createdAt: now,
    updatedAt: now,
    type: "e2e",
    name: "Checkout run",
    environment: "test",
    version: "1.0.0",
    startedAt: now,
    projectId: "project-1",
  },
  errors: [],
});

describe("public result projection", () => {
  it("preserves spec annotations alongside the public result in REST JSON", async () => {
    const app = express();
    app.get("/results", (_req, res) => res.json(result));

    const response = await request(app).get("/results").expect(200);

    expect(response.body.spec.annotations).toEqual(annotations);
    expect(response.body).not.toHaveProperty("analysisMetadata");
    expect(response.body).not.toHaveProperty("analysisLastError");
  });

  it("preserves spec annotations alongside the public result in MCP text", () => {
    const response = createSuccessResponse(result);
    const content = response.content[0];
    if (!content || content.type !== "text") {
      throw new Error("Expected a text MCP response");
    }

    const payload = JSON.parse(content.text) as Record<string, unknown>;
    expect(payload).toMatchObject({ spec: { annotations } });
    expect(payload).not.toHaveProperty("analysisMetadata");
    expect(payload).not.toHaveProperty("analysisLastError");
  });
});
