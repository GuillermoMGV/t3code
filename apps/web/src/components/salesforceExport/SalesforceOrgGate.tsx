/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import type { EnvironmentId, SalesforceOrg, SalesforceState } from "@t3tools/contracts";
import { ChevronDownIcon, CloudIcon, RotateCcwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuTrigger } from "../ui/menu";
import { SalesforceOrgMenuPopup } from "../chat/SalesforceOrgMenu";
import {
  SalesforceStatusDot,
  SalesforceTypeBadge,
  useSalesforce,
} from "../chat/SalesforceOrgParts";
import { currentSalesforceOrg, salesforceOrgName } from "../chat/salesforceOrgs.logic";

// Fork-only Salesforce panels (Export, Execute Anonymous, Async Jobs); see CUSTOM_DEVELOPMENT.md.

/**
 * Renders `children` with an org, or a pointer to what is missing. The org starts as the thread's
 * default; `orgPicker` switches it for this panel only, never the folder's `target-org`.
 */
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
    /** The org the panel works on: the picked one, else the thread's default. */
    org: SalesforceOrg;
    state: SalesforceState;
    salesforce: ReturnType<typeof useSalesforce>;
    /** The org name as a menu to pick another org, for the panel's header. */
    orgPicker: ReactNode;
  }) => ReactNode;
}) {
  const salesforce = useSalesforce(environmentId, cwd);
  const [pickedUsername, setPickedUsername] = useState<string | null>(null);
  const state = salesforce.state;
  const threadOrg = state === null ? null : currentSalesforceOrg(state);

  if (cwd !== null && state !== null && threadOrg !== null) {
    const org = state.orgs.find((item) => item.username === pickedUsername) ?? threadOrg;
    const followsThread = org.username === threadOrg.username;
    const orgName = salesforceOrgName(org);
    const orgPicker = (
      <>
        <Menu>
          <MenuTrigger
            render={<Button variant="ghost" size="xs" aria-label={`Salesforce org: ${orgName}`} />}
          >
            <SalesforceStatusDot org={org} />
            <span className="min-w-0 truncate font-medium">{orgName}</span>
            <SalesforceTypeBadge type={org.type} />
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <SalesforceOrgMenuPopup
            state={state}
            selectedUsername={org.username}
            placeholder="Switch org for this panel"
            onSelect={(picked) =>
              setPickedUsername(picked.username === threadOrg.username ? null : picked.username)
            }
            footer={
              followsThread ? null : (
                <MenuItem onClick={() => setPickedUsername(null)}>
                  <RotateCcwIcon aria-hidden />
                  Use the thread&apos;s org ({salesforceOrgName(threadOrg)})
                </MenuItem>
              )
            }
          />
        </Menu>
        {followsThread ? null : (
          <span className="text-xs text-muted-foreground">not the thread&apos;s org</span>
        )}
      </>
    );
    return children({ cwd, org, state, salesforce, orgPicker });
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
