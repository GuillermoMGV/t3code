import { describe, expect, it } from "vite-plus/test";

import {
  debugOnlyLog,
  executionSummary,
  filterLogLines,
  MAX_SCRIPT_HISTORY,
  pushScriptHistory,
  textOffset,
} from "./executeAnonymous.logic";

const LOG = [
  "62.0 APEX_CODE,DEBUG;DB,INFO",
  "Execute Anonymous: System.debug('one');",
  "12:00:00.1 (1000)|EXECUTION_STARTED",
  "12:00:00.1 (2000)|USER_DEBUG|[1]|DEBUG|one",
  "12:00:00.1 (3000)|SOQL_EXECUTE_BEGIN|[2]|Aggregations:0|SELECT Id FROM Account",
  "12:00:00.1 (4000)|USER_DEBUG|[3]|WARN|first line | with pipe",
  "second line",
  "12:00:00.1 (5000)|EXECUTION_FINISHED",
].join("\n");

const base = {
  type: "executeAnonymous",
  compiled: true,
  success: true,
  line: null,
  column: null,
  compileProblem: null,
  exceptionMessage: null,
  exceptionStackTrace: null,
  debugLog: "",
  debugLogTruncated: false,
} as const;

describe("debugOnlyLog", () => {
  it("keeps System.debug calls with their line, level and multi-line message", () => {
    expect(debugOnlyLog(LOG)).toBe("[1] DEBUG one\n[3] WARN first line | with pipe\nsecond line");
    expect(debugOnlyLog("62.0 APEX_CODE,DEBUG")).toBe("");
  });
});

describe("filterLogLines", () => {
  it("keeps lines with every word, ignoring case", () => {
    expect(filterLogLines(LOG, "user_debug warn")).toBe(
      "12:00:00.1 (4000)|USER_DEBUG|[3]|WARN|first line | with pipe",
    );
    expect(filterLogLines("a\nb", "  ")).toBe("a\nb");
  });
});

describe("executionSummary", () => {
  it("names compile errors and exceptions with their position", () => {
    expect(executionSummary(base)).toEqual({
      tone: "success",
      title: "Executed successfully",
      detail: null,
    });
    expect(
      executionSummary({
        ...base,
        compiled: false,
        success: false,
        line: 2,
        column: 5,
        compileProblem: "Unexpected token 'x'.",
      }),
    ).toEqual({
      tone: "error",
      title: "Compile error at line 2, column 5",
      detail: "Unexpected token 'x'.",
    });
    expect(
      executionSummary({
        ...base,
        success: false,
        line: 1,
        exceptionMessage: "System.NullPointerException: Attempt to de-reference a null object",
        exceptionStackTrace: "AnonymousBlock: line 1, column 1",
      }),
    ).toEqual({
      tone: "error",
      title: "Exception at line 1",
      detail:
        "System.NullPointerException: Attempt to de-reference a null object\nAnonymousBlock: line 1, column 1",
    });
  });
});

describe("pushScriptHistory", () => {
  it("puts the newest first without duplicates and caps the list", () => {
    expect(pushScriptHistory(["b", "a"], " a ")).toEqual(["a", "b"]);
    expect(pushScriptHistory(["a"], "  ")).toEqual(["a"]);
    const full = Array.from({ length: MAX_SCRIPT_HISTORY }, (_, index) => `s${index}`);
    expect(pushScriptHistory(full, "new")).toHaveLength(MAX_SCRIPT_HISTORY);
  });
});

describe("textOffset", () => {
  it("maps a 1-based line and column to an offset, clamped to the text", () => {
    expect(textOffset("ab\ncd\nef", 2, 2)).toBe(4);
    expect(textOffset("ab\ncd", 2, null)).toBe(3);
    expect(textOffset("ab\ncd", 9, 9)).toBe(5);
  });
});
