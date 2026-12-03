/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import type { SalesforceExecuteAnonymousResult } from "@t3tools/contracts";

// Fork-only Execute Anonymous panel; see CUSTOM_DEVELOPMENT.md.

export const MAX_SCRIPT_HISTORY = 20;

/** Newest first, without duplicates, capped at `MAX_SCRIPT_HISTORY`. */
export function pushScriptHistory(history: ReadonlyArray<string>, script: string): string[] {
  const trimmed = script.trim();
  if (trimmed === "") return [...history];
  return [trimmed, ...history.filter((entry) => entry !== trimmed)].slice(0, MAX_SCRIPT_HISTORY);
}

// Each log event starts with "HH:MM:SS.s (nanos)|EVENT|"; lines without it continue the event.
const EVENT_START = /^\d{2}:\d{2}:\d{2}\.\d+ \(\d+\)\|([A-Z_]+)(?=\||$)/;

interface LogEvent {
  readonly name: string;
  /** The pipe-separated fields after the event name. */
  readonly fields: ReadonlyArray<string>;
  /** Lines after the event line, such as a multi-line debug message or a limit block. */
  readonly continuation: ReadonlyArray<string>;
}

function parseLogEvents(log: string): LogEvent[] {
  const events: Array<{ name: string; fields: string[]; continuation: string[] }> = [];
  for (const line of log.split(/\r?\n/)) {
    const event = EVENT_START.exec(line);
    if (event === null) {
      events.at(-1)?.continuation.push(line);
      continue;
    }
    events.push({
      name: event[1]!,
      fields: line.slice(event[0].length + 1).split("|"),
      continuation: [],
    });
  }
  return events;
}

/** The `System.debug` output of a log, one entry per call, as "[line] LEVEL message". */
export function debugOnlyLog(log: string): string {
  return parseLogEvents(log)
    .filter((event) => event.name === "USER_DEBUG")
    .map((event) => {
      // USER_DEBUG|[line]|LEVEL|message
      const [position = "", level = "", ...message] = event.fields;
      return [`${position} ${level} ${message.join("|")}`.trim(), ...event.continuation].join("\n");
    })
    .join("\n");
}

export interface LogQuery {
  /** The code unit that ran it: "Anonymous", a trigger name, a flow… */
  readonly unit: string;
  /** Line within that code unit; null when the log has none. */
  readonly line: number | null;
  readonly query: string;
  readonly rows: number | null;
}

export interface LogDml {
  readonly unit: string;
  readonly line: number | null;
  readonly operation: string;
  readonly object: string;
  readonly rows: number | null;
}

export interface LogLimit {
  readonly label: string;
  readonly used: number;
  readonly max: number;
}

export interface LogSummary {
  readonly queries: ReadonlyArray<LogQuery>;
  readonly dml: ReadonlyArray<LogDml>;
  /** The default namespace's limit usage, from the log's last `LIMIT_USAGE_FOR_NS`. */
  readonly limits: ReadonlyArray<LogLimit>;
  readonly debugCount: number;
  readonly exceptions: ReadonlyArray<string>;
}

const positionLine = (field: string | undefined) => {
  const match = /^\[(\d+)\]$/.exec(field ?? "");
  return match ? Number(match[1]) : null;
};

const namedNumber = (fields: ReadonlyArray<string>, name: string) => {
  const field = fields.find((item) => item.startsWith(`${name}:`));
  const value = field === undefined ? Number.NaN : Number(field.slice(name.length + 1));
  return Number.isFinite(value) ? value : null;
};

const namedText = (fields: ReadonlyArray<string>, name: string) =>
  fields.find((item) => item.startsWith(`${name}:`))?.slice(name.length + 1) ?? "";

/** A short name for a CODE_UNIT_STARTED event, such as "Anonymous" or "AccountTrigger". */
function codeUnitName(fields: ReadonlyArray<string>): string {
  // CODE_UNIT_STARTED|[EXTERNAL]|execute_anonymous_apex
  // CODE_UNIT_STARTED|[EXTERNAL]|01q…|AccountTrigger on Account trigger event BeforeInsert|…
  const name = fields[2] ?? fields[1] ?? "";
  if (name === "execute_anonymous_apex") return "Anonymous";
  return name.replace(/ on \w+ trigger event .*$/, "") || "Unknown";
}

// "  Number of SOQL queries: 1 out of 100" (CPU and heap say "Maximum ...").
const LIMIT_LINE = /^\s*(.+?):\s*(\d+)\s+out of\s+(\d+)/;

