import { test } from "node:test";
import assert from "node:assert/strict";
import * as pkg from "../src/index.ts";

/*
 * Fail-closed. A schema that says nothing meaningful is REFUSED before any
 * document is judged by it, and an evaluation that cannot reach an answer makes
 * the document invalid. Neither may ever come back `valid: true`, and the one
 * place that is easy to get wrong is under `not`, which turns "this branch
 * failed" into a pass.
 *
 * The PHP twin already behaved this way; the names of the reasons, the codes
 * and the options are its names.
 */

const validate = pkg.validate as (schema: unknown, value: unknown, limits?: object) => pkg.ValidationResult;
const compile = pkg.compile as (schema: unknown, limits?: object) => (value: unknown) => pkg.ValidationResult;

interface Refusal extends Error {
  reason: string;
  pointer: string;
  problems: { reason: string; pointer: string; message: string }[];
}

const refused = (schema: unknown): Refusal => {
  try {
    compile(schema);
  } catch (e) {
    assert.equal((e as Error).name, "SchemaError", `expected a SchemaError, got ${String(e)}`);
    return e as Refusal;
  }
  assert.fail("expected the schema to be REFUSED, but it compiled");
};

/** The document must be invalid, and the LAST error must say the evaluation stopped. */
const stopped = (schema: unknown, value: unknown, code: string, limits?: object) => {
  const r = validate(schema, value, limits);
  assert.equal(r.valid, false, "an evaluation that stopped came back valid");
  const last = r.errors[r.errors.length - 1] as { code?: string; instancePath: string };
  assert.equal(last.code, code);
  return last;
};

const ok = (schema: unknown, value: unknown, limits?: object) => {
  const r = validate(schema, value, limits);
  assert.equal(r.valid, true, `expected valid, got ${JSON.stringify(r.errors)}`);
};
const bad = (schema: unknown, value: unknown) => {
  const r = validate(schema, value);
  assert.equal(r.valid, false, "expected invalid, got valid");
  return r.errors;
};

const parse = (text: string): unknown => JSON.parse(text);
const nested = (levels: number, leaf: unknown = 1): unknown => {
  let v = leaf;
  for (let i = 0; i < levels; i++) v = [v];
  return v;
};

// --- 1. malformed keyword values -------------------------------------------

const malformed: Record<string, unknown[]> = {
  $schema: [5],
  $id: [5],
  $defs: [5, null, [true], { a: 5 }, { unused: { type: "strnig" } }],
  $ref: [5, null, {}],
  type: [5, null, {}, "strnig", [], ["string", "string"], ["string", "nul"], ["string", 5]],
  enum: ["abc", null, {}, 5],
  minimum: ["1", true, null, [1]],
  maximum: ["1", true, null, [1]],
  exclusiveMinimum: ["1", true, false, null],
  exclusiveMaximum: ["1", true, false, null],
  multipleOf: ["1", true, null, 0, -2],
  minLength: ["1", true, null, -1, 1.5],
  maxLength: ["1", true, null, -1, 1.5],
  minItems: ["1", true, null, -1, 1.5],
  maxItems: ["1", true, null, -1, 1.5],
  minProperties: ["1", true, null, -1, 1.5],
  maxProperties: ["1", true, null, -1, 1.5],
  uniqueItems: ["true", 1, null],
  pattern: [5, null, ["a"], "("],
  required: ["a", null, {}, [1], ["a", "a"], [undefined]],
  properties: [5, null, [{}], { a: 5 }, { a: null }, { a: undefined }, new Map([["a", true]])],
  patternProperties: [5, null, ["a"], { a: 5 }, { "(": true }],
  items: [5, null, "string", [], [{ type: "string" }]],
  additionalProperties: [5, null, "false", []],
  propertyNames: [5, null, []],
  not: [5, null, "string", []],
  if: [5, null, []],
  then: [5, null, []],
  else: [5, null, []],
  allOf: [[], {}, true, null, [5], [{}, null]],
  anyOf: [[], {}, { type: "string" }, true, null, [5], [{}, null]],
  oneOf: [[], {}, true, null, [5], [{}, null]],
};

