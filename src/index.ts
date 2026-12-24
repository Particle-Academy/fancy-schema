/**
 * A zero-dependency JSON Schema **Draft 2020-12** validator.
 *
 * Load a schema, validate documents, and get back errors that say WHICH
 * document and WHICH field — not just a verdict. The verdict alone moves the
 * work rather than doing it.
 *
 * It fails closed. A schema whose keywords hold malformed values is refused
 * before any document is judged by it, and an evaluation that cannot reach an
 * answer makes the document invalid.
 *
 * Deliberately NOT here: remote `$ref` fetching over the network (a validator
 * that makes HTTP requests is a validator that fails for network reasons, and
 * the failure presents as a connectivity problem rather than a missing
 * document), compilation to generated code, and custom keyword registration.
 * Each waits for a consumer that actually asks.
 */

export type Schema = boolean | SchemaObject;

export interface SchemaObject {
  $ref?: string;
  $defs?: Record<string, Schema>;
  type?: JsonType | JsonType[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, Schema>;
  propertyNames?: Schema;
  required?: string[];
  minProperties?: number;
  maxProperties?: number;
  additionalProperties?: Schema;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  allOf?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  not?: Schema;
  if?: Schema;
  then?: Schema;
  else?: Schema;
  /** Annotations and vocabulary we do not implement are ignored, never failed. */
  [key: string]: unknown;
}

export type JsonType = "string" | "number" | "integer" | "boolean" | "object" | "array" | "null";

export interface ValidationError {
  /** RFC 6901 JSON Pointer to the failing value, e.g. `/rows/1/n`. */
  instancePath: string;
  /** Pointer to the keyword that rejected it, e.g. `#/properties/n/type`. */
  schemaPath: string;
  /** The keyword that failed. */
  keyword: string;
  /** Human-readable, one line. */
  message: string;
  /** Extra specifics — the missing key, the unexpected property, the count. */
  detail?: string;
  /**
   * Set only when the evaluation STOPPED before it had an answer, and says why.
   * The result is still invalid, but it means "could not tell", not "breaks the
   * schema".
   */
  code?: StopCode;
}

/** Why an evaluation stopped before it had an answer. */
export type StopCode =
  | "evaluation_budget_exceeded"
  | "max_depth_exceeded"
  | "not_json_value"
  | "number_not_exact"
  | "unresolvable_ref";

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

/**
 * The bounds on one evaluation. Each has a secure default and each is
 * configurable; reaching one always makes the document INVALID, never valid.
 */
export interface Limits {
  /** Recursion while evaluating: every subschema entered, through `$ref` and the combinators. Default 256. */
  maxEvaluationDepth?: number;
  /**
   * Subschema evaluations per document, every `anyOf`, `oneOf`, `not` and `if`
   * branch tried included. `uniqueItems` also spends one per value it reads.
   * Default 1,000,000.
   */
  maxSteps?: number;
}

const DEFAULT_LIMITS: Required<Limits> = { maxEvaluationDepth: 256, maxSteps: 1_000_000 };

export type SchemaProblemReason = "invalid_keyword_value" | "not_json_value" | "schema_too_deep";

export interface SchemaProblem {
  reason: SchemaProblemReason;
  /** Pointer to the malformed part of the schema, e.g. `#/properties/a/minimum`. */
  pointer: string;
  message: string;
}

/**
 * The schema was REFUSED: a keyword in it holds a value that means nothing, so
 * no document is judged by it. `reason` and `pointer` are the first problem's;
 * `problems` lists every one found.
 */
export class SchemaError extends Error {
  readonly reason: SchemaProblemReason;
  readonly pointer: string;
  readonly problems: readonly SchemaProblem[];

