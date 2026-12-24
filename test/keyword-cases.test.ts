import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate, type Schema } from "../src/index.ts";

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
  known?: { js?: { gives: Outcome; why: string }; php?: { gives: Outcome; why: string } };
}

const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL("./fixtures/keyword-cases.json", import.meta.url), "utf8"),
);

const outcome = (c: Case): Outcome => {
  try {
    return validate(c.schema, c.document).valid ? "valid" : "invalid";
  } catch {
    return "throws";
  }
};

test("the fixture holds what this suite believes it holds", () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length, "case ids must be unique");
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
}
