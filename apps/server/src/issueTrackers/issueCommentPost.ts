import {
  IssueTrackerError,
  type IssueKey,
  type IssueTrackerMentionCandidatesResult,
  type TrackerCommentMention,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { JiraApi, JiraCredentials } from "./jiraApi.ts";
import { type LinearApi, linearUserName } from "./linearApi.ts";

// Fork-only comment posting with mentions for the thread panel's ticket modal; see
// CUSTOM_DEVELOPMENT.md.

const CANDIDATE_LIMIT = 20;

export type CommentSegment =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "mention"; readonly id: string; readonly name: string };

const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}_]/u.test(char);

/** The body cut into text and the `@name` of each listed mention; longer names win a shared prefix. */
export function splitCommentMentions(
  body: string,
  mentions: ReadonlyArray<TrackerCommentMention>,
): CommentSegment[] {
  const byLength = mentions.toSorted((left, right) => right.name.length - left.name.length);
  const segments: CommentSegment[] = [];
  let text = "";
  let index = 0;
  while (index < body.length) {
    const mention =
      body[index] === "@" && !isWordChar(body[index - 1])
        ? byLength.find(
            (candidate) =>
              body.startsWith(`@${candidate.name}`, index) &&
              !isWordChar(body[index + candidate.name.length + 1]),
          )
        : undefined;
    if (mention === undefined) {
      text += body[index];
      index += 1;
      continue;
    }
    if (text.length > 0) segments.push({ type: "text", text });
    text = "";
    segments.push({ type: "mention", id: mention.id, name: mention.name });
    index += mention.name.length + 1;
  }
  if (text.length > 0) segments.push({ type: "text", text });
  return segments;
}

/** Linear turns a member's plain profile URL in markdown into a mention of them. */
export function linearCommentMarkdown(
  segments: ReadonlyArray<CommentSegment>,
  profileUrls: ReadonlyMap<string, string>,
): string {
  return segments
    .map((segment) =>
      segment.type === "text" ? segment.text : (profileUrls.get(segment.id) ?? `@${segment.name}`),
    )
    .join("");
}

type AdfInline =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "hardBreak" }
  | { readonly type: "mention"; readonly attrs: { readonly id: string; readonly text: string } };

/** An Atlassian Document Format body: blank lines split paragraphs, single newlines break lines. */
export function jiraCommentDocument(segments: ReadonlyArray<CommentSegment>) {
  const paragraphs: AdfInline[][] = [];
  let current: AdfInline[] = [];
  const close = () => {
    while (current.at(-1)?.type === "hardBreak") current.pop();
    if (current.length > 0) paragraphs.push(current);
    current = [];
  };
  for (const segment of segments) {
    if (segment.type === "mention") {
      current.push({ type: "mention", attrs: { id: segment.id, text: `@${segment.name}` } });
      continue;
    }
    for (const piece of segment.text.replace(/\r\n?/g, "\n").split(/(\n+)/)) {
      if (piece.length === 0) continue;
      if (piece.startsWith("\n")) {
        if (piece.length > 1) close();
        else if (current.length > 0) current.push({ type: "hardBreak" });
      } else current.push({ type: "text", text: piece });
    }
  }
  close();
  return {
    type: "doc",
    version: 1,
    content: paragraphs.map((content) => ({ type: "paragraph", content })),
  };
}

const LinearUser = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  displayName: Schema.optional(Schema.String),
  avatarUrl: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeLinearUsers = Schema.decodeUnknownEffect(
  Schema.Struct({ users: Schema.Struct({ nodes: Schema.Array(LinearUser) }) }),
);
const decodeLinearCommentTarget = Schema.decodeUnknownEffect(
  Schema.Struct({
    issue: Schema.NullOr(Schema.Struct({ id: Schema.String })),
    users: Schema.Struct({ nodes: Schema.Array(LinearUser) }),
  }),
);
const decodeLinearCommentCreate = Schema.decodeUnknownEffect(
  Schema.Struct({ commentCreate: Schema.Struct({ success: Schema.Boolean }) }),
);
const decodeJiraUsers = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      accountId: Schema.String,
      displayName: Schema.optional(Schema.String),
      accountType: Schema.optional(Schema.String),
      active: Schema.optional(Schema.Boolean),
      avatarUrls: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
);

const trackerError =
  (tracker: "linear" | "jira", reason: IssueTrackerError["reason"], detail: string) =>
  (cause?: unknown) =>
    new IssueTrackerError({ tracker, reason, detail, cause });

const linearInvalid = trackerError(
  "linear",
  "invalidResponse",
  "Linear returned a response T3 Code could not read.",
);
const jiraInvalid = trackerError(
  "jira",
  "invalidResponse",
  "Jira returned a response T3 Code could not read.",
);

