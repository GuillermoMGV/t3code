import type { TrackerCommentMention } from "@t3tools/contracts";

// Fork-only mention handling for the ticket comment box; see CUSTOM_DEVELOPMENT.md.

export const MENTION_SEARCH_DEBOUNCE_MS = 250;
const MAX_MENTION_QUERY = 40;

/** The `@word` being typed just before the caret, or null when the caret is not in one. */
export function activeMention(
  text: string,
  caret: number,
): { readonly start: number; readonly query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) return null;
  const query = before.slice(at + 1);
  if (query.length > MAX_MENTION_QUERY || /\s/.test(query)) return null;
  // An `@` inside a word is an email address, not a mention.
  if (at > 0 && !/[\s([{"']/.test(before[at - 1]!)) return null;
  return { start: at, query };
}

/** Replaces the `@word` from `start` to the caret with `@Name ` and puts the caret after it. */
export function insertMention(
  text: string,
  start: number,
  caret: number,
  name: string,
): { readonly text: string; readonly caret: number } {
  const inserted = `@${name} `;
  const rest = text.slice(caret).replace(/^ /, "");
  return { text: `${text.slice(0, start)}${inserted}${rest}`, caret: start + inserted.length };
}

/** The picked mentions whose `@Name` is still in the text, once each. */
export function mentionsInBody(
  body: string,
  mentions: ReadonlyArray<TrackerCommentMention>,
): TrackerCommentMention[] {
  return mentions.filter(
    (mention, index) =>
      mentions.findIndex((other) => other.id === mention.id) === index &&
      body.includes(`@${mention.name}`),
  );
}
