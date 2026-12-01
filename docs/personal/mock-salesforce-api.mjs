// Minimal mock of the Salesforce REST API (port 4569) for checking the Salesforce Export and
// Execute Anonymous panels without touching a real org. Start the dev server with T3CODE_SALESFORCE_API_URL pointing here.
// See CUSTOM_DEVELOPMENT.md, "Personalizaciones del fork". MOCK_SALESFORCE_PORT moves it.
import * as NodeHttp from "node:http";

const PORT = Number(process.env.MOCK_SALESFORCE_PORT ?? 4569);
const PAGE_SIZE = 2000;
const TOTAL = 4500;
const PAGE_DELAY_MS = 400;

const CHECKSUM_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";

/** An 18-character ID with a valid case checksum, so the panel links it. */
function recordId(index) {
  const id15 = `001FT000${String(index).padStart(7, "0")}`;
  let suffix = "";
  for (let block = 0; block < 3; block += 1) {
    let bits = 0;
    for (let bit = 0; bit < 5; bit += 1) {
      const char = id15[block * 5 + bit];
      if (char >= "A" && char <= "Z") bits |= 1 << bit;
    }
    suffix += CHECKSUM_CHARS[bits];
  }
  return `${id15}${suffix}`;
}

function account(index) {
  return {
    attributes: {
      type: "Account",
      url: `/services/data/v62.0/sobjects/Account/${recordId(index)}`,
    },
    Id: recordId(index),
    Name: `Mock Account ${index}`,
    Phone: null,
    Industry: index % 3 === 0 ? "Banking" : "Real Estate",
    Owner: { attributes: { type: "User" }, Name: index % 2 === 0 ? "Ada Lovelace" : "Alan Turing" },
    CreatedDate: new Date(Date.UTC(2026, 0, 1) + index * 3_600_000).toISOString(),
  };
}

function limitOf(soql) {
  const match = /\blimit\s+(\d+)/i.exec(soql);
  return match ? Math.min(Number(match[1]), TOTAL) : TOTAL;
}

// Cursor id -> { offset, total }.
const cursors = new Map();
let cursorCount = 0;

function page(offset, total) {
  const end = Math.min(offset + PAGE_SIZE, total);
  const records = [];
  for (let index = offset; index < end; index += 1) records.push(account(index + 1));
  let nextRecordsUrl;
  if (end < total) {
    const cursor = `01gMOCK${(cursorCount += 1)}-${end}`;
    cursors.set(cursor, { offset: end, total });
    nextRecordsUrl = `/services/data/v62.0/query/${cursor}`;
  }
  return {
    totalSize: total,
    done: end >= total,
    ...(nextRecordsUrl ? { nextRecordsUrl } : {}),
    records,
  };
}

const fields = [
  ["Id", "Account ID", "id", [], 18],
  ["Name", "Account Name", "string", [], 255],
  ["Phone", "Account Phone", "phone", [], 40],
  ["Industry", "Industry", "picklist", [], 255],
  ["OwnerId", "Owner ID", "reference", ["User"], 18],
  ["CreatedDate", "Created Date", "datetime", [], 0],
].map(([name, label, type, referenceTo, length]) => ({
  name,
  label,
  type,
  referenceTo,
  relationshipName: name === "OwnerId" ? "Owner" : null,
  length,
  nillable: name !== "Id",
  custom: false,
}));

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const decodeXml = (text) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const escapeXml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Fakes `executeAnonymous`: "compile" fails on a line containing `oops`, `throw` raises an
 * exception and every System.debug('...') literal becomes a USER_DEBUG line of the log.
 */
// Async Jobs panel: jobs whose batches advance with time, and a few schedules.
const startedAt = Date.now();
const aborted = new Set();
const iso = (ms) => new Date(ms).toISOString().replace("Z", "+0000");
const user = (name) => ({ attributes: { type: "User" }, Name: name });
const apexClass = (name) => ({ attributes: { type: "ApexClass" }, Name: name });