  constructor(problems: readonly SchemaProblem[]) {
    const first = problems[0]!;
    const more = problems.length - 1;
    super(
      `Schema refused: ${first.message} at ${first.pointer} (${first.reason})` +
        (more > 0 ? ` and ${more} more problem${more === 1 ? "" : "s"}` : "") +
        ".",
    );
    this.name = "SchemaError";
    this.reason = first.reason;
    this.pointer = first.pointer;
    this.problems = problems;
  }
}

const JSON_TYPES: readonly unknown[] = ["string", "number", "integer", "boolean", "object", "array", "null"];

/** Nesting allowed in a value that is compared whole. It also stops a value that contains itself. */
const MAX_VALUE_DEPTH = 1000;

/** RFC 6901: `~` becomes `~0` and `/` becomes `~1`, in that order. */
function escapePointer(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

function unescapePointer(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function hasOwn(o: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key);
}

/**
 * An object literal, from any realm. A Map, a class instance or an object that
 * inherits from another keeps content where `Object.keys` cannot see it, so
 * reading one as a schema would silently drop constraints.
 */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || (Object.getPrototypeOf(proto) === null && hasOwn(proto, "isPrototypeOf"));
}

/** The JSON type, or `null` for what JSON cannot hold: NaN, Infinity, undefined, a bigint, a function, a symbol. */
function typeOf(value: unknown): JsonType | null {
  if (value === null) return "null";
  // Arrays are objects in JavaScript and are NOT objects in JSON Schema.
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "number":
      if (Number.isInteger(value)) return "integer";
      return Number.isFinite(value) ? "number" : null;
    case "boolean":
      return "boolean";
    case "string":
      return "string";
    case "object":
      return "object";
    default:
      return null;
  }
}

/** Names a value in a message without repeating its content. */
function describe(value: unknown): string {
  if (typeOf(value) === "object" && !isPlainObject(value)) return "an instance of a class";
  return typeOf(value) ?? (typeof value === "number" ? String(value) : typeof value);
}

/**
 * Past 2^53 one double stands for several integers, so `JSON.parse` may have
 * rounded the digits away before we see them. Rounding keeps order, so two
 * DIFFERENT doubles still compare correctly. Two EQUAL ones may have been
 * written as different numbers, and nothing here can tell.
 */
function mayBeRounded(n: number): boolean {
  return Math.abs(n) > Number.MAX_SAFE_INTEGER;
}

/**
 * Structural equality, for `const` and `enum`. Key ORDER is not significant.
 * `"unknown"` when all that is in doubt is a number that may have been rounded.
 */
function deepEqual(a: unknown, b: unknown): boolean | "unknown" {
  if (typeof a === "number" && a === b) return mayBeRounded(a) ? "unknown" : true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;

  let result: boolean | "unknown" = true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const same = deepEqual(a[i], b[i]);
      if (same === false) return false;
      if (same === "unknown") result = same;
    }
    return result;
  }

  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) {
    if (!hasOwn(b, k)) return false;
    const same = deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]);
    if (same === false) return false;
    if (same === "unknown") result = same;
  }
  return result;
}

/**
 * Compile a JSON Schema regex — **UNFLAGGED** — returning `null` when the
 * pattern is not a valid regular expression at all.
 *
 * ## Why no `u` flag
 *
 * JSON Schema specifies **ECMA-262** regular expressions, and ECMA-262 without
 * `u` permits an identity escape of any non-syntax character. The `u` flag
 * forbids exactly that, so it is STRICTER than the language it is supposed to
 * implement: `\-`, `\p` and `\a` are legal JSON Schema patterns that `new
 * RegExp(p, "u")` throws a SyntaxError on.
 *
 * `pattern` shipped with the flag, so a schema containing any of those crashed
 * out of `validate()` rather than returning a result — the worst shape this
 * failure can take, because a crash on a VALID schema looks like a bug in the
 * caller's own code. Found by Prism, who hit it in a patch they wrote for
 * `patternProperties` and measured which escapes differ.
 *
 * ## Why `null` rather than throwing
 *
 * A pattern that no flavour can compile (`(`) is a defect in the SCHEMA, and its
 * author is owed that as a {@link SchemaError} naming the keyword, beside every
 * other problem, not as a bare SyntaxError.
 */
function compileRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Compiling: every keyword's value is checked before any document is judged.
// ---------------------------------------------------------------------------

type Compiled = boolean | Node;

interface Pattern {
  source: string;
  re: RegExp;
}

/** One schema object, checked and copied. A key is present only if the schema had it. */
interface Node {
  /** `target` is undefined when the pointer resolves to nothing. */
  ref?: { path: string; target: Compiled | undefined };
  type?: JsonType[];
  enum?: unknown[];
  /** Boxed, because `null` is a constant too. */
  const?: { value: unknown };
  minLength?: number;
  maxLength?: number;
  pattern?: Pattern;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  items?: Compiled;
  required?: string[];
  minProperties?: number;
  maxProperties?: number;
  propertyNames?: Compiled;
  properties?: Map<string, Compiled>;
  patternProperties?: (Pattern & { schema: Compiled })[];
  additionalProperties?: Compiled;
  allOf?: Compiled[];
  anyOf?: Compiled[];
  oneOf?: Compiled[];
  not?: Compiled;
  if?: Compiled;
  then?: Compiled;
  else?: Compiled;
}

