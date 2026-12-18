import { describe, expect, it } from "@effect/vitest";
import type { IssueKey } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { jiraIssueActivity, linearIssueActivity } from "./issueComments.ts";
import {
  applyThreadLinkMutation,
  issueThreadMatches,
  rememberDetectedLink,
  resolveThreadLink,
  summaryKey,
} from "./IssueTrackerService.ts";
import { jqlString, makeJiraApi, normalizeJiraSiteUrl } from "./jiraApi.ts";
import { linearIssueBatches, makeLinearApi } from "./linearApi.ts";

const key = (value: string) => value as IssueKey;
const threadId = "thread-1" as never;

describe("resolveThreadLink", () => {
  it.each([
    ["nothing linked or detected", undefined, [], null],
    [
      "a manual link over detected ones",
      { key: key("PRO-1") },
      [key("PRO-2")],
      { key: "PRO-1", source: "manual" },
    ],
    [
      "the oldest detected issue",
      undefined,
      [key("PRO-2"), key("PRO-3")],
      { key: "PRO-2", source: "detected" },
    ],
    [
      "the next detected issue when one was dismissed",
      { dismissed: [key("PRO-2")] },
      [key("PRO-2"), key("PRO-3")],
      { key: "PRO-3", source: "detected" },
    ],
    [
      "nothing when every detected issue was dismissed",
      { dismissed: [key("PRO-2")] },
      [key("PRO-2")],
      null,
    ],
  ] as const)("resolves %s", (_name, entry, detected, expected) => {
    expect(resolveThreadLink(entry, detected)).toEqual(expected);
  });
});

describe("remembered detections", () => {
  it("falls back to the remembered detection before the messages load", () => {
    expect(resolveThreadLink({ detected: key("PRO-4") }, [])).toEqual({
      key: "PRO-4",
      source: "detected",
    });
  });

  it("remembers a new detection and ignores manual links or repeats", () => {
    expect(rememberDetectedLink(undefined, { key: key("PRO-4"), source: "detected" })).toEqual({
      detected: "PRO-4",
    });
    expect(
      rememberDetectedLink({ detected: key("PRO-4") }, { key: key("PRO-4"), source: "detected" }),
    ).toBeUndefined();
    expect(
      rememberDetectedLink(undefined, { key: key("PRO-4"), source: "manual" }),
    ).toBeUndefined();
  });

  it.each([
    ["the manual link", { key: key("PRO-1"), detected: key("PRO-2") }, "PRO-1"],
    ["the remembered detection", { detected: key("PRO-2") }, "PRO-2"],
    [
      "nothing for a dismissed detection",
      { detected: key("PRO-2"), dismissed: [key("PRO-2")] },
      null,
    ],
    ["nothing without links", undefined, null],
  ] as const)("shows %s in the thread list", (_name, entry, expected) => {
    expect(summaryKey(entry)).toBe(expected);
  });

  it("forgets the detection when the thread is unlinked", () => {
    expect(
      applyThreadLinkMutation(
        { detected: key("PRO-2") },
        { type: "unlink", threadId, tracker: "linear", dismissKeys: [key("PRO-2")] },
      ),
    ).toEqual({ dismissed: ["PRO-2"] });
  });
});

describe("issueThreadMatches", () => {
  const thread = (id: string, title: string) => ({ id: id as never, title });

  it("finds each issue's first thread by title key or link, and leaves out the rest", () => {
    const threads = [
      thread("newest", "Unrelated"),
      thread("named", "pro-4479: fix telli read"),
      thread("older", "PRO-4479 first try"),
      thread("linked", "Untitled"),
    ];
    const links = {
      linked: { jira: { key: key("OPS-7") } },
      newest: { linear: { key: key("PRO-9") } },
    };
    expect(
      issueThreadMatches(
        [
          { tracker: "linear", key: key("PRO-4479") },
          { tracker: "jira", key: key("OPS-7") },
          // A link only counts for its own tracker.
          { tracker: "jira", key: key("PRO-9") },
          { tracker: "linear", key: key("PRO-447") },
        ],
        threads,
        links,
      ),
    ).toEqual([
      { tracker: "linear", key: "PRO-4479", threadId: "named" },
      { tracker: "jira", key: "OPS-7", threadId: "linked" },
    ]);
  });
});

