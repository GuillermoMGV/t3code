import { IssueTrackerError, type IssueKey } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { postJiraComment } from "./issueCommentPost.ts";
import type { JiraApi, JiraCredentials } from "./jiraApi.ts";
import type { LinearApi } from "./linearApi.ts";

// Fork-only 👌 reaction on ticket comments from the thread panel's modal; see CUSTOM_DEVELOPMENT.md.

const LINEAR_EMOJI = "ok_hand";
const JIRA_EMOJI_ID = "1f44c";
const FALLBACK_BODY = "👌";

const decodeLinearReaction = Schema.decodeUnknownEffect(
  Schema.Struct({ reactionCreate: Schema.Struct({ success: Schema.Boolean }) }),
);
const decodeTenantInfo = Schema.decodeUnknownEffect(Schema.Struct({ cloudId: Schema.String }));
const decodeJiraIssueId = Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }));

const trackerError =
  (tracker: "linear" | "jira", reason: IssueTrackerError["reason"], detail: string) =>
  (cause?: unknown) =>
    new IssueTrackerError({ tracker, reason, detail, cause });

export const reactToLinearComment = Effect.fn("IssueCommentReaction.linear")(function* (
  linear: LinearApi,
  apiKey: string,
  commentId: string,
) {
  const result = yield* linear.graphql(
    apiKey,
    `mutation ReactionCreate($input: ReactionCreateInput!) {
      reactionCreate(input: $input) { success }
    }`,
    { input: { commentId, emoji: LINEAR_EMOJI } },
  );
  if (result._tag === "errors") {
    return yield* trackerError("linear", "invalidInput", result.message)();
  }
  const { reactionCreate } = yield* decodeLinearReaction(result.data).pipe(
    Effect.mapError(
      trackerError(
        "linear",
        "invalidResponse",
        "Linear returned a response T3 Code could not read.",
      ),
    ),
  );
  if (!reactionCreate.success) {
    return yield* trackerError("linear", "invalidInput", "Linear did not add the reaction.")();
  }
});

/**
 * Jira Cloud has no public reactions API; this is the endpoint its own UI uses, so it may stop
 * working (or refuse scoped tokens). Then the 👌 goes out as a short comment instead.
 */
export const reactToJiraComment = Effect.fn("IssueCommentReaction.jira")(function* (
  jira: JiraApi,
  credentials: JiraCredentials,
  key: IssueKey,
  commentId: string,
) {
  const reaction = Effect.gen(function* () {
    const { cloudId } = yield* jira
      .readJson(yield* jira.request(credentials, "/_edge/tenant_info"))
      .pipe(Effect.flatMap(decodeTenantInfo));
    const { id: issueId } = yield* jira
      .readJson(
        yield* jira.request(
          credentials,
          `/rest/api/3/issue/${encodeURIComponent(key)}?fields=none`,
        ),
      )
      .pipe(Effect.flatMap(decodeJiraIssueId));
    const ari = `ari:cloud:jira:${cloudId}:comment/${issueId}/${commentId}`;
    const response = yield* jira.request(
      credentials,
      `/rest/reactions/1.0/reactions/${encodeURIComponent(ari)}/${JIRA_EMOJI_ID}`,
      {},
      "PUT",
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* trackerError("jira", "invalidResponse", `HTTP ${response.status}`)();
    }
  });
  yield* reaction.pipe(
    Effect.catch(() => postJiraComment(jira, credentials, key, FALLBACK_BODY, [])),
  );
});