const NUMBERS = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"] as const;
const COUNTS = ["minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties"] as const;
const SCHEMAS = ["items", "additionalProperties", "propertyNames", "not", "if", "then", "else"] as const;
const SCHEMA_LISTS = ["allOf", "anyOf", "oneOf"] as const;

/**
 * Checks and copies a whole schema, `$defs` nothing refers to included.
 *
 * It works through a queue rather than by recursion, and visits each object
 * once, so neither a very deep schema nor a schema object that contains itself
 * can exhaust the stack.
 */
class Compiler {
  private readonly problems: SchemaProblem[] = [];
  private readonly nodes = new Map<object, Node>();
  private readonly queue: { raw: Record<string, unknown>; node: Node; at: string }[] = [];

  constructor(private readonly root: unknown) {}

  run(): Compiled {
    const compiled = this.schema(this.root, "#");
    for (let i = 0; i < this.queue.length; i++) {
      const { raw, node, at } = this.queue[i]!;
      this.fill(raw, node, at);
    }
    if (this.problems.length > 0) throw new SchemaError(this.problems);
    return compiled;
  }

  private problem(pointer: string, message: string, reason: SchemaProblemReason = "invalid_keyword_value"): void {
    this.problems.push({ reason, pointer, message });
  }

  /** A position that must hold a schema. */
  private schema(raw: unknown, at: string): Compiled {
    if (typeof raw === "boolean") return raw;
    if (!isPlainObject(raw)) {
      this.problem(at, `a schema must be a plain object or a boolean, got ${describe(raw)}`);
      return false;
    }
    let node = this.nodes.get(raw);
    if (node === undefined) {
      node = {};
      this.nodes.set(raw, node);
      this.queue.push({ raw, node, at });
    }
    return node;
  }

  private schemaMap(raw: unknown, at: string): [string, Compiled][] {
    if (!isPlainObject(raw)) {
      this.problem(at, "must be an object of schemas");
      return [];
    }
    return Object.keys(raw).map((key) => [key, this.schema(raw[key], `${at}/${escapePointer(key)}`)]);
  }

  private regex(source: string, at: string): Pattern | undefined {
    const re = compileRegex(source);
    if (re !== null) return { source, re };
    this.problem(at, `${JSON.stringify(source)} is not a valid ECMA-262 regular expression`);
    return undefined;
  }

