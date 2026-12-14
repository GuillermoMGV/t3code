// Fork-only per-thread opt-out of returning home after a send; see CUSTOM_DEVELOPMENT.md.
import * as Schema from "effect/Schema";

import { getLocalStorageItem, useLocalStorage } from "~/hooks/useLocalStorage";

const KEEP_OPEN_AFTER_SEND_KEY = "t3code:thread:keep-open-after-send";
const KeptOpenThreads = Schema.Array(Schema.String);

interface ThreadKeyInput {
  readonly environmentId: string;
  readonly id: string;
}

const threadKey = (thread: ThreadKeyInput) => `${thread.environmentId}:${thread.id}`;

export function toggleKeptOpenThread(
  keys: ReadonlyArray<string>,
  thread: ThreadKeyInput,
  keepOpen: boolean,
): ReadonlyArray<string> {
  const key = threadKey(thread);
  const rest = keys.filter((existing) => existing !== key);
  return keepOpen ? [...rest, key] : rest;
}

/** Read at send time, so the send path needs no subscription. */
let keepsEveryThreadOpen = false;

/** Official send-flow tests expect to stay on the thread or draft they sent from. */
export function __keepEveryThreadOpenAfterSendForTests() {
  keepsEveryThreadOpen = true;
}

export function keepsThreadOpenAfterSend(thread: ThreadKeyInput | undefined): boolean {
  if (keepsEveryThreadOpen) return true;
  if (thread === undefined) return false;
  try {
    return (getLocalStorageItem(KEEP_OPEN_AFTER_SEND_KEY, KeptOpenThreads) ?? []).includes(
      threadKey(thread),
    );
  } catch {
    return false;
  }
}

export function useKeepThreadOpenAfterSend(thread: ThreadKeyInput) {
  const [keys, setKeys] = useLocalStorage(KEEP_OPEN_AFTER_SEND_KEY, [], KeptOpenThreads);
  const keepOpen = keys.includes(threadKey(thread));
  const setKeepOpen = (next: boolean) =>
    setKeys((current) => toggleKeptOpenThread(current, thread, next));
  return [keepOpen, setKeepOpen] as const;
}
