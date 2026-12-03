/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
// Fork-only Async Jobs panel; see CUSTOM_DEVELOPMENT.md.

export const JOB_RANGES = [
  { hours: 1, label: "Last hour" },
  { hours: 24, label: "Last 24 hours" },
  { hours: 24 * 7, label: "Last 7 days" },
  { hours: 24 * 30, label: "Last 30 days" },
] as const;

const ACTIVE_STATUSES = ["Queued", "Preparing", "Processing", "Holding"];

/**
 * Jobs created in the range plus every unfinished one, newest first. Batch worker and test rows
 * are left out: they repeat their parent job.
 */
export function asyncJobsSoql(now: Date, hours: number): string {
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return [
    "SELECT Id, JobType, Status, ApexClass.Name, MethodName, JobItemsProcessed, TotalJobItems,",
    "NumberOfErrors, ExtendedStatus, CreatedDate, CompletedDate, CreatedBy.Name",
    "FROM AsyncApexJob",
    "WHERE JobType NOT IN ('BatchApexWorker', 'TestWorker', 'TestRequest')",
    `AND (CreatedDate >= ${since} OR Status IN (${ACTIVE_STATUSES.map((status) => `'${status}'`).join(", ")}))`,
    "ORDER BY CreatedDate DESC LIMIT 500",
  ].join(" ");
}

export const SCHEDULED_JOBS_SOQL = [
  "SELECT Id, CronJobDetail.Name, CronJobDetail.JobType, State, NextFireTime, PreviousFireTime,",
  "StartTime, CronExpression, TimesTriggered, CreatedBy.Name",
  "FROM CronTrigger ORDER BY NextFireTime ASC NULLS LAST LIMIT 200",
].join(" ");

export type JobStatusGroup = "running" | "queued" | "completed" | "failed" | "aborted";

export interface AsyncJob {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly group: JobStatusGroup;
  readonly className: string | null;
  readonly method: string | null;
  readonly processed: number;
  readonly total: number;
  readonly errors: number;
  readonly extendedStatus: string | null;
  readonly createdAt: string;
  readonly completedAt: string | null;
  readonly createdBy: string | null;
}

export interface ScheduledJob {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly state: string;
  readonly nextFireTime: string | null;
  readonly previousFireTime: string | null;
  readonly cronExpression: string | null;
  readonly timesTriggered: number;
  readonly createdBy: string | null;
}

type RecordLike = Readonly<Record<string, unknown>>;

const asRecord = (value: unknown): RecordLike | null =>
  typeof value === "object" && value !== null ? (value as RecordLike) : null;
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const nested = (record: RecordLike, relation: string, field: string) =>
  text(asRecord(record[relation])?.[field]);

function jobStatusGroup(status: string): JobStatusGroup {
  switch (status) {
    case "Preparing":
    case "Processing":
      return "running";
    case "Queued":
    case "Holding":
      return "queued";
    case "Failed":
      return "failed";
    case "Aborted":
      return "aborted";
    default:
      return "completed";
  }
}

export function parseAsyncJob(value: unknown): AsyncJob | null {
  const record = asRecord(value);
  const id = text(record?.Id);
  if (record === null || id === null) return null;
  const status = text(record.Status) ?? "Unknown";
  return {
    id,
    type: text(record.JobType) ?? "Unknown",
    status,
    group: jobStatusGroup(status),
    className: nested(record, "ApexClass", "Name"),
    method: text(record.MethodName),
    processed: count(record.JobItemsProcessed),
    total: count(record.TotalJobItems),
    errors: count(record.NumberOfErrors),
    extendedStatus: text(record.ExtendedStatus),
    createdAt: text(record.CreatedDate) ?? "",
    completedAt: text(record.CompletedDate),
    createdBy: nested(record, "CreatedBy", "Name"),
  };
}