  /** A checked copy of a value inside `const` or `enum`. */
  private value(v: unknown, at: string, depth: number): unknown {
    const kind = typeOf(v);
    if (kind === null || (kind === "object" && !isPlainObject(v))) {
      this.problem(at, `${describe(v)} is not a JSON value`, "not_json_value");
      return null;
    }
    if (kind !== "object" && kind !== "array") return v;
    if (depth >= MAX_VALUE_DEPTH) {
      this.problem(at, `the value nests deeper than ${MAX_VALUE_DEPTH} levels, or contains itself`, "schema_too_deep");
      return null;
    }
    // Array.from, not map: a hole becomes `undefined` and is refused.
    if (Array.isArray(v)) return Array.from(v, (x, i) => this.value(x, `${at}/${i}`, depth + 1));
    // No prototype, so a "__proto__" key is a key like any other.
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, x] of Object.entries(v as object)) out[k] = this.value(x, `${at}/${escapePointer(k)}`, depth + 1);
    return out;
  }

  private fill(raw: Record<string, unknown>, node: Node, at: string): void {
    // OWN keys only, so nothing inherited can add or hide a constraint. A key
    // set to `undefined` is absent, as it is once the schema is JSON.
    const get = (key: string): unknown => (hasOwn(raw, key) ? raw[key] : undefined);

    for (const key of ["$schema", "$id"]) {
      const v = get(key);
      if (v !== undefined && typeof v !== "string") this.problem(`${at}/${key}`, `${key} must be a string`);
    }

    const defs = get("$defs");
    if (defs !== undefined) this.schemaMap(defs, `${at}/$defs`);

    const ref = get("$ref");
    if (typeof ref === "string") {
      const target = resolveRef(this.root, ref);
      node.ref = { path: ref, target: target === undefined ? undefined : this.schema(target, ref) };
    } else if (ref !== undefined) {
      this.problem(`${at}/$ref`, "$ref must be a string");
    }

    const type = get("type");
    if (type !== undefined) {
      const list: unknown[] = Array.isArray(type) ? Array.from(type) : [type];
      if (list.length > 0 && list.every((t) => JSON_TYPES.includes(t)) && new Set(list).size === list.length) {
        node.type = list as JsonType[];
      } else {
        this.problem(`${at}/type`, `type must be one of ${JSON_TYPES.join(", ")}, or a non-empty list of them without repeats`);
      }
    }

    const allowed = get("enum");
    if (Array.isArray(allowed)) {
      node.enum = Array.from(allowed, (v, i) => this.value(v, `${at}/enum/${i}`, 0));
    } else if (allowed !== undefined) {
      this.problem(`${at}/enum`, "enum must be a list");
    }

    // The one keyword whose `undefined` is refused rather than dropped: without
    // it the schema would accept everything the constant was there to reject.
    if (hasOwn(raw, "const")) node.const = { value: this.value(raw.const, `${at}/const`, 0) };

    for (const key of NUMBERS) {
      const v = get(key);
      if (v === undefined) continue;
      if (typeof v === "boolean" && (key === "exclusiveMinimum" || key === "exclusiveMaximum")) {
        const inclusive = key === "exclusiveMinimum" ? "minimum" : "maximum";
        this.problem(
          `${at}/${key}`,
          `${key} must be a number; the boolean form is draft-4. Write the bound itself, e.g. {"${key}": 5}, in place of "${inclusive}": 5 with "${key}": true; for false, drop ${key} and keep "${inclusive}"`,
        );
      } else if (typeof v !== "number") {
        this.problem(`${at}/${key}`, `${key} must be a number`);
      } else if (!Number.isFinite(v)) {
        this.problem(`${at}/${key}`, `${key} is ${v}, which is not a JSON number`, "not_json_value");
      } else if (key === "multipleOf" && v <= 0) {
        this.problem(`${at}/${key}`, "multipleOf must be greater than 0");
      } else {
        node[key] = v;
      }
    }

    for (const key of COUNTS) {
      const v = get(key);
      if (v === undefined) continue;
      if (typeof v === "number" && Number.isInteger(v) && v >= 0) node[key] = v;
      else this.problem(`${at}/${key}`, `${key} must be a non-negative integer`);
    }

    const unique = get("uniqueItems");
    if (typeof unique === "boolean") node.uniqueItems = unique;
    else if (unique !== undefined) this.problem(`${at}/uniqueItems`, "uniqueItems must be a boolean");

    const pattern = get("pattern");
    if (typeof pattern === "string") node.pattern = this.regex(pattern, `${at}/pattern`);
    else if (pattern !== undefined) this.problem(`${at}/pattern`, "pattern must be a string");

    const required = get("required");
    if (required !== undefined) {
      const list: unknown[] | null = Array.isArray(required) ? Array.from(required) : null;
      if (list !== null && list.every((k) => typeof k === "string") && new Set(list).size === list.length) {
        node.required = list as string[];
      } else {
        this.problem(`${at}/required`, "required must be a list of distinct strings");
      }
    }

    for (const key of SCHEMAS) {
      const v = get(key);
      if (v === undefined) continue;
      if (key === "items" && Array.isArray(v)) {
        this.problem(`${at}/items`, "items must be a schema; the list form is draft-07 (prefixItems in 2020-12)");
      } else {
        node[key] = this.schema(v, `${at}/${key}`);
      }
    }

    for (const key of SCHEMA_LISTS) {
      const v = get(key);
      if (v === undefined) continue;
      if (Array.isArray(v) && v.length > 0) node[key] = Array.from(v, (sub, i) => this.schema(sub, `${at}/${key}/${i}`));
      else this.problem(`${at}/${key}`, `${key} must be a non-empty list of schemas`);
    }

    const properties = get("properties");
    if (properties !== undefined) node.properties = new Map(this.schemaMap(properties, `${at}/properties`));

    const patterns = get("patternProperties");
    if (patterns !== undefined) {
      node.patternProperties = [];
      for (const [source, schema] of this.schemaMap(patterns, `${at}/patternProperties`)) {
        const compiled = this.regex(source, `${at}/patternProperties/${escapePointer(source)}`);
        if (compiled !== undefined) node.patternProperties.push({ ...compiled, schema });
      }
    }
  }
}

/**
 * Resolve a local `#/...` pointer against the root schema.
 *
 * Returns `undefined` when it does not resolve, and evaluation FAILS on that
 * rather than skipping. An unresolvable `$ref` treated as "nothing to check"
 * reports every document as valid, which is the worst way for a validator to
 * be wrong: silent, total, and indistinguishable from success.
 *
 * Own properties only: `#/$defs/constructor` must not find what every object
 * inherits.
 */
