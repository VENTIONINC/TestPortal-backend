// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { key } from "./fixture.mjs";
import { clientProgram, createBridge, validPath } from "./bridge.mjs";

test("the benchmark client forwards the complete suite read through QuickJS", async (t) => {
  const actionId = "testportal-list-test-suite-scenarios";
  const args = { projectId: key(11), suiteId: key(21), page: 1, limit: 5 };
  const calls = [];
  const bridge = createBridge(async (name, input) => {
    calls.push({ name, input });
    return { content: [{ type: "text", text: '{"total":12}' }] };
  });
  const evidence = { programs: 0, reads: 0, directReads: 0 };
  const completed = channel("tp80.completed");
  const observe = ({ reads }) => {
    evidence.reads += reads;
  };
  completed.subscribe(observe);
  t.after(() => completed.unsubscribe(observe));
  const result = await clientProgram(
    {
      source: "return (await execute(params.actionId,params.args)).total",
      params: { actionId, args },
    },
    bridge,
    evidence,
  );
  assert.equal(result.content[0].text, "12");
  assert.deepEqual(calls, [
    { name: "testportal-execute-action", input: { actionId, arguments: args } },
  ]);
  assert.equal(validPath("agent", evidence), true);
});

test("direct fallback, empty programs and failed programs cannot earn program credit", () => {
  for (const mode of ["agent", "server"]) {
    for (const [directReads, programs, reads] of [
      [1, 0, 0],
      [1, 1, 1],
      [0, 1, 0],
      [0, 0, 1],
    ]) {
      assert.equal(validPath(mode, { directReads, programs, reads }), false);
    }
    assert.equal(
      validPath(mode, { directReads: 0, programs: 1, reads: 1 }),
      true,
    );
  }
});
