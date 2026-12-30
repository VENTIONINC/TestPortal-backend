// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { generateMcpToken } from "@/lib/mcp-token";
import { userModel } from "@/models/userModel";
import { testUuid } from "@/test-utils/testUuid";

const credentials = new Map<string, string>();
const issueFixtureToken = (id: string, secret: string) => {
  const token = generateMcpToken(id, secret);
  credentials.set(id, token);
  return token;
};
jest.spyOn(userModel, "findMcpCredential").mockImplementation(async (id) => {
  const token = credentials.get(id);
  return token ? { mcpToken: token } : null;
});

const mockListTestScenarios = jest.fn();
const mockGetTestScenario = jest.fn();
const mockUpdateTestScenario = jest.fn();
const mockDeleteTestScenario = jest.fn();
const mockAppendScenarioStep = jest.fn();
const mockUpdateScenarioStep = jest.fn();
const mockDeleteScenarioStep = jest.fn();
const mockReorderScenarioSteps = jest.fn();
const mockCreateTestScenario = jest.fn();

jest.mock("@/handlers/mcpTestScenarioHandler", () => ({
  mcpTestScenarioHandler: {
    createTestScenario: mockCreateTestScenario,
    listTestScenarios: mockListTestScenarios,
    getTestScenario: mockGetTestScenario,
    updateTestScenario: mockUpdateTestScenario,
    deleteTestScenario: mockDeleteTestScenario,
    appendTestScenarioStep: mockAppendScenarioStep,
    updateTestScenarioStep: mockUpdateScenarioStep,
    deleteTestScenarioStep: mockDeleteScenarioStep,
    reorderTestScenarioSteps: mockReorderScenarioSteps,
  },
}));

const callAction = (
  client: Client,
  request: { name: string; arguments?: Record<string, unknown> },
) =>
  client.callTool({
    name: "testportal-execute-action",
    arguments: { actionId: request.name, arguments: request.arguments ?? {} },
  });

const projectId = testUuid(1);
const scenarioId = testUuid(2);
const userId = testUuid(3);
const stepId = testUuid(4);
const secret = "scenario-mcp-transport-test-secret";

