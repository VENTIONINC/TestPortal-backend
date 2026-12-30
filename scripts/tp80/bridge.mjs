// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod/v3";
import { runProgram } from "../../dist/src/mcp/codeMode.js";

export const ids = [
  "testportal-list-test-suite-scenarios",
  "testportal-list-test-scenario-manual-runs",
  "testportal-get-manual-test-run",
];

export function createBridge(forward) {
  return new Map(
    ids.map((actionId) => [
      actionId,
      [
        actionId,
        "Forward read",
        z.record(z.unknown()),
        (args) =>
          forward("testportal-execute-action", { actionId, arguments: args }),
      ],
    ]),
  );
}

export function validPath(mode, evidence) {
  const { directReads, programs, reads } = evidence;
  return mode === "direct"
    ? directReads > 0 && programs === 0
    : directReads === 0 && programs > 0 && reads > 0;
}

export async function clientProgram(input, bridge, evidence) {
  const text = await runProgram(input, bridge);
  evidence.programs++;
  return { content: [{ type: "text", text }] };
}
