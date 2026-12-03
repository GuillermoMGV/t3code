/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import type { EnvironmentId, SalesforceDataResult, SalesforceOrg } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ChevronDownIcon,
  CopyIcon,
  ListFilterIcon,
  RefreshCwIcon,
  SquareIcon,
  TimerIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { salesforceEnvironment } from "~/state/salesforce";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { isProductionOrg, salesforceOrgName } from "../chat/salesforceOrgs.logic";
import { SalesforceOrgGate } from "../salesforceExport/SalesforceOrgGate";
import {
  abortJobApex,
  asyncJobsSoql,
  countByGroup,
  filterJobs,
  formatDuration,
  formatRelative,
  hasBatches,
  isActiveJob,
  JOB_RANGES,
  jobDuration,
  jobName,
  jobProgress,
  parseAsyncJob,
  parseScheduledJob,
  SCHEDULED_JOBS_SOQL,
  type AsyncJob,
  type JobStatusGroup,
  type ScheduledJob,
} from "./asyncJobs.logic";

// Fork-only Async Jobs panel, like Setup's Apex Jobs and Scheduled Jobs pages; see
// CUSTOM_DEVELOPMENT.md.

/** How often the list refreshes while a job is queued or running. */
const AUTO_REFRESH_MS = 10_000;

const GROUPS: ReadonlyArray<{
  readonly group: JobStatusGroup;
  readonly label: string;
  readonly variant: "info" | "secondary" | "success" | "error" | "warning";
}> = [
  { group: "running", label: "Running", variant: "info" },
  { group: "queued", label: "Queued", variant: "secondary" },
  { group: "completed", label: "Completed", variant: "success" },
  { group: "failed", label: "Failed", variant: "error" },
  { group: "aborted", label: "Aborted", variant: "warning" },
];
const GROUP_VARIANT = Object.fromEntries(
  GROUPS.map((item) => [item.group, item.variant]),
) as Record<JobStatusGroup, (typeof GROUPS)[number]["variant"]>;

type View = "jobs" | "scheduled";

interface Snapshot {
  readonly jobs: ReadonlyArray<AsyncJob>;
  readonly scheduled: ReadonlyArray<ScheduledJob>;
  readonly loadedAt: number;
}

type AbortTarget = {
  readonly id: string;
  readonly name: string;
  readonly kind: "job" | "schedule";
};

const formatTime = (iso: string | null) => {
  if (iso === null) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
};

export function AsyncJobsPanel({
  environmentId,
  cwd,
}: {
  environmentId: EnvironmentId;
  cwd: string | null;
}) {
  return (
    <SalesforceOrgGate environmentId={environmentId} cwd={cwd} action="see async Apex jobs">
      {({ cwd, org, orgPicker }) => (
        <AsyncJobsWorkbench
          key={org.username}
          environmentId={environmentId}
          cwd={cwd}
          org={org}
          orgPicker={orgPicker}
        />
      )}
    </SalesforceOrgGate>
  );
}

