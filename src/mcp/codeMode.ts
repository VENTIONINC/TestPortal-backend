// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { channel } from "node:diagnostics_channel";
import { fork } from "node:child_process";
import { z } from "zod/v3";
import type { ActionTool } from "@/mcp/actionCatalog";
import { sdkMethods } from "@/mcp/codeSdk";
import { executeAction } from "@/mcp/actionExecution";
import { actionError } from "@/mcp/actionDiscovery";

const completed = channel("tp80.completed");
const sdkRequest = z
  .object({ method: z.string(), args: z.record(z.unknown()) })
  .strict();
const schema = z
  .object({ source: z.string().min(1), params: z.record(z.unknown()) })
  .strict();
type Program = z.infer<typeof schema>;
const maxJson = 65536;

export function runProgram(
  input: Program,
  catalog: Map<string, ActionTool>,
): Promise<string> {
  const budget = {
    remaining: 100,
    active: () => !stopped && Date.now() < deadline,
  };
  let stopped = false;
  const deadline = Date.now() + 10000;
  const sdk = sdkMethods(catalog, budget);
  const request = JSON.stringify({ ...input, methods: [...sdk.keys()] });
  if (
    Buffer.byteLength(input.source) > maxJson ||
    Buffer.byteLength(JSON.stringify(input.params)) > maxJson
  )
    throw Error("Input limit");
  return new Promise((resolve, reject) => {
    const child = fork("./dist/src/mcp/codeWorker.js", [], {
      env: {},
      execArgv: ["--max-old-space-size=96"],
      silent: true,
    });

    let busy = false;
    let count = 0;
    let bytes = 0;
    function finish(error: string, value = "") {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      if (error) reject(Error(error));
      else resolve(value);
    }
    const timer = setTimeout(() => finish("Timeout"), 10000);
    child.on("error", () => finish("Worker error"));
    child.on("exit", () => finish("Worker exited"));
    child.on(
      "message",
      async (msg: { read?: string; result?: string; error?: string }) => {
        if (stopped) return;
        try {
          if (Date.now() >= deadline) return finish("Timeout");
          if (msg.error) return finish(msg.error.slice(0, 256));
          if (busy) return finish("Concurrent action");
          if (msg.result !== undefined) {
            if (Buffer.byteLength(msg.result) > maxJson)
              return finish("Output limit");
            JSON.parse(msg.result);
            completed.publish({ reads: count });
            return finish("", msg.result);
          }
          if (!msg.read || ++count > 100) return finish("Action limit");
          bytes += Buffer.byteLength(msg.read);
          if (bytes > 4194304) return finish("Bridge limit");
          const { method, args } = sdkRequest.parse(JSON.parse(msg.read));
          if (!sdk.has(method)) return finish("Unknown SDK method");
          busy = true;
          const response = await executeAction(sdk, {
            actionId: method,
            arguments: args,
          });
          if (stopped) return;
          const reply = JSON.stringify(response);
          bytes += Buffer.byteLength(reply);
          if (bytes > 4194304) return finish("Bridge limit");
          busy = false;
          child.send(reply);
        } catch {
          finish("Invalid action or response");
        }
      },
    );
    child.send(request);
  });
}

export const codeAction = (catalog: Map<string, ActionTool>): ActionTool => [
  "testportal-code",
  "Server-side JavaScript with params and the testportal SDK. Discover testportal-get-sdk-contract first. Use sequential await testportal.scenarios.updateMany({projectId,edits}) for bulk writes. Return JSON. Writes commit individually and survive later errors.",
  schema,
  async (input: Program) => {
    try {
      return {
        content: [{ type: "text", text: await runProgram(input, catalog) }],
      };
    } catch (error) {
      return actionError(
        "program_error",
        "testportal-code",
        error instanceof Error ? error.message : "Program failed",
      );
    }
  },
];
