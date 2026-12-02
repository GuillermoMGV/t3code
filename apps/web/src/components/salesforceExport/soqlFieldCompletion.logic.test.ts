import type { SalesforceFieldInfo } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applySoqlField, matchSoqlFields, soqlFieldToken } from "./soqlFieldCompletion.logic";

/** The token at the `|` marker. */
function tokenAt(marked: string) {
  const caret = marked.indexOf("|");
  return soqlFieldToken(marked.replace("|", ""), caret);
}

function field(name: string, label: string): SalesforceFieldInfo {
  return {
    name,
    label,
    type: "string",
    referenceTo: [],
    relationshipName: null,
    length: null,
    nillable: true,
    custom: false,
  };
}

describe("soqlFieldToken", () => {
  it("finds the word being typed where a field belongs", () => {
    expect(tokenAt("SELECT Id, Na| FROM Account")).toEqual({
      start: 11,
      end: 13,
      prefix: "Na",
      word: "Na",
    });
    expect(tokenAt("SELECT Id FROM Account WHERE (Id != null OR Na|me = 'x')")).toMatchObject({
      prefix: "Na",
      word: "Name",
    });
    expect(tokenAt("select Id from Account order  by Crea|")?.prefix).toBe("Crea");
    expect(
      tokenAt("SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Contact) AND Na|"),
    ).not.toBeNull();
  });

  it("stays quiet outside field positions", () => {
    for (const marked of [
      "SELECT Id FROM Acc|",
      "SELECT Id FROM Account WHERE Name = Ac|",
      "SELECT Id FROM Account WHERE Name LIKE 'Ac|",
      "SELECT Id, (SELECT Na| FROM Contacts) FROM Account",
      "SELECT Id, Owner.Na| FROM Account",
      "SELECT Id FROM Account LIMIT 1|",
      "SELECT Id FROM Account WHERE Name = 'a' LIMIT Na|",
      "SELECT Id, | FROM Account",
    ]) {
      expect(tokenAt(marked), marked).toBeNull();
    }
  });
});

describe("matchSoqlFields", () => {
  it("ranks name prefixes, then label words, then any containment", () => {
    const fields = [
      field("AccountName__c", "Legal name"),
      field("Name", "Account Name"),
      field("Industry", "Industry"),
      field("NameLocal", "Local name"),
      field("Rename__c", "Old"),
    ];
    expect(matchSoqlFields(fields, "na").map((entry) => entry.name)).toEqual([
      "Name",
      "NameLocal",
      "AccountName__c",
      "Rename__c",
    ]);
    expect(matchSoqlFields(fields, "zzz")).toEqual([]);
  });
});

describe("applySoqlField", () => {
  it("replaces the whole word and puts the caret after the field", () => {
    expect(applySoqlField("SELECT Na FROM Account", { start: 7, end: 9 }, "Name")).toEqual({
      soql: "SELECT Name FROM Account",
      caret: 11,
    });
  });
});