function asyncJobs() {
  const now = Date.now();
  const elapsed = (now - startedAt) / 1000;
  const job = (id, fields) => {
    const record = {
      attributes: { type: "AsyncApexJob" },
      Id: id,
      MethodName: null,
      ExtendedStatus: null,
      CompletedDate: null,
      ...fields,
    };
    if (
      aborted.has(id) &&
      ["Queued", "Preparing", "Processing", "Holding"].includes(record.Status)
    ) {
      record.Status = "Aborted";
      record.CompletedDate = iso(now);
    }
    return record;
  };
  // 300 batches at one per second; 40 at one every 3 seconds that then fails.
  const shares = Math.min(300, 40 + Math.floor(elapsed));
  const reindex = Math.min(40, 5 + Math.floor(elapsed / 3));
  return [
    job("7075g00000MOCK1AAA", {
      JobType: "BatchApex",
      Status: shares >= 300 ? "Completed" : "Processing",
      ApexClass: apexClass("RecalculateSharesBatch"),
      JobItemsProcessed: shares,
      TotalJobItems: 300,
      NumberOfErrors: 0,
      CreatedDate: iso(startedAt - 40_000),
      CompletedDate: shares >= 300 ? iso(now) : null,
      CreatedBy: user("Ada Lovelace"),
    }),
    job("7075g00000MOCK2AAA", {
      JobType: "BatchApex",
      Status: reindex >= 40 ? "Failed" : "Processing",
      ApexClass: apexClass("ReindexPropertiesBatch"),
      JobItemsProcessed: reindex,
      TotalJobItems: 40,
      NumberOfErrors: reindex >= 12 ? 3 : 0,
      ExtendedStatus:
        reindex >= 12
          ? "First error: UNABLE_TO_LOCK_ROW, unable to obtain exclusive access to this record"
          : null,
      CreatedDate: iso(startedAt - 15_000),
      CompletedDate: reindex >= 40 ? iso(now) : null,
      CreatedBy: user("Alan Turing"),
    }),
    job("7075g00000MOCK3AAA", {
      JobType: "Queueable",
      Status: "Queued",
      ApexClass: apexClass("SyncListingsQueueable"),
      JobItemsProcessed: 0,
      TotalJobItems: 0,
      NumberOfErrors: 0,
      CreatedDate: iso(startedAt - 5_000),
      CreatedBy: user("Ada Lovelace"),
    }),
    job("7075g00000MOCK4AAA", {
      JobType: "Future",
      Status: "Completed",
      ApexClass: apexClass("LeadNotifier"),
      MethodName: "notifyOwners",
      JobItemsProcessed: 0,
      TotalJobItems: 0,
      NumberOfErrors: 0,
      CreatedDate: iso(startedAt - 3_600_000),
      CompletedDate: iso(startedAt - 3_598_000),
      CreatedBy: user("Automated Process"),
    }),
    job("7075g00000MOCK5AAA", {
      JobType: "BatchApex",
      Status: "Completed",
      ApexClass: apexClass("NightlyCleanupBatch"),
      JobItemsProcessed: 12,
      TotalJobItems: 12,
      NumberOfErrors: 0,
      CreatedDate: iso(startedAt - 9 * 3_600_000),
      CompletedDate: iso(startedAt - 9 * 3_600_000 + 192_000),
      CreatedBy: user("Automated Process"),
    }),
    job("7075g00000MOCK6AAA", {
      JobType: "ScheduledApex",
      Status: "Completed",
      ApexClass: apexClass("NightlyCleanupScheduler"),
      JobItemsProcessed: 0,
      TotalJobItems: 0,
      NumberOfErrors: 0,
      CreatedDate: iso(startedAt - 9 * 3_600_000 - 1_000),
      CompletedDate: iso(startedAt - 9 * 3_600_000),
      CreatedBy: user("Automated Process"),
    }),
  ];
}

