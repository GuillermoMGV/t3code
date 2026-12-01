import { describe, expect, it } from "vite-plus/test";

import {
  abortJobApex,
  asyncJobsSoql,
  countByGroup,
  filterJobs,
  formatDuration,
  formatRelative,
  jobDuration,
  jobName,
  jobProgress,
  parseAsyncJob,
  parseScheduledJob,
} from "./asyncJobs.logic";

const batch = parseAsyncJob({
  attributes: { type: "AsyncApexJob" },
  Id: "7075g00000ABCDeAAF",
  JobType: "BatchApex",
  Status: "Processing",
  ApexClass: { attributes: { type: "ApexClass" }, Name: "RecalculateSharesBatch" },
  MethodName: null,
  JobItemsProcessed: 120,
  TotalJobItems: 300,
  NumberOfErrors: 2,
  ExtendedStatus: "First error: UNABLE_TO_LOCK_ROW",
  CreatedDate: "2026-12-01T10:00:00.000+0000",
  CompletedDate: null,
  CreatedBy: { Name: "Ada Lovelace" },
})!;

const future = parseAsyncJob({
  Id: "7075g00000ABCDfAAF",
  JobType: "Future",
  Status: "Completed",
  ApexClass: { Name: "Notifier" },
  MethodName: "sendLater",
  JobItemsProcessed: 0,
  TotalJobItems: 0,
  NumberOfErrors: 0,
  ExtendedStatus: null,
  CreatedDate: "2026-12-01T09:00:00.000+0000",
  CompletedDate: "2026-12-01T09:00:03.000+0000",
  CreatedBy: null,
})!;

describe("asyncJobsSoql", () => {
  it("keeps unfinished jobs outside the range and skips batch workers", () => {
    const soql = asyncJobsSoql(new Date("2026-12-01T12:00:00.000Z"), 24);
    expect(soql).toContain("CreatedDate >= 2026-11-30T12:00:00Z");
    expect(soql).toContain("Status IN ('Queued', 'Preparing', 'Processing', 'Holding')");
    expect(soql).toContain("JobType NOT IN ('BatchApexWorker', 'TestWorker', 'TestRequest')");
  });
});

describe("parseAsyncJob", () => {
  it("reads nested class and user names and groups the status", () => {
    expect(batch).toMatchObject({
      className: "RecalculateSharesBatch",
      createdBy: "Ada Lovelace",
      group: "running",
      processed: 120,
      total: 300,
      errors: 2,
    });
    expect(future).toMatchObject({ method: "sendLater", createdBy: null, group: "completed" });
    expect(parseAsyncJob({ Status: "Queued" })).toBeNull();
  });
});

describe("parseScheduledJob", () => {
  it("names the schedule and its type", () => {
    expect(
      parseScheduledJob({
        Id: "08e5g00000ABCDeAAF",
        CronJobDetail: { Name: "Nightly cleanup", JobType: "7" },
        State: "WAITING",
        NextFireTime: "2026-12-02T01:00:00.000+0000",
        PreviousFireTime: null,
        CronExpression: "0 0 1 * * ?",
        TimesTriggered: 12,
        CreatedBy: { Name: "Ada Lovelace" },
      }),
    ).toMatchObject({
      name: "Nightly cleanup",
      type: "Scheduled Apex",
      state: "WAITING",
      timesTriggered: 12,
    });
  });
});

describe("jobName and jobProgress", () => {
  it("names jobs and counts remaining batches", () => {
    expect(jobName(batch)).toBe("RecalculateSharesBatch");
    expect(jobName(future)).toBe("Notifier.sendLater");
    expect(jobName({ className: null, method: null, type: "SharingRecalculation" })).toBe(
      "SharingRecalculation",
    );
    expect(jobProgress(batch)).toEqual({ processed: 120, total: 300, remaining: 180, percent: 40 });
    expect(jobProgress({ processed: 5, total: 0 })).toEqual({
      processed: 0,
      total: 0,
      remaining: 0,
      percent: 0,
    });
  });
});

describe("filterJobs and countByGroup", () => {
  it("combines status groups, types and words", () => {
    const jobs = [batch, future];
    expect(filterJobs(jobs, { groups: ["running"], types: [], query: "" })).toEqual([batch]);
    expect(filterJobs(jobs, { groups: [], types: ["Future"], query: "" })).toEqual([future]);
    expect(filterJobs(jobs, { groups: [], types: [], query: "lock ada" })).toEqual([batch]);
    expect(countByGroup(jobs)).toEqual({
      running: 1,
      queued: 0,
      completed: 1,
      failed: 0,
      aborted: 0,
    });
  });
});

describe("durations", () => {
  it("formats durations, relative times and job run time", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(192_000)).toBe("3m 12s");
    expect(formatDuration(7_500_000)).toBe("2h 05m");
    const now = Date.parse("2026-12-01T10:05:00.000Z");
    expect(formatRelative("2026-12-01T10:00:00.000+0000", now)).toBe("5m ago");
    expect(formatRelative("2026-12-01T12:05:00.000+0000", now)).toBe("in 2h");
    expect(jobDuration(future, now)).toBe(3000);
    expect(jobDuration(batch, now)).toBe(300_000);
  });
});

describe("abortJobApex", () => {
  it("builds the abort call only for record IDs", () => {
    expect(abortJobApex("7075g00000ABCDeAAF")).toBe("System.abortJob('7075g00000ABCDeAAF');");
    expect(abortJobApex("x'); delete [SELECT Id FROM Account]; //")).toBeNull();
  });
});
