import type {
  EnvironmentId,
  SalesforceExecuteAnonymousResult,
  SalesforceOrg,
  SalesforceState,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CodeXmlIcon,
  CopyIcon,
  DownloadIcon,
  HistoryIcon,
  PlayIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { salesforceEnvironment } from "~/state/salesforce";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { SalesforceOrgMenuPopup } from "../chat/SalesforceOrgMenu";
import { SalesforceStatusDot, SalesforceTypeBadge } from "../chat/SalesforceOrgParts";
import { isProductionOrg, salesforceOrgName } from "../chat/salesforceOrgs.logic";
import { formatElapsed } from "../salesforceExport/salesforceExport.logic";
import { SalesforceOrgGate } from "../salesforceExport/SalesforceOrgGate";
import {
  debugOnlyLog,
  executionSummary,
  filterLogLines,
  summarizeLog,
  textOffset,
} from "./executeAnonymous.logic";
import { TransactionSummary } from "./TransactionSummary";
import { useExecuteAnonymousStore } from "./executeAnonymousStore";

// Fork-only Execute Anonymous panel, like the Developer Console's; see CUSTOM_DEVELOPMENT.md.

interface Execution {
  readonly orgName: string;
  readonly result: SalesforceExecuteAnonymousResult | null;
  readonly error: string | null;
  readonly elapsedMs: number;
}

export function ExecuteAnonymousPanel({
  environmentId,
  cwd,
}: {
  environmentId: EnvironmentId;
  cwd: string | null;
}) {
  return (
    <SalesforceOrgGate environmentId={environmentId} cwd={cwd} action="run anonymous Apex">
      {({ cwd, org, state }) => (
        <ExecuteAnonymousWorkbench
          environmentId={environmentId}
          cwd={cwd}
          threadOrg={org}
          state={state}
        />
      )}
    </SalesforceOrgGate>
  );
}

function ExecuteAnonymousWorkbench({
  environmentId,
  cwd,
  threadOrg,
  state,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  /** The thread's default org, used unless another one is picked here. */
  threadOrg: SalesforceOrg;
  state: SalesforceState;
}) {
  const store = useExecuteAnonymousStore();
  const data = useAtomCommand(salesforceEnvironment.data, { reportFailure: false });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [running, setRunning] = useState(false);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [confirmProduction, setConfirmProduction] = useState(false);
  const [logFilter, setLogFilter] = useState("");
  // Only this panel runs in the picked org; the thread keeps its default.
  const [pickedUsername, setPickedUsername] = useState<string | null>(null);
  const org = state.orgs.find((item) => item.username === pickedUsername) ?? threadOrg;
  const followsThread = org.username === threadOrg.username;

  const orgName = salesforceOrgName(org);
  const production = isProductionOrg(org);
  const script = store.script;

  const execute = async () => {
    const apexCode = script.trim();
    if (apexCode === "" || running) return;
    setRunning(true);
    store.recordHistory(apexCode);
    const started = performance.now();
    const response = await data({
      environmentId,
      input: { type: "executeAnonymous", cwd, target: org.username, apexCode },
    });
    const elapsedMs = performance.now() - started;
    setRunning(false);
    if (response._tag === "Success") {
      setExecution(
        response.value.type === "executeAnonymous"
          ? { orgName, result: response.value, error: null, elapsedMs }
          : { orgName, result: null, error: "Unexpected response.", elapsedMs },
      );
      return;
    }
    if (isAtomCommandInterrupted(response)) return;
    const error = squashAtomCommandFailure(response);
    setExecution({
      orgName,
      result: null,
      error: error instanceof Error ? error.message : "Salesforce did not answer.",
      elapsedMs,
    });
  };

  const requestExecute = () => {
    if (script.trim() === "" || running) return;
    if (production) setConfirmProduction(true);
    else void execute();
  };

  const loadScript = (text: string) => {
    store.setScript(text);
    textareaRef.current?.focus();
  };

  const goToPosition = (line: number, column: number | null) => {
    const textarea = textareaRef.current;
    if (textarea === null) return;
    const offset = textOffset(script, line, column);
    textarea.focus();
    textarea.setSelectionRange(offset, offset);
  };

  const result = execution?.result ?? null;
  const summary = result === null ? null : executionSummary(result);
  const rawLog = result?.debugLog ?? "";
  const logSummary = rawLog === "" ? null : summarizeLog(rawLog);
  const log = filterLogLines(store.debugOnly ? debugOnlyLog(rawLog) : rawLog, logFilter);

  const copyLog = () => {
    void writeTextToClipboard(log).then(
      () => toastManager.add({ type: "success", title: "Copied the debug log" }),
      () => toastManager.add({ type: "error", title: "Could not copy to the clipboard" }),
    );
  };

  const downloadLog = () => {
    const blob = new Blob([rawLog], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `apex-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.log`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm">
      <div className="flex flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <CodeXmlIcon aria-hidden className="size-4 text-muted-foreground" />
          <Menu>
            <MenuTrigger
              render={
                <Button variant="ghost" size="xs" aria-label={`Run anonymous Apex in ${orgName}`} />
              }
            >
              <SalesforceStatusDot org={org} />
              <span className="min-w-0 truncate font-medium">{orgName}</span>
              <SalesforceTypeBadge type={org.type} />
              <ChevronDownIcon aria-hidden />
            </MenuTrigger>
            <SalesforceOrgMenuPopup
              state={state}
              selectedUsername={org.username}
              placeholder="Run in org"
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
          <div className="ms-auto flex items-center gap-1">
            <Menu>
              <MenuTrigger render={<Button variant="outline" size="xs" />}>
                <HistoryIcon aria-hidden />
                History
              </MenuTrigger>
              <MenuPopup align="end" className="w-96">
                <MenuGroup>
                  <MenuGroupLabel>Recent scripts</MenuGroupLabel>
                  <div className="max-h-72 overflow-y-auto">
                    {store.history.map((entry) => (
                      <MenuItem key={entry} onClick={() => loadScript(entry)}>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{entry}</span>
                      </MenuItem>
                    ))}
                    {store.history.length === 0 ? (
                      <MenuItem disabled>No scripts yet</MenuItem>
                    ) : null}
                  </div>
                </MenuGroup>
                {store.history.length > 0 ? (
                  <>
                    <MenuSeparator />
                    <MenuItem onClick={store.clearHistory}>
                      <Trash2Icon aria-hidden />
                      Clear history
                    </MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          </div>
        </div>

        <div className="font-mono">
          <Textarea
            ref={textareaRef}
            rows={10}
            size="sm"
            spellCheck={false}
            aria-label="Anonymous Apex"
            placeholder="System.debug('Hello');"
            value={script}
            onChange={(event) => store.setScript(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                requestExecute();
              }
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" onClick={requestExecute} disabled={running || script.trim() === ""}>
            <PlayIcon aria-hidden />
            {running ? "Executing…" : "Execute"}
          </Button>
          <Button size="xs" variant="ghost-muted" disabled={running} onClick={() => loadScript("")}>
            Clear
          </Button>
          <span className="ms-auto text-xs text-muted-foreground">Ctrl+Enter executes</span>
        </div>
      </div>

      {execution !== null ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-border">
          <div className="flex flex-col gap-2 p-3">
            {summary === null ? (
              <Alert variant="error">
                <CircleAlertIcon aria-hidden />
                <AlertTitle>Could not execute</AlertTitle>
                <AlertDescription>{execution.error}</AlertDescription>
              </Alert>
            ) : (
              <Alert variant={summary.tone}>
                {summary.tone === "success" ? (
                  <CircleCheckIcon aria-hidden />
                ) : (
                  <CircleAlertIcon aria-hidden />
                )}
                <AlertTitle>
                  {summary.title} in {execution.orgName} · {formatElapsed(execution.elapsedMs)}
                </AlertTitle>
                {summary.detail ? (
                  <AlertDescription>
                    <pre className="font-mono text-xs whitespace-pre-wrap">{summary.detail}</pre>
                  </AlertDescription>
                ) : null}
                {result !== null && result.line !== null && summary.tone === "error" ? (
                  <AlertDescription>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => goToPosition(result.line!, result.column)}
                    >
                      Go to line {result.line}
                    </Button>
                  </AlertDescription>
                ) : null}
              </Alert>
            )}
          </div>

          {logSummary !== null ? <TransactionSummary summary={logSummary} /> : null}

          {result !== null ? (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border px-3 py-2">
                <span className="text-xs font-medium">Debug log</span>
                <label className="flex items-center gap-1.5 text-xs">
                  <Switch
                    size="sm"
                    checked={store.debugOnly}
                    onCheckedChange={store.setDebugOnly}
                  />
                  Debug only
                </label>
                <Input
                  size="compact"
                  className="w-40"
                  aria-label="Filter log"
                  placeholder="Filter"
                  value={logFilter}
                  onChange={(event) => setLogFilter(event.currentTarget.value)}
                />
                <div className="ms-auto flex items-center gap-1">
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label="Copy log"
                    disabled={log === ""}
                    onClick={copyLog}
                  >
                    <CopyIcon aria-hidden />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label="Download log"
                    disabled={rawLog === ""}
                    onClick={downloadLog}
                  >
                    <DownloadIcon aria-hidden />
                  </Button>
                </div>
              </div>
              {result.debugLogTruncated ? (
                <p className="px-3 pb-1 text-xs text-muted-foreground">
                  The log was cut at 2,000,000 characters.
                </p>
              ) : null}
              <pre
                aria-label="Debug log"
                className="min-h-0 flex-1 overflow-auto border-t border-border px-3 py-2 font-mono text-xs whitespace-pre"
              >
                {log === ""
                  ? rawLog === ""
                    ? "Salesforce returned no log."
                    : "No lines match."
                  : log}
              </pre>
            </>
          ) : null}
        </div>
      ) : null}

      <AlertDialog open={confirmProduction} onOpenChange={setConfirmProduction}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Execute anonymous Apex in {orgName}?</AlertDialogTitle>
            <AlertDialogDescription>
              {orgName} ({org.username}) is a production org. The script runs as your user and any
              DML it does is committed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmProduction(false);
                void execute();
              }}
            >
              Execute in production
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
