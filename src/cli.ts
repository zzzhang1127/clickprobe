#!/usr/bin/env node

import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { auditUrl, relativeReportPath } from "./audit.js";

const help = `
ClickProbe — find dead and broken interactions in a web app

Usage:
  clickprobe <url> [options]

Options:
  -o, --out <directory>       Report directory (default: clickprobe-report)
      --max <number>          Maximum controls to probe (default: 40)
      --timeout <ms>          Navigation and click timeout (default: 8000)
      --settle <ms>           Time to observe after each click (default: 700)
      --include <selector>    Probe only controls matching this CSS selector
      --exclude <selector>    Skip controls matching this CSS selector
      --wait-for <selector>   Wait for this element before discovering controls
      --storage-state <file>  Reuse a Playwright authentication state file
      --headed                Show the isolated Chromium browser
      --allow-external        Permit same-click navigation to another origin
      --include-destructive   Permit controls named delete, submit, pay, and similar
      --soft-fail             Exit 0 even when dead or broken controls are found
  -h, --help                  Show this help

Examples:
  clickprobe http://localhost:3000
  clickprobe https://staging.example.com --include "main button" --max 20
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o", default: "clickprobe-report" },
      max: { type: "string", default: "40" },
      timeout: { type: "string", default: "8000" },
      settle: { type: "string", default: "700" },
      include: { type: "string" },
      exclude: { type: "string" },
      "wait-for": { type: "string" },
      "storage-state": { type: "string" },
      headed: { type: "boolean", default: false },
      "allow-external": { type: "boolean", default: false },
      "include-destructive": { type: "boolean", default: false },
      "soft-fail": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false }
    }
  });

  if (values.help) {
    process.stdout.write(help);
    return;
  }

  const url = positionals[0];
  if (!url) {
    process.stderr.write(help);
    process.exitCode = 1;
    return;
  }

  const maxElements = positiveInteger(values.max, "--max");
  const actionTimeoutMs = positiveInteger(values.timeout, "--timeout");
  const settleMs = positiveInteger(values.settle, "--settle");
  const outputDir = resolve(values.out ?? "clickprobe-report");

  process.stdout.write(`\nClickProbe is auditing ${url}\n`);
  const report = await auditUrl({
    url,
    outputDir,
    maxElements,
    actionTimeoutMs,
    settleMs,
    headless: !values.headed,
    ...(values.include ? { includeSelector: values.include } : {}),
    ...(values.exclude ? { excludeSelector: values.exclude } : {}),
    ...(values["wait-for"] ? { waitForSelector: values["wait-for"] } : {}),
    ...(values["storage-state"]
      ? { storageState: resolve(values["storage-state"]) }
      : {}),
    includeDestructive: values["include-destructive"],
    allowExternal: values["allow-external"]
  });

  const { working, partial, dead, broken, blocked, skipped, total } = report.summary;
  process.stdout.write(
    `\n${total} controls · ${working} working · ${partial} partial · ${dead} no effect · ${broken} broken · ${blocked} blocked · ${skipped} skipped\n`
  );
  process.stdout.write(`Report: ${relativeReportPath(outputDir)}\n\n`);

  if (!values["soft-fail"] && (partial > 0 || dead > 0 || broken > 0 || blocked > 0)) {
    process.exitCode = 2;
  }
}

function positiveInteger(value: string | undefined, option: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${option} must be a positive integer.`);
  }
  return parsed;
}

main().catch(error => {
  process.stderr.write(`ClickProbe failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