function resolveRef(root: unknown, ref: string): unknown {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) return undefined; // remote refs are out of scope, deliberately
  let node: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    const token = unescapePointer(raw);
    if (node === null || typeof node !== "object" || !hasOwn(node, token)) return undefined;
    node = (node as Record<string, unknown>)[token];
  }
  return node;
}

// ---------------------------------------------------------------------------
// Evaluating
// ---------------------------------------------------------------------------

/** Ends the whole evaluation: a limit was reached, or the answer cannot be known. */
class Stop {
  constructor(readonly error: ValidationError) {}
}

/** Ends one probed branch at its first error. */
const BRANCH_FAILED = Symbol("branch failed");

/**
 * One document against one compiled schema.
 *
 * A {@link Stop} is thrown past every branch rather than recorded as an error,
 * because inside `not`, `anyOf`, `oneOf` or `if` an error only means "this
 * branch did not match", and `not` turns that into a pass.
 */
class Evaluation {
  private readonly errors: ValidationError[] = [];
  private steps = 0;
  /** Above zero while a branch is being probed. */
  private probing = 0;

  constructor(private readonly limits: Required<Limits>) {}

  run(root: Compiled, value: unknown): ValidationResult {
    try {
      this.node(root, value, "", "#", 0);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      this.errors.push(e.error);
    }
    return { valid: this.errors.length === 0, errors: this.errors };
  }

  private err(instancePath: string, schemaPath: string, keyword: string, message: string, detail?: string): void {
    if (this.probing > 0) throw BRANCH_FAILED;
    this.errors.push({ instancePath, schemaPath, keyword, message, ...(detail === undefined ? {} : { detail }) });
  }

  private stop(code: StopCode, instancePath: string, schemaPath: string, keyword: string, message: string, detail?: string): never {
    throw new Stop({ instancePath, schemaPath, keyword, message, ...(detail === undefined ? {} : { detail }), code });
  }

  private step(ip: string, sp: string): void {
    if (++this.steps > this.limits.maxSteps) {
      this.stop("evaluation_budget_exceeded", ip, sp, "maxSteps", `evaluation exceeded maxSteps ${this.limits.maxSteps}`);
    }
  }

  private notExact(ip: string, sp: string, keyword: string): never {
    return this.stop(
      "number_not_exact",
      ip,
      `${sp}/${keyword}`,
      keyword,
      "cannot be decided: a number past 2^53 may already have been rounded when the JSON was parsed",
    );
  }

  private node(schema: Compiled, value: unknown, ip: string, sp: string, depth: number): void {
    this.step(ip, sp);

    const kind = typeOf(value);
    if (kind === null) return this.stop("not_json_value", ip, sp, "json", `${describe(value)} is not a JSON value`);

    // A boolean IS a schema: `true` accepts anything, `false` rejects everything.
    if (schema === true) return;
    if (schema === false) return this.err(ip, sp, "false", "schema is `false`, so no value is valid");

    if (depth > this.limits.maxEvaluationDepth) {
      this.stop("max_depth_exceeded", ip, sp, "depth", `exceeded maximum depth of ${this.limits.maxEvaluationDepth}`);
    }

    // $ref. In 2020-12 a $ref sits ALONGSIDE its siblings rather than replacing
    // them, so this does not return early.
    if (schema.ref !== undefined) {
      const { path, target } = schema.ref;
      if (target === undefined) {
        return this.stop("unresolvable_ref", ip, `${sp}/$ref`, "$ref", `cannot resolve "${path}"`, path);
      }
      this.node(target, value, ip, path, depth + 1);
    }

    if (schema.type !== undefined) {
      // Every integer is also a number; the reverse is not true.
      if (!schema.type.some((t) => t === kind || (t === "number" && kind === "integer"))) {
        this.err(ip, `${sp}/type`, "type", `expected ${schema.type.join(" or ")}, got ${kind}`, kind);
        return; // every other keyword would now fail for the same reason
      }
    }

    if (schema.enum !== undefined) {
      let found: boolean | "unknown" = false;
      for (const candidate of schema.enum) {
        const same = deepEqual(candidate, value);
        if (same !== false) found = same;
        if (same === true) break;
      }
      if (found === "unknown") this.notExact(ip, sp, "enum");
      if (found === false) this.err(ip, `${sp}/enum`, "enum", `value is not one of the ${schema.enum.length} allowed`);
    }

    if (schema.const !== undefined) {
      const same = deepEqual(schema.const.value, value);
      if (same === "unknown") this.notExact(ip, sp, "const");
      if (same === false) this.err(ip, `${sp}/const`, "const", "value does not equal the required constant");
    }

    if (kind === "string") this.string(schema, value as string, ip, sp);
    if (kind === "number" || kind === "integer") this.number(schema, value as number, ip, sp);
    if (kind === "array") this.array(schema, value as unknown[], ip, sp, depth);
    if (kind === "object") this.object(schema, value as Record<string, unknown>, ip, sp, depth);

    schema.allOf?.forEach((sub, i) => this.node(sub, value, ip, `${sp}/allOf/${i}`, depth + 1));

    if (schema.anyOf !== undefined) {
      if (!schema.anyOf.some((sub, i) => this.passes(sub, value, ip, `${sp}/anyOf/${i}`, depth))) {
        this.err(ip, `${sp}/anyOf`, "anyOf", `matched none of the ${schema.anyOf.length} alternatives`);
      }
    }

    if (schema.oneOf !== undefined) {
      const matched = schema.oneOf.filter((sub, i) => this.passes(sub, value, ip, `${sp}/oneOf/${i}`, depth)).length;
      if (matched !== 1) {
        this.err(
          ip,
          `${sp}/oneOf`,
          "oneOf",
          `matched ${matched} of the ${schema.oneOf.length} alternatives, expected exactly 1`,
          String(matched),
        );
      }
    }

    if (schema.not !== undefined && this.passes(schema.not, value, ip, `${sp}/not`, depth)) {
      this.err(ip, `${sp}/not`, "not", "value matches a schema it must not match");
    }

    // `if` is NOT an assertion. Its own failure selects `else`; it never rejects.
    // A validator that fails the `if` branch turns a no-op into a rejection.
    if (schema.if !== undefined) {
      const branch = this.passes(schema.if, value, ip, `${sp}/if`, depth) ? "then" : "else";
      const taken = schema[branch];
      if (taken !== undefined) this.node(taken, value, ip, `${sp}/${branch}`, depth + 1);
    }
  }

