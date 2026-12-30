// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { database, key } from "./fixture.mjs";
import { summary, recovered } from "./expected.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { createInterface } from "node:readline";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod/v3";
Object.assign(process.env, {
  DATABASE_URL: database,
  JWT_SECRET: crypto.randomUUID(),
  MCP_SECRET: crypto.randomUUID(),
  AUTH_PROVIDER: "local",
  NODE_ENV: "development",
  TP80_CODE: "0",
});
const { default: router } = await import("../../dist/src/mcp/server.js");
const { generateMcpToken } = await import("../../dist/src/lib/mcp-token.js");
const { dbClient: db } = await import("../../dist/prisma/client.js");
import { ids, createBridge, clientProgram, validPath } from "./bridge.mjs";
import { channel } from "node:diagnostics_channel";
const completed = channel("tp80.completed");
const id = key(1);
const token = generateMcpToken(id, process.env.MCP_SECRET);
const { mcpToken } = await db.user.findUniqueOrThrow({
  where: { id },
  select: { mcpToken: true },
});
if (mcpToken) throw Error("Expected fresh fixture");
const listen = async (app) => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
};
const url = (s) => "http://127.0.0.1:" + s.address().port;
const api = await listen(express().use("/api", router));
const prompts = [
  'Return {"total":number,"passed":number,"failed":number,"missing":number,"failures":[{"key":"TMS-N","link":"/manual-test-runs/<runId>"}]} for latest outcomes. Include each latest failure in numeric key order.',
  "Return a JSON array of scenario keys in numeric order where the latest result passed and an earlier run failed.",
];
const modes = ["direct", "agent", "server"];
const instructions = {
  direct:
    "Make every read individually through MCP Execute. Do not use any code tool.",
  agent:
    "Use the client_program tool for your JavaScript. It accepts source (async function body) and params. Use sequential await execute(actionId,args) returning decoded JSON.",
  server:
    "Find testportal-code and use it via Execute for your JavaScript. Use sequential await execute(actionId,args) returning decoded JSON.",
};
async function session(mode, index) {
  process.env.TP80_CODE = mode === "server" ? "1" : "0";
  const client = new Client({ name: "tp80", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url(api) + "/api/v2/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  let calls = 0;
  const forward = async (name, args) => {
    calls++;
    return client.callTool({ name, arguments: args });
  };
  const evidence = { directReads: 0, programs: 0, reads: 0 };
  const record = ({ reads }) => {
    evidence.reads += reads;
  };
  completed.subscribe(record);
  const bridge = createBridge(forward);
  const app = express();
  const path = "/" + crypto.randomUUID();
  app.post(path, express.json({ limit: "2mb" }), async (req, res) => {
    const server = new McpServer({ name: "tp80", version: "1" });
    server.tool(
      "find",
      "Find action schema by actionId",
      { actionId: z.string() },
      { readOnlyHint: true, openWorldHint: false },
      (a) => forward("testportal-find-action", a),
    );
    if (mode !== "agent")
      server.tool(
        "execute",
        "Execute an action",
        {
          actionId:
            mode === "server" ? z.literal("testportal-code") : z.enum(ids),
          arguments: z.record(z.unknown()),
        },
        { readOnlyHint: true, openWorldHint: false },
        async (a) => {
          if (a.actionId !== "testportal-code") evidence.directReads++;
          const result = await forward("testportal-execute-action", a);
          if (a.actionId === "testportal-code" && !result.isError)
            evidence.programs++;
          return result;
        },
      );
    if (mode === "agent")
      server.tool(
        "client_program",
        "Local async JS body returning JSON",
        { source: z.string(), params: z.record(z.unknown()) },
        { readOnlyHint: true, openWorldHint: false },
        (a) => clientProgram(a, bridge, evidence),
      );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const gateway = await listen(app);
  try {
    const task = `Use only tp80 MCP, no shell or files. Project ${key(11)} suite ${key(21)}. Find each action schema by exact ID before using: ${ids.join(", ")}. Page suite with limit 5, read each scenario history with show all, get each distinct run once (cache). Suite scenarios have id and scenarioKey, histories have runs with id, details have scenarios with sourceScenarioId,result,resultAt. Latest by resultAt then higher run UUID. No snapshot means missing. ${prompts[index]} Output only JSON.`;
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
        'mcp_servers.tp80.url="' + url(gateway) + path + '"',
        "-c",
        'developer_instructions="' + instructions[mode] + '"',
        task,
      ],
      { stdio: ["ignore", "pipe", "ignore"], timeout: 180000 },
    );
    let answer, usage, elapsed;
    for await (const line of createInterface({ input: child.stdout })) {
      const event = JSON.parse(line);
      if (process.argv.includes("--pilot"))
        console.log(
          event.type,
          event.item?.type,
          event.item?.tool,
          calls,
          event.item?.error?.message?.slice(0, 120),
        );
      if (
        event.type === "item.completed" &&
        event.item.type === "agent_message"
      )
        answer = event.item.text;
      if (event.type === "turn.completed") {
        usage = event.usage;
        elapsed = Math.round(performance.now() - start);
      }
      if (event.type === "turn.failed")
        console.error(event.error.message.slice(0, 160));
    }
    if (!usage || !calls) throw Error("Missing usage or MCP calls");
    let success = false;
    try {
      success = isDeepStrictEqual(
        JSON.parse(answer.replace(/^\x60{3}(json)?|\x60{3}$/g, "")),
        index === 0 ? summary : recovered,
      );
    } catch {
      // An unparseable answer counts as a failed attempt.
    }
    const pathVerified = validPath(mode, evidence);
    success = success && pathVerified;
    const row = {
      mode,
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      mcp_calls: calls,
      elapsed_ms: elapsed,
    };
    console.log(index, row, success);
    return {
      row,
      proof: { mode, ...evidence, pathVerified, success },
      success,
    };
  } finally {
    completed.unsubscribe(record);
    gateway.close();
    await client.close();
  }
}
async function main() {
  await db.user.update({ where: { id }, data: { mcpToken: token } });
  try {
    const proofs = [];
    const scores = { direct: 0, agent: 0, server: 0 };
    for (let i = 0; i < 2; i++) {
      const rows = [];
      for (let j = 0; j < 6; j++) {
        const mode = modes[(j + i + Math.floor(j / 3)) % 3];
        const { row, success, proof } = await session(mode, i);
        rows.push(row);
        proofs.push({ prompt: i, ...proof });
        scores[mode] += Number(success);
        if (process.argv.includes("--pilot")) return;
        await writeFile(
          new URL("evidence.json", import.meta.url),
          JSON.stringify(proofs, null, 2) + "\n",
        );
        await writeFile(
          new URL(i ? "recovered.json" : "summary.json", import.meta.url),
          JSON.stringify(rows, null, 2) + "\n",
        );
      }
      console.log("cumulative", scores);
    }
  } finally {
    process.env.TP80_CODE = "0";
    await db.user.updateMany({
      where: { id, mcpToken: token },
      data: { mcpToken: null },
    });
    await db.$disconnect();
    api.close();
  }
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e.message.slice(0, 300));
    process.exit(1);
  });
