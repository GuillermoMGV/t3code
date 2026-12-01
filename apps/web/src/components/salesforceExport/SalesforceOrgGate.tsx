import type { EnvironmentId, SalesforceOrg, SalesforceState } from "@t3tools/contracts";
import { CloudIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useSalesforce } from "../chat/SalesforceOrgParts";
import { currentSalesforceOrg } from "../chat/salesforceOrgs.logic";

// Fork-only Salesforce panels (Export, Execute Anonymous); see CUSTOM_DEVELOPMENT.md.

/** Renders `children` with the thread's Salesforce org, or a pointer to what is missing. */
export function SalesforceOrgGate({
  environmentId,
  cwd,
  action,
  children,
}: {
  environmentId: EnvironmentId;
  cwd: string | null;
  /** What the panel does, completing "Open a project thread to …". */
  action: string;
  children: (context: {
    cwd: string;
    org: SalesforceOrg;
    state: SalesforceState;
    salesforce: ReturnType<typeof useSalesforce>;
  }) => ReactNode;
}) {
  const salesforce = useSalesforce(environmentId, cwd);
  const state = salesforce.state;
  const org = state === null ? null : currentSalesforceOrg(state);

  if (cwd !== null && state !== null && org !== null) {
    return children({ cwd, org, state, salesforce });
  }

  const message =
    cwd === null
      ? `Open a project thread to ${action}.`
      : state === null || state.loading
        ? "Loading Salesforce orgs…"
        : !state.isDxProject
          ? "This workspace is not a Salesforce DX project (no sfdx-project.json)."
          : state.cli !== null && !state.cli.installed
            ? `Install the Salesforce CLI (sf) to ${action}.`
            : "No org is connected to this thread. Pick one in the Salesforce row of the thread details panel, then come back.";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <CloudIcon aria-hidden className="size-6 text-muted-foreground" />
      <p className="max-w-80 text-sm text-muted-foreground">{message}</p>
    </div>
  );
}