  /** Does a sub-schema pass? Its errors are not recorded; the first one ends it. */
  private passes(schema: Compiled, value: unknown, ip: string, sp: string, depth: number): boolean {
    this.probing++;
    try {
      this.node(schema, value, ip, sp, depth + 1);
      return true;
    } catch (e) {
      if (e !== BRANCH_FAILED) throw e;
      return false;
    } finally {
      this.probing--;
    }
  }

  private string(schema: Node, s: string, ip: string, sp: string): void {
    if (schema.minLength !== undefined || schema.maxLength !== undefined) {
      // Unicode code points, not UTF-16 units: "🙂".length is 2 and its JSON
      // Schema length is 1, so maxLength 1 must accept it.
      const len = [...s].length;
      if (schema.minLength !== undefined && len < schema.minLength) {
        this.err(ip, `${sp}/minLength`, "minLength", `shorter than ${schema.minLength}`, String(len));
      }
      if (schema.maxLength !== undefined && len > schema.maxLength) {
        this.err(ip, `${sp}/maxLength`, "maxLength", `longer than ${schema.maxLength}`, String(len));
      }
    }
    if (schema.pattern !== undefined && !schema.pattern.re.test(s)) {
      this.err(ip, `${sp}/pattern`, "pattern", `does not match /${schema.pattern.source}/`);
    }
  }

  private number(schema: Node, n: number, ip: string, sp: string): void {
    /** The bound, once it is certain that `n` compares with it as written. */
    const bound = (keyword: "minimum" | "maximum" | "exclusiveMinimum" | "exclusiveMaximum"): number | undefined => {
      if (n === schema[keyword] && mayBeRounded(n)) this.notExact(ip, sp, keyword);
      return schema[keyword];
    };

    const minimum = bound("minimum");
    if (minimum !== undefined && n < minimum) {
      this.err(ip, `${sp}/minimum`, "minimum", `less than ${minimum}`);
    }
    const maximum = bound("maximum");
    if (maximum !== undefined && n > maximum) {
      this.err(ip, `${sp}/maximum`, "maximum", `greater than ${maximum}`);
    }
    const above = bound("exclusiveMinimum");
    if (above !== undefined && n <= above) {
      this.err(ip, `${sp}/exclusiveMinimum`, "exclusiveMinimum", `not greater than ${above}`);
    }
    const below = bound("exclusiveMaximum");
    if (below !== undefined && n >= below) {
      this.err(ip, `${sp}/exclusiveMaximum`, "exclusiveMaximum", `not less than ${below}`);
    }
    if (schema.multipleOf !== undefined && !this.isMultiple(n, schema.multipleOf, ip, sp)) {
      this.err(ip, `${sp}/multipleOf`, "multipleOf", `not a multiple of ${schema.multipleOf}`);
    }
  }

