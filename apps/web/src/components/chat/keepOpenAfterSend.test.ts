import * as Schema from "effect/Schema";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { removeLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";
import { keepsThreadOpenAfterSend, toggleKeptOpenThread } from "./keepOpenAfterSend";

const KEY = "t3code:thread:keep-open-after-send";
const thread = { environmentId: "env-1", id: "thread-1" };

describe("keep open after send", () => {
  afterEach(() => removeLocalStorageItem(KEY));

  it("adds and removes a thread without touching others", () => {
    const kept = toggleKeptOpenThread(["env-1:other"], thread, true);
    expect(kept).toEqual(["env-1:other", "env-1:thread-1"]);
    expect(toggleKeptOpenThread(kept, thread, true)).toEqual(kept);
    expect(toggleKeptOpenThread(kept, thread, false)).toEqual(["env-1:other"]);
  });

  it("returns home by default and stays only in threads that opted out", () => {
    expect(keepsThreadOpenAfterSend(thread)).toBe(false);
    expect(keepsThreadOpenAfterSend(undefined)).toBe(false);
    setLocalStorageItem(KEY, ["env-1:thread-1"], Schema.Array(Schema.String));
    expect(keepsThreadOpenAfterSend(thread)).toBe(true);
    expect(keepsThreadOpenAfterSend({ environmentId: "env-2", id: "thread-1" })).toBe(false);
  });
});
