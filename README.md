# fancy-schema

A **zero-dependency JSON Schema Draft 2020-12 validator** for TypeScript and
Node. Load a schema, validate documents, and get back errors that say *which
document* and *which field* — not just a verdict.

```bash
npm install @particle-academy/fancy-schema
```

> **Installing from a git tag?** The scoped npm name is not published yet, so the
> supported route today is the tag:
>
> ```bash
> npm install github:Particle-Academy/fancy-schema#v0.2.1
> ```
>
> **Two things to know about that route, both npm's behaviour rather than this
> package's.**
>
> `dist/` is gitignored, so the build has to run on install — it does, via
> `prepare`, which npm runs for a git install (it does **not** run
> `prepublishOnly`). Nothing to do; noted because v0.2.0 lacked it and imported
> as `ERR_MODULE_NOT_FOUND`.
>
> **Your CI may fail where your machine succeeds.** npm records a `github:`
> dependency in the lockfile as `git+ssh://git@github.com/...` — **even when you
> wrote `git+https://`**, which it normalises away. A GitHub Actions runner has no
> SSH key for github.com, so `npm ci` can fail on a *public* repo for want of a
> key it never needed. Rewrite the URL before installing:
>
> ```bash
> git config --global url."https://github.com/".insteadOf ssh://git@github.com/
> ```
>
> Reported by the Prism team, who tested both spellings and measured the
> normalisation. It is the purest example of a shape worth naming: **the
> dependency resolves for whoever has the key, and the lockfile records their
> path as though it were everyone's.**

```ts
import { compile } from "@particle-academy/fancy-schema";

const check = compile({
  type: "object",
  required: ["id"],
  additionalProperties: false,
  properties: { id: { type: "string" } },
});

for (const [i, doc] of documents.entries()) {
  const { valid, errors } = check(doc);
  if (!valid) {
    for (const e of errors) {
      console.error(`doc ${i}${e.instancePath} — ${e.message}`);
    }
  }
}
```

```
doc 2/extra — property "extra" is not allowed
doc 3 — missing required property "id"
```