// CronJobDetail.JobType codes, from the Object Reference.
const SCHEDULED_TYPES: Readonly<Record<string, string>> = {
  "1": "Data Export",
  "3": "Dashboard Refresh",
  "4": "Reporting Snapshot",
  "6": "Scheduled Flow",
  "7": "Scheduled Apex",
  "8": "Report Run",
  "9": "Batch Job",
  A: "Report Notification",
};

export function parseScheduledJob(value: unknown): ScheduledJob | null {
  const record = asRecord(value);
  const id = text(record?.Id);
  if (record === null || id === null) return null;
  const typeCode = nested(record, "CronJobDetail", "JobType");
  return {
    id,
    name: nested(record, "CronJobDetail", "Name") ?? id,
    type: typeCode === null ? "Unknown" : (SCHEDULED_TYPES[typeCode] ?? `Type ${typeCode}`),
    state: text(record.State) ?? "Unknown",
    nextFireTime: text(record.NextFireTime),
    previousFireTime: text(record.PreviousFireTime),
    cronExpression: text(record.CronExpression),
    timesTriggered: count(record.TimesTriggered),
    createdBy: nested(record, "CreatedBy", "Name"),
  };
}

/** "MyBatch", "MyClass.myFutureMethod", or the job type when the class is unknown. */
export function jobName(job: Pick<AsyncJob, "className" | "method" | "type">): string {
  if (job.className === null) return job.method ?? job.type;
  return job.method ? `${job.className}.${job.method}` : job.className;
}

/** Only batch jobs report batches; other types say 0 of 0. */
export const hasBatches = (job: Pick<AsyncJob, "total">) => job.total > 0;

export function jobProgress(job: Pick<AsyncJob, "processed" | "total">) {
  const total = Math.max(job.total, 0);
  const processed = Math.min(Math.max(job.processed, 0), total);
  return {
    processed,
    total,
    remaining: total - processed,
    percent: total === 0 ? 0 : Math.round((processed / total) * 100),
  };
}

export interface JobFilter {
  readonly groups: ReadonlyArray<JobStatusGroup>;
  readonly types: ReadonlyArray<string>;
  readonly query: string;
}

/** Jobs matching every set part of the filter; empty groups or types mean all. */
export function filterJobs(jobs: ReadonlyArray<AsyncJob>, filter: JobFilter): AsyncJob[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return jobs.filter((job) => {
    if (filter.groups.length > 0 && !filter.groups.includes(job.group)) return false;
    if (filter.types.length > 0 && !filter.types.includes(job.type)) return false;
    const haystack = [job.id, jobName(job), job.type, job.status, job.createdBy, job.extendedStatus]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export function countByGroup(jobs: ReadonlyArray<AsyncJob>): Record<JobStatusGroup, number> {
  const counts = { running: 0, queued: 0, completed: 0, failed: 0, aborted: 0 };
  for (const job of jobs) counts[job.group] += 1;
  return counts;
}

export const isActiveJob = (job: Pick<AsyncJob, "group">) =>
  job.group === "running" || job.group === "queued";

/** "45s", "3m 12s", "2h 05m", "3d 4h". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** "just now", "5m ago", "in 2h". */
export function formatRelative(iso: string | null, now: number): string {
  if (iso === null) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const delta = time - now;
  if (Math.abs(delta) < 30_000) return "just now";
  const label = formatDuration(Math.abs(delta)).split(" ")[0]!;
  return delta < 0 ? `${label} ago` : `in ${label}`;
}

/** How long the job ran, or has been running. */
export function jobDuration(job: Pick<AsyncJob, "createdAt" | "completedAt">, now: number) {
  const start = Date.parse(job.createdAt);
  if (Number.isNaN(start)) return null;
  const end = job.completedAt === null ? now : Date.parse(job.completedAt);
  return Number.isNaN(end) ? null : end - start;
}

/** Anonymous Apex that aborts a job or schedule; null for anything that is not a record ID. */
export function abortJobApex(id: string): string | null {
  return /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(id) ? `System.abortJob('${id}');` : null;
}
