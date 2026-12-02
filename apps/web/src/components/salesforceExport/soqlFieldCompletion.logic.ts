// Fork-only SOQL field autocomplete for the Salesforce Export panel; see CUSTOM_DEVELOPMENT.md.

import type { SalesforceFieldInfo } from "@t3tools/contracts";

/** The word around the caret that a field suggestion would replace. */
export interface SoqlFieldToken {
  readonly start: number;
  readonly end: number;
  /** The part before the caret, which suggestions match. */
  readonly prefix: string;
  /** The whole word, caret in the middle or not. */
  readonly word: string;
}

const MAX_FIELD_SUGGESTIONS = 50;

const CLAUSE_PATTERN =
  /\b(select|from|where|order\s+by|group\s+by|having|limit|offset|with|for|using\s+scope)\b/gi;
const FIELD_CLAUSES = new Set(["select", "where", "order by", "group by", "having"]);
// A word right after a comparison is a value, not a field.
const VALUE_POSITION = /(?:[=<>]|\b(?:like|in|includes|excludes))\s*$/i;
const SOQL_KEYWORDS = new Set([
  "and",
  "or",
  "not",
  "asc",
  "desc",
  "nulls",
  "first",
  "last",
  "like",
  "in",
  "includes",
  "excludes",
  "null",
  "true",
  "false",
  "from",
  "where",
  "order",
  "group",
  "by",
  "having",
  "limit",
  "offset",
]);

/**
 * The text before `end` at the outer query level: string literals and parenthesized subqueries
 * become spaces, so their words are not mistaken for clauses. Null when `end` itself sits inside
 * a string or a subquery, whose fields belong to another object.
 */
function outerTextBefore(soql: string, end: number): string | null {
  const subquery: boolean[] = [];
  let quoted = false;
  let outer = "";
  for (let index = 0; index < end; index += 1) {
    const char = soql[index]!;
    const hidden = quoted || subquery.includes(true);
    if (quoted) {
      if (char === "\\") {
        index += 1;
        outer += " ";
      } else if (char === "'") quoted = false;
    } else if (char === "'") quoted = true;
    else if (char === "(") subquery.push(/^\s*select\b/i.test(soql.slice(index + 1)));
    else if (char === ")") subquery.pop();
    outer += hidden || quoted ? " " : char;
  }
  return quoted || subquery.includes(true) ? null : outer;
}

/** The field-shaped word at the caret, or null where a field name does not belong. */
export function soqlFieldToken(soql: string, caret: number): SoqlFieldToken | null {
  const start = caret - (/\w*$/.exec(soql.slice(0, caret))?.[0].length ?? 0);
  const end = caret + (/^\w*/.exec(soql.slice(caret))?.[0].length ?? 0);
  const prefix = soql.slice(start, caret);
  if (!/^[A-Za-z]/.test(prefix) || soql[start - 1] === ".") return null;
  const outer = outerTextBefore(soql, start);
  if (outer === null || VALUE_POSITION.test(outer)) return null;
  const clause = [...outer.matchAll(CLAUSE_PATTERN)].at(-1)?.[1];
  if (clause === undefined || !FIELD_CLAUSES.has(clause.toLowerCase().replace(/\s+/g, " "))) {
    return null;
  }
  return { start, end, prefix, word: soql.slice(start, end) };
}

export function isSoqlKeyword(word: string): boolean {
  return SOQL_KEYWORDS.has(word.toLowerCase());
}

/**
 * Fields matching `prefix`: API names that start with it, then labels with a word that does,
 * then names and labels that merely contain it.
 */
export function matchSoqlFields(
  fields: ReadonlyArray<SalesforceFieldInfo>,
  prefix: string,
): SalesforceFieldInfo[] {
  const needle = prefix.toLowerCase();
  const ranked: Array<{ readonly field: SalesforceFieldInfo; readonly rank: number }> = [];
  for (const field of fields) {
    const name = field.name.toLowerCase();
    const label = field.label.toLowerCase();
    const rank = name.startsWith(needle)
      ? 0
      : label.split(/\W+/).some((word) => word.startsWith(needle))
        ? 1
        : name.includes(needle) || label.includes(needle)
          ? 2
          : -1;
    if (rank >= 0) ranked.push({ field, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.field.name.localeCompare(b.field.name));
  return ranked.slice(0, MAX_FIELD_SUGGESTIONS).map((entry) => entry.field);
}

/** The query with the token replaced by `name`, and where the caret goes. */
export function applySoqlField(
  soql: string,
  token: Pick<SoqlFieldToken, "start" | "end">,
  name: string,
): { readonly soql: string; readonly caret: number } {
  return {
    soql: `${soql.slice(0, token.start)}${name}${soql.slice(token.end)}`,
    caret: token.start + name.length,
  };
}
