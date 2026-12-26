# Changelog

Notable changes to `@particle-academy/fancy-schema`, in
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

**BREAKING** marks anything that can stop working on upgrade. This package is
pre-1.0, so breaking changes land in MINOR releases — read those entries before
upgrading.

---

## [Unreleased]

## [0.3.0] - 2026-12-26

The first version on npm. If you installed from the GitHub tag, install
`@particle-academy/fancy-schema` instead.

This release makes the validator fail closed. A well-formed schema compiles and
judges ordinary JSON documents as it did, except where listed under BREAKING.

### Changed

- **BREAKING: a schema with a malformed keyword value is refused.** `compile()`
  and `validate()` throw `SchemaError`, whose `problems` list every malformed value
  with its pointer. Such a keyword used to be coerced, skipped or crash with a
  `TypeError`, so `{"minimum": 5, "exclusiveMinimum": true}` accepted 5. **What to
  do:** nothing if your schemas are valid 2020-12. Otherwise fix what the message
  names, and catch `SchemaError` if your schemas come from users. Now refused:
  - a schema that is not a plain object or a boolean: `null`, a string, an array,
    a `Map`, a class instance, or an object that inherits its keywords. This
    includes a `$ref` that points at such a value;
  - `type` that is not a known name or a non-empty list of them without repeats.
    Write `"string"` for `["string", "string"]`;
  - `required` that is not a list of distinct strings. Remove the repeats;
  - `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum` or `multipleOf`
    that is not a finite number. For the draft-4 `"exclusiveMinimum": true`, write
    the bound itself: `{"exclusiveMinimum": 5}`. For `maximum: Infinity`, leave the
    keyword out. `multipleOf` must also be greater than 0;
  - `minLength`, `maxLength`, `minItems`, `maxItems`, `minProperties` or
    `maxProperties` that is not a non-negative integer (`2.0` is one);
  - `uniqueItems` that is not a boolean;
  - `pattern`, or a `patternProperties` key, that is not a valid regular
    expression. This was an error on each document that reached it;
  - `items` as a list, the draft-07 tuple form;
  - `allOf`, `anyOf` or `oneOf` that is empty or not a list;
  - `enum` that is not a list, and `const` or `enum` holding something JSON cannot
    (`undefined`, `NaN`, a `Date`, more than 1000 levels);
  - `properties`, `patternProperties` or `$defs` that is not an object of schemas,
    including `$defs` nothing refers to;
  - `$ref`, `$schema` or `$id` that is not a string.
- **BREAKING: an evaluation has a budget.** A document that needs more than
  `maxSteps` subschema evaluations (default 1,000,000) is invalid, with the code
  `evaluation_budget_exceeded`. **What to do:** nothing, unless you validate
  documents with hundreds of thousands of values. Then raise it:
  `compile(schema, { maxSteps: 10_000_000 })`.
- **BREAKING: `compile` takes a second argument,** so `schemas.map(compile)` passes
  it an index and throws. Write `schemas.map((s) => compile(s))`.
- **BREAKING: two equal numbers past 2^53 no longer count as known to be equal.**
  `JSON.parse` reads 9007199254740993 as 9007199254740992, so a document number
  equal to a bound, `const`, `enum` value or another unique item may have been
  written differently. The document is invalid, with the code `number_not_exact`.
  `multipleOf` on such a number is undecidable too, unless every integer is a
  multiple of the step (1, 0.5, 0.1).
  Numbers that parse as different are still compared, and bounds past 2^53 still
  compile. **What to do:** carry such values, 64-bit ids above all, as strings.
- **BREAKING: a value JSON cannot hold is invalid wherever a schema looks at it**
  (`NaN`, `Infinity`, `undefined`, a bigint, a function, a symbol), with the code
  `not_json_value`. `NaN` used to pass every bound. `1e400` in JSON text is read as
  `Infinity`, so it is invalid too. A `required` property set to `undefined` is
  missing. **What to do:** leave a key out instead of setting it to `undefined`.
- **BREAKING: `multipleOf` no longer forgives a remainder up to 1e-9.** `1e-10` was
  accepted as a multiple of 1. It now forgives only the rounding of the division,
  so `0.1 + 0.2` is still a multiple of 0.1. **What to do:** round a long
  floating-point sum before validating it.
- **A schema is copied when it is compiled.** Changing the object afterwards does not
  change the validator; compile it again.
