import {
  SalesforceError,
  type SalesforceDataRequest,
  type SalesforceDataResult,
  type SalesforceExecuteAnonymousResult,
  type SalesforceFieldInfo,
  type SalesforceQueryPlan,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";

import { describeSfFailure, makeSfCli } from "./sfCli.ts";

// Fork-only Salesforce Export panel; see CUSTOM_DEVELOPMENT.md. The access token comes from
// `sf org display` (which refreshes it) and never leaves this module.

const DEFAULT_API_VERSION = "62.0";

export interface SalesforceSession {
  readonly instanceUrl: string;
  readonly accessToken: string;
  readonly apiVersion: string;
}

const OrgDisplay = Schema.Struct({
  accessToken: Schema.String,
  instanceUrl: Schema.String,
  apiVersion: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeOrgDisplay = Schema.decodeUnknownOption(OrgDisplay);
const decodeAccessToken = Schema.decodeUnknownOption(Schema.Struct({ accessToken: Schema.String }));

/** The session fields of `sf org display --json`'s result, or null when any is missing. */
function parseOrgDisplay(result: unknown): SalesforceSession | null {
  const display = Option.getOrNull(decodeOrgDisplay(result));
  if (display === null || !/^https:\/\//.test(display.instanceUrl)) return null;
  const apiVersion = display.apiVersion ?? "";
  return {
    instanceUrl: display.instanceUrl.replace(/\/+$/, ""),
    accessToken: display.accessToken,
    apiVersion: /^\d+\.\d+$/.test(apiVersion) ? apiVersion : DEFAULT_API_VERSION,
  };
}

/** The REST path for a request, relative to the instance URL. */
function salesforceDataPath(
  apiVersion: string,
  request: Exclude<SalesforceDataRequest, { type: "delete" | "executeAnonymous" }>,
): string {
  const base = `/services/data/v${apiVersion}`;
  switch (request.type) {
    case "query":
      return `${base}/${request.tooling ? "tooling/" : ""}${request.queryAll ? "queryAll" : "query"}/?q=${encodeURIComponent(request.soql)}`;
    case "queryMore":
      return request.nextRecordsUrl;
    case "explain":
      return `${base}/${request.tooling ? "tooling/" : ""}query/?explain=${encodeURIComponent(request.soql)}`;
    case "describe":
      return `${base}/${request.tooling ? "tooling/" : ""}sobjects/${request.sobject}/describe`;
  }
}

const ApiErrors = Schema.Array(
  Schema.Struct({ message: Schema.String, errorCode: Schema.optional(Schema.String) }),
);
const decodeApiErrors = Schema.decodeUnknownOption(ApiErrors);

/** The API's own message, such as a SOQL syntax error, or a generic one for the status. */
function salesforceApiErrorMessage(status: number, body: unknown): string {
  const errors = Option.getOrNull(decodeApiErrors(body));
  const first = errors?.[0];
  if (first !== undefined) {
    return first.errorCode ? `${first.errorCode}: ${first.message}` : first.message;
  }
  return `Salesforce answered HTTP ${status}.`;
}

const QueryPage = Schema.Struct({
  totalSize: Schema.Number,
  done: Schema.Boolean,
  nextRecordsUrl: Schema.optional(Schema.NullOr(Schema.String)),
  records: Schema.Array(Schema.Unknown),
});
const decodeQueryPage = Schema.decodeUnknownEffect(QueryPage);

const NullableNumber = Schema.optional(Schema.NullOr(Schema.Number));
const Explain = Schema.Struct({
  plans: Schema.Array(
    Schema.Struct({
      leadingOperationType: Schema.String,
      sobjectType: Schema.optional(Schema.NullOr(Schema.String)),
      relativeCost: NullableNumber,
      cardinality: NullableNumber,
      sobjectCardinality: NullableNumber,
      fields: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      notes: Schema.optional(
        Schema.NullOr(Schema.Array(Schema.Struct({ description: Schema.String }))),
      ),
    }),
  ),
});
const decodeExplain = Schema.decodeUnknownEffect(Explain);

const Describe = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  fields: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      label: Schema.String,
      type: Schema.String,
      referenceTo: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      relationshipName: Schema.optional(Schema.NullOr(Schema.String)),
      length: NullableNumber,
      nillable: Schema.optional(Schema.Boolean),
      custom: Schema.optional(Schema.Boolean),
    }),
  ),
});
const decodeDescribe = Schema.decodeUnknownEffect(Describe);