test("the malformed list covers every keyword the package evaluates", () => {
  // From the README, so a keyword added there without a value check fails here.
  const documented = [
    "$ref", "$defs", "type", "required", "properties", "patternProperties", "propertyNames", "minProperties",
    "maxProperties", "additionalProperties", "items", "minItems", "maxItems", "uniqueItems", "minLength", "maxLength",
    "pattern", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "enum", "allOf", "anyOf",
    "oneOf", "not", "if", "then", "else",
  ];
  for (const k of documented) assert.ok((malformed[k]?.length ?? 0) > 0, `no malformed value for ${k}`);
});

for (const [keyword, values] of Object.entries(malformed)) {
  for (const value of values) {
    test(`refused: ${keyword} ${value instanceof Map ? "a Map" : JSON.stringify(value)}`, () => {
      const e = refused({ [keyword]: value });
      assert.equal(e.reason, "invalid_keyword_value");
      assert.ok(e.pointer.startsWith(`#/${keyword}`), `pointer was ${e.pointer}`);
      // The same wherever it sits, and never inverted by `not`.
      const under = refused({ not: { [keyword]: value } });
      assert.ok(under.pointer.startsWith(`#/not/${keyword}`), `pointer was ${under.pointer}`);
      assert.throws(() => validate({ [keyword]: value }, "x"), { name: "SchemaError" });
    });
  }
}

test("a schema that is not an object or a boolean is refused", () => {
  for (const s of [null, undefined, 5, "string", [], [{}], new Date(), new Map()]) {
    assert.equal(refused(s).pointer, "#");
  }
});

test("a number no JSON can hold is refused as a bound or a constant", () => {
  for (const k of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "const"]) {
    for (const v of [NaN, Infinity, -Infinity, parse("1e400")]) {
      const e = refused({ [k]: v });
      assert.equal(e.reason, "not_json_value");
      assert.equal(e.pointer, `#/${k}`);
    }
  }
  assert.equal(refused({ enum: [1, { a: [NaN] }] }).pointer, "#/enum/1/a/0");
  assert.equal(refused({ const: 5n }).reason, "not_json_value");
  assert.equal(refused({ const: new Date() }).reason, "not_json_value");
  // Dropping it, as for any other keyword, would leave a schema that accepts everything.
  assert.equal(refused({ const: undefined }).reason, "not_json_value");
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.equal(refused({ const: cyclic }).reason, "schema_too_deep");
});

test("the draft-4 boolean form is refused, and the message names the numeric form", () => {
  for (const [keyword, inclusive] of [["exclusiveMinimum", "minimum"], ["exclusiveMaximum", "maximum"]] as const) {
    for (const value of [true, false]) {
      const e = refused({ [inclusive]: 5, [keyword]: value });
      assert.equal(e.pointer, `#/${keyword}`);
      assert.match(e.message, /draft-4/);
      assert.ok(e.message.includes(`{"${keyword}": 5}`) && e.message.includes(`"${inclusive}"`), e.message);
    }
  }
});

test("every problem is listed, with its pointer", () => {
  const e = refused({
    minimum: "1",
    properties: { "a/b": { type: "strnig" }, c: { items: { oneOf: [true, { maxLength: -1 }] } } },
    $defs: { unused: { anyOf: [] } },
  });
  assert.deepEqual(e.problems.map((p) => p.pointer).sort(), [
    "#/$defs/unused/anyOf",
    "#/minimum",
    "#/properties/a~1b/type",
    "#/properties/c/items/oneOf/1/maxLength",
  ]);
  assert.equal(e.reason, e.problems[0]!.reason);
  assert.equal(e.pointer, e.problems[0]!.pointer);
  assert.match(e.message, /and 3 more problems/);
});

test("a schema that compiled correctly before still compiles", () => {
  // Unknown keywords stay ignored, whatever they hold.
  ok({ "x-render": () => 1, "x-date": new Date(), minContains: "nonsense", format: 5, type: "number" }, 1);
  // The draft-07 home for definitions is an unknown keyword, and a ref into it resolves.
  ok({ definitions: { a: { type: "string" }, junk: 5 }, $ref: "#/definitions/a" }, "x");
  ok({ properties: { a: { type: "string" }, b: { $ref: "#/properties/a" } } }, { b: "x" });
  ok({ $ref: "#/allOf/0", allOf: [{ type: "string" }] }, "x");
  // A key set to undefined is absent, as in `{ maxLength: options.max }`.
  ok({ type: "string", maxLength: undefined, anyOf: undefined, items: undefined }, "long enough");
  ok({ minLength: 2.0, maxLength: 2 ** 60, enum: ["ab", "ab"] }, "ab");
  bad({ enum: [] }, 1);
  ok(Object.assign(Object.create(null), { type: "string" }), "x");
  // Bounds past 2^53 compile: int64 limits are ordinary in generated schemas.
  const int64 = { type: "integer", minimum: -9223372036854775808, maximum: 9223372036854775807 };
  ok(int64, 5);
  ok(int64, parse("9223372036854770000"));
  bad(int64, parse("9223372036854780000"));
  // A schema object that contains itself, which JSON cannot write and JavaScript can.
  const tree: Record<string, unknown> = { type: "object" };
  tree.properties = { child: tree };
  ok(tree, { child: { child: {} } });
  bad(tree, { child: { child: 1 } });
  // Deeper than any stack.
  let deep: unknown = { type: "string" };
  for (let i = 0; i < 50_000; i++) deep = { items: deep };
  ok(deep, []);
});

