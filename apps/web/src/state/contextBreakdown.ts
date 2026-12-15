import { WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

// Fork-only context breakdown; see CUSTOM_DEVELOPMENT.md.
export const contextBreakdownEnvironment = {
  /** Read when the breakdown opens and on demand: an estimate reads the whole conversation. */
  breakdown: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "thread:context-breakdown",
    tag: WS_METHODS.threadContextBreakdown,
    staleTimeMs: 2_000,
  }),
};
