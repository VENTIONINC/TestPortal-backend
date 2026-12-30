// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { z } from "zod/v3";

// MCP Tool Definition Types
export type MCPToolSchemaShape = {
  [key: string]:
    | z.ZodSchema
    | { type: string; default?: unknown; optional?: boolean };
};

export type MCPToolSchema = MCPToolSchemaShape | z.ZodSchema;

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: MCPToolSchema;
}

export type MCPToolHandler<TInput = unknown> = (
  input: TInput,
) => Promise<unknown>;

// MCP Server Types
export interface MCPServerConfig {
  name: string;
  version: string;
  tools: MCPToolDefinition[];
}

// MCP Tool Input/Output Types
export interface MCPToolRequest<TInput = unknown> {
  name: string;
  arguments: TInput;
}

export interface MCPToolResponse {
  content: Array<{
    type: "text";
    text: string;
  }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

// Error Analysis Types (for MCP error analyzer tool)
export interface ErrorAnalysisInput {
  targetResultError: {
    id: string;
    type: string;
    message: string;
    callLog: string[];
    callStack: string[];
  };
}

export interface ErrorAnalysisOutput {
  similarErrors: Array<{
    id: string;
    similarity: number;
    assumptions: Array<{
      id: string;
      isConfirmed: boolean;
      issue: {
        id: string;
        name: string;
      };
    }>;
  }>;
  recommendation: string;
}
