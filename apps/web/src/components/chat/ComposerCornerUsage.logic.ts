// Fork-only usage limits beside the composer; see CUSTOM_DEVELOPMENT.md.
import type { ServerProviderUsageWindow } from "@t3tools/contracts";

const CLAUDE_SCOPED_WINDOW_PREFIX = "seven_day_";
const scopeToken = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_");

/** The windows that count against `model`; an unknown model keeps only the unscoped ones. */
export function windowsForModel(
  windows: readonly ServerProviderUsageWindow[],
  model: string | null,
): readonly ServerProviderUsageWindow[] {
  return windows.filter((window) => {
    if (window.modelIds !== undefined && (model === null || !window.modelIds.includes(model)))
      return false;
    if (
      window.providerIds !== undefined &&
      (model === null || !window.providerIds.includes(model.split("/")[0] ?? ""))
    )
      return false;
    // Claude names model-scoped weekly allowances `seven_day_<model family>`.
    if (window.id.startsWith(CLAUDE_SCOPED_WINDOW_PREFIX))
      return (
        model !== null &&
        scopeToken(model).includes(window.id.slice(CLAUDE_SCOPED_WINDOW_PREFIX.length))
      );
    return true;
  });
}

export function usedPercent(window: ServerProviderUsageWindow): number {
  return Math.round(Math.max(0, Math.min(100, window.usedPercent)));
}
