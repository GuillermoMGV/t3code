import { describe, expect, it } from "vite-plus/test";

import { activeMention, insertMention, mentionsInBody } from "./issueCommentForm.logic";

describe("activeMention", () => {
  it.each([
    ["@", 1, { start: 0, query: "" }],
    ["hi @ad", 6, { start: 3, query: "ad" }],
    ["(@ad", 4, { start: 1, query: "ad" }],
    ["hi @ad there", 6, { start: 3, query: "ad" }],
  ] as const)("finds the mention in %j at %i", (text, caret, expected) => {
    expect(activeMention(text, caret)).toEqual(expected);
  });

  it.each([
    ["no at sign", "hello", 5],
    ["an email", "mail me@acme", 12],
    ["a finished mention", "@Ada Lovelace", 13],
  ] as const)("ignores %s", (_name, text, caret) => {
    expect(activeMention(text, caret)).toBeNull();
  });
});

describe("insertMention", () => {
  it("replaces the typed word and keeps one space before the rest", () => {
    expect(insertMention("hi @ad please", 3, 6, "Ada Lovelace")).toEqual({
      text: "hi @Ada Lovelace please",
      caret: 17,
    });
    expect(insertMention("@", 0, 1, "Ada")).toEqual({ text: "@Ada ", caret: 5 });
  });
});

describe("mentionsInBody", () => {
  it("keeps each mention still written in the text once", () => {
    const ada = { id: "1", name: "Ada" };
    const bob = { id: "2", name: "Bob" };
    expect(mentionsInBody("thanks @Ada", [ada, bob, ada])).toEqual([ada]);
  });
});
