// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import request from "supertest";

import { scenarioSearchClient } from "@/lib/scenarioSearchClient";
import { app, createRetrievalServer } from "@/app";
import { listSnapshotProjects } from "@/models/testScenarioSnapshotModel";

// The MCP module starts a periodic session sweep on import.
jest.mock("@/mcp/server", () => jest.fn());
jest.mock("@/models/testScenarioSnapshotModel", () => ({
  listSnapshotProjects: jest.fn(),
  readTestScenarioSnapshot: jest.fn(),
}));

const projects = "/internal/v1/retrieval/projects";
const auth = { Authorization: "Bearer test-worker" };

describe("dev retrieval HTTPS listener", () => {
  const previous = process.env;

  beforeEach(() => {
    process.env = {
      ...previous,
      RETRIEVAL_ENV: "dev",
      NODE_ENV: "development",
      RETRIEVAL_EXPORT_TOKEN: "test-worker",
    };
  });

  afterEach(() => {
    process.env = previous;
    jest.clearAllMocks();
  });

  it("keeps the catalog and snapshots off the public API even with a valid token", async () => {
    await request(app).get("/api/v2/status").expect(200);
    for (const path of [
      projects,
      `${projects}/12345678-1234-4234-8234-123456789abc/snapshot`,
    ]) {
      await request(app).get(path).expect(404);
      await request(app)
        .get(path)
        .set(auth)
        .set("X-Forwarded-Proto", "https")
        .expect(404);
    }
    expect(listSnapshotProjects).not.toHaveBeenCalled();
  });

  it("keeps the listener disabled outside an explicit dev deployment", () => {
    delete process.env.RETRIEVAL_ENV;
    expect(createRetrievalServer()).toBeUndefined();
    process.env.RETRIEVAL_ENV = "dev";
    process.env.NODE_ENV = "production";
    expect(createRetrievalServer()).toBeUndefined();
  });

  it("requires authentication on local HTTP and disables it in ECS", async () => {
    process.env.RETRIEVAL_ENV = "local";
    const server = createRetrievalServer()!;
    await request(server).get(projects).expect(401);
    jest.mocked(listSnapshotProjects).mockResolvedValueOnce([]);
    await request(server).get(projects).set(auth).expect(200);
    process.env.AWS_EXECUTION_ENV = "AWS_ECS_FARGATE";
    expect(createRetrievalServer()).toBeUndefined();
  });

  it("allows HTTP search only on loopback in local mode", async () => {
    process.env.SCENARIO_SEARCH_TOKEN = "test-search";
    process.env.SCENARIO_SEARCH_URL = "http://127.0.0.1:8080";
    const search = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([]));
    try {
      const related = () => scenarioSearchClient.related("project", "scenario");
      await expect(related()).rejects.toThrow();
      process.env.RETRIEVAL_ENV = "local";
      await expect(related()).resolves.toEqual([]);
      process.env.SCENARIO_SEARCH_URL = "http://remote.example";
      await expect(related()).rejects.toThrow();
      expect(search).toHaveBeenCalledTimes(1);
    } finally {
      search.mockRestore();
    }
  });

  it.each([
    "RETRIEVAL_TLS_CERT",
    "RETRIEVAL_TLS_KEY",
    "RETRIEVAL_EXPORT_TOKEN",
  ])("refuses to start without %s", (name) => {
    process.env.RETRIEVAL_TLS_CERT = "placeholder";
    process.env.RETRIEVAL_TLS_KEY = "placeholder";
    process.env[name] = " ";
    expect(createRetrievalServer).toThrow(name);
  });

  it("serves only authenticated export routes over verified TLS", async () => {
    const dir = mkdtempSync(join(tmpdir(), "retrieval-tls-"));
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=localhost",
          "-addext",
          "subjectAltName=IP:127.0.0.1",
          "-keyout",
          "server.key",
          "-out",
          "server.pem",
        ],
        { cwd: dir, stdio: "pipe" },
      );
      const cert = readFileSync(join(dir, "server.pem"), "utf8");
      process.env.RETRIEVAL_TLS_CERT = cert;
      process.env.RETRIEVAL_TLS_KEY = readFileSync(
        join(dir, "server.key"),
        "utf8",
      );
      const server = createRetrievalServer();
      if (!server) throw new Error("Missing HTTPS listener");
      jest.mocked(listSnapshotProjects).mockResolvedValue([]);
      await expect(request(server).get(projects)).rejects.toMatchObject({
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
      });
      await request(server).get(projects).ca(cert).expect(401);
      await request(server)
        .get(projects)
        .ca(cert)
        .set({ Authorization: "Bearer wrong-token" })
        .expect(401);
      await request(server)
        .get(projects)
        .ca(cert)
        .set(auth)
        .expect(200, { projectIds: [] });
      await request(server).get("/api/v2/status").ca(cert).expect(404);
      jest
        .mocked(listSnapshotProjects)
        .mockRejectedValueOnce(new Error("internal database details"));
      await request(server)
        .get(projects)
        .ca(cert)
        .set(auth)
        .expect(500, "Internal Server Error");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