function scheduledJobs() {
  const now = Date.now();
  const schedule = (id, name, type, next, previous, cron, times) => ({
    attributes: { type: "CronTrigger" },
    Id: id,
    CronJobDetail: { attributes: { type: "CronJobDetail" }, Name: name, JobType: type },
    State: aborted.has(id) ? "DELETED" : "WAITING",
    NextFireTime: next === null ? null : iso(next),
    PreviousFireTime: previous === null ? null : iso(previous),
    StartTime: iso(now - 30 * 86_400_000),
    CronExpression: cron,
    TimesTriggered: times,
    CreatedBy: user("Ada Lovelace"),
  });
  return [
    schedule(
      "08e5g00000MOCK1AAA",
      "Nightly cleanup",
      "7",
      now + 5 * 3_600_000,
      now - 19 * 3_600_000,
      "0 0 1 * * ?",
      30,
    ),
    schedule(
      "08e5g00000MOCK2AAA",
      "Hourly listings sync",
      "7",
      now + 20 * 60_000,
      now - 40 * 60_000,
      "0 0 * * * ?",
      720,
    ),
    schedule(
      "08e5g00000MOCK3AAA",
      "Weekly pipeline snapshot",
      "4",
      now + 3 * 86_400_000,
      now - 4 * 86_400_000,
      null,
      8,
    ),
  ].filter((item) => item.State !== "DELETED");
}

