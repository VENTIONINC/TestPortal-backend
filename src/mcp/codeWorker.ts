// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { getQuickJS } from "quickjs-emscripten";

process.once("message", async (message: string) => {
  try {
    const { source, params, methods } = JSON.parse(message);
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
    const program = `((bridge, methods, body) => {
        delete globalThis.read;
        const sdk = Object.create(null);
        for (const method of methods) {
          const [group, name] = method.split(".");
          sdk[group] ??= Object.create(null);
          sdk[group][name] = async (args) => {
            const result = JSON.parse(await bridge(JSON.stringify({method,args})));
            const first = result.content[0];
            if (result.isError) {
              const error = new Error(first?.text || "SDK method failed: " + method);
              error.result = result;
              throw error;
            }
            if (result.structuredContent !== undefined) return result.structuredContent;
            if (result.content.length !== 1 || first.type !== "text") return result;
            try { return JSON.parse(first.text); } catch { return first.text; }
          };
        }
        for(const group of Object.values(sdk)) Object.freeze(group);
        return body(JSON.parse(${JSON.stringify(JSON.stringify(params))}),Object.freeze(sdk));
      })(read,${JSON.stringify(methods)},async (params,testportal) => {
          ${source}
      }).then(value=>JSON.stringify(value))`;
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