  private isMultiple(n: number, of: number, ip: string, sp: string): boolean {
    // Every integer is a multiple of 1, 0.5, 0.1 ..., however it was rounded.
    if (Number.isInteger(n) && Number.isSafeInteger(1 / of)) return true;
    if (mayBeRounded(n)) this.notExact(ip, sp, "multipleOf");
    if (Number.isInteger(n) && Number.isInteger(of)) return n % of === 0;
    // Compare the rounded quotient rather than using `%`, which is wrong for
    // floats: 1.2 % 0.5 is 0.19999999999999996, not 0.2. The tolerance is a few
    // rounding errors of the quotient itself, so 1e-10 is not a multiple of 1.
    const q = n / of;
    const whole = Math.round(q);
    if (!Number.isFinite(q) || (whole === 0 && n !== 0)) return false;
    return Math.abs(q - whole) <= Math.min(1e-9, Math.abs(q) * 2 ** -50);
  }

  private array(schema: Node, arr: unknown[], ip: string, sp: string, depth: number): void {
    if (schema.minItems !== undefined && arr.length < schema.minItems) {
      this.err(ip, `${sp}/minItems`, "minItems", `fewer than ${schema.minItems} items`);
    }
    if (schema.maxItems !== undefined && arr.length > schema.maxItems) {
      this.err(ip, `${sp}/maxItems`, "maxItems", `more than ${schema.maxItems} items`);
    }
    if (schema.uniqueItems === true) {
      // By key, not in pairs: pairs are quadratic, which no budget of subschema
      // evaluations would notice.
      const seen = new Map<string, number>();
      for (let i = 0; i < arr.length; i++) {
        const item = { rounded: false };
        const key = this.key(arr[i], `${ip}/${i}`, sp, 0, item);
        const first = seen.get(key);
        if (first === undefined) {
          seen.set(key, i);
          continue;
        }
        if (item.rounded) this.notExact(`${ip}/${i}`, sp, "uniqueItems");
        this.err(`${ip}/${i}`, `${sp}/uniqueItems`, "uniqueItems", `duplicates item ${first}`);
      }
    }
    if (schema.items !== undefined) {
      // An index loop: forEach would skip the holes in a sparse array.
      for (let i = 0; i < arr.length; i++) this.node(schema.items, arr[i], `${ip}/${i}`, `${sp}/items`, depth + 1);
    }
  }

