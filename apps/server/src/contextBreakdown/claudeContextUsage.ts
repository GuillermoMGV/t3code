// Fork-only context breakdown; see CUSTOM_DEVELOPMENT.md.
import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type {
  ContextBreakdownCategory,
  ContextBreakdownItem,
  ThreadContextBreakdown,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { largestItems } from "./contextEstimate.ts";

/** The part of the SDK's `Query` this needs; test doubles of it have no `getContextUsage`. */
export interface ClaudeContextUsageRuntime {
  readonly getContextUsage?: (options?: {
    detail?: "summary" | "full";
  }) => Promise<SDKControlGetContextUsageResponse>;
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

function addItem(
  items: Map<string, Map<string, ContextBreakdownItem>>,
  category: string,
  label: string,
  tokens: unknown,
  counted = false,
) {
  let rows = items.get(category);
  if (rows === undefined) {
    rows = new Map();
    items.set(category, rows);
  }
  const row = rows.get(label);
  rows.set(label, {
    label,
    tokens: (row?.tokens ?? 0) + count(tokens),
    ...(counted ? { count: (row?.count ?? 0) + 1 } : {}),
  });
}

/** Claude's `/context` report as rows: its categories, each with what adds up to it. */
export function claudeContextBreakdown(
  usage: SDKControlGetContextUsageResponse,
  measuredAt: string,
): ThreadContextBreakdown {
  const items = new Map<string, Map<string, ContextBreakdownItem>>();
  for (const tool of usage.mcpTools ?? []) {
    addItem(
      items,
      tool.isLoaded === false ? "mcp_tools_deferred" : "mcp_tools",
      tool.serverName,
      tool.tokens,
      true,
    );
  }
  for (const server of usage.mcpInstructions ?? []) {
    addItem(items, "mcp_instructions", server.serverName, server.tokens);
  }
  for (const tool of usage.systemTools ?? []) {
    addItem(items, "system_tools", tool.name, tool.tokens);
  }
  for (const tool of usage.deferredBuiltinTools ?? []) {
    if (!tool.isLoaded) addItem(items, "system_tools_deferred", tool.name, tool.tokens);
  }
  for (const section of usage.systemPromptSections ?? []) {
    addItem(items, "system_prompt", section.name, section.tokens);
  }
  for (const file of usage.memoryFiles ?? []) {
    addItem(items, "memory_files", file.path, file.tokens);
  }
  for (const agent of usage.agents ?? []) {
    addItem(items, "custom_agents", agent.agentType, agent.tokens);
  }
  for (const skill of usage.skills?.skillFrontmatter ?? []) {
    addItem(items, "skills", skill.name, skill.tokens);
  }
  // Its attachment rows are the CLI's own injected context, which other categories already count.
  const messages = usage.messageBreakdown;
  if (messages !== undefined) {
    addItem(items, "messages", "Your messages", messages.userMessageTokens);
    addItem(items, "messages", "Agent replies", messages.assistantMessageTokens);
    for (const tool of messages.toolCallsByType ?? []) {
      addItem(
        items,
        "messages",
        `Tool: ${tool.name}`,
        count(tool.callTokens) + count(tool.resultTokens),
      );
    }
  }

  const categories: Array<ContextBreakdownCategory> = [];
  for (const category of usage.categories ?? []) {
    const id = category.id ?? slug(category.name);
    const kind =
      category.kind ??
      (category.isDeferred
        ? "deferred"
        : id === "free_space"
          ? "free"
          : id.endsWith("_buffer")
            ? "buffer"
            : "used");
    const rows = items.get(id) ?? new Map<string, ContextBreakdownItem>();
    if (id === "messages" && rows.size > 0) {
      // Reminders and the tool, skill and agent listings the CLI adds to the conversation itself.
      let explained = 0;
      for (const row of rows.values()) explained += row.tokens;
      addItem(items, id, "Added by Claude Code", count(category.tokens) - explained);
    }
    categories.push({
      id,
      name: category.name,
      tokens: count(category.tokens),
      kind,
      items: largestItems(items.get(id) ?? rows),
    });
  }
  return {
    source: "provider",
    measuredAt,
    model: typeof usage.model === "string" ? usage.model : null,
    totalTokens: count(usage.totalTokens),
    maxTokens: count(usage.rawMaxTokens) || count(usage.maxTokens) || null,
    categories,
  };
}

interface Entry {
  runtime: WeakRef<ClaudeContextUsageRuntime>;
  /** A turn is running, so the last measurement is behind the conversation. */
  busy: boolean;
  snapshot: ThreadContextBreakdown | null;
}

// The newest CLI of each thread and what it last measured. Measurements outlive their CLI, which
// closes minutes after a turn while the conversation it counted stays as it was.
const entries = new Map<string, Entry>();
const MAX_ENTRIES = 300;

const measure = (entry: Entry, runtime: ClaudeContextUsageRuntime) =>
  // The summary answers from the last response and local estimates, without API calls.
  runtime.getContextUsage?.({ detail: "summary" }).then((usage) => {
    entry.snapshot = claudeContextBreakdown(usage, DateTime.formatIso(DateTime.nowUnsafe()));
    return entry.snapshot;
  }) ?? Promise.resolve(null);

/** Called for every message of a thread's CLI: each finished turn leaves a fresh measurement. */
export function noteClaudeQueryMessage(
  input: { readonly threadId: string; readonly untracked?: true },
  runtime: ClaudeContextUsageRuntime,
  message: { readonly type: string },
): void {
  if (input.untracked || typeof runtime.getContextUsage !== "function") return;
  let entry = entries.get(input.threadId);
  if (entry?.runtime.deref() !== runtime) {
    entry = { runtime: new WeakRef(runtime), busy: true, snapshot: entry?.snapshot ?? null };
    entries.delete(input.threadId);
    entries.set(input.threadId, entry);
    if (entries.size > MAX_ENTRIES) {
      for (const oldest of entries.keys()) {
        entries.delete(oldest);
        break;
      }
    }
  }
  if (message.type === "result") {
    entry.busy = false;
    measure(entry, runtime).catch(() => undefined);
  } else if (message.type === "assistant") {
    entry.busy = true;
  }
}

/**
 * The thread's Claude breakdown: measured now while a turn runs, otherwise as its last turn left
 * it. Null before the thread's first Claude turn since the server started.
 */
export const readClaudeContextBreakdown = Effect.fn("ClaudeContextUsage.read")(function* (
  threadId: string,
) {
  const entry = entries.get(threadId);
  if (entry === undefined) return null;
  const runtime = entry.runtime.deref();
  if (!entry.busy || runtime === undefined) return entry.snapshot;
  const live = yield* Effect.promise(() => measure(entry, runtime).catch(() => null)).pipe(
    Effect.timeoutOrElse({ duration: "4 seconds", orElse: () => Effect.succeed(null) }),
  );
  // A CLI that no longer answers was closed mid-turn: stop asking it.
  if (live === null) entry.busy = false;
  return live ?? entry.snapshot;
});
