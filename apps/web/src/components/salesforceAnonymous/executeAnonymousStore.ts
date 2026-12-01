import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { pushScriptHistory } from "./executeAnonymous.logic";

// Fork-only Execute Anonymous panel; see CUSTOM_DEVELOPMENT.md. The script, recent scripts and
// log options live in this browser's storage, shared by every thread.

const DEFAULT_SCRIPT = "System.debug('Hello from ' + UserInfo.getUserName());";

interface ExecuteAnonymousState {
  script: string;
  /** Recently executed scripts, newest first. */
  history: string[];
  debugOnly: boolean;
  setScript: (script: string) => void;
  recordHistory: (script: string) => void;
  clearHistory: () => void;
  setDebugOnly: (debugOnly: boolean) => void;
}

export const useExecuteAnonymousStore = create<ExecuteAnonymousState>()(
  persist(
    (set) => ({
      script: DEFAULT_SCRIPT,
      history: [],
      debugOnly: false,
      setScript: (script) => set({ script }),
      recordHistory: (script) =>
        set((state) => ({ history: pushScriptHistory(state.history, script) })),
      clearHistory: () => set({ history: [] }),
      setDebugOnly: (debugOnly) => set({ debugOnly }),
    }),
    {
      name: "t3code:salesforce-anonymous:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        script: state.script,
        history: state.history,
        debugOnly: state.debugOnly,
      }),
    },
  ),
);
