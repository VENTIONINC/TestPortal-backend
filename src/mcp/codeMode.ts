// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { channel } from "node:diagnostics_channel";
import { fork } from "node:child_process";
import { z } from "zod/v3";
import type { ActionTool } from "@/mcp/actionCatalog";
import { executeAction, executeActionSchema } from "@/mcp/actionExecution";
import { actionError } from "@/mcp/actionDiscovery";

const completed = channel("tp80.completed");
const reads = new Set([
  "testportal-list-test-suite-scenarios",
  "testportal-list-test-scenario-manual-runs",
  "testportal-get-manual-test-run",
]);
const schema = z
  .object({ source: z.string().min(1), params: z.record(z.unknown()) })
  .strict();
type Program = z.infer<typeof schema>;
const maxJson = 65536;

export function runProgram(
  input: Program,
  catalog: Map<string, ActionTool>,
  allowed: ReadonlySet<string> = reads,
): Promise<string> {
  const request = JSON.stringify(input);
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
    const deadline = Date.now() + 10000;
    let stopped = false;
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
          if (busy) return finish("Concurrent read");
          if (msg.result !== undefined) {
            if (Buffer.byteLength(msg.result) > maxJson)
              return finish("Output limit");
            JSON.parse(msg.result);
            completed.publish({ reads: count });
            return finish("", msg.result);
          }
          if (!msg.read || ++count > 100) return finish("Read limit");
          bytes += Buffer.byteLength(msg.read);
          if (bytes > 4194304) return finish("Bridge limit");
          const call = executeActionSchema.parse(JSON.parse(msg.read));
          if (!allowed.has(call.actionId)) return finish("Forbidden action");
          busy = true;
          const response = await executeAction(catalog, call);
          if (stopped) return;
          const first = response.content[0];
          if (response.isError || first?.type !== "text")
            return finish(`Read failed: ${call.actionId}`);
          bytes += Buffer.byteLength(first.text);
          if (bytes > 4194304) return finish("Bridge limit");
          JSON.parse(first.text);
          busy = false;
          child.send(first.text);
        } catch {
          finish("Invalid read or response");
        }
      },
    );
    child.send(request);
  });
}

export const codeAction = (catalog: Map<string, ActionTool>): ActionTool => [
  "testportal-code",
  "Run an async JavaScript body with params and await execute(actionId, args). Return JSON. Sequential suite, scenario history and manual run detail reads only.",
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