describe("applyThreadLinkMutation", () => {
  it("links an issue and forgets that it was dismissed", () => {
    expect(
      applyThreadLinkMutation(
        { dismissed: [key("PRO-1"), key("PRO-2")] },
        { type: "link", threadId, tracker: "linear", key: key("PRO-1") },
      ),
    ).toEqual({ key: "PRO-1", dismissed: ["PRO-2"] });
  });

  it("unlinks a manual issue and dismisses the detected ones", () => {
    expect(
      applyThreadLinkMutation(
        { key: key("PRO-1"), dismissed: [key("PRO-2")] },
        { type: "unlink", threadId, tracker: "linear", dismissKeys: [key("PRO-2"), key("PRO-3")] },
      ),
    ).toEqual({ dismissed: ["PRO-2", "PRO-3"] });
  });

  it("forgets the tracker when unlinking leaves nothing to remember", () => {
    expect(
      applyThreadLinkMutation(
        { key: key("PRO-1") },
        { type: "unlink", threadId, tracker: "jira", dismissKeys: [] },
      ),
    ).toBeUndefined();
  });
});

function httpAnswering(answer: (url: URL) => { status: number; body: unknown }) {
  const requests: Array<{
    method: string;
    url: URL;
    authorization: string | undefined;
    body: string;
  }> = [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      requests.push({
        method: request.method,
        url,
        authorization: request.headers.authorization,
        body,
      });
      const { status, body: responseBody } = answer(url);
      return HttpClientResponse.fromWeb(request, Response.json(responseBody, { status }));
    }),
  );
  return { requests, http };
}

const LINEAR_NODE = {
  identifier: "PRO-1",
  title: "Login fails with SSO",
  url: "https://linear.app/acme/issue/PRO-1/login-fails-with-sso",
  dueDate: "2026-11-20",
  updatedAt: "2026-11-17T10:00:00.000Z",
  state: { name: "In Progress", color: "#f2c94c", type: "started" },
  assignee: { name: "Ada Lovelace", avatarUrl: null },
  project: { name: "Login revamp", url: "https://linear.app/acme/project/login-revamp" },
};

