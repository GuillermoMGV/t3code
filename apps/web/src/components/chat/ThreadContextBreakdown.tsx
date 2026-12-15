/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
// Fork-only context breakdown: click the thread details' Context row to see what fills the
// window. See CUSTOM_DEVELOPMENT.md.
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { contextBreakdownEnvironment } from "../../state/contextBreakdown";
import { useEnvironmentQuery } from "../../state/query";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import {
  buildContextBreakdownView,
  type ContextBreakdownRow,
  formatBreakdownPercent,
  shortBreakdownLabel,
} from "./contextBreakdown.logic";

export function ThreadContextBreakdown({
  environmentId,
  threadId,
  usage,
  children,
}: {
  readonly environmentId: EnvironmentId;
  /** Null for a draft, which has no conversation to break down. */
  readonly threadId: ThreadId | null;
  readonly usage: ContextWindowSnapshot;
  /** The thread details' Context row. */
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (threadId === null) return children;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        nativeButton={false}
        render={
          <div
            // The row inside keeps the focus stop; Enter and Space on it open the breakdown.
            tabIndex={-1}
            className="cursor-pointer **:cursor-pointer"
            onKeyDown={(event) => {
              if (event.target === event.currentTarget) return;
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              setOpen((current) => !current);
            }}
          />
        }
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup
        side="left"
        align="center"
        sideOffset={12}
        // Slides along the panel's edge to stay on screen, wherever the row sits in the panel.
        collisionAvoidance={{ side: "flip", align: "shift" }}
        width="lg"
        padding="compact"
      >
        <ContextBreakdownPanel environmentId={environmentId} threadId={threadId} usage={usage} />
      </PopoverPopup>
    </Popover>
  );
}

function ContextBreakdownPanel({
  environmentId,
  threadId,
  usage,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly usage: ContextWindowSnapshot;
}) {
  const query = useEnvironmentQuery(
    contextBreakdownEnvironment.breakdown({ environmentId, input: { threadId } }),
  );
  const locale = useFormattingLocale();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [expanded, setExpanded] = useState<string | null>(null);
  const breakdown = query.data;
  const view =
    breakdown === null
      ? null
      : buildContextBreakdownView(breakdown, {
          usedTokens: usage.usedTokens,
          maxTokens: usage.maxTokens ?? null,
        });
  const format = (tokens: number) => formatContextWindowTokens(tokens, locale);
  const toggle = (id: string) => setExpanded((current) => (current === id ? null : id));

  return (
    <div className="flex flex-col gap-2.5 py-1 text-xs" data-context-breakdown>
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle>Context usage</PopoverTitle>
        <div className="flex items-center gap-1.5">
          {view !== null ? (
            <span className="rounded-sm bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
              {view.source === "provider" ? "Measured by the agent" : "Estimated"}
            </span>
          ) : null}
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label="Refresh context usage"
            disabled={query.isPending}
            onClick={() => query.refresh()}
          >
            {query.isPending ? <Spinner size="xs" /> : <RefreshCwIcon />}
          </Button>
        </div>
      </div>

      {view === null || breakdown === null ? (
        <p className="py-4 text-center text-muted-foreground">
          {query.error ?? (query.isPending ? "Reading the context…" : "No breakdown yet.")}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <p className="text-muted-foreground">
              <span className="font-medium text-foreground tabular-nums">
                {format(view.usedTokens)}
              </span>
              {view.maxTokens !== null ? (
                <>
                  {" "}
                  of <span className="tabular-nums">{format(view.maxTokens)}</span> tokens ·{" "}
                  <span className="tabular-nums">
                    {formatBreakdownPercent((view.usedTokens / view.maxTokens) * 100, locale)}
                  </span>{" "}
                  used
                </>
              ) : (
                " tokens used"
              )}
            </p>
            <div
              aria-hidden
              className="flex h-2 gap-px overflow-hidden rounded-full bg-muted-foreground/20"
            >
              {view.used.map((row) => (
                <span
                  key={row.id}
                  className={cn("h-full min-w-px", row.color)}
                  style={{ width: `${row.percent}%` }}
                />
              ))}
            </div>
          </div>

          {/* The popup does not move once open, so rows expand inside a capped, scrolling list. */}
          <div className="-mx-1 flex max-h-96 flex-col gap-2.5 overflow-y-auto px-1">
            <ul className="flex flex-col">
              {view.used.map((row) => (
                <BreakdownRow
                  key={row.id}
                  row={row}
                  open={expanded === row.id}
                  onToggle={toggle}
                  format={format}
                  locale={locale}
                />
              ))}
              {view.rest.map((row) => (
                <BreakdownRow
                  key={row.id}
                  row={row}
                  open={false}
                  onToggle={toggle}
                  format={format}
                  locale={locale}
                />
              ))}
            </ul>

            {view.deferred.length > 0 ? (
              <div className="flex flex-col border-t border-border/65 pt-2">
                <p className="px-1.5 pb-1 text-2xs text-muted-foreground">
                  Loaded on demand · not in the context yet
                </p>
                <ul className="flex flex-col">
                  {view.deferred.map((row) => (
                    <BreakdownRow
                      key={row.id}
                      row={row}
                      open={expanded === row.id}
                      onToggle={toggle}
                      format={format}
                      locale={null}
                    />
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <p className="border-t border-border/65 px-1.5 pt-2 text-2xs text-muted-foreground">
            {view.source === "provider"
              ? `The agent's own count, ${formatRelativeTimeLabel(breakdown.measuredAt, now)}.`
              : "No count from the agent, so this is an estimate from the thread's stored conversation at about 4 characters per token. What that leaves unexplained is the system prompt and tool definitions."}
          </p>
        </>
      )}
    </div>
  );
}

function BreakdownRow({
  row,
  open,
  onToggle,
  format,
  locale,
}: {
  readonly row: ContextBreakdownRow;
  readonly open: boolean;
  readonly onToggle: (id: string) => void;
  readonly format: (tokens: number) => string;
  /** Null hides the share, for rows outside the window. */
  readonly locale: string | undefined | null;
}) {
  const expandable = row.items.length > 0;
  const content = (
    <>
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          row.color ?? "border border-muted-foreground/50",
        )}
      />
      <span
        className={cn("min-w-0 flex-1 truncate text-start", !row.color && "text-muted-foreground")}
      >
        {row.name}
      </span>
      <span className="font-medium tabular-nums">{format(row.tokens)}</span>
      <span className="w-11 text-end text-muted-foreground tabular-nums">
        {locale === null ? "" : formatBreakdownPercent(row.percent, locale)}
      </span>
      <ChevronRightIcon
        aria-hidden
        className={cn(
          "size-3 shrink-0 text-muted-foreground transition-transform",
          open && "rotate-90",
          !expandable && "invisible",
        )}
      />
    </>
  );
  const rowClass = "flex h-6 w-full items-center gap-2 rounded-md px-1.5";
  return (
    <li>
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          className={cn(
            rowClass,
            "outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          )}
          onClick={() => onToggle(row.id)}
        >
          {content}
        </button>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
      {open ? (
        <ul className="mb-1 ml-2.5 flex flex-col border-l border-border/65 pl-2.5">
          {row.items.map((item) => (
            <li
              key={item.label}
              className="flex h-5 items-center gap-2 pr-6.5 text-muted-foreground"
            >
              <span className="min-w-0 flex-1 truncate">
                {shortBreakdownLabel(item.label)}
                {item.count !== undefined && item.count > 1 ? (
                  <span className="text-muted-foreground/70"> · {item.count}</span>
                ) : null}
              </span>
              <span className="tabular-nums">{format(item.tokens)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
