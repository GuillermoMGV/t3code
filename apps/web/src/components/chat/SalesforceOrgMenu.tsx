/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import type { SalesforceOrg, SalesforceState } from "@t3tools/contracts";
import { CheckIcon, StarIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { MenuItem, MenuPopup, MenuSearchInput, MenuSeparator } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { SalesforceStatusDot, SalesforceTypeBadge } from "./SalesforceOrgParts";
import { favoritesFirst, filterSalesforceOrgs, salesforceOrgName } from "./salesforceOrgs.logic";

// Fork-only Salesforce org picker, shared by the thread details row and the Execute Anonymous
// panel; see CUSTOM_DEVELOPMENT.md.

/** A searchable org list, favorites first; render it inside a `Menu` next to its trigger. */
export function SalesforceOrgMenuPopup({
  state,
  selectedUsername,
  busyUsername = null,
  placeholder,
  onSelect,
  footer,
}: {
  state: SalesforceState;
  /** The org marked with a check. */
  selectedUsername: string | null;
  /** The org being switched to, shown with a spinner while every row is disabled. */
  busyUsername?: string | null;
  placeholder: string;
  onSelect: (org: SalesforceOrg) => void;
  /** Extra items under a separator, such as "Add org…". */
  footer?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const orgs = favoritesFirst(filterSalesforceOrgs(state.orgs, query), state.favorites);
  return (
    <MenuPopup align="end" className="w-80">
      <MenuSearchInput
        autoFocus
        busy={state.loading}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => event.stopPropagation()}
        placeholder={placeholder}
        aria-label="Search Salesforce orgs"
      />
      <div className="max-h-72 overflow-y-auto">
        {orgs.map((org) => (
          <MenuItem
            key={org.username}
            disabled={busyUsername !== null}
            onClick={() => onSelect(org)}
          >
            {org.username === busyUsername ? (
              <Spinner size="xs" tone="muted" aria-label="Connecting" />
            ) : (
              <SalesforceStatusDot org={org} />
            )}
            <span className="min-w-0 flex-1 truncate">{salesforceOrgName(org)}</span>
            {state.favorites.includes(org.username) ? (
              <StarIcon aria-label="Favorite" className="fill-current text-warning" />
            ) : null}
            <SalesforceTypeBadge type={org.type} />
            {org.username === selectedUsername ? <CheckIcon aria-hidden /> : null}
          </MenuItem>
        ))}
        {orgs.length === 0 ? <MenuItem disabled>No orgs match</MenuItem> : null}
      </div>
      {footer ? (
        <>
          <MenuSeparator />
          {footer}
        </>
      ) : null}
    </MenuPopup>
  );
}