- **`uniqueItems` reports each duplicate once,** against the first equal item, not
  once per pair. It is linear now: 60,000 items took 10 s and take under 0.1 s.
- **Tests:** `test/fixtures/keyword-cases.json` has cases for malformed values, the
  inclusive bounds, `const` and `enum` past 2^53, and `x-` keys, shared with the PHP
  twin, with answers written by hand from the specification. Rows where this
  package answers differently are marked `known.js`. Nothing to do.
- **CI: the lab-certificate gate verifies against the lab's rotated key list.**
  The lab's first signing key is retired: certificates it already issued still
  verify, and nothing new it signs ever can. Consumers do nothing.

- **Releases need a lab-run certificate.** `publish.yml` gains a read-only
  `lab-certificate` job that every publishing job needs: a tag is published only
  when the fancy-labs lab has certified that exact version and commit. Consumers
  do nothing; this changes how releases are cut, not what the package does.
- **Docs:** `AGENTS.md` added: the guide to using this package (install, how to find it on the Fancy MCP catalog server once it is listed, API essentials, traps), and it ships in the package. `CONTRIBUTING.md` added for the contributor notes, with `CLAUDE.md` as a symlink to it. The README points to the MCP server and to `AGENTS.md`. No code changed; nothing to do.
- CI: re-pin org third-party allowlist to 2614224

### Added

- **`Limits`**, the optional last argument of `compile` and `validate`: `maxSteps`
  (1,000,000) and `maxEvaluationDepth` (256, the depth that was fixed before). The
  names and defaults are the PHP twin's. An unknown or non-positive limit throws.
- **`SchemaError`**, with `reason`, `pointer` and `problems`.
- **`code` on a `ValidationError`**, only when the evaluation stopped before it had an
  answer: `evaluation_budget_exceeded`, `max_depth_exceeded`, `not_json_value`,
  `number_not_exact` or `unresolvable_ref`.

### Fixed

- **BREAKING: an evaluation that could not finish was read as "did not match" inside `not`,
  `anyOf`, `oneOf` and `if`,** so `{"not": {"$ref": "#/$defs/missing"}}` accepted
  every document, and so did a document nested past the depth limit under `not`.
  Both are invalid now, wherever they happen, and also where a later `anyOf` branch
  would have matched. **What to do:** define every `$ref` your schema uses in the
  same document, and raise `maxEvaluationDepth` for documents nested that deep.
- **`$ref` resolved to what every JavaScript object inherits:** `#/$defs/constructor`
  accepted everything. It is unresolvable now, unless you define it.
- **`CHANGELOG.md` is now in the published tarball.** `files` did not whitelist it, so npm never shipped it — and this package puts breaking changes in MINOR releases and tells you in the README to read the entry before taking one. The instruction existed for the author, who has the file, and not for the consumer, who is the only one being instructed. Nothing for you to do; the file simply arrives from this release on.
- Dropped `docs` from `files`: it was declared and never existed, so the package claimed to ship it and did not.

## [0.2.1] - 2026-10-02

### Fixed

- **A git install produced a package that could not be imported.** `main` and
  `exports` point into `dist/`, which is correctly gitignored, and the build ran
  only from `prepublishOnly`. **npm runs `prepare` for a git/GitHub install, not
  `prepublishOnly`** -- so `npm install github:Particle-Academy/fancy-schema#v0.2.0`
  succeeded and the subsequent import failed with ERR_MODULE_NOT_FOUND.

  That is exactly the path consumers were told to use while the scoped npm name
  waits on its bootstrap, so the package was correct for the registry and broken
  for the only install anyone could actually perform. Reported by Prism, verified
  against the tag: zero files under `dist/` at v0.2.0.

  `prepare` now runs the build. It fires on a git install AND before publish, so
  it covers both paths.

## [0.2.0] - 2026-10-02

### Added

