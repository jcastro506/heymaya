import test from "node:test";
import assert from "node:assert/strict";
import { differences, inspect } from "./schema.mjs";

const text = { type: "string" },
  flag = { type: "boolean" };
const record = (fieldType, optional = false) => ({
  type: "object",
  value: { choice: { fieldType, optional } },
});
const list = (value) => ({ type: "array", value });
const option = (...value) => ({ type: "union", value });
const empty = { type: "object", value: {} };
const table = (tableName, indexes = []) => ({
  tableName,
  documentType: record(text),
  indexes,
});

test("compare old and new documents in the intended direction", () => {
  assert.deepEqual(differences(empty, record(text, true), "account"), []);
  assert.deepEqual(differences(record(text, true), empty, "account"), [
    "account.choice",
  ]);
  assert.deepEqual(differences(empty, record(text), "account"), [
    "account.choice",
  ]);
  assert.deepEqual(differences(record(text, true), record(text), "account"), [
    "account.choice",
  ]);
  assert.deepEqual(
    differences(
      list(record(text)),
      list(record(option(flag, text), true)),
      "accounts",
    ),
    [],
  );
  assert.deepEqual(
    differences(
      list(record(option(text, flag))),
      list(record(text)),
      "accounts",
    ),
    ["accounts[].choice"],
  );
  assert.deepEqual(
    differences(option(flag, text), option(text, flag), "answer"),
    [],
  );
});

test("old index and table removal require review, additional ones do not", () => {
  const entry = { indexDescriptor: "by_id", fields: ["id"] };
  const old = { tables: [table("sample", [entry]), table("extra")] };
  const next = { tables: [table("sample")] };
  assert.deepEqual(inspect(old, next), {
    documents: ["extra"],
    indexes: ["sample.by_id"],
    extraTables: [],
    schemaValidationChanged: false,
  });
  assert.deepEqual(inspect(next, old), {
    documents: [],
    indexes: [],
    extraTables: ["extra"],
    schemaValidationChanged: false,
  });
});
