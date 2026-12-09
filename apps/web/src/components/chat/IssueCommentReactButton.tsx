/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import { ISSUE_TRACKER_LABELS, type EnvironmentId, type TrackerIssue } from "@t3tools/contracts";
import { useState } from "react";

import { issueTrackerEnvironment } from "~/state/forkIssueTrackers";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

// Fork-only 👌 reaction on a ticket comment in the activity modal; see CUSTOM_DEVELOPMENT.md.

export function IssueCommentReactButton({
  environmentId,
  issue,
  commentId,
  onReacted,
}: {
  environmentId: EnvironmentId;
  issue: TrackerIssue;
  commentId: string;
  onReacted: () => void;
}) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const mutate = useAtomCommand(issueTrackerEnvironment.mutate, { reportFailure: false });
  const label = state === "sent" ? "Reacted with 👌" : "React with 👌";

  const react = async () => {
    if (state !== "idle") return;
    setState("sending");
    const result = await mutate({
      environmentId,
      input: { type: "reactToComment", tracker: issue.tracker, key: issue.key, commentId },
    });
    if (result._tag === "Failure") {
      setState("idle");
      toastManager.add({
        type: "error",
        title: `Could not react in ${ISSUE_TRACKER_LABELS[issue.tracker]}`,
        description: formatEnvironmentQueryError(result.cause),
      });
      return;
    }
    setState("sent");
    onReacted();
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant={state === "sent" ? "secondary" : "ghost"}
            aria-label={label}
            aria-pressed={state === "sent"}
            disabled={state === "sending"}
            onClick={() => void react()}
          />
        }
      >
        {state === "sending" ? <Spinner aria-hidden /> : <span aria-hidden>👌</span>}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