function executeAnonymous(body) {
  const session = /<apex:sessionId>([^<]*)<\/apex:sessionId>/.exec(body)?.[1];
  if (session !== "mock-token") {
    return {
      status: 500,
      xml: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault><faultcode>sf:INVALID_SESSION_ID</faultcode><faultstring>INVALID_SESSION_ID: Invalid Session ID found in SessionHeader</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
    };
  }
  const code = decodeXml(/<apexcode>([\s\S]*)<\/apexcode>/.exec(body)?.[1] ?? "");
  const lines = code.split("\n");
  for (const match of code.matchAll(/System\.abortJob\('(\w+)'\)/g)) aborted.add(match[1]);
  const compileLine = lines.findIndex((line) => line.includes("oops"));
  const throwLine = lines.findIndex((line) => /\bthrow\b/.test(line));
  const nil = (tag) => `<${tag} xsi:nil="true"/>`;
  let result;
  const log = [
    "62.0 APEX_CODE,DEBUG;APEX_PROFILING,INFO;CALLOUT,INFO;DB,INFO;SYSTEM,DEBUG;VALIDATION,INFO;VISUALFORCE,INFO;WORKFLOW,INFO",
    ...lines.map((line) => `Execute Anonymous: ${line}`),
    "12:00:00.0 (1000000)|USER_INFO|[EXTERNAL]|005000000000001|dev@example.com|(GMT+01:00)",
    "12:00:00.0 (1100000)|EXECUTION_STARTED",
    "12:00:00.0 (1200000)|CODE_UNIT_STARTED|[EXTERNAL]|execute_anonymous_apex",
  ];
  if (compileLine >= 0) {
    result = `<column>${lines[compileLine].indexOf("oops") + 1}</column><compileProblem>Unexpected token &apos;oops&apos;.</compileProblem><compiled>false</compiled>${nil("exceptionMessage")}${nil("exceptionStackTrace")}<line>${compileLine + 1}</line><success>false</success>`;
    log.length = 0;
  } else {
    // [SELECT …] returns 5 rows; insert/update/delete/upsert x DML 1 row of an Account; an
    // insert of a Contact also fires a ContactTrigger that runs one query.
    let soql = 0;
    let dml = 0;
    lines.forEach((line, index) => {
      const at = `12:00:00.0 (${2000000 + index})`;
      for (const match of line.matchAll(/\[\s*(SELECT[^\]]*)\]/gi)) {
        soql += 1;
        log.push(`${at}|SOQL_EXECUTE_BEGIN|[${index + 1}]|Aggregations:0|${match[1].trim()}`);
        log.push(`${at}|SOQL_EXECUTE_END|[${index + 1}]|Rows:5`);
      }
      for (const match of line.matchAll(/\b(insert|update|delete|upsert)\s+(\w+)/gi)) {
        dml += 1;
        const op = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
        const type = /contact/i.test(match[2]) ? "Contact" : "Account";
        log.push(`${at}|DML_BEGIN|[${index + 1}]|Op:${op}|Type:${type}|Rows:1`);
        if (type === "Contact" && op === "Insert") {
          soql += 1;
          const unit =
            "01q000000000001|ContactTrigger on Contact trigger event BeforeInsert|__sfdc_trigger/ContactTrigger";
          log.push(`${at}|CODE_UNIT_STARTED|[EXTERNAL]|${unit}`);
          log.push(
            `${at}|SOQL_EXECUTE_BEGIN|[7]|Aggregations:0|SELECT Id, OwnerId FROM Account WHERE Id IN :accountIds`,
          );
          log.push(`${at}|SOQL_EXECUTE_END|[7]|Rows:1`);
          log.push(
            `${at}|CODE_UNIT_FINISHED|ContactTrigger on Contact trigger event BeforeInsert|__sfdc_trigger/ContactTrigger`,
          );
        }
        log.push(`${at}|DML_END|[${index + 1}]`);
      }
      for (const match of line.matchAll(/System\.debug\(\s*'([^']*)'\s*\)/g)) {
        log.push(`${at}|USER_DEBUG|[${index + 1}]|DEBUG|${match[1]}`);
      }
    });
    log.push(
      "12:00:00.0 (4500000)|CUMULATIVE_LIMIT_USAGE",
      "12:00:00.0 (4500000)|LIMIT_USAGE_FOR_NS|(default)|",
      `  Number of SOQL queries: ${soql} out of 100`,
      `  Number of query rows: ${soql * 5} out of 50000`,
      "  Number of SOSL queries: 0 out of 20",
      `  Number of DML statements: ${dml} out of 150`,
      "  Number of Publish Immediate DML: 0 out of 150",
      `  Number of DML rows: ${dml} out of 10000`,
      `  Maximum CPU time: ${40 + soql * 12} out of 10000`,
      "  Maximum heap size: 0 out of 6000000",
      "  Number of callouts: 0 out of 100",
      "  Number of Email Invocations: 0 out of 10",
      "  Number of future calls: 0 out of 50",
      "  Number of queueable jobs added to the queue: 0 out of 50",
      "  Number of Mobile Apex push calls: 0 out of 10",
      "",
      "12:00:00.0 (4500000)|CUMULATIVE_LIMIT_USAGE_END",
      "",
    );
    if (throwLine >= 0) {
      log.push(`12:00:00.0 (4000000)|FATAL_ERROR|System.NullPointerException: mock failure`);
      result = `<column>1</column>${nil("compileProblem")}<compiled>true</compiled><exceptionMessage>System.NullPointerException: mock failure</exceptionMessage><exceptionStackTrace>AnonymousBlock: line ${throwLine + 1}, column 1</exceptionStackTrace><line>${throwLine + 1}</line><success>false</success>`;
    } else {
      result = `<column>-1</column>${nil("compileProblem")}<compiled>true</compiled>${nil("exceptionMessage")}${nil("exceptionStackTrace")}<line>-1</line><success>true</success>`;
    }
    log.push("12:00:00.0 (5000000)|CODE_UNIT_FINISHED|execute_anonymous_apex");
    log.push("12:00:00.0 (5100000)|EXECUTION_FINISHED");
  }
  return {
    status: 200,
    xml: `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="http://soap.sforce.com/2006/08/apex" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Header><DebuggingInfo><debugLog>${escapeXml(log.join("\n"))}</debugLog></DebuggingInfo></soapenv:Header><soapenv:Body><executeAnonymousResponse><result>${result}</result></executeAnonymousResponse></soapenv:Body></soapenv:Envelope>`,
  };
}

