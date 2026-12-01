import { describe, expect, it } from "vite-plus/test";

import {
  debugOnlyLog,
  executionSummary,
  filterLogLines,
  limitLabel,
  MAX_SCRIPT_HISTORY,
  pushScriptHistory,
  summarizeLog,
  textOffset,
  visibleLimits,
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

describe("summarizeLog", () => {
  it("counts SOQL and DML with their rows and reads the default namespace's limits", () => {
    const log = [
      "62.0 APEX_CODE,DEBUG;DB,INFO",
      "12:00:00.1 (0)|CODE_UNIT_STARTED|[EXTERNAL]|execute_anonymous_apex",
      "12:00:00.1 (1)|SOQL_EXECUTE_BEGIN|[1]|Aggregations:0|SELECT Id FROM Account WHERE Name = 'a|b'",
      "12:00:00.1 (2)|SOQL_EXECUTE_END|[1]|Rows:5",
      "12:00:00.1 (3)|DML_BEGIN|[2]|Op:Insert|Type:Contact|Rows:3",
      "12:00:00.1 (3)|CODE_UNIT_STARTED|[EXTERNAL]|01q000000000001|ContactTrigger on Contact trigger event BeforeInsert|__sfdc_trigger/ContactTrigger",
      "12:00:00.1 (3)|SOQL_EXECUTE_BEGIN|[4]|Aggregations:0|SELECT Id FROM Account",
      "12:00:00.1 (3)|SOQL_EXECUTE_END|[4]|Rows:1",
      "12:00:00.1 (3)|CODE_UNIT_FINISHED|ContactTrigger on Contact trigger event BeforeInsert|__sfdc_trigger/ContactTrigger",
      "12:00:00.1 (4)|DML_END|[2]",
      "12:00:00.1 (5)|USER_DEBUG|[3]|DEBUG|done",
      "12:00:00.1 (6)|EXCEPTION_THROWN|[4]|System.QueryException: List has no rows",
      "12:00:00.1 (7)|FATAL_ERROR|System.QueryException: List has no rows",
      "12:00:00.1 (8)|LIMIT_USAGE_FOR_NS|ns1|",
      "  Number of SOQL queries: 9 out of 100",
      "12:00:00.1 (9)|CUMULATIVE_LIMIT_USAGE",
      "12:00:00.1 (10)|LIMIT_USAGE_FOR_NS|(default)|",
      "  Number of SOQL queries: 1 out of 100",
      "  Number of DML statements: 1 out of 150",
      "  Maximum CPU time: 85 out of 10000",
      "  Number of callouts: 0 out of 100",
      "  Number of future calls: 0 out of 50",
      "12:00:00.1 (11)|CUMULATIVE_LIMIT_USAGE_END",
    ].join("\n");
    const summary = summarizeLog(log);
    expect(summary.queries).toEqual([
      { unit: "Anonymous", line: 1, query: "SELECT Id FROM Account WHERE Name = 'a|b'", rows: 5 },
      { unit: "ContactTrigger", line: 4, query: "SELECT Id FROM Account", rows: 1 },
    ]);
    expect(summary.dml).toEqual([
      { unit: "Anonymous", line: 2, operation: "Insert", object: "Contact", rows: 3 },
    ]);
    expect(summary.debugCount).toBe(1);
    expect(summary.exceptions).toEqual(["System.QueryException: List has no rows"]);
    expect(summary.limits).toEqual([
      { label: "Number of SOQL queries", used: 1, max: 100 },
      { label: "Number of DML statements", used: 1, max: 150 },
      { label: "Maximum CPU time", used: 85, max: 10000 },
      { label: "Number of callouts", used: 0, max: 100 },
      { label: "Number of future calls", used: 0, max: 50 },
    ]);
    expect(visibleLimits(summary.limits).map((limit) => limitLabel(limit.label))).toEqual([
      "SOQL queries",
      "DML statements",
      "CPU time (ms)",
    ]);
  });
});
