import type { TrackerKind } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { IssuesPage } from "../components/issues/IssuesPage";

// Fork-only Tickets page (upstream owns /issues); see CUSTOM_DEVELOPMENT.md.
export const Route = createFileRoute("/_chat/tickets")({
  validateSearch: (raw: Record<string, unknown>): { tracker?: TrackerKind } =>
    raw.tracker === "linear" || raw.tracker === "jira" ? { tracker: raw.tracker } : {},
  component: IssuesPage,
});
