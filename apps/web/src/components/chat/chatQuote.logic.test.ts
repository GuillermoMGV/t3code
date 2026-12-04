import type { Element } from "hast";
import { describe, expect, it } from "vite-plus/test";

import { markdownTree } from "../../markdown/wordsHast";
import { blockquotePlainText, latestAssistantMessageId } from "./chatQuote.logic";

function quoteText(source: string): string {
  const quote = markdownTree(source).children.find(
    (node): node is Element => node.type === "element" && node.tagName === "blockquote",
  );
  return blockquotePlainText(quote);
}

describe("blockquotePlainText", () => {
  it("keeps paragraphs and list items as plain text", () => {
    const source = [
      "Here is the comment:",
      "",
      "> Hi, fixed in **PRO-12**.",
      ">",
      "> - first",
      "> - second",
      "",
      "Anything else?",
    ].join("\n");
    expect(quoteText(source)).toBe("Hi, fixed in PRO-12.\n\n- first\n- second");
  });

  it("numbers ordered lists from their start and keeps soft line breaks", () => {
    expect(quoteText("> one\ntwo\n>\n> 3. a\n> 4. b")).toBe("one\ntwo\n\n3. a\n4. b");
  });

  it("returns nothing without a quote", () => {
    expect(blockquotePlainText(undefined)).toBe("");
  });
});

describe("latestAssistantMessageId", () => {
  it("finds the newest assistant message, skipping later user messages and other rows", () => {
    expect(
      latestAssistantMessageId([
        { kind: "message", message: { id: "a1", role: "assistant" } },
        { kind: "message", message: { id: "a2", role: "assistant" } },
        { kind: "work" },
        { kind: "message", message: { id: "u1", role: "user" } },
      ]),
    ).toBe("a2");
    expect(latestAssistantMessageId([{ kind: "work" }])).toBeNull();
  });
});
