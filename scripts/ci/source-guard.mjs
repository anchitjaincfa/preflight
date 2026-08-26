#!/usr/bin/env node
// Integrator-owned CI guard.
//
// A plain grep cannot tell CODE from ADVICE. The check layer legitimately
// contains strings like "use {new Date().getFullYear()} in React" inside a
// FixPlan — that is guidance for the user's codebase, not a clock read in ours.
// So we strip comments and string/template literals first, then look for real
// call sites in the remaining code.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Replace comments and string/template literals with equivalent-length blanks. */
function stripLiterals(src) {
  const out = src.split("");
  let i = 0;
  const n = src.length;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) {
      if (out[k] !== "\n") out[k] = " ";
    }
  };
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      let j = i;
      while (j < n && src[j] !== "\n") j += 1;
      blank(i, j);
      i = j;
    } else if (c === "/" && next === "*") {
      const j = src.indexOf("*/", i + 2);
      const end = j === -1 ? n : j + 2;
      blank(i, end);
      i = end;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === c) break;
        j += 1;
      }
      blank(i + 1, j);
      i = j + 1;
    } else {
      i += 1;
    }
  }
  return out.join("");
}

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, acc);
    else if (/\.tsx?$/.test(path)) acc.push(path);
  }
  return acc;
}

const RULES = [
  {
    dir: "src/lib/checks",
    pattern: /(^|[^.\w])(fetch|axios)\s*\(/,
    message: "checks must be pure functions of ScanSnapshot — no network calls",
  },
  {
    dir: "src/lib/checks",
    pattern: /(Date\.now\s*\(|Math\.random\s*\(|new\s+Date\s*\()/,
    message: "checks must be deterministic — use snapshot timestamps, not the clock",
  },
  {
    dir: "src/lib/collectors",
    pattern: /(^|[^.\w])(fetch|axios)\s*\(/,
    message: "collectors must reach scan targets via the injected SafeFetcher",
    // These call googleapis / the AI gateway, not the scan target.
    exempt: /optional-psi\.ts|optional-llm\.ts/,
  },
];

let failed = false;
for (const rule of RULES) {
  let files;
  try {
    files = walk(rule.dir);
  } catch {
    continue; // directory not present yet
  }
  for (const file of files) {
    if (rule.exempt?.test(file)) continue;
    const code = stripLiterals(readFileSync(file, "utf8"));
    code.split("\n").forEach((line, idx) => {
      if (rule.pattern.test(line)) {
        console.log(`::error file=${file},line=${idx + 1}::${rule.message}`);
        console.log(`  ${file}:${idx + 1}: ${line.trim()}`);
        failed = true;
      }
    });
  }
}

if (failed) {
  console.log("\nSource guard failed. These are real code paths, not strings in advice text.");
  process.exit(1);
}
console.log("Source guard passed: checks are pure and deterministic; collectors use SafeFetcher.");
