// Fork-only usage limits beside the composer; see CUSTOM_DEVELOPMENT.md.
import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";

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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Time until a reset, such as `2d 4h`, `3h 12m` or `45m`. */
export function formatResetDuration(ms: number): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  const minutes = Math.floor((remaining % HOUR) / MINUTE);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** Whether the provider reported windows it could read. */
export function hasReadableLimits(limits: ServerProviderUsageLimits): boolean {
  return limits.unavailable === undefined && limits.windows.length > 0;
}