function AsyncJobsWorkbench({
  environmentId,
  cwd,
  org,
  orgPicker,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  org: SalesforceOrg;
  orgPicker: ReactNode;
}) {
  const data = useAtomCommand(salesforceEnvironment.data, { reportFailure: false });
  const [rangeHours, setRangeHours] = useState<number>(24);
  const [view, setView] = useState<View>("jobs");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  // The first load starts on mount; later ones set it from the action that starts them.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [groups, setGroups] = useState<ReadonlyArray<JobStatusGroup>>([]);
  const [types, setTypes] = useState<ReadonlyArray<string>>([]);
  const [query, setQuery] = useState("");
  const [abortTarget, setAbortTarget] = useState<AbortTarget | null>(null);
  const loadIdRef = useRef(0);

  const target = org.username;
  const orgName = salesforceOrgName(org);

  const runQuery = async (soql: string) => {
    const response = await data({
      environmentId,
      input: { type: "query", cwd, target, soql, queryAll: false, tooling: false },
    });
    if (response._tag === "Success") {
      const value: SalesforceDataResult = response.value;
      return value.type === "page" ? { records: value.records } : { error: "Unexpected response." };
    }
    if (isAtomCommandInterrupted(response)) return null;
    const failure = squashAtomCommandFailure(response);
    return { error: failure instanceof Error ? failure.message : "Salesforce did not answer." };
  };

  const load = async (hours = rangeHours) => {
    const loadId = ++loadIdRef.current;
    const [jobs, scheduled] = await Promise.all([
      runQuery(asyncJobsSoql(new Date(), hours)),
      runQuery(SCHEDULED_JOBS_SOQL),
    ]);
    if (loadIdRef.current !== loadId) return;
    setLoading(false);
    if (jobs === null || scheduled === null) return;
    if ("error" in jobs) {
      setError(jobs.error);
      return;
    }
    setError(null);
    setSnapshot({
      jobs: jobs.records.flatMap((record) => parseAsyncJob(record) ?? []),
      // Scheduled jobs need the "View Setup" permission; keep the Apex jobs if they fail.
      scheduled:
        "error" in scheduled
          ? []
          : scheduled.records.flatMap((record) => parseScheduledJob(record) ?? []),
      loadedAt: Date.now(),
    });
  };

  const reload = useEffectEvent(() => void load());
  const refresh = (hours = rangeHours) => {
    setLoading(true);
    void load(hours);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the org's jobs once when the panel opens
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the jobs arrive from Salesforce; state changes only when the response lands
    reload();
  }, []);

  const hasActive = snapshot?.jobs.some(isActiveJob) ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls Salesforce while a job is still queued or running
  useEffect(() => {
    if (!autoRefresh || !hasActive) return;
    const timer = window.setInterval(() => reload(), AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, hasActive]);

  const abort = async (item: AbortTarget) => {
    const apexCode = abortJobApex(item.id);
    if (apexCode === null) return;
    const response = await data({
      environmentId,
      input: { type: "executeAnonymous", cwd, target, apexCode },
    });
    if (response._tag === "Success" && response.value.type === "executeAnonymous") {
      const result = response.value;
      if (result.success) {
        toastManager.add({ type: "success", title: `Aborted ${item.name}` });
      } else {
        toastManager.add({
          type: "error",
          title: `Could not abort ${item.name}`,
          description: result.exceptionMessage ?? result.compileProblem ?? undefined,
        });
      }
      refresh();
      return;
    }
    if (response._tag !== "Success" && isAtomCommandInterrupted(response)) return;
    const failure = response._tag === "Success" ? null : squashAtomCommandFailure(response);
    toastManager.add({
      type: "error",
      title: `Could not abort ${item.name}`,
      description: failure instanceof Error ? failure.message : "Salesforce did not answer.",
    });
  };

  const now = snapshot?.loadedAt ?? 0;
  const jobs = snapshot?.jobs ?? [];
  const counts = countByGroup(jobs);
  const jobTypes = [...new Set(jobs.map((job) => job.type))].toSorted();
  const visibleJobs = filterJobs(jobs, { groups, types, query });
  const scheduled = (snapshot?.scheduled ?? []).filter((item) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const haystack =
      `${item.id} ${item.name} ${item.type} ${item.state} ${item.createdBy ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  const rangeLabel = JOB_RANGES.find((range) => range.hours === rangeHours)?.label ?? "";

  const toggleGroup = (group: JobStatusGroup) =>
    setGroups((current) =>
      current.includes(group) ? current.filter((item) => item !== group) : [...current, group],
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm">
      <div className="flex flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <TimerIcon aria-hidden className="size-4 text-muted-foreground" />
          {orgPicker}
          <div className="ms-auto flex items-center gap-1.5">
            <Menu>
              <MenuTrigger render={<Button variant="outline" size="xs" />}>
                {rangeLabel}
                <ChevronDownIcon aria-hidden />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuRadioGroup
                  value={String(rangeHours)}
                  onValueChange={(value) => {
                    setRangeHours(Number(value));
                    refresh(Number(value));
                  }}
                >
                  {JOB_RANGES.map((range) => (
                    <MenuRadioItem key={range.hours} value={String(range.hours)} closeOnClick>
                      {range.label}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
            <label className="flex items-center gap-1.5 text-xs">
              <Switch size="sm" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
              Auto-refresh
            </label>
            <Button
              size="icon-xs"
              variant="outline"
              aria-label="Refresh jobs"
              disabled={loading}
              onClick={() => refresh()}
            >
              {loading ? <Spinner size="xs" /> : <RefreshCwIcon aria-hidden />}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div role="tablist" aria-label="Job lists" className="flex items-center gap-0.5">
            <Button
              role="tab"
              size="xs"
              variant={view === "jobs" ? "secondary" : "ghost"}
              aria-selected={view === "jobs"}
              onClick={() => setView("jobs")}
            >
              Apex jobs ({jobs.length})
            </Button>
            <Button
              role="tab"
              size="xs"
              variant={view === "scheduled" ? "secondary" : "ghost"}
              aria-selected={view === "scheduled"}
              onClick={() => setView("scheduled")}
            >
              Scheduled ({snapshot?.scheduled.length ?? 0})
            </Button>
          </div>
          <Input
            size="compact"
            className="ms-auto w-48"
            aria-label="Filter jobs"
            placeholder="Filter by class, user, ID…"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </div>

        {view === "jobs" ? (
          <div className="flex flex-wrap items-center gap-1">
            {GROUPS.map((item) => (
              <Button
                key={item.group}
                size="xs"
                variant={groups.includes(item.group) ? "secondary" : "ghost"}
                aria-pressed={groups.includes(item.group)}
                onClick={() => toggleGroup(item.group)}
              >
                <Badge variant={item.variant} size="sm">
                  {counts[item.group]}
                </Badge>
                {item.label}
              </Button>
            ))}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="xs"
                    variant={types.length > 0 ? "secondary" : "ghost"}
                    disabled={jobTypes.length === 0}
                  />
                }
              >
                <ListFilterIcon aria-hidden />
                {types.length > 0 ? types.join(", ") : "All types"}
              </MenuTrigger>
              <MenuPopup align="end">
                {jobTypes.map((type) => (
                  <MenuCheckboxItem
                    key={type}
                    checked={types.includes(type)}
                    onCheckedChange={() =>
                      setTypes((current) =>
                        current.includes(type)
                          ? current.filter((item) => item !== type)
                          : [...current, type],
                      )
                    }
                  >
                    {type}
                  </MenuCheckboxItem>
                ))}
                {types.length > 0 ? (
                  <>
                    <MenuSeparator />
                    <MenuItem onClick={() => setTypes([])}>All types</MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
            {groups.length > 0 || types.length > 0 || query.trim() !== "" ? (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  setGroups([]);
                  setTypes([]);
                  setQuery("");
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}

        {error !== null ? (
          <Alert variant="error">
            <AlertTitle>Could not load the jobs of {orgName}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-border">
        {snapshot === null ? (
          <p className="p-4 text-center text-xs text-muted-foreground">
            {error === null ? "Loading jobs…" : null}
          </p>
        ) : view === "jobs" ? (
          visibleJobs.length === 0 ? (
            <p className="p-4 text-center text-xs text-muted-foreground">
              {jobs.length === 0
                ? `No async jobs in ${orgName} (${rangeLabel.toLowerCase()}).`
                : "No jobs match the filters."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {visibleJobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  now={now}
                  onAbort={() => setAbortTarget({ id: job.id, name: jobName(job), kind: "job" })}
                />
              ))}
            </ul>
          )
        ) : scheduled.length === 0 ? (
          <p className="p-4 text-center text-xs text-muted-foreground">No scheduled jobs.</p>
        ) : (
          <ul className="divide-y divide-border">
            {scheduled.map((item) => (
              <ScheduledRow
                key={item.id}
                item={item}
                now={now}
                onAbort={() => setAbortTarget({ id: item.id, name: item.name, kind: "schedule" })}
              />
            ))}
          </ul>
        )}
      </div>

      {snapshot !== null ? (
        <p className="border-t border-border px-3 py-1 text-xs text-muted-foreground">
          Updated {formatTime(new Date(snapshot.loadedAt).toISOString())}
          {autoRefresh && hasActive ? ` · refreshing every ${AUTO_REFRESH_MS / 1000}s` : ""}
        </p>
      ) : null}

      <AlertDialog
        open={abortTarget !== null}
        onOpenChange={(open) => {
          if (!open) setAbortTarget(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {abortTarget?.kind === "schedule" ? "Delete the schedule" : "Abort"}{" "}
              {abortTarget?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {abortTarget?.kind === "schedule"
                ? `The schedule stops in ${orgName} and will not run again. Schedule it again with System.schedule to bring it back.`
                : `The job stops in ${orgName}. Batches already processed stay committed; the rest are not run.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {isProductionOrg(org) ? (
            <div className="px-6">
              <Alert variant="error">
                <AlertTitle>This is a production org</AlertTitle>
              </Alert>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                const item = abortTarget;
                setAbortTarget(null);
                if (item !== null) void abort(item);
              }}
            >
              {abortTarget?.kind === "schedule" ? "Delete schedule" : "Abort job"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function CopyIdButton({ id }: { id: string }) {
  return (
    <Button
      size="icon-micro"
      variant="ghost-muted"
      aria-label={`Copy ID ${id}`}
      onClick={() =>
        void writeTextToClipboard(id).then(
          () => toastManager.add({ type: "success", title: `Copied ${id}` }),
          () => toastManager.add({ type: "error", title: "Could not copy to the clipboard" }),
        )
      }
    >
      <CopyIcon aria-hidden />
    </Button>
  );
}

function JobRow({ job, now, onAbort }: { job: AsyncJob; now: number; onAbort: () => void }) {
  const progress = jobProgress(job);
  const duration = jobDuration(job, now);
  const active = isActiveJob(job);
  return (
    <li className="flex flex-col gap-1 px-3 py-2">
      <div className="flex items-center gap-1.5">
        <Badge variant={GROUP_VARIANT[job.group]} size="sm">
          {job.status}
        </Badge>
        <span className="min-w-0 truncate font-mono text-xs font-medium">{jobName(job)}</span>
        <Badge variant="outline" size="sm">
          {job.type}
        </Badge>
        <span className="ms-auto shrink-0 text-xs text-muted-foreground">
          {formatRelative(job.createdAt, now)}
        </span>
      </div>

      {hasBatches(job) ? (
        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={`${jobName(job)} progress`}
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.processed}
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                "h-full rounded-full",
                job.group === "failed" || job.errors > 0
                  ? "bg-destructive"
                  : job.group === "completed"
                    ? "bg-success"
                    : "bg-info",
              )}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
          <span className="shrink-0 text-xs tabular-nums">
            {progress.processed.toLocaleString("en-US")} / {progress.total.toLocaleString("en-US")}{" "}
            batches
            {active ? ` · ${progress.remaining.toLocaleString("en-US")} left` : ""} ·{" "}
            {progress.percent}%
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <span>Submitted {formatTime(job.createdAt)}</span>
        {job.completedAt !== null ? <span>Finished {formatTime(job.completedAt)}</span> : null}
        {duration !== null ? (
          <span>
            {job.group === "queued" ? "Waiting for" : active ? "Running for" : "Took"}{" "}
            {formatDuration(duration)}
          </span>
        ) : null}
        {job.createdBy !== null ? <span>by {job.createdBy}</span> : null}
        {job.errors > 0 ? (
          <span className="text-destructive">
            {job.errors} {job.errors === 1 ? "error" : "errors"}
          </span>
        ) : null}
        <span className="ms-auto flex items-center gap-0.5 font-mono">
          {job.id}
          <CopyIdButton id={job.id} />
          {active ? (
            <Button size="xs" variant="destructive-outline" onClick={onAbort}>
              <SquareIcon aria-hidden />
              Abort
            </Button>
          ) : null}
        </span>
      </div>

      {job.extendedStatus !== null ? (
        <p className="text-xs break-words text-destructive">{job.extendedStatus}</p>
      ) : null}
    </li>
  );
}

function ScheduledRow({
  item,
  now,
  onAbort,
}: {
  item: ScheduledJob;
  now: number;
  onAbort: () => void;
}) {
  return (
    <li className="flex flex-col gap-1 px-3 py-2">
      <div className="flex items-center gap-1.5">
        <Badge variant={item.state === "WAITING" ? "info" : "secondary"} size="sm">
          {item.state}
        </Badge>
        <span className="min-w-0 truncate text-xs font-medium">{item.name}</span>
        <Badge variant="outline" size="sm">
          {item.type}
        </Badge>
        {item.nextFireTime !== null ? (
          <span className="ms-auto shrink-0 text-xs text-muted-foreground">
            next {formatRelative(item.nextFireTime, now)}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        {item.nextFireTime !== null ? <span>Next {formatTime(item.nextFireTime)}</span> : null}
        {item.previousFireTime !== null ? (
          <span>Last {formatTime(item.previousFireTime)}</span>
        ) : null}
        {item.cronExpression !== null ? (
          <span className="font-mono">{item.cronExpression}</span>
        ) : null}
        <span>
          Ran {item.timesTriggered} {item.timesTriggered === 1 ? "time" : "times"}
        </span>
        {item.createdBy !== null ? <span>by {item.createdBy}</span> : null}
        <span className="ms-auto flex items-center gap-0.5 font-mono">
          {item.id}
          <CopyIdButton id={item.id} />
          <Button size="xs" variant="destructive-outline" onClick={onAbort}>
            <SquareIcon aria-hidden />
            Delete
          </Button>
        </span>
      </div>
    </li>
  );
}