- **`patternProperties`, `propertyNames`, `minProperties` and `maxProperties`.**
  Requested by Prism with measured evidence: their `cases.schema.json` uses the
  first three in six places, and against their 24-document corpus this validator
  was wrong in **both directions** without them.

  - **It was too LENIENT.** An unimplemented keyword is ignored, so a
    per-language skip map accepted `{}` and `{"ruby": "..."}` — one claiming an
    exemption that exempts nothing, the other exempting a language the corpus
    does not have. `required` cannot express "non-empty" when the keys are open,
    which is why `minProperties` is the keyword that closes it.
  - **It was too STRICT.** Ignoring `patternProperties` left dynamic keys
    unmatched, and `additionalProperties: false` then rejected them — so a
    CORRECT document failed. That single gap was the whole of their 23/24
    against a standards validator's 24/24.

  **The lesson, which is worth more than the keywords:** "unknown keywords are
  ignored" is a sound default only where the keyword would have ADDED a
  constraint. `patternProperties` is also an INPUT to another keyword, so
  ignoring it did not relax the schema — it inverted it. A matched key now
  satisfies `additionalProperties: false`, and a non-matching one is still
  refused.

  Verified against all seven of Prism's own cases end to end; every one now
  behaves as their standards validator does.

### Fixed

- **A valid schema could crash the validator.** `pattern` compiled with the
  `u` flag, and **`u` is stricter than the language JSON Schema specifies.**
  ECMA-262 without `u` permits an identity escape of any non-syntax character,
  so `\-`, `\p` and `\a` are legal patterns that `new RegExp(p, "u")` throws a
  `SyntaxError` on. The throw escaped `validate()` rather than returning a
  result — the worst shape for this failure, because a crash on a VALID schema
  reads as a bug in the caller's own code.

  All regexes now compile unflagged. **What you must do: nothing** — unless you
  were catching a `SyntaxError` around `validate()`, in which case that path is
  now a normal error in the result.

  Found by Prism while writing a `patternProperties` patch, who measured exactly
  which escapes differ. It was already live in shipped `pattern`.

- **An uncompilable pattern is now reported, not thrown.** `pattern: "("` is a
  defect in the *schema*, and the author is owed it as an error naming the
  keyword alongside every other finding rather than as a stack trace. An
  uncompilable `patternProperties` key matches **nothing** — treating it as
  matching everything would turn a schema defect into a silent hole in
  `additionalProperties`.

## [0.1.0] - 2026-10-01

### Added

- **A zero-dependency JSON Schema Draft 2020-12 validator.** `validate(schema,
  value)` for one document and `compile(schema)` for many — the shape a corpus
  check actually wants: one schema, N documents, told which failed and why.
- Supported: `$ref` / `$defs` including recursive schemas, `type` (single or
  union, `integer` distinct from `number`), `required`, `properties`,
  `additionalProperties`, `items` / `minItems` / `maxItems` / `uniqueItems`,
  `minLength` / `maxLength` / `pattern`, `minimum` / `maximum` /
  `exclusiveMinimum` / `exclusiveMaximum` / `multipleOf`, `enum`, `const`,
  `allOf` / `anyOf` / `oneOf` / `not`, `if` / `then` / `else`, and boolean
  schemas.
- Errors carry an RFC 6901 `instancePath` (`/rows/1/n`, with `/` and `~`
  escaped), the `schemaPath` of the keyword that rejected, the keyword name, a
  one-line message, and a `detail` naming the missing key or unexpected
  property.

### Decisions that are behaviour, not preference

- **An unresolvable `$ref` FAILS rather than being skipped.** Treating a missing
  `$ref` as "nothing to check" reports every document as valid — silent, total,
  and indistinguishable from success. A test fails if this becomes lenient.
- **Unknown keywords are ignored, never failed.** Rejecting a document over a
  keyword the validator does not implement is rejecting a correct document for
  our own shortcoming.
- **`if` is not an assertion** — a failing `if` selects `else` and never
  rejects on its own.
- **Every missing required property is reported**, not just the first.
- **`multipleOf` compares a rounded quotient, not `%`** — `1.2 % 0.5` is
  `0.19999999999999996`, so the obvious implementation rejects valid numbers.
- **String lengths count code points**, so `maxLength: 1` accepts `"🙂"`.
- No network `$ref` fetching, no codegen, no `format` assertion. Each waits for
  a consumer that asks.

### Why it exists

Prism needed exactly this, searched the registry, found nothing, and waited.
The suite's only reference to a validator was a comment in `fancy-flow` saying
hosts could layer Zod or Ajv on top — the gap stated out loud. Meanwhile
`fancy-conformance` authors three Draft 2020-12 schemas with `dependencies: {}`
and nothing that checks them, so the package whose product is holding
implementations to a standard could not assert its own fixtures conformed.

The third-party route failed this estate's freshness bar: `ajv` is current, but
needs `ajv-formats` for `format` keywords, last published 2024-03-30.
