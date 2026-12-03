/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
// Fork-only SOQL field autocomplete for the Salesforce Export panel; see CUSTOM_DEVELOPMENT.md.

import type { SalesforceFieldInfo } from "@t3tools/contracts";
import { flushSync } from "react-dom";
import { useId, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";

import { cn } from "~/lib/utils";
import { soqlObjectName } from "./salesforceExport.logic";
import {
  applySoqlField,
  isSoqlKeyword,
  matchSoqlFields,
  soqlFieldToken,
} from "./soqlFieldCompletion.logic";

export type SoqlFieldsLoad =
  | { readonly status: "ready"; readonly fields: ReadonlyArray<SalesforceFieldInfo> }
  | { readonly status: "error"; readonly message: string };

type FieldsEntry = { readonly status: "loading" } | SoqlFieldsLoad;

function fieldsKey(sobject: string, tooling: boolean): string {
  return `${tooling ? "tooling" : "data"}:${sobject.toLowerCase()}`;
}

/**
 * Suggests the `FROM` object's fields while a field name is typed. Each object is described
 * once per org and API; matching then runs locally on every keystroke.
 */
export function useSoqlFieldCompletion({
  soql,
  tooling,
  textareaRef,
  setSoql,
  describe,
}: {
  soql: string;
  tooling: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  setSoql: (soql: string) => void;
  /** Null when the request was cancelled. */
  describe: (sobject: string, tooling: boolean) => Promise<SoqlFieldsLoad | null>;
}) {
  const listId = useId();
  const [entries, setEntries] = useState<ReadonlyMap<string, FieldsEntry>>(new Map());
  const [caret, setCaret] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const sobject = soqlObjectName(soql);
  const token = open && caret !== null && sobject !== null ? soqlFieldToken(soql, caret) : null;
  const entry =
    token === null || sobject === null ? undefined : entries.get(fieldsKey(sobject, tooling));
  const matches =
    token !== null && entry?.status === "ready" ? matchSoqlFields(entry.fields, token.prefix) : [];
  // A word that is already the only matching field needs no suggestion.
  const settled =
    matches.length === 1 && matches[0]!.name.toLowerCase() === token?.word.toLowerCase();
  const visible =
    token !== null &&
    entry !== undefined &&
    !settled &&
    (entry.status !== "ready" || matches.length > 0);
  const selected = visible && matches.length > 0 ? Math.min(activeIndex, matches.length - 1) : -1;

  const setEntry = (key: string, next: FieldsEntry | null) =>
    setEntries((previous) => {
      const updated = new Map(previous);
      if (next === null) updated.delete(key);
      else updated.set(key, next);
      return updated;
    });

  const load = async (object: string, api: boolean) => {
    const key = fieldsKey(object, api);
    setEntry(key, { status: "loading" });
    setEntry(key, await describe(object, api));
  };

  const close = () => setOpen(false);

  const accept = (field: SalesforceFieldInfo) => {
    if (token === null) return;
    const next = applySoqlField(soql, token, field.name);
    // Committing first: writing the new value afterwards would move the caret to the end.
    flushSync(() => {
      setSoql(next.soql);
      setCaret(next.caret);
      setOpen(false);
    });
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(next.caret, next.caret);
  };

  const moveTo = (index: number) => {
    setActiveIndex(index);
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
  };

  /** Call from the textarea's change handler, after storing the new query. */
  const onInput = (textarea: HTMLTextAreaElement) => {
    const value = textarea.value;
    const position =
      textarea.selectionStart === textarea.selectionEnd ? textarea.selectionStart : null;
    setCaret(position);
    setOpen(true);
    const typed = position === null ? null : soqlFieldToken(value, position);
    setActiveIndex(typed !== null && isSoqlKeyword(typed.word) ? -1 : 0);
    const object = soqlObjectName(value);
    if (typed !== null && object !== null && !entries.has(fieldsKey(object, tooling))) {
      void load(object, tooling);
    }
  };

  /** Handles the key when the suggestions use it; the caller skips its own handling then. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!visible) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return true;
    }
    if (matches.length === 0) return false;
    const modified = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      moveTo((Math.max(selected, step > 0 ? -1 : 0) + step + matches.length) % matches.length);
      return true;
    }
    if (
      (event.key === "Enter" && !modified && selected >= 0) ||
      (event.key === "Tab" && !modified)
    ) {
      event.preventDefault();
      accept(matches[Math.max(selected, 0)]!);
      return true;
    }
    return false;
  };

  return {
    textareaProps: {
      role: "combobox",
      "aria-autocomplete": "list" as const,
      "aria-expanded": visible,
      "aria-controls": listId,
      "aria-activedescendant": selected >= 0 ? `${listId}-${selected}` : undefined,
      onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => {
        const textarea = event.currentTarget;
        setCaret(
          textarea.selectionStart === textarea.selectionEnd ? textarea.selectionStart : null,
        );
      },
      onBlur: close,
    },
    onInput,
    onKeyDown,
    /** Records a describe the panel already made, so typing needs no second request. */
    remember: (object: string, api: boolean, fields: ReadonlyArray<SalesforceFieldInfo>) =>
      setEntry(fieldsKey(object, api), { status: "ready", fields }),
    list: visible ? (
      <SoqlFieldSuggestions
        id={listId}
        sobject={sobject ?? ""}
        entry={entry}
        matches={matches}
        selected={selected}
        onHover={setActiveIndex}
        onPick={accept}
      />
    ) : null,
  };
}

function SoqlFieldSuggestions({
  id,
  sobject,
  entry,
  matches,
  selected,
  onHover,
  onPick,
}: {
  id: string;
  sobject: string;
  entry: FieldsEntry;
  matches: ReadonlyArray<SalesforceFieldInfo>;
  selected: number;
  onHover: (index: number) => void;
  onPick: (field: SalesforceFieldInfo) => void;
}) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label={`Fields of ${sobject}`}
      className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 font-sans text-xs text-popover-foreground shadow-lg/5"
      // Keeps the textarea focused, so clicking a field does not close the list first.
      onMouseDown={(event) => event.preventDefault()}
    >
      {entry.status === "loading" ? (
        <div className="px-2 py-1 text-muted-foreground">Loading fields of {sobject}…</div>
      ) : entry.status === "error" ? (
        <div className="px-2 py-1 text-muted-foreground">
          Could not load the fields of {sobject}: {entry.message}
        </div>
      ) : (
        matches.map((field, index) => (
          <div
            key={field.name}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === selected}
            className={cn(
              "flex cursor-pointer items-baseline gap-2 rounded-md px-2 py-0.5",
              index === selected && "bg-accent text-accent-foreground",
            )}
            onMouseMove={() => {
              if (index !== selected) onHover(index);
            }}
            onClick={() => onPick(field)}
          >
            <span className="shrink-0 font-mono">{field.name}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{field.label}</span>
            <span className="shrink-0 text-muted-foreground">
              {field.type}
              {field.referenceTo.length > 0 ? ` → ${field.referenceTo.join(", ")}` : ""}
            </span>
          </div>
        ))
      )}
    </div>
  );
}