test("a schema changed after compile() does not change the validator", () => {
  const schema = { const: { a: 1 }, required: ["a"] };
  const check = compile(schema);
  schema.const.a = 2;
  schema.required.push("b");
  assert.equal(check({ a: 1 }).valid, true);
});

// --- $ref -------------------------------------------------------------------

test("an unresolvable $ref is never a pass, not even inside a branch", () => {
  const missing = { $ref: "#/$defs/nothere" };
  stopped(missing, 1, "unresolvable_ref");
  stopped({ not: missing }, 1, "unresolvable_ref");
  stopped({ oneOf: [missing, true] }, 1, "unresolvable_ref");
  stopped({ anyOf: [missing, true] }, 1, "unresolvable_ref");
  stopped({ if: missing, then: false }, 1, "unresolvable_ref");
  assert.equal(stopped({ properties: { a: { not: missing } } }, { a: 1 }, "unresolvable_ref").instancePath, "/a");
});

test("a $ref does not resolve to something every object inherits", () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    stopped({ $defs: {}, $ref: `#/$defs/${name}` }, 1, "unresolvable_ref");
  }
  // An own key of that name is an ordinary definition.
  const own = parse('{"$defs":{"__proto__":{"type":"string"}},"$ref":"#/$defs/__proto__"}');
  ok(own, "x");
  bad(own, 1);
});

test("a $ref to something that is not a schema is refused", () => {
  assert.equal(refused({ required: ["a"], properties: { b: { $ref: "#/required" } } }).pointer, "#/required");
  assert.equal(refused({ title: "t", $ref: "#/title" }).pointer, "#/title");
  // The target sits under an unknown keyword, so only the ref makes it a schema.
  assert.equal(refused({ definitions: { a: { type: "strnig" } }, $ref: "#/definitions/a" }).pointer, "#/definitions/a/type");
});

// --- 2. limits ---------------------------------------------------------------

test("maxSteps counts every subschema evaluated, exactly", () => {
  // Root + three items. The PHP twin counts the same four.
  ok({ items: { type: "integer" } }, [1, 2, 3], { maxSteps: 4 });
  const e = stopped({ items: { type: "integer" } }, [1, 2, 3], "evaluation_budget_exceeded", { maxSteps: 3 });
  assert.equal(e.instancePath, "/2");
});

test("the default budget is 1,000,000, exactly, as in the PHP twin", () => {
  ok({ items: true }, new Array(999_999).fill(0));
  stopped({ items: true }, new Array(1_000_000).fill(0), "evaluation_budget_exceeded");
});

test("maxSteps counts every anyOf branch tried, and none after the first match", () => {
  const schema = { anyOf: [{ type: "string" }, { type: "integer" }, true] };
  ok(schema, 1, { maxSteps: 3 });
  stopped(schema, 1, "evaluation_budget_exceeded", { maxSteps: 2 });
});

test("a branch stops at its first error, so it costs what the PHP twin's costs", () => {
  // Root + the branch + its first item. The other two are never evaluated.
  ok({ not: { items: { type: "string" } } }, [1, 2, 3], { maxSteps: 3 });
});

const doubling = {
  x: { anyOf: [{ type: "array", items: { $ref: "#/$defs/x" } }, { type: "array", items: { $ref: "#/$defs/x" } }] },
};

