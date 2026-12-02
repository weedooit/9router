import { AsyncLocalStorage } from "node:async_hooks";

// Shared across the route, telemetry and console bundles in a server process.
export const privateInference = globalThis[Symbol.for("9router.privateInference")] ??= new AsyncLocalStorage();
