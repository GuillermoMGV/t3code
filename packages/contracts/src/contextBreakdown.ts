import * as Schema from "effect/Schema";

import { NonNegativeInt, ThreadId } from "./baseSchemas.ts";

// Fork-only context breakdown: what fills a thread's context window, by category.
// See CUSTOM_DEVELOPMENT.md.

/**
 * `used` rows occupy the window, `free` is what is left, `buffer` is the compaction reserve and
 * `deferred` rows are tool schemas the agent loads on demand: listed, but outside the window.
 */
export const ContextBreakdownKind = Schema.Literals(["used", "free", "buffer", "deferred"]);
export type ContextBreakdownKind = typeof ContextBreakdownKind.Type;

export const ContextBreakdownItem = Schema.Struct({
  label: Schema.String,
  tokens: NonNegativeInt,
  /** How many things the row adds up, such as an MCP server's tools. */
  count: Schema.optional(NonNegativeInt),
});
export type ContextBreakdownItem = typeof ContextBreakdownItem.Type;

export const ContextBreakdownCategory = Schema.Struct({
  /** Stable across providers and versions; clients pick the row's color from it. */
  id: Schema.String,
  name: Schema.String,
  tokens: NonNegativeInt,
  kind: ContextBreakdownKind,
  /** The row's largest contributors, largest first. */
  items: Schema.Array(ContextBreakdownItem),
});
export type ContextBreakdownCategory = typeof ContextBreakdownCategory.Type;

export const ThreadContextBreakdown = Schema.Struct({
  /**
   * `provider`: the agent's own count, which adds up to `totalTokens`. `estimate`: the thread's
   * stored conversation at four characters a token, since the agent reports no breakdown; the
   * client fits these rows into the used tokens it already knows.
   */
  source: Schema.Literals(["provider", "estimate"]),
  measuredAt: Schema.String,
  model: Schema.NullOr(Schema.String),
  totalTokens: Schema.NullOr(NonNegativeInt),
  maxTokens: Schema.NullOr(NonNegativeInt),
  categories: Schema.Array(ContextBreakdownCategory),
});
export type ThreadContextBreakdown = typeof ThreadContextBreakdown.Type;

export const ThreadContextBreakdownInput = Schema.Struct({ threadId: ThreadId });
export type ThreadContextBreakdownInput = typeof ThreadContextBreakdownInput.Type;

export class ThreadContextBreakdownError extends Schema.TaggedError<ThreadContextBreakdownError>()(
  "ThreadContextBreakdownError",
  {
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}
