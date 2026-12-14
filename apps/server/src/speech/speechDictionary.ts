// Fork-only deterministic dictionary spellings; see CUSTOM_DEVELOPMENT.md.
import type { SpeechCustomWords } from "@t3tools/contracts";
import { resolveSpeechVocabulary } from "@t3tools/shared/speech";

// These scripts are written without spaces, so a neighbor in one of them still ends a word.
const UNSPACED_SCRIPTS = "\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}";
const WORD_CHARACTER = `[[\\p{L}\\p{M}\\p{N}\\p{Pc}]--[${UNSPACED_SCRIPTS}]]`;
const SPACE = "[\\t\\p{Zs}]";
// Between spoken words: spaces, or a hyphen or comma the recognizer or cleanup put there.
const WORD_GAP = `(?:${SPACE}*[\\-\\u2010\\u2011\\u2013\\u2014,]${SPACE}*|${SPACE}+)`;
// Where letters meet digits (QA2, "QA 2", "QA-2"): any of those, or nothing.
const DIGIT_GAP = `(?:${SPACE}*[\\-\\u2010\\u2011]?${SPACE}*)`;

/**
 * Removes accents one UTF-16 unit at a time, so offsets in the folded text match the original.
 * Spellings and transcripts both pass through it, so "Propertí" and "Properti" compare equal.
 */
function foldAccents(value: string): string {
  let folded = "";
  for (const character of value) {
    const base = character.normalize("NFD").replace(/\p{M}+/gu, "");
    folded += base.length === character.length ? base : character;
  }
  return folded;
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** One regex source per spelling; separators are flexible, letters match case-insensitively. */
function spellingPattern(spelling: string): string | undefined {
  const words = foldAccents(spelling)
    .split(/[\s\-‐‑–—]+/u)
    .filter(Boolean);
  if (words.length === 0) return undefined;
  return words
    .map((word) =>
      word
        .split(/(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u)
        .map((part) => escapePattern(part).replace(/['’]/gu, "['’]"))
        .join(DIGIT_GAP),
    )
    .join(WORD_GAP);
}

const compactLength = (spelling: string) => spelling.replace(/[\s\-,.]+/gu, "").length;

export type SpeechDictionaryReplacement = {
  readonly heard: string;
  readonly spelling: string;
  readonly term: string;
};

/**
 * Rewrites every dictionary term and alias to its term, whatever the model recognized.
 * Longer spellings win, so "Property QA2" beats "Property". Text between matches goes to `rest`.
 */
export function makeSpeechDictionaryRewriter(
  dictionary: SpeechCustomWords,
  rest: (text: string) => string = (text) => text,
) {
  const entries = dictionary
    .flatMap(({ term, aliases }) =>
      [term, ...aliases].flatMap((spelling) => {
        const source = spellingPattern(spelling);
        return source ? [{ spelling, term, source }] : [];
      }),
    )
    .sort((left, right) => compactLength(right.spelling) - compactLength(left.spelling));
  const pattern =
    entries.length > 0
      ? new RegExp(
          `(?<!${WORD_CHARACTER})(?:${entries.map(({ source }) => `(${source})`).join("|")})(?!${WORD_CHARACTER})`,
          "giv",
        )
      : undefined;
  return (text: string, onReplace?: (replacement: SpeechDictionaryReplacement) => void) => {
    if (!pattern) return rest(text);
    let output = "";
    let cursor = 0;
    for (const match of foldAccents(text).matchAll(pattern)) {
      const entry =
        entries[match.findIndex((group, index) => index > 0 && group !== undefined) - 1];
      if (!entry) continue;
      const heard = text.slice(match.index, match.index + match[0].length);
      output += rest(text.slice(cursor, match.index)) + entry.term;
      onReplace?.({ heard, spelling: entry.spelling, term: entry.term });
      cursor = match.index + match[0].length;
    }
    return output + rest(text.slice(cursor));
  };
}

/**
 * The environment's dictionary (Settings → Voice) applies to every recording, including ones from
 * clients that send none, such as the mobile app. Spellings the request already carries win.
 */
export function withEnvironmentDictionary(
  requested: SpeechCustomWords,
  environment: SpeechCustomWords,
): SpeechCustomWords {
  return resolveSpeechVocabulary({ project: requested, personal: environment }).speechCustomWords;
}
