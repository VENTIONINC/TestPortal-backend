// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { getQuickJS } from "quickjs-emscripten";

process.once("message", async (message: string) => {
  try {
    const { source, params } = JSON.parse(message);
    const vm = (await getQuickJS()).newContext();
    vm.runtime.setMemoryLimit(32 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    function pump() {
      while (vm.runtime.hasPendingJob())
        vm.unwrapResult(vm.runtime.executePendingJobs());
    }
    const bridge = vm.newFunction("read", (handle) => {
      const request = vm.getString(handle);
      if (Buffer.byteLength(request) > 4194304) {
        process.send?.({ error: "Bridge limit" });
        return vm.undefined;
      }
      const pending = vm.newPromise();
      process.once("message", (reply: string) => {
        try {
          vm.newString(reply).consume((value) => pending.resolve(value));
          pending.dispose();
          pump();
        } catch {
          process.send?.({ error: "Worker failed" });
        }
      });
      process.send?.({ read: request });
      return pending.handle;
    });
    vm.setProp(vm.global, "read", bridge);
    bridge.dispose();
    const program = `(async (params, execute) => {
      ${source}
    })(JSON.parse(${JSON.stringify(JSON.stringify(params))}),
      async (actionId,args)=>JSON.parse(await read(JSON.stringify({actionId,arguments:args}))))
      .then(value=>JSON.stringify(value))`;
    const promise = vm.unwrapResult(vm.evalCode(program));
    const result = vm.resolvePromise(promise);
    pump();
    const value = vm.unwrapResult(await result);
    if (vm.typeof(value) !== "string") throw Error("Expected JSON");
    const json = vm.getString(value);
    if (Buffer.byteLength(json) > 65536) throw Error("Output limit");
    process.send?.({ result: json });
  } catch (error) {
    process.send?.({
      error:
        error instanceof Error ? error.message.slice(0, 256) : "Program failed",
    });
  }
});