describe("Test Scenario MCP transport validation", () => {
  let mcpRouter: express.Router;

  beforeAll(async () => {
    // Keep the server's session cleanup interval out of the HTTP tests.
    jest.useFakeTimers({ doNotFake: ["setImmediate"] });
    try {
      mcpRouter = (await import("@/mcp/server")).default;
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  }, 15_000);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("discovers the public tools and existing and TMS prompts", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", mcpRouter);
    const server = createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    const address = server.address() as AddressInfo;
    const client = new Client({ name: "catalog-test", version: "1.0.0" });
    process.env.MCP_SECRET = secret;
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${address.port}/api/v2/mcp`),
        {
          requestInit: {
            headers: {
              Authorization: `Bearer ${issueFixtureToken(userId, secret)}`,
            },
          },
        },
      ),
    );

    try {
      const catalog = await client.listTools();
      const names = catalog.tools.map(({ name }) => name);
      expect(names.sort()).toEqual([
        "testportal-execute-action",
        "testportal-find-action",
      ]);

      const prompts = await client.listPrompts();
      expect(prompts.prompts.map(({ name }) => name).sort()).toEqual([
        "developer-code-assistant",
        "environment-performance-assistant",
        "issue-analysis-assistant",
        "software-documentation-assistant",
        "test-portal-report-generator",
        "tms-workflow-assistant",
      ]);
      const developerPrompt = await client.getPrompt({
        name: "developer-code-assistant",
        arguments: {},
      });
      expect(developerPrompt.messages[0]?.content).toMatchObject({
        type: "text",
        text: expect.stringContaining(
          "Use testportal-find-action to retrieve contracts, then call testportal-execute-action",
        ),
      });

      const status = await callAction(client, {
        name: "testportal-check-status",
        arguments: {},
      });
      expect(status.isError).not.toBe(true);
      const statusText = status.content[0];
      expect(statusText?.type).toBe("text");
      expect(
        JSON.parse(statusText?.type === "text" ? statusText.text : "{}"),
      ).toMatchObject({
        status: "ok",
        service: "test-portal-server",
      });
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      delete process.env.MCP_SECRET;
    }
  });

  it("rejects legacy read and mutation names without running their handlers", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", mcpRouter);
    const server = createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    const address = server.address() as AddressInfo;
    const client = new Client({ name: "legacy-name-test", version: "1.0.0" });
    process.env.MCP_SECRET = secret;
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${address.port}/api/v2/mcp`),
        {
          requestInit: {
            headers: {
              Authorization: `Bearer ${issueFixtureToken(userId, secret)}`,
            },
          },
        },
      ),
    );

    try {
      const calls = [
        ["get-test-scenario", { scenarioId, projectId }],
        [
          "append-test-scenario-step",
          { scenarioId, projectId, action: "Open" },
        ],
      ] as const;
      for (const [name, arguments_] of calls) {
        const response = await client.callTool({ name, arguments: arguments_ });
        expect(response.isError).toBe(true);
        const errorContent = response.content[0];
        expect(errorContent?.type).toBe("text");
        expect(errorContent?.type === "text" ? errorContent.text : "").toMatch(
          /tool .* not found/i,
        );
      }
      expect(mockGetTestScenario).not.toHaveBeenCalled();
      expect(mockAppendScenarioStep).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      delete process.env.MCP_SECRET;
    }
  });

  it("keeps strict and refined schemas active at the transport boundary", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", mcpRouter);
    const server = createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    const address = server.address() as AddressInfo;
    const client = new Client({
      name: "scenario-schema-test",
      version: "1.0.0",
    });
    process.env.MCP_SECRET = secret;
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${address.port}/api/v2/mcp`),
        {
          requestInit: {
            headers: {
              Authorization: `Bearer ${issueFixtureToken(userId, secret)}`,
            },
          },
        },
      ),
    );

    try {
      const unknownFieldResponse = await callAction(client, {
        name: "testportal-update-test-scenario",
        arguments: {
          scenarioId,
          projectId,
          title: "A valid edit",
          unexpected: true,
        },
      });
      expect(unknownFieldResponse.isError).toBe(true);
      expect(mockUpdateTestScenario).not.toHaveBeenCalled();

      const invalidCases = [
        [
          "testportal-append-test-scenario-step",
          { projectId, scenarioId, action: "  " },
        ],
        [
          "testportal-update-test-scenario-step",
          { projectId, scenarioId, stepId: scenarioId },
        ],
        [
          "testportal-update-test-scenario-step",
          {
            projectId,
            scenarioId,
            stepId: scenarioId,
            action: "Edit",
            extra: true,
          },
        ],
        [
          "testportal-delete-test-scenario-step",
          { projectId: "bad", scenarioId, stepId: scenarioId },
        ],
        [
          "testportal-reorder-test-scenario-steps",
          { projectId, scenarioId, stepIds: ["bad"] },
        ],
      ] as const;
      for (const [name, arguments_] of invalidCases) {
        const response = await callAction(client, {
          name,
          arguments: arguments_,
        });
        expect(response.isError).toBe(true);
      }
      expect(mockAppendScenarioStep).not.toHaveBeenCalled();
      expect(mockUpdateScenarioStep).not.toHaveBeenCalled();
      expect(mockDeleteScenarioStep).not.toHaveBeenCalled();
      expect(mockReorderScenarioSteps).not.toHaveBeenCalled();

      const refinementResponse = await callAction(client, {
        name: "testportal-update-test-scenario",
        arguments: { scenarioId, projectId },
      });
      expect(refinementResponse.isError).toBe(true);
      expect(mockUpdateTestScenario).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      delete process.env.MCP_SECRET;
    }
  });

  it("runs a scenario step lifecycle through the authenticated MCP transport", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", mcpRouter);
    const server = createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    const address = server.address() as AddressInfo;
    const client = new Client({
      name: "scenario-lifecycle-test",
      version: "1.0.0",
    });
    process.env.MCP_SECRET = secret;
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${address.port}/api/v2/mcp`),
        {
          requestInit: {
            headers: {
              Authorization: `Bearer ${issueFixtureToken(userId, secret)}`,
            },
          },
        },
      ),
    );

    const fullScenario = { id: scenarioId, projectId, steps: [] };
    mockCreateTestScenario.mockResolvedValue(fullScenario);
    mockGetTestScenario.mockResolvedValue({ scenario: fullScenario });
    mockAppendScenarioStep.mockResolvedValue(fullScenario);
    mockUpdateScenarioStep.mockResolvedValue(fullScenario);
    mockDeleteScenarioStep.mockResolvedValue(fullScenario);
    mockReorderScenarioSteps.mockResolvedValue(fullScenario);

    try {
      const catalog = await client.listTools();
      expect(catalog.tools.map(({ name }) => name).sort()).toEqual([
        "testportal-execute-action",
        "testportal-find-action",
      ]);

      const responses = [];
      responses.push(
        await callAction(client, {
          name: "testportal-create-test-scenario",
          arguments: { projectId, title: "Temporary MCP scenario" },
        }),
      );
      responses.push(
        await callAction(client, {
          name: "testportal-append-test-scenario-step",
          arguments: { projectId, scenarioId, action: "Open" },
        }),
      );
      responses.push(
        await callAction(client, {
          name: "testportal-update-test-scenario-step",
          arguments: {
            projectId,
            scenarioId,
            stepId,
            expectedResult: null,
          },
        }),
      );
      responses.push(
        await callAction(client, {
          name: "testportal-reorder-test-scenario-steps",
          arguments: { projectId, scenarioId, stepIds: [] },
        }),
      );
      responses.push(
        await callAction(client, {
          name: "testportal-delete-test-scenario-step",
          arguments: {
            projectId,
            scenarioId,
            stepId,
          },
        }),
      );
      responses.push(
        await callAction(client, {
          name: "testportal-get-test-scenario",
          arguments: { projectId, scenarioId },
        }),
      );

      expect(responses.every(({ isError }) => isError !== true)).toBe(true);
      const decodedResponses = responses.map((response) => {
        const content = response.content[0];
        expect(content?.type).toBe("text");
        return JSON.parse(content?.type === "text" ? content.text : "{}");
      });
      expect(decodedResponses.slice(0, 5)).toEqual(
        Array.from({ length: 5 }, () => fullScenario),
      );
      expect(decodedResponses[5]).toEqual({ scenario: fullScenario });

      expect(mockCreateTestScenario).toHaveBeenCalledWith({
        projectId,
        title: "Temporary MCP scenario",
        priority: "medium",
        steps: [],
        createdById: userId,
      });
      expect(mockAppendScenarioStep).toHaveBeenCalledWith({
        projectId,
        scenarioId,
        action: "Open",
        actorId: userId,
      });
      expect(mockUpdateScenarioStep).toHaveBeenCalledWith({
        projectId,
        scenarioId,
        actorId: userId,
        stepId,
        expectedResult: null,
      });
      expect(mockReorderScenarioSteps).toHaveBeenCalledWith({
        projectId,
        scenarioId,
        stepIds: [],
        actorId: userId,
      });
      expect(mockDeleteScenarioStep).toHaveBeenCalledWith({
        projectId,
        scenarioId,
        actorId: userId,
        stepId,
      });

      expect(mockGetTestScenario).toHaveBeenCalledWith({
        scenarioId,
        projectId,
        resultPage: 1,
        resultLimit: 30,
        issuePage: 1,
        issueLimit: 30,
      });
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      delete process.env.MCP_SECRET;
    }
  });
});