test("an exponential blow-up stops at the DEFAULT budget, and is invalid wherever it happens", () => {
  const doc = nested(40);
  for (const root of [
    { $ref: "#/$defs/x" },
    { anyOf: [{ $ref: "#/$defs/x" }, true] },
    { oneOf: [{ $ref: "#/$defs/x" }, true] },
    { not: { $ref: "#/$defs/x" } },
    { if: { $ref: "#/$defs/x" }, then: false },
  ]) {
    const start = Date.now();
    // Bounded here as well, so the test ends even when the budget is broken.
    const shallow = validate({ $defs: doubling, ...root }, nested(14), { maxSteps: 1000 });
    assert.equal(shallow.valid, false);
    stopped({ $defs: doubling, ...root }, nested(14), "evaluation_budget_exceeded", { maxSteps: 1000 });
    stopped({ $defs: doubling, ...root }, doc, "evaluation_budget_exceeded");
    assert.ok(Date.now() - start < 10_000, `took ${Date.now() - start} ms`);
  }
});

test("nested anyOf, 20 levels of two branches each, runs out rather than running on", () => {
  let schema: unknown = { type: "string" };
  for (let i = 0; i < 20; i++) schema = { anyOf: [schema, schema] };
  stopped(schema, 1, "evaluation_budget_exceeded");
  ok(schema, "x");
});

test("running out of depth is not a branch that failed", () => {
  const list = { $defs: { n: { items: { $ref: "#/$defs/n" } } } };
  stopped({ ...list, $ref: "#/$defs/n" }, nested(300), "max_depth_exceeded");
  stopped({ ...list, not: { $ref: "#/$defs/n" } }, nested(300), "max_depth_exceeded");
  stopped({ ...list, anyOf: [{ $ref: "#/$defs/n" }, true] }, nested(300), "max_depth_exceeded");
  // A schema that applies itself to the same value ends there too.
  stopped({ $defs: { a: { not: { $ref: "#/$defs/a" } } }, $ref: "#/$defs/a" }, 1, "max_depth_exceeded");
  // It is a setting.
  ok({ ...list, $ref: "#/$defs/n" }, nested(300), { maxEvaluationDepth: 1000 });
  stopped({ ...list, $ref: "#/$defs/n" }, nested(20), "max_depth_exceeded", { maxEvaluationDepth: 10 });
});

test("a limit that means nothing is refused where it is set", () => {
  for (const v of [0, -1, 1.5, NaN, Infinity, "5", null]) {
    assert.throws(() => compile(true, { maxSteps: v }), /maxSteps must be a positive integer/);
  }
  assert.throws(() => compile(true, { maxStep: 5 }), /Unknown limit maxStep/);
  // `schemas.map(compile)` passes an index here.
  assert.throws(() => (compile as (s: unknown, l: unknown) => unknown)(true, 0), /Limits must be an object/);
  ok(true, 1, { maxSteps: undefined });
});

test("a limit error carries its code; an ordinary failure carries none", () => {
  assert.equal("code" in bad({ type: "string" }, 1)[0]!, false);
});

test("uniqueItems is linear, spends the budget, and still knows what is equal", () => {
  const many = Array.from({ length: 60_000 }, (_, i) => i);
  const start = Date.now();
  ok({ uniqueItems: true }, many);
  assert.ok(Date.now() - start < 2_000, `took ${Date.now() - start} ms`);
  stopped({ uniqueItems: true }, [1, 2, 3], "evaluation_budget_exceeded", { maxSteps: 3 });
  stopped({ uniqueItems: true }, [nested(2_000), 1], "max_depth_exceeded");

  ok({ uniqueItems: true }, [1, "1", true, "true", null, "null", [], {}, "", [[]], [""], { a: 1 }, { b: 1 }, ["a", "b"], ["a,b"]]);
  assert.equal(bad({ uniqueItems: true }, [{ a: 1, b: [2] }, 5, { b: [2], a: 1 }])[0]!.instancePath, "/2");
  bad({ uniqueItems: true }, [0, -0]);
  // Each duplicate once, against the first of its kind.
  assert.deepEqual(bad({ uniqueItems: true }, ["a", "a", "a"]).map((e) => `${e.instancePath} ${e.message}`), [
    "/1 duplicates item 0",
    "/2 duplicates item 0",
  ]);
});

// --- 3. numbers ----------------------------------------------------------------

