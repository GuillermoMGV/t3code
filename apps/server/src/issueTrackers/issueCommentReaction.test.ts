import { describe, expect, it } from "@effect/vitest";
import type { IssueKey } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { reactToJiraComment, reactToLinearComment } from "./issueCommentReaction.ts";
import { makeJiraApi } from "./jiraApi.ts";
import { makeLinearApi } from "./linearApi.ts";

const JIRA_CREDENTIALS = {
  siteUrl: "https://acme.atlassian.net",
  email: "me@example.com",
  apiToken: "token",
};

function httpAnswering(answer: (url: URL) => { status: number; body: unknown }) {
  const requests: Array<{ method: string; url: URL; body: string }> = [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      requests.push({ method: request.method, url, body });
      const { status, body: responseBody } = answer(url);
      return HttpClientResponse.fromWeb(request, Response.json(responseBody, { status }));
    }),
  );
  return { requests, http };
}

describe("reactToLinearComment", () => {
  it.effect("creates an ok_hand reaction on the comment", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(() => ({
        status: 200,
        body: { data: { reactionCreate: { success: true } } },
      }));
      const linear = yield* makeLinearApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* reactToLinearComment(linear, "key", "c-1");
      expect(JSON.parse(requests[0]!.body).variables).toEqual({
        input: { commentId: "c-1", emoji: "ok_hand" },
      });
    }),
  );
});

describe("reactToJiraComment", () => {
  const answer = (reactionStatus: number) => (url: URL) => {
    if (url.pathname === "/_edge/tenant_info") return { status: 200, body: { cloudId: "cloud" } };
    if (url.pathname === "/rest/api/3/issue/OPS-7") return { status: 200, body: { id: "10001" } };
    if (url.pathname.startsWith("/rest/reactions/")) return { status: reactionStatus, body: {} };
    return { status: 201, body: {} };
  };

  it.effect("puts the reaction on the comment's ARI", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(answer(200));
      const jira = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* reactToJiraComment(jira, JIRA_CREDENTIALS, "OPS-7" as IssueKey, "20001");
      expect(requests.at(-1)).toMatchObject({ method: "PUT" });
      expect(requests.at(-1)!.url.pathname).toBe(
        "/rest/reactions/1.0/reactions/ari%3Acloud%3Ajira%3Acloud%3Acomment%2F10001%2F20001/1f44c",
      );
      expect(requests).toHaveLength(3);
    }),
  );

  it.effect("falls back to a 👌 comment when Jira refuses the reaction", () =>
    Effect.gen(function* () {
      const { requests, http } = httpAnswering(answer(401));
      const jira = yield* makeJiraApi.pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* reactToJiraComment(jira, JIRA_CREDENTIALS, "OPS-7" as IssueKey, "20001");
      expect(requests.at(-1)!.url.pathname).toBe("/rest/api/3/issue/OPS-7/comment");
      expect(requests.at(-1)!.body).toContain("👌");
    }),
  );
});