describe("makeLinearApi", () => {
  it.effect("sends the personal key as is and maps the issue", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: { data: { issue: LINEAR_NODE } },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* api.issue("lin_api_key", key("PRO-1"))).toEqual({
        tracker: "linear",
        key: "PRO-1",
        title: "Login fails with SSO",
        url: LINEAR_NODE.url,
        state: { name: "In Progress", color: "#f2c94c", category: "started" },
        assignee: { name: "Ada Lovelace", avatarUrl: null },
        dueDate: "2026-11-20",
        updatedAt: LINEAR_NODE.updatedAt,
        project: LINEAR_NODE.project,
      });
      expect(requests[0]?.authorization).toBe("lin_api_key");
    }),
  );

  it.effect("asks Linear to filter recent issues and lists its filter options", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: {
          data: {
            issues: { nodes: [LINEAR_NODE] },
            workflowStates: {
              nodes: [
                { name: "Done", type: "completed", position: 0 },
                { name: "Todo", type: "unstarted", position: 1 },
                { name: "Backlog", type: "backlog", position: 0 },
                { name: "Todo", type: "unstarted", position: 0 },
              ],
            },
            projects: { nodes: [{ name: "Payments" }, { name: "Login revamp" }] },
          },
        },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* api.recentIssues("lin_api_key");
      expect(JSON.parse(requests[0]!.body).variables).toEqual({ filter: null });
      yield* api.recentIssues("lin_api_key", {
        states: ["Todo"],
        assignees: ["me", "others", "unassigned"],
        projects: [],
      });
      expect(JSON.parse(requests[1]!.body).variables.filter).toEqual({
        and: [
          { state: { name: { in: ["Todo"] } } },
          {
            or: [
              { assignee: { isMe: { eq: true } } },
              { assignee: { isMe: { eq: false } } },
              { assignee: { null: true } },
            ],
          },
        ],
      });
      expect(yield* api.filterOptions("lin_api_key")).toEqual({
        states: ["Backlog", "Todo", "Done"],
        projects: ["Login revamp", "Payments"],
      });
    }),
  );

  it.effect("offers the team's states and active members, and updates by identifier", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: {
          data: {
            issue: {
              team: {
                states: {
                  nodes: [
                    {
                      id: "s-done",
                      name: "Done",
                      color: "#5e6ad2",
                      type: "completed",
                      position: 0,
                    },
                    {
                      id: "s-todo",
                      name: "Todo",
                      color: "#e2e2e2",
                      type: "unstarted",
                      position: 0,
                    },
                  ],
                },
                members: {
                  nodes: [
                    {
                      id: "u-2",
                      name: "grace@acme.dev",
                      displayName: "grace",
                      avatarUrl: null,
                      active: true,
                    },
                    { id: "u-3", name: "Gone Person", active: false },
                    { id: "u-1", name: "Ada Lovelace", avatarUrl: "https://avatar/ada" },
                  ],
                },
              },
            },
            issueUpdate: { success: true },
          },
        },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* api.editOptions("lin_api_key", key("PRO-1"))).toEqual({
        states: [
          { id: "s-todo", name: "Todo", color: "#e2e2e2", category: "unstarted" },
          { id: "s-done", name: "Done", color: "#5e6ad2", category: "completed" },
        ],
        assignees: [
          { id: "u-1", name: "Ada Lovelace", avatarUrl: "https://avatar/ada" },
          { id: "u-2", name: "grace", avatarUrl: null },
        ],
      });
      yield* api.updateIssue("lin_api_key", key("PRO-1"), { assigneeId: null });
      expect(JSON.parse(requests[1]!.body).variables).toEqual({
        id: "PRO-1",
        input: { assigneeId: null },
      });
    }),
  );

  it.effect("reports Linear's reason when an update is rejected", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 200,
        body: { data: null, errors: [{ message: "Invalid state for this team" }] },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const error = yield* api
        .updateIssue("lin_api_key", key("PRO-1"), { stateId: "s-x" })
        .pipe(Effect.flip);
      expect(error).toMatchObject({
        reason: "invalidInput",
        detail: "Invalid state for this team",
      });
    }),
  );

  it.effect("reads an unknown identifier as no issue", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 200,
        body: { data: null, errors: [{ message: "Entity not found" }] },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* api.issue("lin_api_key", key("PRO-404"))).toBeNull();
    }),
  );

  it.effect("fails instead of reading other errors as no issue", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 200,
        body: { data: null, errors: [{ message: "Query too complex" }] },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const error = yield* api.issue("lin_api_key", key("PRO-1")).pipe(Effect.flip);
      expect(error.reason).toBe("invalidResponse");
    }),
  );

  it.effect.each([
    ["an HTTP 429", 429, { errors: [{ message: "Rate limit exceeded" }] }],
    [
      "a RATELIMITED error",
      400,
      { errors: [{ message: "Too many requests", extensions: { code: "RATELIMITED" } }] },
    ],
  ] as const)("reports %s as a rate limit", ([_name, status, body]) =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({ status, body }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const error = yield* api.issue("lin_api_key", key("PRO-1")).pipe(Effect.flip);
      expect(error.reason).toBe("network");
      expect(error.detail).toContain("rate limiting");
    }),
  );

  it("batches keys by team, a hundred numbers per request", () => {
    const many = Array.from({ length: 101 }, (_, index) => key(`PRO-${index + 1}`));
    expect(
      linearIssueBatches([...many, key("PRO-1"), key("ENG-7")]).map((batch) => [
        batch.team,
        batch.numbers.length,
      ]),
    ).toEqual([
      ["PRO", 100],
      ["PRO", 1],
      ["ENG", 1],
    ]);
  });

  it.effect("reads many issues with one request per team", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: { data: { issues: { nodes: [LINEAR_NODE] } } },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const found = yield* api.issuesByKey("lin_api_key", [key("PRO-1"), key("PRO-404")]);
      expect([...found.keys()]).toEqual(["PRO-1"]);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.body).toContain(`"variables":{"team":"PRO","numbers":[1,404]}`);
    }),
  );

  it.effect("reports an authentication error as an unauthorized key", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 400,
        body: {
          errors: [
            { message: "Authentication required", extensions: { type: "authentication error" } },
          ],
        },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const error = yield* api.viewerName("bad").pipe(Effect.flip);
      expect(error.reason).toBe("unauthorized");
    }),
  );
});

