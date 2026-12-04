import { describe, expect, it } from "@effect/vitest";
import type { IssueKey } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  jiraCommentDocument,
  jiraMentionCandidates,
  linearCommentMarkdown,
  linearMentionCandidates,
  postJiraComment,
  postLinearComment,
  splitCommentMentions,
} from "./issueCommentPost.ts";
import { makeJiraApi } from "./jiraApi.ts";
import { makeLinearApi } from "./linearApi.ts";

const key = (value: string) => value as IssueKey;
const ADA = { id: "u-ada", name: "Ada" };
const ADA_LOVELACE = { id: "u-ada-l", name: "Ada Lovelace" };
const JIRA_CREDENTIALS = {
  siteUrl: "https://acme.atlassian.net",
  email: "me@example.com",
  apiToken: "token",
};

function httpAnswering(answer: (url: URL, body: string) => { status: number; body: unknown }) {
  const requests: Array<{ method: string; url: URL; body: string }> = [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      requests.push({ method: request.method, url, body });
      const { status, body: responseBody } = answer(url, body);
      return HttpClientResponse.fromWeb(request, Response.json(responseBody, { status }));
    }),
  );
  return { requests, http };
}

describe("splitCommentMentions", () => {
  it("prefers the longer name and leaves emails and unlisted names as text", () => {
    expect(
      splitCommentMentions("Hi @Ada Lovelace and @Ada, mail a@Ada.com or @Bob", [
        ADA,
        ADA_LOVELACE,
      ]),
    ).toEqual([
      { type: "text", text: "Hi " },
      { type: "mention", id: "u-ada-l", name: "Ada Lovelace" },
      { type: "text", text: " and " },
      { type: "mention", id: "u-ada", name: "Ada" },
      { type: "text", text: ", mail a@Ada.com or @Bob" },
    ]);
  });

  it("does not match a name that continues into a longer word", () => {
    expect(splitCommentMentions("@Adam", [ADA])).toEqual([{ type: "text", text: "@Adam" }]);
  });
});

describe("comment bodies", () => {
  const segments = splitCommentMentions("Hey @Ada\nplease check\n\n\nThanks", [ADA]);

  it("writes Linear mentions as profile URLs, falling back to the name", () => {
    expect(
      linearCommentMarkdown(segments, new Map([["u-ada", "https://linear.app/acme/profiles/ada"]])),
    ).toBe("Hey https://linear.app/acme/profiles/ada\nplease check\n\n\nThanks");
    expect(linearCommentMarkdown(segments, new Map())).toBe("Hey @Ada\nplease check\n\n\nThanks");
  });

  it("writes Jira paragraphs, line breaks and mention nodes", () => {
    expect(jiraCommentDocument(segments)).toEqual({
      type: "doc",
      version: 1,
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hey " },
            { type: "mention", attrs: { id: "u-ada", text: "@Ada" } },
            { type: "hardBreak" },
            { type: "text", text: "please check" },
          ],
        },
        { type: "paragraph", content: [{ type: "text", text: "Thanks" }] },
      ],
    });
  });
});

describe("Linear comments", () => {
  it.effect("lists active members matching the query", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: {
          data: {
            users: {
              nodes: [
                { id: "2", name: "zoe@acme.com", displayName: "zoe", avatarUrl: null },
                { id: "1", name: "Ada Lovelace", displayName: "ada" },
              ],
            },
          },
        },
      }));
      const linear = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* linearMentionCandidates(linear, "lin_key", " ad ")).toEqual({
        users: [
          { id: "1", name: "Ada Lovelace", avatarUrl: null },
          { id: "2", name: "zoe", avatarUrl: null },
        ],
      });
      expect(JSON.parse(requests[0]!.body).variables).toEqual({ term: "ad" });
    }),
  );

  it.effect("creates the comment on the issue's id with mention profile URLs", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering((_url, body) => ({
        status: 200,
        body: body.includes("CommentCreate")
          ? { data: { commentCreate: { success: true } } }
          : {
              data: {
                issue: { id: "issue-uuid" },
                users: {
                  nodes: [
                    { id: "u-ada", name: "Ada", url: "https://linear.app/acme/profiles/ada" },
                  ],
                },
              },
            },
      }));
      const linear = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* postLinearComment(linear, "lin_key", key("PRO-1"), "cc @Ada", [ADA]);
      expect(JSON.parse(requests[0]!.body).variables).toEqual({ id: "PRO-1", users: ["u-ada"] });
      expect(JSON.parse(requests[1]!.body).variables).toEqual({
        input: { issueId: "issue-uuid", body: "cc https://linear.app/acme/profiles/ada" },
      });
    }),
  );

  it.effect("reports a missing issue", () =>
    Effect.gen(function* () {
      const { http } = httpAnswering(() => ({
        status: 200,
        body: { data: null, errors: [{ message: "Entity not found: Issue" }] },
      }));
      const linear = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      const error = yield* postLinearComment(linear, "k", key("PRO-9"), "hi", []).pipe(Effect.flip);
      expect(error).toMatchObject({ reason: "invalidInput", detail: "Linear cannot find PRO-9." });
    }),
  );
});

describe("Jira comments", () => {
  it.effect("lists people who can see the issue, without apps or inactive accounts", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: [
          { accountId: "a1", displayName: "Ada", avatarUrls: { "24x24": "https://a/1.png" } },
          { accountId: "a2", displayName: "Bot", accountType: "app" },
          { accountId: "a3", displayName: "Gone", active: false },
        ],
      }));
      const jira = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      expect(yield* jiraMentionCandidates(jira, JIRA_CREDENTIALS, key("OPS-7"), "ad")).toEqual({
        users: [{ id: "a1", name: "Ada", avatarUrl: "https://a/1.png" }],
      });
      expect(requests[0]!.url.pathname).toBe("/rest/api/3/user/viewissue/search");
      expect(requests[0]!.url.searchParams.get("issueKey")).toBe("OPS-7");
      expect(requests[0]!.url.searchParams.get("query")).toBe("ad");
    }),
  );

  it.effect("posts the comment as a document and reports why Jira refused", () =>
    Effect.gen(function* () {
      let refuse = false;
      const { requests, http } = httpAnswering(() =>
        refuse
          ? { status: 400, body: { errorMessages: ["Comment body can not be empty!"] } }
          : { status: 201, body: { id: "100" } },
      );
      const jira = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* postJiraComment(jira, JIRA_CREDENTIALS, key("OPS-7"), "@Ada look", [ADA]);
      expect(requests[0]).toMatchObject({ method: "POST" });
      expect(requests[0]!.url.pathname).toBe("/rest/api/3/issue/OPS-7/comment");
      expect(JSON.parse(requests[0]!.body).body.content[0].content[0]).toEqual({
        type: "mention",
        attrs: { id: "u-ada", text: "@Ada" },
      });
      refuse = true;
      const error = yield* postJiraComment(jira, JIRA_CREDENTIALS, key("OPS-7"), "x", []).pipe(
        Effect.flip,
      );
      expect(error).toMatchObject({ detail: "Comment body can not be empty!" });
    }),
  );
});
