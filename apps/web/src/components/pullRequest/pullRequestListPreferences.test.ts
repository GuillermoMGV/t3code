// Fork-only: remembered conflicts and target branch filters; see CUSTOM_DEVELOPMENT.md.
import { describe, expect, it } from "vite-plus/test";

import {
  readPullRequestListPreferences,
  writePullRequestListPreferences,
} from "./pullRequestListPreferences";

describe("remembered pull request list controls", () => {
  it("restores the filters it saved, including conflicts and the target branch", () => {
    const held = new Map<string, string>();
    const storage = {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
    };
    const saved = {
      involvement: "authored",
      state: "open",
      checks: "conflicting",
      base: "develop",
    } as const;
    writePullRequestListPreferences(saved, storage);
    expect(readPullRequestListPreferences(storage)).toEqual(saved);
  });
});
