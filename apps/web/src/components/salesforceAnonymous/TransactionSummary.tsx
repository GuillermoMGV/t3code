/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { isNearLimit, limitLabel, visibleLimits, type LogSummary } from "./executeAnonymous.logic";

// Fork-only Execute Anonymous panel; see CUSTOM_DEVELOPMENT.md.

type Detail = "soql" | "dml" | null;

/** Governor limit usage plus the SOQL and DML the transaction ran, read from its debug log. */
export function TransactionSummary({ summary }: { summary: LogSummary }) {
  const [detail, setDetail] = useState<Detail>(null);
  const limits = visibleLimits(summary.limits);
  const toggle = (next: Exclude<Detail, null>) => setDetail(detail === next ? null : next);

  return (
    <div className="flex flex-col gap-2 border-t border-border px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="me-1 text-xs font-medium">Transaction</span>
        {limits.length > 0 ? (
          limits.map((limit) => (
            <span
              key={limit.label}
              className={cn(
                "rounded-md border px-1.5 py-0.5 text-xs tabular-nums",
                isNearLimit(limit) ? "border-warning/40 text-warning" : "border-border",
              )}
            >
              <span className="text-muted-foreground">{limitLabel(limit.label)}</span>{" "}
              {limit.used.toLocaleString("en-US")}
              <span className="text-muted-foreground"> / {limit.max.toLocaleString("en-US")}</span>
            </span>
          ))
        ) : (
          <span className="text-xs text-muted-foreground">
            The log has no limit usage (Apex Profiling is off).
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={detail === "soql"}
          disabled={summary.queries.length === 0}
          onClick={() => toggle("soql")}
        >
          {detail === "soql" ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
          SOQL ({summary.queries.length})
        </Button>
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={detail === "dml"}
          disabled={summary.dml.length === 0}
          onClick={() => toggle("dml")}
        >
          {detail === "dml" ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
          DML ({summary.dml.length})
        </Button>
        <span className="ms-auto text-xs text-muted-foreground">
          {summary.debugCount} debug {summary.debugCount === 1 ? "line" : "lines"}
          {summary.exceptions.length > 0 ? (
            <span className="text-destructive">
              {" "}
              · {summary.exceptions.length}{" "}
              {summary.exceptions.length === 1 ? "exception" : "exceptions"}
            </span>
          ) : null}
        </span>
      </div>

      {detail !== null ? (
        <div className="max-h-48 overflow-auto rounded-lg border border-border text-xs">
          <table className="w-full">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border/60 text-left">
                <th className="px-2 py-0.5 font-medium">Where</th>
                <th className="px-2 py-0.5 font-medium">
                  {detail === "soql" ? "Query" : "Operation"}
                </th>
                <th className="px-2 py-0.5 text-right font-medium">Rows</th>
              </tr>
            </thead>
            <tbody>
              {(detail === "soql"
                ? summary.queries.map((query) => ({
                    unit: query.unit,
                    line: query.line,
                    text: query.query,
                    rows: query.rows,
                  }))
                : summary.dml.map((dml) => ({
                    unit: dml.unit,
                    line: dml.line,
                    text: `${dml.operation} ${dml.object}`,
                    rows: dml.rows,
                  }))
              ).map((row, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- the same statement can run several times
                <tr key={index} className="border-b border-border/60 align-top">
                  <td className="px-2 py-0.5 whitespace-nowrap tabular-nums">
                    {row.unit}
                    {row.line === null ? "" : `:${row.line}`}
                  </td>
                  <td className="px-2 py-0.5 font-mono break-all">{row.text}</td>
                  <td className="px-2 py-0.5 text-right tabular-nums">{row.rows ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
