import { describe, expect, it } from "vite-plus/test";

import { makeSpeechTextCorrector, normalizeSpeechCustomWords } from "./customWords.ts";
import { removeSpeechFillerWords } from "./fillerWords.ts";
import {
  makeSpeechDictionaryRewriter,
  type SpeechDictionaryReplacement,
  withEnvironmentDictionary,
} from "./speechDictionary.ts";

// Same shape as a real work dictionary: a brand respelled, environments named after it, and
// multi-word aliases that spell out how the model mishears them.
const dictionary = [
  { term: "Acmi", aliases: ["Acme"] },
  { term: "Volvex", aliases: ["Volvo"] },
  { term: "ZENO", aliases: [] },
  { term: "ZENO PROD", aliases: ["Zeno Product"] },
  { term: "Volvex CLAIM", aliases: ["Volvo Claim", "Volvo Clean"] },
  { term: "Acmi PROD", aliases: ["Acme Prod", "Acme Product"] },
  {
    term: "Acmi QA2",
    aliases: ["Acme Kiway Two", "Acme QA2", "Acme QA Two", "Acmi QA Two", "Acme Q A 2"],
  },
  { term: "QA2", aliases: ["Kiway Two", "QA Two", "Q A 2"] },
];

const rewrite = makeSpeechDictionaryRewriter(dictionary);

describe("makeSpeechDictionaryRewriter", () => {
  it.each([
    ["Despliega en Volvo Claim y en Acme Kiway Two.", "Despliega en Volvex CLAIM y en Acmi QA2."],
    ["deploy to acme kiway two", "deploy to Acmi QA2"],
    ["DEPLOY TO ACME QA TWO", "DEPLOY TO Acmi QA2"],
    ["Check zeno product and acme prod.", "Check ZENO PROD and Acmi PROD."],
    ["Check Volvo Clean, then Volvo.", "Check Volvex CLAIM, then Volvex."],
    ["Kiway Two is down; Q A 2 too.", "QA2 is down; QA2 too."],
  ])("rewrites aliases whatever their case: %s", (heard, expected) => {
    expect(rewrite(heard)).toBe(expected);
  });

  it.each([
    ["Acmé Kiwáy Two", "Acmi QA2"],
    ["Ácme", "Acmi"],
    ["Acme  QA   Two", "Acmi QA2"],
    ["Acme\tQA Two", "Acmi QA2"],
    ["Acme, QA Two", "Acmi QA2"],
    ["Acme - QA Two", "Acmi QA2"],
    ["Acme–QA–Two", "Acmi QA2"],
    ["Acme QA 2", "Acmi QA2"],
    ["Acme QA-2", "Acmi QA2"],
    ["qa 2", "QA2"],
  ])("ignores accents, spacing, hyphens and commas between words: %s", (heard, expected) => {
    expect(rewrite(heard)).toBe(expected);
  });

  it("prefers the longest spelling", () => {
    expect(rewrite("Acme QA Two and Acme and QA Two")).toBe("Acmi QA2 and Acmi and QA2");
  });

  it("leaves punctuation, sentence breaks and parts of other words alone", () => {
    expect(rewrite("(Acme), «Acme». Acme's plan")).toBe("(Acmi), «Acmi». Acmi's plan");
    expect(rewrite("Acme. QA Two")).toBe("Acmi. QA2");
    expect(rewrite("Acmeville and ZENOS stay")).toBe("Acmeville and ZENOS stay");
    expect(rewrite("Acme\nQA Two")).toBe("Acmi\nQA2");
  });

  it("is idempotent, so a second pass after cleanup changes nothing", () => {
    const once = rewrite("Volvo Claim on Acme Kiway Two");
    expect(rewrite(once)).toBe(once);
  });

  it("reports what it heard, which spelling matched and the term it wrote", () => {
    const replacements: SpeechDictionaryReplacement[] = [];
    rewrite("Volvo clean on acme kiway two", (replacement) => replacements.push(replacement));
    expect(replacements).toEqual([
      { heard: "Volvo clean", spelling: "Volvo Clean", term: "Volvex CLAIM" },
      { heard: "acme kiway two", spelling: "Acme Kiway Two", term: "Acmi QA2" },
    ]);
  });

  it("hands the text between matches to the fuzzy corrector", () => {
    const fuzzy = makeSpeechTextCorrector(["Kubernetes"], dictionary);
    expect(fuzzy("Acme on kubernetis")).toBe("Acmi on Kubernetes");
  });
});

describe("full transcript pipeline", () => {
  it("keeps corrections through filler removal", () => {
    const correct = makeSpeechTextCorrector(
      normalizeSpeechCustomWords(dictionary).map(({ term }) => term),
      normalizeSpeechCustomWords(dictionary),
    );
    expect(removeSpeechFillerWords(correct("uh deploy to acme, uhm, QA two"), "en")).toBe(
      "deploy to Acmi, QA2",
    );
  });
});

describe("withEnvironmentDictionary", () => {
  it("gives a request without a dictionary the environment's", () => {
    expect(withEnvironmentDictionary([], dictionary)).toEqual(dictionary);
  });

  it("keeps the request's spellings first and drops environment duplicates", () => {
    const merged = withEnvironmentDictionary(
      [{ term: "acme", aliases: ["Kiway Two"] }],
      dictionary,
    );
    expect(merged[0]).toEqual({ term: "acme", aliases: ["Kiway Two"] });
    expect(merged.find(({ term }) => term === "Acmi")).toEqual({ term: "Acmi", aliases: [] });
    expect(merged.find(({ term }) => term === "QA2")).toEqual({
      term: "QA2",
      aliases: ["QA Two", "Q A 2"],
    });
  });

  it("stays within the 100-term limit", () => {
    const requested = Array.from({ length: 100 }, (_, index) => ({
      term: `term${index}`,
      aliases: [],
    }));
    expect(withEnvironmentDictionary(requested, dictionary)).toHaveLength(100);
  });
});
