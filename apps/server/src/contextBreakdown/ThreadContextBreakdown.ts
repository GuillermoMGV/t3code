// Fork-only context breakdown; see CUSTOM_DEVELOPMENT.md.
import {
  type ThreadContextBreakdown,
  ThreadContextBreakdownError,
  type ThreadContextBreakdownInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import { readClaudeContextBreakdown } from "./claudeContextUsage.ts";
import { estimateContextCategories } from "./contextEstimate.ts";

const CLAUDE_DRIVER = "claudeAgent";

const unreadable = (cause: unknown) =>
  new ThreadContextBreakdownError({ detail: "Could not read the thread.", cause });

/**
 * What fills the thread's context window. Claude counts it itself; for every other agent it is
 * estimated from the stored conversation.
 */
export const readThreadContextBreakdown = Effect.fn("ThreadContextBreakdown.read")(function* (
  threads: Pick<ThreadManagementServiceShape, "getThreadRecords">,
  input: ThreadContextBreakdownInput,
) {
  const { thread, providerThreads } = yield* threads
    .getThreadRecords(input.threadId, ["providerThreads"])
    .pipe(Effect.mapError(unreadable));
  const active =
    providerThreads.find((candidate) => candidate.id === thread.activeProviderThreadId) ??
    providerThreads.at(-1);
  if (active?.driver === CLAUDE_DRIVER) {
    const measured = yield* readClaudeContextBreakdown(input.threadId);
    if (measured !== null) return measured;
  }
  const projection = yield* threads
    .getThreadRecords(input.threadId, ["runs", "turnItems"])
    .pipe(Effect.mapError(unreadable));
  return {
    source: "estimate",
    measuredAt: DateTime.formatIso(yield* DateTime.now),
    model: null,
    totalTokens: null,
    maxTokens: null,
    categories: estimateContextCategories(projection),
  } satisfies ThreadContextBreakdown;
});