/** SOQL, DML, limit usage and errors of an execute-anonymous debug log. */
export function summarizeLog(log: string): LogSummary {
  const queries: Array<{ unit: string; line: number | null; query: string; rows: number | null }> =
    [];
  const units: string[] = [];
  const open: number[] = [];
  const dml: LogDml[] = [];
  let limits: LogLimit[] = [];
  let debugCount = 0;
  const exceptions: string[] = [];
  for (const event of parseLogEvents(log)) {
    const unit = units.at(-1) ?? "Anonymous";
    switch (event.name) {
      case "CODE_UNIT_STARTED":
        units.push(codeUnitName(event.fields));
        break;
      case "CODE_UNIT_FINISHED":
        units.pop();
        break;
      case "SOQL_EXECUTE_BEGIN":
        // SOQL_EXECUTE_BEGIN|[line]|Aggregations:0|SELECT ...
        open.push(queries.length);
        queries.push({
          unit,
          line: positionLine(event.fields[0]),
          query: event.fields.slice(2).join("|"),
          rows: null,
        });
        break;
      case "SOQL_EXECUTE_END": {
        const index = open.pop();
        if (index !== undefined) queries[index]!.rows = namedNumber(event.fields, "Rows");
        break;
      }
      case "DML_BEGIN":
        // DML_BEGIN|[line]|Op:Insert|Type:Account|Rows:1
        dml.push({
          unit,
          line: positionLine(event.fields[0]),
          operation: namedText(event.fields, "Op"),
          object: namedText(event.fields, "Type"),
          rows: namedNumber(event.fields, "Rows"),
        });
        break;
      case "LIMIT_USAGE_FOR_NS":
        if (event.fields[0] !== "(default)") break;
        limits = event.continuation.flatMap((line) => {
          const match = LIMIT_LINE.exec(line);
          return match ? [{ label: match[1]!, used: Number(match[2]), max: Number(match[3]) }] : [];
        });
        break;
      case "USER_DEBUG":
        debugCount += 1;
        break;
      case "EXCEPTION_THROWN":
      case "FATAL_ERROR":
        exceptions.push(
          [
            event.fields.filter((field) => positionLine(field) === null).join("|"),
            ...event.continuation,
          ]
            .join("\n")
            .trim(),
        );
        break;
    }
  }
  // A thrown exception logs both EXCEPTION_THROWN and FATAL_ERROR with the same text.
  return { queries, dml, limits, debugCount, exceptions: [...new Set(exceptions)] };
}

/** Limits worth showing: the usual suspects always, the rest only once something used them. */
export function visibleLimits(limits: ReadonlyArray<LogLimit>): LogLimit[] {
  const always =
    /^(Number of SOQL queries|Number of query rows|Number of DML statements|Number of DML rows|Maximum CPU time)$/;
  return limits.filter((limit) => always.test(limit.label) || limit.used > 0);
}

/** A short label for a limit, such as "SOQL queries" or "CPU time (ms)". */
export function limitLabel(label: string): string {
  if (label === "Maximum CPU time") return "CPU time (ms)";
  if (label === "Maximum heap size") return "Heap (bytes)";
  return label.replace(/^Number of /, "").replace(/^\w/, (char) => char.toUpperCase());
}

/** At or past 80% of the limit. */
export const isNearLimit = (limit: LogLimit) => limit.max > 0 && limit.used / limit.max >= 0.8;

/** The lines that contain every word of `query`, ignoring case. */
export function filterLogLines(text: string, query: string): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return text;
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const lower = line.toLowerCase();
      return words.every((word) => lower.includes(word));
    })
    .join("\n");
}

export interface ExecutionSummary {
  readonly tone: "success" | "error";
  readonly title: string;
  readonly detail: string | null;
}

export function executionSummary(result: SalesforceExecuteAnonymousResult): ExecutionSummary {
  const position =
    result.line === null
      ? ""
      : ` at line ${result.line}${result.column === null ? "" : `, column ${result.column}`}`;
  if (!result.compiled) {
    return {
      tone: "error",
      title: `Compile error${position}`,
      detail: result.compileProblem,
    };
  }
  if (!result.success) {
    return {
      tone: "error",
      title: `Exception${position}`,
      detail: [result.exceptionMessage, result.exceptionStackTrace]
        .filter((part) => part !== null)
        .join("\n"),
    };
  }
  return { tone: "success", title: "Executed successfully", detail: null };
}

/** The offset of a 1-based line and column in `text`, clamped to its length. */
export function textOffset(text: string, line: number, column: number | null): number {
  const lines = text.split("\n");
  let offset = 0;
  for (let index = 0; index < Math.min(line - 1, lines.length - 1); index += 1) {
    offset += lines[index]!.length + 1;
  }
  const lineLength = lines[Math.min(line - 1, lines.length - 1)]?.length ?? 0;
  return Math.min(offset + Math.min(Math.max((column ?? 1) - 1, 0), lineLength), text.length);
}
