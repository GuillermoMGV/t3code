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

/** The `System.debug` output of a log, one entry per call, as "[line] LEVEL message". */
export function debugOnlyLog(log: string): string {
  const entries: string[] = [];
  let current: string[] | null = null;
  for (const line of log.split(/\r?\n/)) {
    const event = EVENT_START.exec(line);
    if (event === null) {
      current?.push(line);
      continue;
    }
    if (current !== null) entries.push(current.join("\n"));
    current = null;
    if (event[1] !== "USER_DEBUG") continue;
    // USER_DEBUG|[line]|LEVEL|message
    const [, position = "", level = "", ...message] = line.slice(event[0].length).split("|");
    current = [`${position} ${level} ${message.join("|")}`.trim()];
  }
  if (current !== null) entries.push(current.join("\n"));
  return entries.join("\n");
}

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
