import type { ThreadContextBreakdown } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildContextBreakdownView,
  formatBreakdownPercent,
  shortBreakdownLabel,
} from "./contextBreakdown.logic";

const estimate = (
  categories: ReadonlyArray<readonly [string, number]>,
): ThreadContextBreakdown => ({
  source: "estimate",
  measuredAt: "2026-12-14T10:00:00.000Z",
  model: null,
  totalTokens: null,
  maxTokens: null,
  categories: categories.map(([id, tokens]) => ({ id, name: id, tokens, kind: "used", items: [] })),
});

describe("buildContextBreakdownView", () => {
  it("gives what an estimate leaves unexplained to the system prompt and tools", () => {
    const view = buildContextBreakdownView(
      estimate([
        ["user_messages", 1_000],
        ["tool_calls", 5_000],
      ]),
      { usedTokens: 20_000, maxTokens: 200_000 },
    );
    expect(view.used.map(({ id, tokens, percent }) => [id, tokens, percent])).toEqual([
      ["system_and_tools", 14_000, 7],
      ["tool_calls", 5_000, 2.5],
      ["user_messages", 1_000, 0.5],
    ]);
    expect(view.rest.map(({ id, tokens }) => [id, tokens])).toEqual([["free_space", 180_000]]);
    expect(view).toMatchObject({ usedTokens: 20_000, maxTokens: 200_000 });
  });

  it("scales an estimate down to the tokens the agent reports", () => {
    const view = buildContextBreakdownView(
      estimate([
        ["user_messages", 10_000],
        ["tool_calls", 30_000],
      ]),
      { usedTokens: 20_000, maxTokens: null },
    );
    expect(view.used.map(({ id, tokens, percent }) => [id, tokens, percent])).toEqual([
      ["tool_calls", 15_000, 75],
      ["user_messages", 5_000, 25],
    ]);
    expect(view.rest).toEqual([]);
  });

  it("shows a provider's rows as counted, with deferred tools apart", () => {
    const view = buildContextBreakdownView(
      {
        source: "provider",
        measuredAt: "2026-12-14T10:00:00.000Z",
        model: "claude",
        totalTokens: 3_000,
        maxTokens: 100_000,
        categories: [
          { id: "messages", name: "Messages", tokens: 2_000, kind: "used", items: [] },
          { id: "skills", name: "Skills", tokens: 1_000, kind: "used", items: [] },
          {
            id: "mcp_tools_deferred",
            name: "MCP tools (deferred)",
            tokens: 50_000,
            kind: "deferred",
            items: [],
          },
          { id: "free_space", name: "Free space", tokens: 94_000, kind: "free", items: [] },
          {
            id: "autocompact_buffer",
            name: "Autocompact buffer",
            tokens: 3_000,
            kind: "buffer",
            items: [],
          },
        ],
      },
      { usedTokens: 9_999, maxTokens: 1 },
    );
    expect(view).toMatchObject({ usedTokens: 3_000, maxTokens: 100_000 });
    expect(view.used.map(({ id, percent }) => [id, percent])).toEqual([
      ["messages", 2],
      ["skills", 1],
    ]);
    expect(view.rest.map(({ id }) => id)).toEqual(["free_space", "autocompact_buffer"]);
    expect(view.deferred.map(({ id, color }) => [id, color])).toEqual([
      ["mcp_tools_deferred", null],
    ]);
  });
});

describe("labels", () => {
  it("formats small shares with a decimal and shortens file paths", () => {
    expect(formatBreakdownPercent(3.94, "en-US")).toBe("3.9%");
    expect(formatBreakdownPercent(87.6, "en-US")).toBe("88%");
    expect(formatBreakdownPercent(0, "en-US")).toBe("0%");
    expect(formatBreakdownPercent(0.002, "en-US")).toBe("<0.1%");
    expect(shortBreakdownLabel("C:\\Users\\me\\.claude\\CLAUDE.md")).toBe("…/.claude/CLAUDE.md");
    expect(shortBreakdownLabel("linear")).toBe("linear");
  });
});