  /** The same string for two values exactly when they are equal as JSON. */
  private key(v: unknown, ip: string, sp: string, depth: number, item: { rounded: boolean }): string {
    const at = `${sp}/uniqueItems`;
    this.step(ip, at);
    const kind = typeOf(v);
    if (kind === null) return this.stop("not_json_value", ip, at, "json", `${describe(v)} is not a JSON value`);
    if (typeof v === "number" && mayBeRounded(v)) item.rounded = true;
    if (kind !== "object" && kind !== "array") return JSON.stringify(v);
    if (depth >= MAX_VALUE_DEPTH) {
      this.stop("max_depth_exceeded", ip, at, "depth", `an item nests deeper than ${MAX_VALUE_DEPTH} levels`);
    }
    if (Array.isArray(v)) {
      return `[${Array.from(v, (x, i) => this.key(x, `${ip}/${i}`, sp, depth + 1, item)).join()}]`;
    }
    const o = v as Record<string, unknown>;
    const members = Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${this.key(o[k], `${ip}/${escapePointer(k)}`, sp, depth + 1, item)}`);
    return `{${members.join()}}`;
  }

  private object(schema: Node, obj: Record<string, unknown>, ip: string, sp: string, depth: number): void {
    if (schema.required !== undefined) {
      // Every missing key, not just the first — a caller fixing one at a time
      // learns about the next only on the next run. A key set to `undefined` is
      // missing: it will not be there once the document is JSON.
      for (const key of schema.required) {
        if (!hasOwn(obj, key) || obj[key] === undefined) {
          this.err(ip, `${sp}/required`, "required", `missing required property "${key}"`, key);
        }
      }
    }

    const objKeys = Object.keys(obj);

    if (schema.minProperties !== undefined && objKeys.length < schema.minProperties) {
      // `required` cannot express "non-empty" when the keys are open, which is
      // exactly the shape of a per-language skip map: any of php/ts/py, at
      // least one. Without this an empty map claimed an exemption and exempted
      // nothing, and nothing anywhere said so.
      this.err(
        ip,
        `${sp}/minProperties`,
        "minProperties",
        `has ${objKeys.length} propert${objKeys.length === 1 ? "y" : "ies"}, needs at least ${schema.minProperties}`,
        String(objKeys.length),
      );
    }

    if (schema.maxProperties !== undefined && objKeys.length > schema.maxProperties) {
      this.err(
        ip,
        `${sp}/maxProperties`,
        "maxProperties",
        `has ${objKeys.length} properties, allows at most ${schema.maxProperties}`,
        String(objKeys.length),
      );
    }

    if (schema.propertyNames !== undefined) {
      // Each KEY is validated as a string value, so the whole string vocabulary
      // works on it — `enum`, `pattern`, `maxLength`. The error is reported at
      // the key's own pointer: the key is the thing that failed, and an error
      // on the object's path leaves the caller hunting for which one.
      for (const key of objKeys) {
        this.node(schema.propertyNames, key, `${ip}/${escapePointer(key)}`, `${sp}/propertyNames`, depth + 1);
      }
    }

    if (schema.properties !== undefined) {
      for (const [key, sub] of schema.properties) {
        if (hasOwn(obj, key)) {
          const token = escapePointer(key);
          this.node(sub, obj[key], `${ip}/${token}`, `${sp}/properties/${token}`, depth + 1);
        }
      }
    }

    // Matched keys are collected here because `additionalProperties` below
    // needs them: "additional" means not described by `properties` OR
    // `patternProperties`. Leaving the second out is what made a CORRECT
    // document fail — every legitimate dynamic key read as an intruder.
    //
    // This is why ignoring an unimplemented keyword is only safe for
    // ASSERTIONS. `patternProperties` is also an input to another keyword, so
    // silence here did not relax the schema, it inverted it.
    const patternMatched = new Set<string>();

    for (const { source, re, schema: sub } of schema.patternProperties ?? []) {
      for (const key of objKeys) {
        if (!re.test(key)) continue;
        patternMatched.add(key);
        this.node(
          sub,
          obj[key],
          `${ip}/${escapePointer(key)}`,
          `${sp}/patternProperties/${escapePointer(source)}`,
          depth + 1,
        );
      }
    }

    if (schema.additionalProperties !== undefined) {
      for (const key of objKeys) {
        if (schema.properties?.has(key) || patternMatched.has(key)) continue;
        const at = `${ip}/${escapePointer(key)}`;
        if (schema.additionalProperties === false) {
          // Name the property. An unknown-property failure is usually a schema
          // that never learned about a field, and you cannot tell which
          // without the key.
          this.err(at, `${sp}/additionalProperties`, "additionalProperties", `property "${key}" is not allowed`, key);
        } else {
          this.node(schema.additionalProperties, obj[key], at, `${sp}/additionalProperties`, depth + 1);
        }
      }
    }
  }
}

/** Defaults filled in. A misspelt or meaningless limit throws: ignored, it would be a limit nobody applied. */
function resolveLimits(limits: Limits | undefined): Required<Limits> {
  if (limits === undefined) return DEFAULT_LIMITS;
  if (!isPlainObject(limits)) throw new TypeError(`Limits must be an object, got ${describe(limits)}.`);
  const out = { ...DEFAULT_LIMITS };
  for (const [name, value] of Object.entries(limits)) {
    if (!hasOwn(DEFAULT_LIMITS, name)) {
      throw new TypeError(`Unknown limit ${name}. Known: ${Object.keys(DEFAULT_LIMITS).join(", ")}.`);
    }
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || (value as number) < 1) {
      throw new TypeError(`Limit ${name} must be a positive integer, got ${String(value)}.`);
    }
    out[name as keyof Limits] = value as number;
  }
  return out;
}

/**
 * Validate one document against one schema.
 *
 * @throws {SchemaError} when the schema itself is malformed.
 */
export function validate(schema: Schema, value: unknown, limits?: Limits): ValidationResult {
  return compile(schema, limits)(value);
}

/**
 * Check a schema once and validate many documents against it.
 *
 * This is the shape a corpus check actually wants: one schema, N documents,
 * told which ones failed and why. The schema is copied, so changing it
 * afterwards does not change the validator.
 *
 * @throws {SchemaError} when the schema itself is malformed.
 */
export function compile(schema: Schema, limits?: Limits): (value: unknown) => ValidationResult {
  const bounds = resolveLimits(limits);
  const root = new Compiler(schema).run();
  return (value: unknown) => new Evaluation(bounds).run(root, value);
}
