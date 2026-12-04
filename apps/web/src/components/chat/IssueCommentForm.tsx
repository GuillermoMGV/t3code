/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import { useAtom } from "@effect/atom-react";
import {
  ISSUE_TRACKER_LABELS,
  type EnvironmentId,
  type TrackerCommentMention,
  type TrackerIssue,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { MessageSquarePlusIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { cn } from "~/lib/utils";
import { issueTrackerEnvironment } from "~/state/forkIssueTrackers";
import { useDebouncedValue } from "~/state/queries";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  activeMention,
  insertMention,
  MENTION_SEARCH_DEBOUNCE_MS,
  mentionsInBody,
} from "./issueCommentForm.logic";
import { IssueAssigneeBadge } from "./IssueTrackerParts";

// Fork-only comment box with @mentions for the ticket activity modal; see CUSTOM_DEVELOPMENT.md.

type Draft = {
  readonly open: boolean;
  readonly body: string;
  readonly mentions: ReadonlyArray<TrackerCommentMention>;
};
const EMPTY_DRAFT: Draft = { open: false, body: "", mentions: [] };

// Kept outside the modal, so closing it by accident does not lose a half-written comment.
const draftAtom = Atom.family((key: string) =>
  Atom.make<Draft>(EMPTY_DRAFT).pipe(
    Atom.keepAlive,
    Atom.withLabel(`issue-trackers:comment-draft:${key}`),
  ),
);

const MAX_SHOWN_CANDIDATES = 6;

export function IssueCommentForm({
  environmentId,
  issue,
  onPosted,
}: {
  environmentId: EnvironmentId;
  issue: TrackerIssue;
  onPosted: () => void;
}) {
  const [draft, setDraft] = useAtom(draftAtom(`${environmentId}:${issue.tracker}:${issue.key}`));
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [posting, setPosting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mutate = useAtomCommand(issueTrackerEnvironment.mutate, { reportFailure: false });
  const tracker = ISSUE_TRACKER_LABELS[issue.tracker];

  const query = useDebouncedValue(mention?.query ?? null, MENTION_SEARCH_DEBOUNCE_MS);
  const candidates = useEnvironmentQuery(
    mention !== null && query !== null
      ? issueTrackerEnvironment.mentionCandidates({
          environmentId,
          input: { tracker: issue.tracker, key: issue.key, query },
        })
      : null,
  );
  const shown = (candidates.data?.users ?? []).slice(0, MAX_SHOWN_CANDIDATES);
  const active = Math.min(highlight, Math.max(shown.length - 1, 0));

  const syncMention = (text: string, caret: number) => {
    const next = activeMention(text, caret);
    if (next?.start !== mention?.start) setHighlight(0);
    setMention(next);
  };

  const pick = (user: { id: string; name: string }) => {
    const textarea = textareaRef.current;
    if (mention === null || textarea === null) return;
    const next = insertMention(draft.body, mention.start, textarea.selectionStart, user.name);
    setDraft({
      ...draft,
      body: next.text,
      mentions: [...draft.mentions, { id: user.id, name: user.name }],
    });
    setMention(null);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(next.caret, next.caret);
    });
  };

  const submit = async () => {
    const body = draft.body.trim();
    if (body.length === 0 || posting) return;
    setPosting(true);
    const result = await mutate({
      environmentId,
      input: {
        type: "addComment",
        tracker: issue.tracker,
        key: issue.key,
        body,
        mentions: mentionsInBody(body, draft.mentions),
      },
    });
    setPosting(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: `Could not comment on ${issue.key}`,
        description: formatEnvironmentQueryError(result.cause),
      });
      return;
    }
    setDraft(EMPTY_DRAFT);
    setMention(null);
    onPosted();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (mention !== null && shown.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((active + step + shown.length) % shown.length);
        return;
      }
      if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
        event.preventDefault();
        pick(shown[active]!);
        return;
      }
    }
    if (event.key === "Escape" && mention !== null) {
      // Closes the list only; the modal stays open.
      event.preventDefault();
      event.stopPropagation();
      setMention(null);
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  };

  if (!draft.open) {
    return (
      <button
        type="button"
        className="flex w-full cursor-text items-center gap-2 rounded-lg border border-input bg-background px-3 py-1.5 text-left text-sm text-muted-foreground shadow-xs/5 outline-none hover:border-ring/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24 focus-visible:ring-inset dark:bg-input/32"
        onClick={() => setDraft({ ...draft, open: true })}
      >
        <MessageSquarePlusIcon aria-hidden className="size-3.5 shrink-0" />
        Write a comment in {tracker}…
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        ref={textareaRef}
        rows={3}
        autoFocus
        aria-label={`Comment on ${issue.key}`}
        placeholder="Write a comment. Type @ to mention someone."
        value={draft.body}
        disabled={posting}
        onChange={(event) => {
          setDraft({ ...draft, body: event.target.value });
          syncMention(event.target.value, event.target.selectionStart);
        }}
        onSelect={(event) =>
          syncMention(event.currentTarget.value, event.currentTarget.selectionStart)
        }
        onBlur={() => setMention(null)}
        onKeyDown={onKeyDown}
      />
      {mention === null ? null : (
        <div className="rounded-lg border bg-popover p-1 text-sm shadow-xs/5">
          {shown.length === 0 ? (
            <p className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground">
              {candidates.isPending || query !== mention.query ? (
                <>
                  <Spinner size="sm" aria-hidden />
                  Searching {tracker}…
                </>
              ) : candidates.error !== null ? (
                candidates.error
              ) : (
                `Nobody in ${tracker} matches “${mention.query}”.`
              )}
            </p>
          ) : (
            <ul role="listbox" aria-label="People to mention">
              {shown.map((user, index) => (
                <li
                  key={user.id}
                  role="option"
                  aria-selected={index === active}
                  aria-label={user.name}
                  className={cn(
                    "flex cursor-pointer items-center rounded-md px-2 py-1.5",
                    index === active && "bg-accent text-accent-foreground",
                  )}
                  // Keeps the textarea focused, so the caret position stays readable.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => pick(user)}
                >
                  <IssueAssigneeBadge assignee={user} className="gap-2" />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted-foreground">
          @ to mention · Ctrl+Enter to send
        </span>
        <Button
          size="xs"
          variant="ghost"
          disabled={posting}
          onClick={() => {
            setDraft(EMPTY_DRAFT);
            setMention(null);
          }}
        >
          Cancel
        </Button>
        <Button
          size="xs"
          disabled={posting || draft.body.trim().length === 0}
          onClick={() => void submit()}
        >
          {posting ? <Spinner size="sm" aria-hidden /> : null}
          Comment
        </Button>
      </div>
    </div>
  );
}