const server = NodeHttp.createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
  if (request.method === "POST" && /^\/services\/Soap\/s\//.test(url.pathname)) {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      console.log("POST", url.pathname, request.headers.soapaction);
      const { status, xml } = executeAnonymous(body);
      setTimeout(() => {
        response.writeHead(status, { "content-type": "text/xml" });
        response.end(xml);
      }, PAGE_DELAY_MS);
    });
    return;
  }
  if (request.headers.authorization !== "Bearer mock-token") {
    return send(response, 401, [
      { message: "Session expired or invalid", errorCode: "INVALID_SESSION_ID" },
    ]);
  }
  const path = url.pathname.replace(/^\/services\/data\/v[\d.]+/, "");
  console.log(request.method, url.pathname, url.search.slice(0, 80));

  if (request.method === "DELETE" && path === "/composite/sobjects") {
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
    return send(
      response,
      200,
      ids.map((id, index) =>
        index === 1
          ? {
              id,
              success: false,
              errors: [
                { statusCode: "ENTITY_IS_LOCKED", message: "Record is locked by an approval." },
              ],
            }
          : { id, success: true, errors: [] },
      ),
    );
  }

  const soql = url.searchParams.get("q") ?? url.searchParams.get("explain") ?? "";
  if (/\bFROM\s+AsyncApexJob\b/i.test(soql)) {
    const records = asyncJobs();
    return send(response, 200, { totalSize: records.length, done: true, records });
  }
  if (/\bFROM\s+CronTrigger\b/i.test(soql)) {
    const records = scheduledJobs();
    return send(response, 200, { totalSize: records.length, done: true, records });
  }
  if (/\bFORM\b/.test(soql)) {
    return send(response, 400, [
      { message: "unexpected token: 'FORM'", errorCode: "MALFORMED_QUERY" },
    ]);
  }

  if (/^\/(?:tooling\/)?query(?:All)?\/$/.test(path) && url.searchParams.has("explain")) {
    return send(response, 200, {
      plans: [
        {
          cardinality: 1,
          fields: ["Id"],
          leadingOperationType: "Index",
          notes: [],
          relativeCost: 0.0005,
          sobjectCardinality: TOTAL,
          sobjectType: "Account",
        },
        {
          cardinality: TOTAL,
          fields: [],
          leadingOperationType: "TableScan",
          notes: [
            {
              description: "Not considering filter for optimization because unindexed",
              fields: ["Industry"],
              tableEnumOrId: "Account",
            },
          ],
          relativeCost: 2.1,
          sobjectCardinality: TOTAL,
          sobjectType: "Account",
        },
      ],
      sourceQuery: soql,
    });
  }

  if (/^\/(?:tooling\/)?query(?:All)?\/$/.test(path)) {
    return setTimeout(() => send(response, 200, page(0, limitOf(soql))), PAGE_DELAY_MS);
  }

  const more = /^\/(?:tooling\/)?query\/([\w-]+)$/.exec(path);
  if (more) {
    const cursor = cursors.get(more[1]);
    if (!cursor)
      return send(response, 400, [
        { message: "invalid query locator", errorCode: "INVALID_QUERY_LOCATOR" },
      ]);
    return setTimeout(() => send(response, 200, page(cursor.offset, cursor.total)), PAGE_DELAY_MS);
  }

  const describe = /^\/(?:tooling\/)?sobjects\/(\w+)\/describe$/.exec(path);
  if (describe) {
    if (describe[1].toLowerCase() !== "account") {
      return send(response, 404, [
        { message: `sObject type '${describe[1]}' is not supported.`, errorCode: "NOT_FOUND" },
      ]);
    }
    return send(response, 200, { name: "Account", label: "Account", fields });
  }

  send(response, 404, [
    { message: `No mock for ${request.method} ${url.pathname}`, errorCode: "NOT_FOUND" },
  ]);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Mock Salesforce API on http://127.0.0.1:${PORT} (token "mock-token")`);
});
