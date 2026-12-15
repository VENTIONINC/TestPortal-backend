// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import "@/test-utils/testEnv";
import { Prisma } from "@prisma/client";

const mockRun = jest.fn();
const mockLogError = jest.fn();

jest.mock("@/handlers/mcpScenarioTagHandler", () => ({
  createScenarioTagHandlers: () => ({
    list: mockRun,
    create: mockRun,
    update: mockRun,
    preview: mockRun,
    remove: mockRun,
    undo: mockRun,
    change: mockRun,
  }),
}));
jest.mock("@/services/scenarioTagService", () => ({
  changeBulkScenarioTag: (...args: unknown[]) => mockRun(...args),
  listScenarioTagStates: (...args: unknown[]) => mockRun(...args),
}));
jest.mock("@/lib/logger", () => ({
  __esModule: true,
  default: () => ({ error: mockLogError }),
}));

import { createScenarioTagTools } from "@/mcp/tools/scenario-tags";
import { OrganizationError } from "@/models/testScenarioOrganizationErrors";
import { UserServiceError } from "@/services/userService";
import {
  TestScenarioConflictError,
  TestScenarioNotFoundError,
  TestScenarioValidationError,
} from "@/types/testScenarios";

describe("scenario tag MCP error handling", () => {
  beforeEach(() => jest.clearAllMocks());

  it("hides unexpected database failures and logs context for every tag action", async () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      "Internal query details: SELECT secret FROM private_table",
      { code: "P2010", clientVersion: "6.19.3" },
    );
    mockRun.mockRejectedValue(error);

    for (const [name, , , invoke] of createScenarioTagTools("actor")) {
      const result = await invoke({ projectId: "project" } as never);
      expect(result).toEqual({
        isError: true,
        content: [
          {
            type: "text",
            text: `Error ${name.replace(/^testportal-/, "")}: Internal server error`,
          },
        ],
      });
      expect(mockLogError).toHaveBeenLastCalledWith(
        `Unexpected error in ${name.replace(/^testportal-/, "")}`,
        error,
      );
    }
  });

  it.each([
    new OrganizationError("Tag not found", 404),
    new OrganizationError("Deletion preview is stale", 409),
    new UserServiceError("User is blocked", 403),
    new TestScenarioValidationError("No scenarios match the selection"),
    new TestScenarioNotFoundError("Scenario not found"),
    new TestScenarioConflictError("Scenario changed"),
  ])("preserves expected domain errors: $message", async (error) => {
    mockRun.mockRejectedValue(error);
    const tool = createScenarioTagTools("actor")[0];
    expect(await tool[3]({ projectId: "project" } as never)).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: `Error list-test-scenario-tag-states: ${error.message}`,
        },
      ],
    });
    expect(mockLogError).not.toHaveBeenCalled();
  });
});

