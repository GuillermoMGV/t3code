import { describe, expect, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

import { claudeContextBreakdown } from "./claudeContextUsage.ts";
import { estimateContextCategories } from "./contextEstimate.ts";

type Projection = Parameters<typeof estimateContextCategories>[0];
type Item = OrchestrationV2ThreadProjection["turnItems"][number];

let ordinal = 0;
const item = (fields: Record<string, unknown>) =>
  ({
    id: `item-${++ordinal}`,
    runId: "run-1",
    nodeId: null,
    parentItemId: null,
    providerThreadId: "provider-thread-1",
    ordinal,
    attachments: [],
    ...fields,
  }) as unknown as Item;

const projection = (turnItems: ReadonlyArray<Item>) =>
  ({
    thread: { activeProviderThreadId: "provider-thread-1" },
    runs: [],
    turnItems,
  }) as unknown as Projection;

describe("estimateContextCategories", () => {
  it("splits the conversation the agent still holds by what wrote it", () => {
    const categories = estimateContextCategories(
      projection([
        item({ type: "user_message", text: "x".repeat(400) }),
        item({ type: "assistant_message", text: "x".repeat(800) }),
        item({ type: "command_execution", input: "x".repeat(40), output: "x".repeat(3_960) }),
        item({
          type: "dynamic_tool",
          toolName: "Read",
          input: { path: "abcd" },
          output: "x".repeat(1_992),
        }),
        // Another agent's rows left with the provider switch.
        item({ type: "assistant_message", text: "x".repeat(8_000), providerThreadId: "retired" }),
      ]),
    );
    expect(categories.map(({ id, tokens }) => [id, tokens])).toEqual([
      ["tool_calls", 1_500],
      ["assistant_messages", 200],
      ["user_messages", 100],
    ]);
    expect(categories[0]?.items).toEqual([
      { label: "Shell commands", tokens: 1_000, count: 1 },
      { label: "Read", tokens: 500, count: 1 },
    ]);
  });

  it("counts a compaction's summary instead of what it replaced, and skips a subagent's own work", () => {
    const before = [
      item({ type: "user_message", text: "x".repeat(40_000) }),
      item({ type: "compaction", summary: "x".repeat(2_000) }),
      item({ type: "user_message", text: "x".repeat(400) }),
    ];
    const subagent = item({
      type: "subagent",
      subagentId: "node-9",
      prompt: "x".repeat(40),
      result: "x".repeat(360),
    });
    const categories = estimateContextCategories(
      projection([
        ...before,
        subagent,
        item({ type: "command_execution", input: "x".repeat(4_000), nodeId: "node-9" }),
        item({ type: "assistant_message", text: "x".repeat(4_000), parentItemId: subagent.id }),
      ]),
    );
    expect(categories.map(({ id, tokens }) => [id, tokens])).toEqual([
      ["compaction_summary", 500],
      ["user_messages", 100],
      ["subagents", 100],
    ]);
  });
});

describe("claudeContextBreakdown", () => {
  it("keeps Claude's rows and groups what adds up to each", () => {
    const breakdown = claudeContextBreakdown(
      {
        categories: [
          { id: "mcp_tools", name: "MCP tools", tokens: 900, color: "cyan", kind: "used" },
          {
            id: "mcp_tools_deferred",
            name: "MCP tools (deferred)",
            tokens: 5_000,
            color: "x",
            kind: "deferred",
          },
          { id: "messages", name: "Messages", tokens: 2_000, color: "x", kind: "used" },
          // A CLI older than `id` and `kind`.
          { name: "Free space", tokens: 90_000, color: "x" },
          { name: "Autocompact buffer", tokens: 3_000, color: "x" },
        ],
        totalTokens: 2_900,
        maxTokens: 100_000,
        rawMaxTokens: 100_000,
        model: "claude-haiku",
        mcpTools: [
          { name: "mcp__linear__a", serverName: "linear", tokens: 400, isLoaded: true },
          { name: "mcp__linear__b", serverName: "linear", tokens: 500, isLoaded: true },
          { name: "mcp__slack__a", serverName: "slack", tokens: 5_000, isLoaded: false },
        ],
        memoryFiles: [],
        agents: [],
        messageBreakdown: {
          userMessageTokens: 300,
          assistantMessageTokens: 200,
          toolCallsByType: [{ name: "Read", callTokens: 100, resultTokens: 1_400 }],
        },
      } as unknown as Parameters<typeof claudeContextBreakdown>[0],
      "2026-12-14T10:00:00.000Z",
    );
    expect(breakdown).toMatchObject({ source: "provider", totalTokens: 2_900, maxTokens: 100_000 });
    expect(breakdown.categories.map(({ id, kind }) => [id, kind])).toEqual([
      ["mcp_tools", "used"],
      ["mcp_tools_deferred", "deferred"],
      ["messages", "used"],
      ["free_space", "free"],
      ["autocompact_buffer", "buffer"],
    ]);
    expect(breakdown.categories[0]?.items).toEqual([{ label: "linear", tokens: 900, count: 2 }]);
    expect(breakdown.categories[1]?.items).toEqual([{ label: "slack", tokens: 5_000, count: 1 }]);
    expect(breakdown.categories[2]?.items).toEqual([
      { label: "Tool: Read", tokens: 1_500 },
      { label: "Your messages", tokens: 300 },
      { label: "Agent replies", tokens: 200 },
    ]);
    // Exactly explained, so nothing is left to attribute to the CLI's own additions.
    expect(breakdown.categories[2]?.tokens).toBe(2_000);
  });
});
