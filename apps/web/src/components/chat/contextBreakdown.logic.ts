// Fork-only context breakdown; see CUSTOM_DEVELOPMENT.md.
import type {
  ContextBreakdownCategory,
  ContextBreakdownItem,
  ThreadContextBreakdown,
} from "@t3tools/contracts";

export interface ContextBreakdownRow {
  readonly id: string;
  readonly name: string;
  readonly tokens: number;
  /** Share of the window, or of the used tokens when the window's size is unknown; 0 to 100. */
  readonly percent: number;
  /** Bar and dot color; null for rows outside the used part. */
  readonly color: string | null;
  readonly items: ReadonlyArray<ContextBreakdownItem>;
}

export interface ContextBreakdownView {
  readonly source: ThreadContextBreakdown["source"];
  readonly usedTokens: number;
  readonly maxTokens: number | null;
  readonly used: ReadonlyArray<ContextBreakdownRow>;
  /** Free space and the compaction reserve. */
  readonly rest: ReadonlyArray<ContextBreakdownRow>;
  /** Tool schemas loaded on demand: listed for awareness, outside the window. */
  readonly deferred: ReadonlyArray<ContextBreakdownRow>;
}

const COLORS: Readonly<Record<string, string>> = {
  messages: "bg-violet-500",
  user_messages: "bg-violet-500",
  assistant_messages: "bg-indigo-500",
  tool_calls: "bg-amber-500",
  reasoning: "bg-pink-500",
  subagents: "bg-teal-500",
  attachments: "bg-lime-500",
  compaction_summary: "bg-orange-500",
  plans: "bg-cyan-500",
  system_prompt: "bg-sky-500",
  system_and_tools: "bg-sky-500",
  system_tools: "bg-blue-500",
  mcp_tools: "bg-emerald-500",
  mcp_instructions: "bg-teal-500",
  custom_agents: "bg-rose-500",
  memory_files: "bg-orange-500",
  skills: "bg-amber-500",
};
const FALLBACK_COLORS = ["bg-fuchsia-500", "bg-cyan-500", "bg-lime-500", "bg-rose-500"];

const SYSTEM_AND_TOOLS_ID = "system_and_tools";

const bySize = (left: { tokens: number }, right: { tokens: number }) => right.tokens - left.tokens;

function scaled(category: ContextBreakdownCategory, factor: number): ContextBreakdownCategory {
  if (factor === 1) return category;
  return {
    ...category,
    tokens: Math.round(category.tokens * factor),
    items: category.items.map((item) => ({ ...item, tokens: Math.round(item.tokens * factor) })),
  };
}

/**
 * Rows to draw. A provider's breakdown is shown as counted. An estimate is fitted to the tokens
 * the agent reports as used: its rows are scaled down when they add up to more, and whatever they
 * leave unexplained is the system prompt and tool definitions, which the thread does not store.
 */
export function buildContextBreakdownView(
  breakdown: ThreadContextBreakdown,
  usage: { readonly usedTokens: number; readonly maxTokens: number | null },
): ContextBreakdownView {
  let categories = breakdown.categories;
  let usedTokens = breakdown.totalTokens ?? 0;
  let maxTokens = breakdown.maxTokens;
  if (breakdown.source === "estimate") {
    const estimated = categories.reduce((total, category) => total + category.tokens, 0);
    usedTokens = usage.usedTokens > 0 ? usage.usedTokens : estimated;
    maxTokens = usage.maxTokens;
    const factor = estimated > usedTokens && estimated > 0 ? usedTokens / estimated : 1;
    categories = categories.map((category) => scaled(category, factor));
    const explained = categories.reduce((total, category) => total + category.tokens, 0);
    if (usedTokens > explained) {
      categories = [
        ...categories,
        {
          id: SYSTEM_AND_TOOLS_ID,
          name: "System prompt, tools and the rest",
          tokens: usedTokens - explained,
          kind: "used",
          items: [],
        },
      ];
    }
    if (maxTokens !== null && maxTokens > usedTokens) {
      categories = [
        ...categories,
        {
          id: "free_space",
          name: "Free space",
          tokens: maxTokens - usedTokens,
          kind: "free",
          items: [],
        },
      ];
    }
  } else if (usedTokens === 0) {
    usedTokens = categories.reduce(
      (total, category) => total + (category.kind === "used" ? category.tokens : 0),
      0,
    );
  }

  const whole = maxTokens !== null && maxTokens > 0 ? maxTokens : usedTokens;
  let fallback = 0;
  const row = (category: ContextBreakdownCategory): ContextBreakdownRow => ({
    id: category.id,
    name: category.name,
    tokens: category.tokens,
    percent: whole > 0 ? Math.min(100, (category.tokens * 100) / whole) : 0,
    color:
      category.kind === "used"
        ? (COLORS[category.id] ?? FALLBACK_COLORS[fallback++ % FALLBACK_COLORS.length]!)
        : null,
    items: category.items,
  });
  const rows = (kinds: ReadonlyArray<ContextBreakdownCategory["kind"]>) =>
    categories
      .filter((category) => kinds.includes(category.kind) && category.tokens > 0)
      .sort(bySize)
      .map(row);
  return {
    source: breakdown.source,
    usedTokens,
    maxTokens: maxTokens !== null && maxTokens > 0 ? maxTokens : null,
    used: rows(["used"]),
    rest: rows(["free", "buffer"]),
    deferred: rows(["deferred"]),
  };
}

/** One decimal under 10%, so small rows do not all read "0%". */
export function formatBreakdownPercent(percent: number, locale: string | undefined): string {
  if (percent > 0 && percent < 0.05) return `<${(0.1).toLocaleString(locale)}%`;
  const digits = percent > 0 && percent < 10 ? 1 : 0;
  return `${percent.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

/** A file's last two path segments, enough to tell memory files apart in a narrow row. */
export function shortBreakdownLabel(label: string): string {
  if (!/[\\/]/.test(label)) return label;
  const segments = label.split(/[\\/]+/).filter((segment) => segment.length > 0);
  return segments.length <= 2 ? label : `…/${segments.slice(-2).join("/")}`;
}