test("two different numbers past 2^53 that JSON.parse made equal are never a pass", () => {
  const big = "9007199254740993"; // reads as ...992
  for (const [schema, doc] of [
    ['{"maximum":9007199254740992}', big],
    [`{"minimum":${big}}`, "9007199254740992"],
    ['{"not":{"exclusiveMinimum":9007199254740992}}', big],
    [`{"not":{"exclusiveMaximum":${big}}}`, "9007199254740992"],
    [`{"const":${big}}`, "9007199254740992"],
    [`{"const":{"a":[${big}]}}`, '{"a":[9007199254740992]}'],
    [`{"enum":["x",${big}]}`, "9007199254740992"],
    ['{"not":{"uniqueItems":true}}', `[9007199254740992,${big}]`],
    ['{"multipleOf":2}', big],
    ['{"not":{"multipleOf":2}}', "9007199254740992"],
  ] as const) {
    stopped(parse(schema), parse(doc), "number_not_exact");
  }
});

test("past 2^53, numbers that parse as different ARE decided", () => {
  ok(parse('{"maximum":9007199254740994}'), 9007199254740992);
  bad(parse('{"maximum":9007199254740992}'), parse("9007199254740994"));
  bad(parse('{"const":9007199254740992}'), parse("9007199254740994"));
  bad(parse('{"const":{"a":9007199254740992,"b":1}}'), parse('{"a":9007199254740992,"b":2}'));
  ok(parse('{"enum":[9007199254740992,"a"]}'), "a");
  ok({ uniqueItems: true }, parse("[9007199254740992,9007199254740994]"));
  // Up to 2^53 - 1 every integer is itself.
  ok({ maximum: Number.MAX_SAFE_INTEGER, minimum: Number.MAX_SAFE_INTEGER, const: Number.MAX_SAFE_INTEGER }, Number.MAX_SAFE_INTEGER);
  bad({ exclusiveMinimum: Number.MAX_SAFE_INTEGER }, Number.MAX_SAFE_INTEGER);
  // Every integer is a multiple of these, however it was rounded.
  for (const m of [1, 0.5, 0.1, 0.01]) ok({ multipleOf: m }, 1e300);
});

test("multipleOf does not round a small remainder away", () => {
  bad({ multipleOf: 1 }, 1e-10);
  bad({ multipleOf: 1 }, 1.0000000001);
  bad({ multipleOf: 1e300 }, 1e-300);
  bad({ multipleOf: 1e-300 }, 5e-301);
  bad({ multipleOf: 7e-309 }, 1.5); // the quotient overflows, so nothing can be said
  bad({ multipleOf: 0.5 }, 1.2);
  ok({ multipleOf: 7 }, 0);
  ok({ multipleOf: 0.7 }, 0);
  ok({ multipleOf: 7 }, -21);
  bad({ multipleOf: 7 }, -20);
  // Every two-decimal price is a multiple of a cent, and no half cent is.
  for (let cents = 0; cents < 100_000; cents++) {
    const price = Number(`${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`);
    if (!validate({ multipleOf: 0.01 }, price).valid) assert.fail(`${price} should be a multiple of 0.01`);
    if (validate({ multipleOf: 0.01 }, Number(`${price.toFixed(2)}5`)).valid) assert.fail(`${price.toFixed(2)}5 should not be`);
  }
  // Arithmetic noise of the last digit is still forgiven.
  ok({ multipleOf: 0.1 }, 0.1 + 0.2);
});

// --- documents no JSON can hold ----------------------------------------------

test("a value JSON cannot hold is never valid", () => {
  for (const v of [NaN, Infinity, -Infinity, parse("1e400"), undefined, 10n, () => 1, Symbol("s")]) {
    for (const schema of [true, {}, { type: "number", minimum: 1 }, { maximum: 5 }, { multipleOf: 3 }, { not: { type: "string" } }, { type: "object" }]) {
      stopped(schema, v, "not_json_value");
    }
  }
  assert.equal(stopped({ items: {} }, [1, NaN], "not_json_value").instancePath, "/1");
  // A hole in a sparse array is undefined, not an item to skip.
  // eslint-disable-next-line no-sparse-arrays
  stopped({ items: { type: "integer" } }, [1, , 2], "not_json_value");
  stopped({ uniqueItems: true }, [1, undefined], "not_json_value");
});

test("a required property set to undefined is missing", () => {
  const e = bad({ required: ["a"] }, { a: undefined })[0]!;
  assert.equal(e.keyword, "required");
  assert.equal(e.detail, "a");
  // Where no keyword looks at it, it is left alone, as before.
  ok({ properties: { b: { type: "string" } } }, { a: undefined, b: "x" });
});
