import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate as run, type Schema, type ValidationResult } from "../src/index.ts";

const validate = run as (schema: Schema, value: unknown, limits?: { maxSteps?: number }) => ValidationResult;

/*
 * Cases shared with the PHP twin, particle-academy/fancy-schema, which reads
 * this fixture in place. `expect` is written by hand from the specification,
 * not from either implementation; the fixture's README says how to read a row.
 *
 * Where this package gives a different answer the row says so under
 * `known.js`, and THAT answer is asserted, so neither a regression nor a fix
 * goes unnoticed.
 */

type Outcome = "valid" | "invalid" | "refused" | "throws";

interface Case {
  id: string;
  schema: Schema;
  document: unknown;
  expect: Outcome;
  limited?: { maxSteps: number; code: string };
  known?: { js?: { gives: Outcome; why: string }; php?: { gives: Outcome; why: string } };
}

const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL("./fixtures/keyword-cases.json", import.meta.url), "utf8"),
);

const outcome = (c: Case): Outcome => {
  try {
    return validate(c.schema, c.document).valid ? "valid" : "invalid";
  } catch (e) {
    // By name: any other error is a crash, not a refusal.
    return (e as Error).name === "SchemaError" ? "refused" : "throws";
  }
};

test("the fixture holds what this suite believes it holds", () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length, "case ids must be unique");
  assert.ok(cases.some((c) => c.limited), "no case is run under a budget");
  for (const want of ["valid", "invalid", "refused"]) {
    assert.ok(cases.some((c) => c.expect === want), `no case expects ${want}`);
  }
  for (const c of cases) {
    assert.notEqual(c.known?.js?.gives, c.expect, `${c.id}: known.js agrees with expect, so it is not a difference`);
  }
});

for (const c of cases) {
  const known = c.known?.js;
  test(`${c.id}${known ? ` (known difference: ${known.why})` : ""}`, () => {
    assert.equal(outcome(c), known ? known.gives : c.expect);
  });
  if (c.limited) {
    const { maxSteps, code } = c.limited;
    test(`${c.id}, with maxSteps ${maxSteps}`, () => {
      const r = validate(c.schema, c.document, { maxSteps });
      assert.equal(r.valid, false, "running out of budget passed the document");
      assert.deepEqual(r.errors.map((e) => e.code), [code]);
    });
  }
}