const DeleteResults = Schema.Array(
  Schema.Struct({
    id: Schema.optional(Schema.NullOr(Schema.String)),
    success: Schema.Boolean,
    errors: Schema.optional(Schema.Array(Schema.Struct({ message: Schema.String }))),
  }),
);
const decodeDeleteResults = Schema.decodeUnknownEffect(DeleteResults);

// Execute Anonymous goes through the Apex SOAP API, like `sf apex run`, because only SOAP returns
// the debug log with the result. These are the Developer Console's default log levels.
const APEX_DEBUG_CATEGORIES = [
  ["Db", "INFO"],
  ["Workflow", "INFO"],
  ["Validation", "INFO"],
  ["Callout", "INFO"],
  ["Apex_code", "DEBUG"],
  ["Apex_profiling", "INFO"],
  ["Visualforce", "INFO"],
  ["System", "DEBUG"],
] as const;

/** Keeps a runaway log (Salesforce allows 20 MB) from flooding the websocket. */
const MAX_DEBUG_LOG_LENGTH = 2_000_000;

const XML_ESCAPES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  '"': "&quot;",
  "'": "&apos;",
};

const escapeXml = (text: string) => text.replace(/[<>&'"]/g, (char) => XML_ESCAPES[char]!);

const decodeXml = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (entity, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[lower] ?? entity;
  });

/** The text of the first `<tag>`, any namespace prefix; null when missing, empty or nil. */
function xmlText(xml: string, tag: string): string | null {
  const match = new RegExp(
    String.raw`<(?:\w+:)?${tag}(?:\s[^>]*)?(?:/>|>([\s\S]*?)</(?:\w+:)?${tag}>)`,
  ).exec(xml);
  const text = match?.[1];
  return text === undefined || text === "" ? null : decodeXml(text);
}

function executeAnonymousEnvelope(accessToken: string, apexCode: string): string {
  const categories = APEX_DEBUG_CATEGORIES.map(
    ([category, level]) =>
      `<apex:categories><apex:category>${category}</apex:category><apex:level>${level}</apex:level></apex:categories>`,
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><env:Envelope xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:env="http://schemas.xmlsoap.org/soap/envelope/" xmlns:apex="http://soap.sforce.com/2006/08/apex"><env:Header><apex:SessionHeader><apex:sessionId>${escapeXml(accessToken)}</apex:sessionId></apex:SessionHeader><apex:DebuggingHeader>${categories}</apex:DebuggingHeader></env:Header><env:Body><executeAnonymous xmlns="http://soap.sforce.com/2006/08/apex"><apexcode>${escapeXml(apexCode)}</apexcode></executeAnonymous></env:Body></env:Envelope>`;
}

const positionOf = (text: string | null) => {
  const value = text === null ? Number.NaN : Number(text);
  return Number.isInteger(value) && value > 0 ? value : null;
};

/** The result of an `executeAnonymous` SOAP response, or null when it has none. */
function parseExecuteAnonymous(xml: string): SalesforceExecuteAnonymousResult | null {
  const result = xmlText(xml, "result");
  if (result === null) return null;
  const log = xmlText(xml, "debugLog") ?? "";
  return {
    type: "executeAnonymous",
    compiled: xmlText(result, "compiled") === "true",
    success: xmlText(result, "success") === "true",
    line: positionOf(xmlText(result, "line")),
    column: positionOf(xmlText(result, "column")),
    compileProblem: xmlText(result, "compileProblem"),
    exceptionMessage: xmlText(result, "exceptionMessage"),
    exceptionStackTrace: xmlText(result, "exceptionStackTrace"),
    debugLog: log.length > MAX_DEBUG_LOG_LENGTH ? log.slice(0, MAX_DEBUG_LOG_LENGTH) : log,
    debugLogTruncated: log.length > MAX_DEBUG_LOG_LENGTH,
  };
}

const apiError = (detail: string, cause?: unknown) =>
  new SalesforceError({ reason: "api", detail, cause });

const invalidResponse = (cause: unknown) =>
  apiError("Salesforce returned a response T3 Code could not read.", cause);

export class SalesforceDataService extends Context.Service<
  SalesforceDataService,
  {
    readonly run: (
      request: SalesforceDataRequest,
    ) => Effect.Effect<SalesforceDataResult, SalesforceError>;
  }
>()("t3/salesforce/SalesforceDataService") {}

const make = Effect.gen(function* () {
  const sf = yield* makeSfCli;
  const client = yield* HttpClient.HttpClient;
  // Points every request at a local mock API instead of the org; never set outside local checks.
  const mockApiUrl = yield* Config.String("T3CODE_SALESFORCE_API_URL").pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const sessions = new Map<string, SalesforceSession>();

  const loadSession = Effect.fn("SalesforceDataService.loadSession")(function* (
    cwd: string,
    target: string,
  ) {
    if (Option.isSome(mockApiUrl)) {
      return {
        instanceUrl: mockApiUrl.value.replace(/\/+$/, ""),
        accessToken: "mock-token",
        apiVersion: DEFAULT_API_VERSION,
      };
    }
    const cached = sessions.get(target);
    if (cached !== undefined) return cached;
    const json = yield* sf.run(cwd, ["org", "display", "--target-org", target]);
    if (json === null || json.status !== 0) {
      return yield* new SalesforceError({
        reason: "command",
        detail: describeSfFailure(json, `Could not get a session for ${target}.`),
      });
    }
    let session = parseOrgDisplay(json.result);
    if (session === null) {
      return yield* new SalesforceError({
        reason: "command",
        detail: `${target} has no active session. Re-authenticate the org.`,
      });
    }
    // Newer CLIs replace the token in `org display` with a "[REDACTED] ..." hint.
    if (/^\[|\s/.test(session.accessToken)) {
      const tokenJson = yield* sf.run(cwd, [
        "org",
        "auth",
        "show-access-token",
        "--target-org",
        target,
      ]);
      const token = Option.getOrNull(decodeAccessToken(tokenJson?.result))?.accessToken;
      if (tokenJson?.status !== 0 || token === undefined || /^\[|\s/.test(token)) {
        return yield* new SalesforceError({
          reason: "command",
          detail: describeSfFailure(tokenJson, `Could not read the access token for ${target}.`),
        });
      }
      session = { ...session, accessToken: token };
    }
    sessions.set(target, session);
    return session;
  });

  const send = (
    session: SalesforceSession,
    method: "GET" | "DELETE",
    path: string,
  ): Effect.Effect<HttpClientResponse.HttpClientResponse, SalesforceError> =>
    client
      .execute(
        (method === "GET"
          ? HttpClientRequest.get(`${session.instanceUrl}${path}`)
          : HttpClientRequest.delete(`${session.instanceUrl}${path}`)
        ).pipe(
          HttpClientRequest.setHeader("Authorization", `Bearer ${session.accessToken}`),
          HttpClientRequest.setHeader("Accept", "application/json"),
        ),
      )
      .pipe(
        Effect.timeout("2 minutes"),
        Effect.mapError((cause) =>
          apiError("Could not reach Salesforce. Check the connection.", cause),
        ),
      );

  /** Sends a request and reads its JSON; an expired session is refreshed once. */
  const request = Effect.fn("SalesforceDataService.request")(function* (
    cwd: string,
    target: string,
    method: "GET" | "DELETE",
    path: string,
  ) {
    let response = yield* send(yield* loadSession(cwd, target), method, path);
    if (response.status === 401) {
      sessions.delete(target);
      response = yield* send(yield* loadSession(cwd, target), method, path);
    }
    const body = yield* response.json.pipe(Effect.orElseSucceed((): unknown => null));
    if (response.status < 200 || response.status >= 300) {
      return yield* apiError(salesforceApiErrorMessage(response.status, body));
    }
    return body;
  });

  const sendSoap = (session: SalesforceSession, apexCode: string) =>
    client
      .execute(
        HttpClientRequest.post(
          // The token's prefix before "!" is the org ID, as `sf apex run` sends it.
          `${session.instanceUrl}/services/Soap/s/${session.apiVersion}${session.accessToken.includes("!") ? `/${session.accessToken.split("!")[0]}` : ""}`,
        ).pipe(
          HttpClientRequest.setHeader("SOAPAction", "executeAnonymous"),
          HttpClientRequest.bodyText(
            executeAnonymousEnvelope(session.accessToken, apexCode),
            "text/xml; charset=utf-8",
          ),
        ),
      )
      .pipe(
        Effect.timeout("10 minutes"),
        Effect.flatMap((response) =>
          response.text.pipe(Effect.map((text) => ({ status: response.status, text }))),
        ),
        Effect.mapError((cause) =>
          apiError("Could not reach Salesforce. Check the connection.", cause),
        ),
      );

  const executeAnonymous = Effect.fn("SalesforceDataService.executeAnonymous")(function* (
    cwd: string,
    target: string,
    apexCode: string,
  ) {
    let response = yield* sendSoap(yield* loadSession(cwd, target), apexCode);
    if (response.status !== 200 && response.text.includes("INVALID_SESSION_ID")) {
      sessions.delete(target);
      response = yield* sendSoap(yield* loadSession(cwd, target), apexCode);
    }
    if (response.status !== 200) {
      return yield* apiError(
        xmlText(response.text, "faultstring") ?? `Salesforce answered HTTP ${response.status}.`,
      );
    }
    const result = parseExecuteAnonymous(response.text);
    if (result === null) return yield* invalidResponse(response.text.slice(0, 500));
    return result;
  });

  const run = Effect.fn("SalesforceDataService.run")(function* (
    input: SalesforceDataRequest,
  ): Effect.fn.Return<SalesforceDataResult, SalesforceError> {
    const { cwd, target } = input;
    if (input.type === "executeAnonymous") {
      return yield* executeAnonymous(cwd, target, input.apexCode);
    }
    if (input.type === "delete") {
      const session = yield* loadSession(cwd, target);
      const body = yield* request(
        cwd,
        target,
        "DELETE",
        `/services/data/v${session.apiVersion}/composite/sobjects?allOrNone=false&ids=${input.ids.join(",")}`,
      );
      const results = yield* decodeDeleteResults(body).pipe(Effect.mapError(invalidResponse));
      return {
        type: "delete",
        results: input.ids.map((id, index) => {
          const result = results[index];
          return {
            id,
            success: result?.success ?? false,
            error:
              result === undefined
                ? "No result returned."
                : result.success
                  ? null
                  : (result.errors?.map((error) => error.message).join("; ") ?? "Not deleted."),
          };
        }),
      };
    }
    if (input.type === "query" && input.queryAll && input.tooling) {
      return yield* new SalesforceError({
        reason: "invalidInput",
        detail: "Deleted and archived records cannot be queried through the Tooling API.",
      });
    }
    const session = yield* loadSession(cwd, target);
    const body = yield* request(cwd, target, "GET", salesforceDataPath(session.apiVersion, input));
    switch (input.type) {
      case "query":
      case "queryMore": {
        const page = yield* decodeQueryPage(body).pipe(Effect.mapError(invalidResponse));
        return {
          type: "page",
          totalSize: page.totalSize,
          done: page.done,
          nextRecordsUrl: page.done ? null : (page.nextRecordsUrl ?? null),
          records: page.records,
        };
      }
      case "explain": {
        const explain = yield* decodeExplain(body).pipe(Effect.mapError(invalidResponse));
        return {
          type: "explain",
          plans: explain.plans.map((plan): SalesforceQueryPlan => ({
            leadingOperationType: plan.leadingOperationType,
            sobjectType: plan.sobjectType ?? null,
            relativeCost: plan.relativeCost ?? null,
            cardinality: plan.cardinality ?? null,
            sobjectCardinality: plan.sobjectCardinality ?? null,
            fields: plan.fields ?? [],
            notes: plan.notes?.map((note) => note.description) ?? [],
          })),
        };
      }
      case "describe": {
        const describe = yield* decodeDescribe(body).pipe(Effect.mapError(invalidResponse));
        return {
          type: "describe",
          name: describe.name,
          label: describe.label,
          fields: describe.fields.map((field): SalesforceFieldInfo => ({
            name: field.name,
            label: field.label,
            type: field.type,
            referenceTo: field.referenceTo ?? [],
            relationshipName: field.relationshipName ?? null,
            length: field.length ?? null,
            nillable: field.nillable ?? false,
            custom: field.custom ?? false,
          })),
        };
      }
    }
  });

  return SalesforceDataService.of({ run });
});

export const layer = Layer.effect(SalesforceDataService, make);