/** Active workspace members whose name or display name contains the query, A to Z. */
export const linearMentionCandidates = Effect.fn("IssueCommentPost.linearCandidates")(function* (
  linear: LinearApi,
  apiKey: string,
  query: string,
) {
  const result = yield* linear.graphql(
    apiKey,
    `query MentionCandidates($term: String!) {
      users(
        first: ${CANDIDATE_LIMIT}
        filter: {
          active: { eq: true }
          or: [{ name: { containsIgnoreCase: $term } }, { displayName: { containsIgnoreCase: $term } }]
        }
      ) { nodes { id name displayName avatarUrl } }
    }`,
    { term: query.trim() },
  );
  if (result._tag === "errors") return yield* linearInvalid(result.message);
  const { users } = yield* decodeLinearUsers(result.data).pipe(Effect.mapError(linearInvalid));
  return {
    users: users.nodes
      .map((user) => ({
        id: user.id,
        name: linearUserName(user),
        avatarUrl: user.avatarUrl ?? null,
      }))
      .toSorted((left, right) => left.name.localeCompare(right.name)),
  } satisfies IssueTrackerMentionCandidatesResult;
});

/** Users who can see the issue, so a mention reaches someone able to open it. */
export const jiraMentionCandidates = Effect.fn("IssueCommentPost.jiraCandidates")(function* (
  jira: JiraApi,
  credentials: JiraCredentials,
  key: IssueKey,
  query: string,
) {
  const params = new URLSearchParams({ issueKey: key, maxResults: String(CANDIDATE_LIMIT) });
  if (query.trim().length > 0) params.set("query", query.trim());
  const response = yield* jira.request(
    credentials,
    `/rest/api/3/user/viewissue/search?${params.toString()}`,
  );
  // Jira answers a search it will not run, such as one without a query on some sites, with 400.
  if (response.status === 400 || response.status === 404) return { users: [] };
  const json = yield* jira.readJson(response);
  const users = yield* decodeJiraUsers(json).pipe(Effect.mapError(jiraInvalid));
  return {
    users: users
      // Apps and deactivated accounts cannot read a mention.
      .filter((user) => user.active !== false && user.accountType !== "app")
      .flatMap((user) =>
        user.displayName === undefined
          ? []
          : [
              {
                id: user.accountId,
                name: user.displayName,
                avatarUrl: user.avatarUrls?.["24x24"] ?? user.avatarUrls?.["48x48"] ?? null,
              },
            ],
      ),
  } satisfies IssueTrackerMentionCandidatesResult;
});

export const postLinearComment = Effect.fn("IssueCommentPost.linear")(function* (
  linear: LinearApi,
  apiKey: string,
  key: IssueKey,
  body: string,
  mentions: ReadonlyArray<TrackerCommentMention>,
) {
  const segments = splitCommentMentions(body, mentions);
  const ids = [
    ...new Set(segments.flatMap((segment) => (segment.type === "mention" ? [segment.id] : []))),
  ];
  // The issue's UUID, and each mentioned member's profile URL for the mention markdown.
  const target = yield* linear.graphql(
    apiKey,
    `query CommentTarget($id: String!, $users: [ID!]) {
      issue(id: $id) { id }
      users(first: 50, filter: { id: { in: $users } }) { nodes { id name url } }
    }`,
    { id: key, users: ids },
  );
  if (target._tag === "errors") {
    return yield* trackerError(
      "linear",
      "invalidInput",
      `Linear cannot find ${key}.`,
    )(target.message);
  }
  const { issue, users } = yield* decodeLinearCommentTarget(target.data).pipe(
    Effect.mapError(linearInvalid),
  );
  if (issue === null) {
    return yield* trackerError("linear", "invalidInput", `Linear cannot find ${key}.`)();
  }
  const profileUrls = new Map(
    users.nodes.flatMap((user) => (user.url ? [[user.id, user.url] as const] : [])),
  );
  const result = yield* linear.graphql(
    apiKey,
    `mutation CommentCreate($input: CommentCreateInput!) {
      commentCreate(input: $input) { success }
    }`,
    { input: { issueId: issue.id, body: linearCommentMarkdown(segments, profileUrls) } },
  );
  if (result._tag === "errors") {
    return yield* trackerError("linear", "invalidInput", result.message)();
  }
  const { commentCreate } = yield* decodeLinearCommentCreate(result.data).pipe(
    Effect.mapError(linearInvalid),
  );
  if (!commentCreate.success) {
    return yield* trackerError("linear", "invalidInput", `Linear did not add the comment.`)();
  }
});

export const postJiraComment = Effect.fn("IssueCommentPost.jira")(function* (
  jira: JiraApi,
  credentials: JiraCredentials,
  key: IssueKey,
  body: string,
  mentions: ReadonlyArray<TrackerCommentMention>,
) {
  const response = yield* jira.request(
    credentials,
    `/rest/api/3/issue/${encodeURIComponent(key)}/comment`,
    { body: jiraCommentDocument(splitCommentMentions(body, mentions)) },
  );
  yield* jira.expectNoContent(response, `Jira did not add the comment to ${key}.`);
});