describe("normalizeJiraSiteUrl", () => {
  it.each([
    ["acme", "https://acme.atlassian.net"],
    ["acme.atlassian.net", "https://acme.atlassian.net"],
    ["https://acme.atlassian.net/jira/your-work/", "https://acme.atlassian.net"],
    ["http://127.0.0.1:4568", "http://127.0.0.1:4568"],
    ["http://acme.atlassian.net", null],
    ["", null],
  ])("reads %j as %j", (value, expected) => {
    expect(normalizeJiraSiteUrl(value)).toBe(expected);
  });
});

it("quotes JQL strings", () => {
  expect(jqlString('say "hi" \\ bye')).toBe('"say \\"hi\\" \\\\ bye"');
});

const JIRA_CREDENTIALS = {
  siteUrl: "https://acme.atlassian.net",
  email: "ada@example.com",
  apiToken: "token",
};

describe("makeJiraApi", () => {
  it.effect("uses basic auth and maps the issue", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: {
          key: "OPS-7",
          fields: {
            summary: "Rotate the certificates",
            updated: "2026-11-17T10:00:00.000+0000",
            status: {
              name: "In Progress",
              statusCategory: { key: "indeterminate", colorName: "yellow" },
            },
            assignee: { displayName: "Ada Lovelace", avatarUrls: { "24x24": "https://avatar/24" } },
            duedate: "2026-11-21",
            project: { key: "OPS", name: "Operations" },
          },
        },
      }));
      const api = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* api.issue(JIRA_CREDENTIALS, key("OPS-7"))).toEqual({
        tracker: "jira",
        key: "OPS-7",
        title: "Rotate the certificates",
        url: "https://acme.atlassian.net/browse/OPS-7",
        state: { name: "In Progress", color: "#e2b203", category: "indeterminate" },
        assignee: { name: "Ada Lovelace", avatarUrl: "https://avatar/24" },
        dueDate: "2026-11-21",
        updatedAt: "2026-11-17T10:00:00.000+0000",
        project: { name: "Operations", url: "https://acme.atlassian.net/browse/OPS" },
      });
      expect(requests[0]?.authorization).toBe(`Basic ${btoa("ada@example.com:token")}`);
      expect(requests[0]?.url.pathname).toBe("/rest/api/3/issue/OPS-7");
    }),
  );

  it.effect("reads a missing issue as no issue", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 404,
        body: { errorMessages: ["No issue"] },
      }));
      const api = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* api.issue(JIRA_CREDENTIALS, key("OPS-404"))).toBeNull();
    }),
  );

  it.effect("offers each transition's status once and the assignable people", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering((url) =>
        url.pathname.endsWith("/transitions")
          ? {
              status: 200,
              body: {
                transitions: [
                  {
                    id: "31",
                    to: { name: "Done", statusCategory: { key: "done", colorName: "green" } },
                  },
                  {
                    id: "11",
                    to: { name: "To Do", statusCategory: { key: "new", colorName: "blue-gray" } },
                  },
                  {
                    id: "41",
                    to: { name: "Done", statusCategory: { key: "done", colorName: "green" } },
                  },
                ],
              },
            }
          : {
              status: 200,
              body: [
                { accountId: "a-2", displayName: "Grace Hopper", accountType: "atlassian" },
                { accountId: "bot", displayName: "Automation", accountType: "app" },
                {
                  accountId: "a-1",
                  displayName: "Ada Lovelace",
                  avatarUrls: { "24x24": "https://avatar/24" },
                },
                { accountId: "a-3", displayName: "Gone Person", active: false },
              ],
            },
      );
      const api = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* api.editOptions(JIRA_CREDENTIALS, key("OPS-7"))).toEqual({
        states: [
          { id: "11", name: "To Do", color: "#8590a2", category: "new" },
          { id: "31", name: "Done", color: "#22a06b", category: "done" },
        ],
        assignees: [
          { id: "a-1", name: "Ada Lovelace", avatarUrl: "https://avatar/24" },
          { id: "a-2", name: "Grace Hopper", avatarUrl: null },
        ],
      });
      expect(requests.map((request) => request.url.searchParams.get("issueKey"))).toContain(
        "OPS-7",
      );
    }),
  );

  it.effect("transitions and assigns, and reports why Jira refused", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering((url) =>
        url.pathname.endsWith("/assignee")
          ? { status: 200, body: {} }
          : {
              status: 400,
              body: { errorMessages: [], errors: { resolution: "Resolution is required." } },
            },
      );
      const api = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* api.assignIssue(JIRA_CREDENTIALS, key("OPS-7"), null);
      expect(requests[0]).toMatchObject({ method: "PUT", body: '{"accountId":null}' });
      const error = yield* api
        .transitionIssue(JIRA_CREDENTIALS, key("OPS-7"), "31")
        .pipe(Effect.flip);
      expect(requests[1]).toMatchObject({ method: "POST", body: '{"transition":{"id":"31"}}' });
      expect(error).toMatchObject({ reason: "invalidInput", detail: "Resolution is required." });
    }),
  );

  it.effect("searches with JQL and reports rejected credentials", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering((url) =>
        url.pathname.endsWith("/myself")
          ? { status: 401, body: {} }
          : { status: 200, body: { issues: [{ key: "OPS-1", fields: { summary: "One" } }] } },
      );
      const api = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const issues = yield* api.search(JIRA_CREDENTIALS, 'cert "rotation"');
      expect(issues.map((issue) => issue.key)).toEqual(["OPS-1"]);
      expect(JSON.parse(requests[0]!.body).jql).toBe(
        'text ~ "cert \\"rotation\\"" ORDER BY updated DESC',
      );
      // Recent issues need a bounded JQL: the search endpoint rejects unbounded ones.
      yield* api.recentIssues(JIRA_CREDENTIALS);
      expect(JSON.parse(requests[1]!.body)).toMatchObject({
        jql: "updated >= -90d ORDER BY updated DESC",
        maxResults: 50,
      });
      // A filter bounds the JQL itself, so it replaces the 90 day window.
      yield* api.recentIssues(JIRA_CREDENTIALS, {
        states: ["To Do", 'Say "hi"'],
        assignees: ["me", "unassigned"],
        projects: ["Operations"],
      });
      expect(JSON.parse(requests[2]!.body).jql).toBe(
        'status in ("To Do", "Say \\"hi\\"") AND (assignee = currentUser() OR assignee is EMPTY) AND project in ("Operations") ORDER BY updated DESC',
      );
      const error = yield* api.myself(JIRA_CREDENTIALS).pipe(Effect.flip);
      expect(error.reason).toBe("unauthorized");
    }),
  );
});

