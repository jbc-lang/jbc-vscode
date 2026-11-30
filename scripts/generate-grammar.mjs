import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const referenceRevision = "6fd641e5a00dc6123abfe997eb0959c8f1704f94";
const reference = fileURLToPath(new URL("../../jbc-language/", import.meta.url));
const readSpec = (file) => execFileSync(
  "git", ["-C", reference, "show", referenceRevision + ":spec/" + file],
  { encoding: "utf8" },
);

const keywords = new Set();
const functions = new Set();
for (const row of readSpec("keywords.tsv").trimEnd().split(/\r?\n/).slice(1)) {
  const [spelling, lexerClass] = row.split("\t");
  if (lexerClass === "FUNC_RETKW" || lexerClass === "FUNC_ARGS1") {
    keywords.add(spelling);
  } else if (/^FUNC_PARM[0-3]$/.test(lexerClass)) {
    functions.add(spelling);
  } else {
    throw new Error("Unknown lexer class: " + lexerClass);
  }
}
// The catalogue also records expression calls that have their own grammar token.
for (const [, spelling] of readSpec("functions.md").matchAll(/^\| `([A-Za-z][A-Za-z0-9._$%]*)` \| `[^`]+` \|/gm)) {
  functions.add(spelling);
}
// Source words handled separately by the preprocessor or by jbcc.
const directives = ["EQUATE", "INCLUDE", "INSERT"];
const extraKeywords = ["LIT", "LITERALLY", "TESTCASE"];
const extraFunctions = ["BYTELEN", "CHANGETIMESTAMP", "TIMEDIFF"];
extraKeywords.forEach((word) => keywords.add(word));
extraFunctions.forEach((word) => functions.add(word));

const identifierChars = "A-Za-z0-9._$`%";
const identifier = "[A-Za-z][" + identifierChars + "]*";
const wordStart = "(?<![" + identifierChars + "])";
const wordEnd = "(?![" + identifierChars + "])";
const assignment = String.raw`[ \t]*(?:[+:*/-][ \t]*=|=(?![<>])|\+\+|--)`;
const standalone = String.raw`(?:\*|!|REM(?=[ \t]|$))`;
const startStatement = String.raw`(?:^|(;))[ \t]*`;

function words(spellings) {
  return wordStart + "(?:" + [...spellings].sort().map(
    (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ).join("|") + ")" + wordEnd;
}

const captures = (...names) => Object.fromEntries(names.map((name, i) => [i + 1, { name }]));
const include = (...rules) => rules.map((rule) => ({ include: "#" + rule }));
const strings = [["\"", "double"], ["'", "single"], ["\\\\", "other"]].map(
  ([delimiter, kind]) => ({
    name: "string.quoted." + kind + ".jbc",
    begin: kind === "other" ? "\\\\(?=[^\\\\\\r\\n]*\\\\)" : delimiter,
    end: delimiter + "|$",
  }),
);

const grammar = {
  name: "jBC",
  scopeName: "source.jbc",
  patterns: include("directives", "labels", "statementComments", "code"),
  repository: {
    directives: {
      patterns: [
        {
          name: "keyword.control.directive.jbc",
          match: String.raw`^[ \t]*[#$][ \t]*(?i:IFDEF|IFNDEF|ELSE|ENDIF|END|DEFINE|INCLUDE|INSERT|PACKAGE|USING)` + wordEnd,
        },
        {
          name: "keyword.control.directive.jbc",
          match: "^[ \\t]*" + words(directives) + "(?=[ \\t]+[^ \\t])(?!" + assignment + ")",
        },
      ],
    },
    labels: {
      patterns: [
        {
          match: startStatement + "((?!(?:CRT|DISPLAY|PRINT):)" + identifier + "|[0-9]+)(:)(?!=)(?:[ \\t]*(" + standalone + ".*))?",
          captures: captures("punctuation.separator.statement.jbc", "entity.name.label.jbc", "punctuation.separator.label.jbc", "comment.line.jbc"),
        },
        {
          match: "^[ \\t]*([0-9]+|\\.)(?=[ \\t]|[;*!]|$)(?:[ \\t]*(" + standalone + ".*))?",
          captures: captures("entity.name.label.jbc", "comment.line.jbc"),
        },
      ],
    },
    statementComments: {
      patterns: [{
        match: startStatement + "(" + standalone + ".*)",
        captures: captures("punctuation.separator.statement.jbc", "comment.line.jbc"),
      }],
    },
    code: {
      patterns: [
        { name: "comment.line.double-slash.jbc", match: "//.*" },
        {
          match: String.raw`(,)[ \t]*(;.*)`,
          captures: captures("punctuation.separator.jbc", "comment.line.jbc"),
        },
        ...strings,
        {
          name: "meta.group.jbc",
          begin: "\\(",
          end: "\\)|$",
          beginCaptures: capturesForWholeMatch("punctuation.section.group.begin.jbc"),
          endCaptures: capturesForWholeMatch("punctuation.section.group.end.jbc"),
          patterns: include("code"),
        },
        {
          match: "(" + words(["PROGRAM", "SUB", "SUBROUTINE", "TESTCASE"]) + ")[ \\t]+(" + identifier + ")" + wordEnd,
          name: "meta.routine.declaration.jbc",
          captures: captures("keyword.control.jbc", "entity.name.function.jbc"),
        },
        {
          match: "(" + words(["CALL"]) + ")[ \\t]+(@)(" + identifier + ")",
          captures: captures("keyword.control.jbc", "keyword.operator.jbc", "variable.other.readwrite.jbc"),
        },
        { name: "variable.language.jbc", match: "@" + identifier },
        { name: "support.function.builtin.jbc", match: words(functions) + "(?=[ \\t]*\\()" },
        // jbccom's lexer returns a keyword for every reserved word, whatever
        // follows, so a reserved word is never a name (TAFC, jbcc 0.12).
        { name: "keyword.control.jbc", match: words(keywords) },
        {
          name: "constant.numeric.jbc",
          match: wordStart + String.raw`(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)`,
        },
        { match: identifier },
        { name: "punctuation.separator.continuation.jbc", match: String.raw`(?:\\|\.\.\.)(?=[ \t]*(?:;.*)?$)` },
        {
          name: "keyword.operator.jbc",
          match: String.raw`[+:*/-][ \t]*=|<=|=<|>=|=>|<>|><|#[<>]|\*\*|\+\+|--|[+\-*/^=<>#!&:@]`,
        },
        { name: "punctuation.separator.jbc", match: "[,;]" },
      ],
    },
  },
};

function capturesForWholeMatch(name) {
  return { 0: { name } };
}

const output = new URL("../syntaxes/jbc.tmLanguage.json", import.meta.url);
const contents = JSON.stringify(grammar, null, 2) + "\n";

if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== contents) {
    throw new Error("Generated grammar differs. Run npm run generate.");
  }
} else {
  writeFileSync(output, contents);
}
