# Contributing to @particle-academy/fancy-schema

Notes for anyone, human or agent, working ON this package's code. How to USE the
package is in [AGENTS.md](./AGENTS.md); what it is, is in [README.md](./README.md).
`CLAUDE.md` is a symlink to this file, so Claude Code reads these notes when it
works in this repo.

## Commands

```bash
npm run build   # tsup -> dist/
npm run lint    # tsc --noEmit
npm test        # node --import tsx --test test/*.test.ts
```

`prepare` runs the build, so a git-tag install builds `dist/` on install
(`dist/` is gitignored). Keep it: v0.2.0 lacked it and imported as
`ERR_MODULE_NOT_FOUND`.

## Tests

Tests live in `test/` (`validate.test.ts`, `object-keywords.test.ts`,
`prism-corpus.test.ts`, `keyword-cases.test.ts`, `fail-closed.test.ts`, fixtures in
`test/fixtures/`). One test fails if an unresolvable `$ref` ever becomes lenient;
keep it.

The PHP twin (`particle-academy/fancy-schema`) reads both fixtures in place, at a
pinned ref. In `keyword-cases.json`, write each `expect` by hand from the
specification, and do not reformat the file through a JSON library: that rounds
its integers past 2^53.

The PHP suite pins the rows it may answer differently (`PHP_KNOWN_DIFFERENCES`), so a
new `known.php` row needs a change there when its pinned ref moves.

## Failing closed

- **A new keyword needs its value check** in `Compiler.fill`, and a malformed value
  in `test/fail-closed.test.ts`.
- **Never record "could not tell" with `err()`.** Inside a branch that means "did not
  match", which `not` turns into a pass. Use `stop()`, which ends the evaluation.
- **Never treat two equal numbers as equal without `mayBeRounded()`.** `JSON.parse`
  rounds past 2^53.

## Changelog

Update `CHANGELOG.md` in the same commit as the change.