describe("issue activity", () => {
  it.effect("reads Linear comments and status changes newest first with display names", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 200,
        body: {
          data: {
            issue: {
              comments: {
                nodes: [
                  {
                    id: "c1",
                    body: "First ",
                    createdAt: "2026-11-17T10:00:00.000Z",
                    url: "https://linear.app/acme/issue/PRO-1#comment-c1",
                    user: { name: "ada@example.com", displayName: "ada", avatarUrl: null },
                  },
                  { id: "c2", body: "Bot note", createdAt: "2026-11-18T10:00:00.000Z", user: null },
                ],
              },
              history: {
                nodes: [
                  {
                    id: "h1",
                    createdAt: "2026-11-16T10:00:00.000Z",
                    actor: null,
                    fromState: null,
                    toState: { name: "Todo", color: "#e2e2e2" },
                  },
                  { id: "h2", createdAt: "2026-11-17T09:00:00.000Z", actor: null, toState: null },
                  {
                    id: "h3",
                    createdAt: "2026-11-18T09:00:00.000Z",
                    actor: { name: "ada@example.com", displayName: "ada", avatarUrl: null },
                    fromState: { name: "Todo", color: "#e2e2e2" },
                    toState: { name: "In Progress", color: "#f2c94c" },
                  },
                ],
              },
            },
          },
        },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const activity = yield* linearIssueActivity(api, "lin_api_key", key("PRO-1"));
      expect(activity.comments).toEqual([
        {
          id: "c2",
          author: null,
          createdAt: "2026-11-18T10:00:00.000Z",
          body: "Bot note",
          url: null,
        },
        {
          id: "c1",
          author: { name: "ada", avatarUrl: null },
          createdAt: "2026-11-17T10:00:00.000Z",
          body: "First",
          url: "https://linear.app/acme/issue/PRO-1#comment-c1",
        },
      ]);
      // History entries that did not move the status are left out.
      expect(activity.statusChanges).toEqual([
        {
          id: "h3",
          actor: { name: "ada", avatarUrl: null },
          createdAt: "2026-11-18T09:00:00.000Z",
          from: { name: "Todo", color: "#e2e2e2" },
          to: { name: "In Progress", color: "#f2c94c" },
        },
        {
          id: "h1",
          actor: null,
          createdAt: "2026-11-16T10:00:00.000Z",
          from: null,
          to: { name: "Todo", color: "#e2e2e2" },
        },
      ]);
    }),
  );

  it.effect("fails when Linear refuses, instead of showing no comments", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 429,
        body: { errors: [{ message: "Rate limit exceeded" }] },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const error = yield* linearIssueActivity(api, "lin_api_key", key("PRO-1")).pipe(Effect.flip);
      expect(error.reason).toBe("network");
    }),
  );

  it.effect("reads an unknown Linear issue as no activity", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 200,
        body: { data: null, errors: [{ message: "Entity not found: Issue" }] },
      }));
      const api = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* linearIssueActivity(api, "lin_api_key", key("PRO-404"))).toEqual({
        comments: [],
        statusChanges: [],
      });
    }),
  );

  it.effect("reads Jira comments as text and status changes from the last changelog page", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering((url) =>
        url.pathname.endsWith("/changelog")
          ? {
              status: 200,
              body: {
                total: 150,
                values:
                  url.searchParams.get("startAt") === "50"
                    ? [
                        {
                          id: "200",
                          created: "2026-11-18T08:30:00.000+0100",
                          author: { displayName: "Ada Lovelace" },
                          items: [
                            { field: "assignee", fieldId: "assignee", toString: "Ada Lovelace" },
                            {
                              field: "status",
                              fieldId: "status",
                              fromString: "To Do",
                              toString: "In Progress",
                            },
                          ],
                        },
                      ]
                    : [],
              },
            }
          : JIRA_COMMENTS_RESPONSE,
      );
      const api = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const activity = yield* jiraIssueActivity(api, JIRA_CREDENTIALS, key("OPS-7"));
      expect(activity.statusChanges).toEqual([
        {
          id: "200:status",
          actor: { name: "Ada Lovelace", avatarUrl: null },
          createdAt: "2026-11-18T07:30:00.000Z",
          from: { name: "To Do", color: null },
          to: { name: "In Progress", color: null },
        },
      ]);
      expect(activity.comments).toEqual([
        {
          id: "10",
          author: { name: "Ada Lovelace", avatarUrl: "https://a/48" },
          createdAt: "2026-11-17T10:00:00.000+0000",
          body: "@Grace tested in QA2\nAll good",
          url: "https://acme.atlassian.net/browse/OPS-7?focusedCommentId=10",
        },
      ]);
      const comments = requests.find((request) => request.url.pathname.endsWith("/comment"));
      expect(comments?.url.pathname).toBe("/rest/api/3/issue/OPS-7/comment");
      expect(comments?.url.searchParams.get("orderBy")).toBe("-created");
    }),
  );
});

const JIRA_COMMENTS_RESPONSE = {
  status: 200,
  body: {
    comments: [
      {
        id: "10",
        created: "2026-11-17T10:00:00.000+0000",
        author: { displayName: "Ada Lovelace", avatarUrls: { "48x48": "https://a/48" } },
        body: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "mention", attrs: { text: "@Grace" } },
                { type: "text", text: " tested in QA2" },
              ],
            },
            { type: "paragraph", content: [{ type: "text", text: "All good" }] },
          ],
        },
      },
    ],
  },
};