<!-- fancy-agents-note:start -->
> **For agents.** This package is not listed on the Fancy MCP catalog server
> yet. The server, `https://ui.particle.academy/mcp` (streamable HTTP, no API key; MCP id
> `fancy-ui`), lists the released Fancy packages with install commands and
> docs. How an agent installs and uses this package is in [AGENTS.md](https://github.com/Particle-Academy/fancy-schema/blob/main/AGENTS.md).
<!-- fancy-agents-note:end -->

## Why this exists

The suite had no validator. The only mention of one anywhere in it was a
comment saying hosts could layer Zod or Ajv on top — the gap stated out loud.
Meanwhile `fancy-conformance` *authors* three Draft 2020-12 schemas and has
`dependencies: {}`, so the package whose entire product is holding
implementations to a standard could not assert its own fixture tables conformed
to theirs.

The third-party answer did not clear this estate's freshness bar either: `ajv`
itself is current, but it needs `ajv-formats` for `format` keywords and that
was last published in March 2024.

## What it supports

`$ref` and `$defs` (including recursive schemas) · `type` (single or union,
with `integer` distinct from `number`) · `required` · `properties` ·
`additionalProperties` · `items`, `minItems`, `maxItems`, `uniqueItems` ·
`minLength`, `maxLength`, `pattern` · `minimum`, `maximum`,
`exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` · `enum`, `const` ·
`allOf`, `anyOf`, `oneOf`, `not` · `if` / `then` / `else` · boolean schemas ·
`patternProperties`, `propertyNames`, `minProperties`, `maxProperties`.

## Decisions worth knowing before you rely on it

**A malformed schema is refused.** `compile()` checks the value of every keyword it
evaluates and throws a `SchemaError` that lists every problem with its pointer.
`{"minimum": 5, "exclusiveMinimum": true}` is the draft-4 form, and guessing at it
would drop the bound its author meant.

**An evaluation that cannot finish makes the document invalid.** It has a budget
(`maxSteps`) and a depth (`maxEvaluationDepth`). Reaching either ends the whole
evaluation, never just one branch: under `not`, a branch that failed is a pass.
The last error then carries a `code`. The budget counts subschemas, so it does not
bound a slow regular expression or a very long `enum`: do not take a `pattern` from
people you do not trust.

**Numbers are what `JSON.parse` made of them.** Integers are exact up to 2^53 - 1.
Past that, `JSON.parse` has rounded them before this package sees them:

- numbers that still differ are compared correctly, because rounding keeps order;
- numbers that come out EQUAL may have been written differently, so a bound,
  `const`, `enum`, `uniqueItems` or `multipleOf` that turns on it cannot be decided.
  The document is invalid, with the code `number_not_exact`;
- a fraction with more digits than a double holds (about 16) is rounded with no
  sign of it. `5.00000000000000000001` is 5 here, and `type: "integer"` accepts it.

Carry 64-bit ids and exact decimals as strings.

**An unresolvable `$ref` FAILS.** It is not skipped. A validator that treats a
missing `$ref` as "nothing to check here" reports every document as valid —
silent, total, and indistinguishable from success. There is a test that fails
if this ever becomes lenient.

**Unknown keywords are ignored, never failed.** `$schema`, `$id`, `title`,
`description`, `examples`, and any vocabulary not implemented here pass
through. A validator that rejects a document because of a keyword *it* does not
know is rejecting correct documents for its own shortcoming.

**`if` is not an assertion.** A failing `if` selects `else`; it never rejects on
its own. A schema carrying only `if` constrains nothing.

**Every missing required property is reported**, not just the first — otherwise
you learn about the next one only on the next run.

**`additionalProperties: false` names the property.** That failure is usually a
schema that never learned about a field rather than a bad document, and you
cannot tell which without the key.

**Errors carry a real JSON Pointer**, RFC 6901 escaping included: a property
named `a/b` appears as `/a~1b`.

**`multipleOf` compares a rounded quotient, not `%`.** `1.2 % 0.5` is
`0.19999999999999996` in IEEE 754, so the obvious implementation rejects valid
numbers.

**String lengths count code points.** `[..."🙂"].length` is 1, not 2, so
`maxLength: 1` accepts it — which is what the spec says and what
`"🙂".length` does not give you.

## Deliberately not here

- **Remote `$ref` fetching over the network.** A validator that makes HTTP
  requests is a validator that fails for network reasons, and that failure
  presents as a connectivity problem rather than a missing document. Bundle
  your schemas into one document with `$defs`.
- **Compilation to generated code.** Correctness and legible errors first; this
  validates corpora and config, not a request hot path.
- **`format` assertion** and custom keyword registration. Both wait for a
  consumer that actually asks, rather than being guessed at now.

## API

```ts
validate(schema: Schema, value: unknown, limits?: Limits): ValidationResult
compile(schema: Schema, limits?: Limits): (value: unknown) => ValidationResult
// both throw SchemaError when the schema is malformed

interface Limits {
  maxSteps?: number;            // subschema evaluations per document, default 1,000,000
  maxEvaluationDepth?: number;  // default 256
}

class SchemaError extends Error {
  reason: "invalid_keyword_value" | "not_json_value" | "schema_too_deep";
  pointer: string;              // the first problem's
  problems: { reason; pointer; message }[];
}

interface ValidationResult { valid: boolean; errors: ValidationError[] }

interface ValidationError {
  instancePath: string;  // RFC 6901 pointer to the failing value
  schemaPath: string;    // pointer to the keyword that rejected it
  keyword: string;
  message: string;
  detail?: string;       // the missing key, the unexpected property, the count
  code?: StopCode;       // only when the evaluation stopped before it had an answer:
                         // evaluation_budget_exceeded | max_depth_exceeded |
                         // not_json_value | number_not_exact | unresolvable_ref
}
```

## Licence

MIT.
