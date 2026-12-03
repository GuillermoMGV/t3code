/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
// Fork-only usage limits beside the composer; see CUSTOM_DEVELOPMENT.md.
import type {
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, remainingPercent } from "@t3tools/shared/usageLimits";

import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  formatResetDuration,
  hasReadableLimits,
  windowsForModel,
} from "./ComposerCornerUsage.logic";

// Shown only when the gutter beside the centered composer fits the column.
const VISIBLE_WHEN_ROOM = {
  comfortable: "@min-[68rem]/composer-corner:flex",
  wide: "@min-[94rem]/composer-corner:flex",
  full: "",
} as const;

export function ComposerCornerUsage({
  providerInstanceId,
  model,
  providers,
  sources,
}: {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
}) {
  const chatWidth = usePrimarySettings((settings) => settings.chatWidth);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  if (providerInstanceId === null || chatWidth === "full") return null;
  const report = collectProviderUsageLimits(providerInstanceId, providers, sources, now);
  const limits =
    report?.accounts.find((entry) => entry.instanceId === providerInstanceId)?.limits ??
    providers.find((provider) => provider.instanceId === providerInstanceId)?.usageLimits;
  if (!limits || !hasReadableLimits(limits)) return null;
  const windows = windowsForModel(limits.windows, model);
  if (windows.length === 0) return null;

  return (
    <div className="@container/composer-corner pointer-events-none absolute inset-x-0 bottom-0">
      <div
        className={cn(
          "hidden absolute right-4 bottom-6 w-40 flex-col gap-1 opacity-90 transition-opacity hover:opacity-100",
          VISIBLE_WHEN_ROOM[chatWidth],
        )}
      >
        {windows.map((window) => (
          <CornerRow key={window.id} window={window} now={now} />
        ))}
      </div>
    </div>
  );
}

function CornerRow({
  window,
  now,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const left = remainingPercent(window);
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const tone = left <= 10 ? "error" : left <= 20 ? "warning" : null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            tabIndex={0}
            aria-label={`${window.label}: ${left}% left`}
            className="pointer-events-auto grid cursor-default grid-cols-[minmax(0,1fr)_3rem_2.25rem] items-center gap-2 text-xs text-muted-foreground outline-none"
          />
        }
      >
        <span className="truncate text-end">{window.label}</span>
        <span className="relative h-0.5 rounded-full bg-muted-foreground/30">
          {left > 0 ? (
            <span
              className={cn(
                "absolute inset-y-0 left-0 rounded-full",
                tone === "error"
                  ? "bg-error"
                  : tone === "warning"
                    ? "bg-warning"
                    : "bg-foreground/70",
              )}
              style={{ width: `max(${left}%, 2px)` }}
            />
          ) : null}
        </span>
        <span
          className={cn(
            "text-end font-medium tabular-nums",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : "text-foreground/80",
          )}
        >
          {left}%
        </span>
      </TooltipTrigger>
      <TooltipPopup side="top">
        <div className="flex flex-col gap-0.5">
          <span className="text-foreground">
            {window.label}: {left}% left
          </span>
          {window.resetsAt && resetsAt > now ? (
            <span className="text-muted-foreground">
              Resets in {formatResetDuration(resetsAt - now)} ·{" "}
              {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now)}
            </span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
