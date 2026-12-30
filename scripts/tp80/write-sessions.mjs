// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { writeFile } from "node:fs/promises";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod/v3";
import { key } from "./fixture.mjs";

export async function compareSessions({
  call,
  code,
  batch,
  update,
  edits,
  reset,
  verify,
}) {
  const results = [];
  for (const mode of [
    "direct",
    "server",
    "batch",
    "batch",
    "server",
    "direct",
  ]) {
    await reset();
    const app = express();
    const path = "/" + crypto.randomUUID();
    const action = { direct: update, server: code, batch }[mode];
    let calls = 0;
    const fields = {
      scenarioId: z.string().uuid(),
      priority: z.enum(["low", "high"]),
      title: z.string(),
    };
    const schemas = {
      direct: { projectId: z.literal(key(11)), ...fields },
      server: { source: z.string().max(65536), params: z.record(z.unknown()) },
      batch: {
        projectId: z.literal(key(11)),
        edits: z.array(
          z.object({ ...fields, expectedRevision: z.literal(1) }).strict(),
        ),
      },
    };
    app.post(path, express.json({ limit: "1mb" }), async (req, res) => {
      const server = new McpServer({ name: "tp80", version: "1" });
      server.tool(
        "execute",
        "Apply the authorized fixture edits using " + action,
        schemas[mode],
        { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        async (input) => {
          calls++;
          return call(action, input);
        },
      );
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => void server.close());
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });
    const listener = app.listen(0, "127.0.0.1");
    await once(listener, "listening");
    try {
      const instruction = {
        direct: "Call execute once per scenario.",
        server:
          "Submit an async function body as source and a params object. Call await testportal.scenarios.updateMany({projectId,edits}), each edit contains scenarioId, title, priority, expectedRevision:1. Return the updated count.",
        batch:
          "Submit a single edits array with expectedRevision 1 on each edit.",
      }[mode];
      const task =
        "Use only tp80 execute. No shell, files or other tools. This disposable synthetic fixture approves exactly these edits. In project " +
        key(11) +
        " update the following IDs in order, numbered 1 to 12. Set title to Reviewed followed by a space and the number, priority low for odd numbers and high for even numbers. IDs: " +
        edits.map((e) => e.scenarioId).join(", ") +
        ". " +
        instruction +
        " Return only the integer count of completed edits.";
      const start = performance.now();
      const child = spawn(
        "codex",
        [
          "exec",
          "--ignore-user-config",
          "--ephemeral",
          "--skip-git-repo-check",
          "--json",
          "-C",
          "/private/tmp",
          "-c",
          'model_reasoning_effort="low"',
          "-c",
          'mcp_servers.tp80.url="http://127.0.0.1:' +
            listener.address().port +
            path +
            '"',
          task,
        ],
        { stdio: ["ignore", "pipe", "ignore"], timeout: 180000 },
      );
      let answer, usage, elapsed;
      for await (const line of createInterface({ input: child.stdout })) {
        const event = JSON.parse(line);
        if (
          event.type === "item.completed" &&
          event.item.type === "agent_message"
        )
          answer = event.item.text;
        if (event.type === "turn.completed") {
          usage = event.usage;
          elapsed = Math.round(performance.now() - start);
        }
      }
      if (!usage) throw Error("Session missing usage");
      const updated = await verify();
      const success =
        updated === edits.length && answer?.trim() === String(edits.length);
      const row = {
        mode,
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        mcp_calls: calls,
        elapsed_ms: elapsed,
      };
      console.log(row, updated, success);
      results.push({ row, updated, success });
    } finally {
      listener.close();
    }
  }
  await writeFile(
    new URL("write-sessions.json", import.meta.url),
    JSON.stringify(
      results.map((r) => r.row),
      null,
      2,
    ) + "\n",
  );
  await writeFile(
    new URL("write-evidence.json", import.meta.url),
    JSON.stringify(
      results.map(({ row, ...r }) => ({ mode: row.mode, ...r })),
      null,
      2,
    ) + "\n",
  );
}
