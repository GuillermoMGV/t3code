// Fork-only context breakdown; see CUSTOM_DEVELOPMENT.md.
import type {
  ContextBreakdownCategory,
  ContextBreakdownItem,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";

import { turnItemsSinceContextBoundary } from "../orchestration-v2/contextBoundary.ts";

type EstimateProjection = Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "turnItems">;
type TurnItem = EstimateProjection["turnItems"][number];

const CHARS_PER_TOKEN = 4;
// What an image costs depends on its pixels, which the thread does not store.
const IMAGE_TOKENS = 1_500;
const MAX_BREAKDOWN_ITEMS = 30;

/** Characters of every string and key in a value, the way it would read as JSON. */
function textLength(value: unknown, depth = 0): number {
  if (typeof value === "string") return value.length;
  if (typeof value === "number" || typeof value === "boolean") return String(value).length;
  if (value === null || typeof value !== "object" || depth > 12) return 0;
  if (Array.isArray(value)) {
    let total = 0;
    for (const entry of value) total += textLength(entry, depth + 1);
    return total;
  }
  let total = 0;
  for (const [key, entry] of Object.entries(value)) {
    total += key.length + textLength(entry, depth + 1);
  }
  return total;
}

const tokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

export function largestItems(byLabel: ReadonlyMap<string, ContextBreakdownItem>) {
  return [...byLabel.values()]
    .filter((item) => item.tokens > 0)
    .sort((left, right) => right.tokens - left.tokens)
    .slice(0, MAX_BREAKDOWN_ITEMS);
}

interface Bucket {
  readonly name: string;
  chars: number;
  extraTokens: number;
  readonly items: Map<string, { chars: number; count: number }>;
}

const BUCKETS = {
  user_messages: "Your messages",
  assistant_messages: "Agent replies",
  reasoning: "Reasoning",
  tool_calls: "Tool calls and results",
  subagents: "Subagents",
  attachments: "Attachments",
  compaction_summary: "Compaction summary",
  plans: "Plans and task lists",
} as const;
type BucketId = keyof typeof BUCKETS;

/** A tool row's share: its bucket, the tool's name and the text the agent read or wrote. */
function toolUse(item: TurnItem): readonly [BucketId, string | null, number] | null {
  switch (item.type) {
    case "user_message":
      return ["user_messages", null, item.text.length + textLength(item.context)];
    case "assistant_message":
      return ["assistant_messages", null, item.text.length];
    case "reasoning":
      return ["reasoning", null, item.text.length];
    case "proposed_plan":
      return ["plans", null, item.markdown.length];
    case "todo_list":
      return ["plans", null, textLength(item.steps) + (item.explanation?.length ?? 0)];
    case "command_execution":
      return ["tool_calls", "Shell commands", item.input.length + (item.output?.length ?? 0)];
    case "file_change":
      return [
        "tool_calls",
        "File edits",
        item.fileName.length +
          (item.diffStr?.length ?? (item.oldStr?.length ?? 0) + (item.newStr?.length ?? 0)),
      ];
    case "file_search":
      return ["tool_calls", "File search", (item.pattern?.length ?? 0) + textLength(item.results)];
    case "web_search":
      return ["tool_calls", "Web search", textLength(item.patterns) + textLength(item.results)];
    case "dynamic_tool":
      return [
        "tool_calls",
        item.toolName ?? item.title ?? "Other tools",
        textLength(item.input) + textLength(item.output),
      ];
    case "subagent":
      return ["subagents", null, item.prompt.length + (item.result?.length ?? 0)];
    default:
      return null;
  }
}

/**
 * The conversation the active agent still holds, at four characters a token: rows since the last
 * `/clear` and the last compaction, without other agents' rows or a subagent's own work. Totals
 * are not fitted to the window; the client does that against the tokens the agent reports.
 */
export function estimateContextCategories(
  projection: EstimateProjection,
): ReadonlyArray<ContextBreakdownCategory> {
  const active = projection.thread.activeProviderThreadId;
  const kept = turnItemsSinceContextBoundary(projection).turnItems.filter(
    (item) => item.providerThreadId === null || active === null || item.providerThreadId === active,
  );
  let compaction: Extract<TurnItem, { type: "compaction" }> | undefined;
  for (const item of kept) {
    if (item.type === "compaction" && item.ordinal >= (compaction?.ordinal ?? 0)) {
      compaction = item;
    }
  }
  const subagentItems = new Set<string>();
  const subagentNodes = new Set<string>();
  for (const item of kept) {
    if (item.type !== "subagent") continue;
    subagentItems.add(item.id);
    subagentNodes.add(item.subagentId);
  }

  const buckets = new Map<BucketId, Bucket>();
  const bucket = (id: BucketId) => {
    let entry = buckets.get(id);
    if (entry === undefined) {
      entry = { name: BUCKETS[id], chars: 0, extraTokens: 0, items: new Map() };
      buckets.set(id, entry);
    }
    return entry;
  };
  if (compaction?.summary !== undefined) {
    bucket("compaction_summary").chars += compaction.summary.length;
  }
  for (const item of kept) {
    if (compaction !== undefined && item.ordinal <= compaction.ordinal) continue;
    const insideSubagent =
      item.type !== "subagent" &&
      ((item.parentItemId !== null && subagentItems.has(item.parentItemId)) ||
        (item.nodeId !== null && subagentNodes.has(item.nodeId)));
    if (insideSubagent) continue;
    const use = toolUse(item);
    if (use === null) continue;
    const [id, label, chars] = use;
    const entry = bucket(id);
    entry.chars += chars;
    if (label !== null) {
      const row = entry.items.get(label) ?? { chars: 0, count: 0 };
      row.chars += chars;
      row.count += 1;
      entry.items.set(label, row);
    }
    if (item.type === "user_message" || item.type === "assistant_message") {
      for (const attachment of item.attachments ?? []) {
        const attachments = bucket("attachments");
        if (attachment.type === "image") attachments.extraTokens += IMAGE_TOKENS;
        else attachments.chars += attachment.sizeBytes;
      }
    }
  }

  const categories: Array<ContextBreakdownCategory> = [];
  for (const [id, entry] of buckets) {
    const total = tokens(entry.chars) + entry.extraTokens;
    if (total === 0) continue;
    const items = new Map<string, ContextBreakdownItem>();
    for (const [label, row] of entry.items) {
      items.set(label, { label, tokens: tokens(row.chars), count: row.count });
    }
    categories.push({
      id,
      name: entry.name,
      tokens: total,
      kind: "used",
      items: largestItems(items),
    });
  }
  return categories.sort((left, right) => right.tokens - left.tokens);
}
