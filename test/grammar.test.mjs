import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import oniguruma from "vscode-oniguruma";
import textmate from "vscode-textmate";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const [language] = manifest.contributes.languages;
const [contribution] = manifest.contributes.grammars;
const grammarUrl = new URL(contribution.path, root);
await oniguruma.loadWASM(await readFile(require.resolve("vscode-oniguruma/release/onig.wasm")));
const registry = new textmate.Registry({
  onigLib: Promise.resolve(oniguruma),
  loadGrammar: async (scope) => scope === contribution.scopeName
    ? textmate.parseRawGrammar(await readFile(grammarUrl, "utf8"), grammarUrl.pathname)
    : null,
});
const grammar = await registry.loadGrammar(contribution.scopeName);

function checkScope(line, tokens, fragment, scope, from = 0) {
  const index = line.indexOf(fragment, from);
  assert.ok(index >= 0, "Expected fixture fragment: " + fragment);
  for (let column = index; column < index + fragment.length; column++) {
    const token = tokens.find(({ startIndex, endIndex }) => startIndex <= column && column < endIndex);
    assert.equal(token?.scopes.at(-1), scope, line + " at column " + (column + 1));
  }
}

function checkLine(line, expectations) {
  const { tokens } = grammar.tokenizeLine(line);
  for (const [fragment, scope, from] of expectations) {
    checkScope(line, tokens, fragment, scope, from);
  }
}

test("registers jBC for program and TESTCASE files", async () => {
  assert.equal(language.id, contribution.language);
  assert.deepEqual(language.extensions, [".b", ".tut"]);
  const config = JSON.parse(await readFile(new URL(language.configuration, root), "utf8"));
  assert.equal(config.comments.lineComment, "*");
});

test("recognizes statement comments without swallowing operators or arguments", () => {
  checkLine("  * IF ignored", [["* IF ignored", "comment.line.jbc"]]);
  checkLine("X = A * B ! C ; ! ignored", [
    ["*", "keyword.operator.jbc"],
    ["!", "keyword.operator.jbc"],
    ["! ignored", "comment.line.jbc"],
  ]);
  checkLine("IF FN(A; !B) THEN X = 1 ; REM comment", [
    ["!", "keyword.operator.jbc"],
    ["REM comment", "comment.line.jbc"],
  ]);
  checkLine("CRT 'a//b' // comment", [
    ["'a//b'", "string.quoted.single.jbc"],
    ["// comment", "comment.line.double-slash.jbc"],
  ]);
});

test("labels and declarations coexist with assignments and output", () => {
  checkLine("ENTRY.POINT: * comment", [
    ["ENTRY.POINT", "entity.name.label.jbc"],
    [":", "punctuation.separator.label.jbc"],
    ["* comment", "comment.line.jbc"],
  ]);
  checkLine("100 CRT X:", [
    ["100", "entity.name.label.jbc"],
    ["CRT", "keyword.control.jbc"],
    [":", "keyword.operator.jbc"],
  ]);
  checkLine("REC.ID := 42", [
    ["REC.ID", "source.jbc"],
    [":=", "keyword.operator.jbc"],
    ["42", "constant.numeric.jbc"],
  ]);
  checkLine("PROGRAM = 1", [
    ["PROGRAM", "keyword.control.jbc"],
    ["=", "keyword.operator.jbc"],
  ]);
  checkLine("TESTCASE SAMPLE.READ", [
    ["TESTCASE", "keyword.control.jbc"],
    ["SAMPLE.READ", "entity.name.function.jbc"],
  ]);
});

test("distinguishes built-in calls, ordinary names, and system variables", () => {
  checkLine("ABS = REC.ABS + .5", [
    ["ABS", "source.jbc"],
    ["REC.ABS", "source.jbc"],
    [".5", "constant.numeric.jbc"],
  ]);
  checkLine("CRT ABS (REC<2,1>), @AM, BYTELEN(REC)", [
    ["ABS", "support.function.builtin.jbc"],
    ["@AM", "variable.language.jbc"],
    ["BYTELEN", "support.function.builtin.jbc"],
  ]);
  checkLine("LOCATE X IN REC SETTING POS THEN NULL", [
    ["IN", "keyword.control.jbc"],
    ["SETTING", "keyword.control.jbc"],
  ]);
  checkLine("PROMPT '>'", [["PROMPT", "keyword.control.jbc"]]);
  checkLine("CALL @ROUTINE(X)", [["ROUTINE", "variable.other.readwrite.jbc"]]);
});

test("handles three string delimiters, directives, and line continuations", () => {
  checkLine("CRT \"REM\", '!', \\*\\", [
    ["\"REM\"", "string.quoted.double.jbc"],
    ["'!'", "string.quoted.single.jbc"],
    ["\\*\\", "string.quoted.other.jbc"],
  ]);
  checkLine("$INSERT I_COMMON", [["$INSERT", "keyword.control.directive.jbc"]]);
  checkLine("EQUATE LIMIT TO 12", [["EQUATE", "keyword.control.directive.jbc"]]);
  checkLine("CRT X, \\", [["\\", "punctuation.separator.continuation.jbc"]]);
});

test("an incomplete line keeps the next line highlightable", () => {
  const unfinished = grammar.tokenizeLine("X = FN(\"unfinished");
  checkScope("X = FN(\"unfinished", unfinished.tokens, "unfinished", "string.quoted.double.jbc");
  const next = "  * new line";
  checkScope(next, grammar.tokenizeLine(next, unfinished.ruleStack).tokens, "* new line", "comment.line.jbc");
});
