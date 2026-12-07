import { createHash } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page
} from "playwright";
import { writeReport } from "./report.js";
import { safetyReason } from "./safety.js";
import type {
  ActivationCheck,
  ActivationMode,
  AuditOptions,
  AuditReport,
  Candidate,
  Evidence,
  InteractionResult,
  ResultStatus
} from "./types.js";

const VERSION = "0.1.0";
const candidateSelector = [
  "button",
  "a[href]",
  "input[type=button]",
  "input[type=submit]",
  "input[type=reset]",
  "input[type=checkbox]",
  "input[type=radio]",
  "select",
  "summary",
  "[role=button]",
  "[role=link]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=switch]",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

interface PageSnapshot {
  url: string;
  title: string;
  landmarks: string[];
  visibleTextHash: string;
  visibleTextLength: number;
  targetState: Record<string, string | boolean | null>;
  structuralCount: number;
}

interface MutationSummary {
  addedNodes: number;
  removedNodes: number;
  meaningfulAttributes: string[];
}

export async function auditUrl(options: AuditOptions): Promise<AuditReport> {
  const startUrl = new URL(options.url);
  if (!["http:", "https:"].includes(startUrl.protocol)) {
    throw new Error("ClickProbe supports only HTTP and HTTPS URLs.");
  }

  const startedAt = new Date();
  const screenshotsDir = join(options.outputDir, "screenshots");
  await rm(screenshotsDir, { recursive: true, force: true });
  await mkdir(screenshotsDir, { recursive: true });

  const browser = await launchBrowser(options.headless);
  const results: InteractionResult[] = [];

  try {
    const discoveryContext = await createContext(browser, options);
    try {
      const discoveryPage = await discoveryContext.newPage();
      await loadPage(discoveryPage, options);
      const candidates = await discoverCandidates(
        discoveryPage,
        options.includeSelector,
        options.excludeSelector,
        options.maxElements
      );

      for (const candidate of candidates) {
        const reason = safetyReason(
          candidate,
          startUrl,
          options.includeDestructive,
          options.allowExternal
        );

        if (reason) {
          results.push({
            candidate,
            status: "skipped",
            notes: [{ type: "safety", message: reason }],
            checks: []
          });
          continue;
        }

        results.push(await probeCandidate(browser, candidate, options, screenshotsDir));
      }
    } finally {
      await discoveryContext.close();
    }
  } finally {
    await browser.close();
  }

  const finishedAt = new Date();
  const report: AuditReport = {
    tool: "ClickProbe",
    version: VERSION,
    url: options.url,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    options: {
      url: options.url,
      maxElements: options.maxElements,
      actionTimeoutMs: options.actionTimeoutMs,
      settleMs: options.settleMs,
      headless: options.headless,
      ...(options.includeSelector ? { includeSelector: options.includeSelector } : {}),
      ...(options.excludeSelector ? { excludeSelector: options.excludeSelector } : {}),
      ...(options.storageState ? { storageState: options.storageState } : {}),
      ...(options.waitForSelector ? { waitForSelector: options.waitForSelector } : {}),
      includeDestructive: options.includeDestructive,
      allowExternal: options.allowExternal
    },
    summary: summarize(results),
    results
  };

  await writeReport(report, options.outputDir);
  return report;
}

async function launchBrowser(headless: boolean): Promise<Browser> {
  try {
    return await chromium.launch({ headless });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/executable doesn't exist|browser.*not found|please run.*playwright install/i.test(message)) {
      throw new Error(
        "Playwright Chromium is not installed. Run `npx playwright install chromium` and try again."
      );
    }
    throw error;
  }
}

function createContext(browser: Browser, options: AuditOptions): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
    acceptDownloads: false,
    reducedMotion: "reduce",
    ...(options.storageState ? { storageState: options.storageState } : {})
  });
}

async function discoverCandidates(
  page: Page,
  includeSelector: string | undefined,
  excludeSelector: string | undefined,
  maxElements: number
): Promise<Candidate[]> {
  const rawCandidates = await page.locator(candidateSelector).evaluateAll(
    (elements, args) => {
      function isVisible(element: Element): boolean {
        const htmlElement = element as HTMLElement;
        const style = getComputedStyle(htmlElement);
        const rect = htmlElement.getBoundingClientRect();
        return (
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          Number(style.opacity) > 0 &&
          rect.width > 0 &&
          rect.height > 0
        );
      }

      function selectorFor(element: Element): string {
        if (element.id) {
          return `#${CSS.escape(element.id)}`;
        }

        for (const attribute of ["data-testid", "data-test", "data-cy"]) {
          const value = element.getAttribute(attribute);
          if (value) {
            const selector = `[${attribute}="${CSS.escape(value)}"]`;
            if (document.querySelectorAll(selector).length === 1) {
              return selector;
            }
          }
        }

        const segments: string[] = [];
        let current: Element | null = element;
        while (current && current !== document.documentElement) {
          let segment = current.tagName.toLowerCase();
          const siblings = current.parentElement
            ? Array.from(current.parentElement.children).filter(
                sibling => sibling.tagName === current?.tagName
              )
            : [];
          if (siblings.length > 1) {
            segment += `:nth-of-type(${siblings.indexOf(current) + 1})`;
          }
          segments.unshift(segment);
          const selector = segments.join(" > ");
          if (document.querySelectorAll(selector).length === 1) {
            return selector;
          }
          current = current.parentElement;
        }
        return segments.join(" > ");
      }

      function labelFor(element: Element): string {
        const htmlElement = element as HTMLElement;
        const input = element as HTMLInputElement;
        const labelledBy = element.getAttribute("aria-labelledby");
        const labelledText = labelledBy
          ? labelledBy
              .split(/\s+/)
              .map(id => document.getElementById(id)?.textContent ?? "")
              .join(" ")
          : "";
        return (
          element.getAttribute("aria-label") ||
          labelledText ||
          htmlElement.innerText ||
          input.value ||
          element.getAttribute("title") ||
          element.getAttribute("alt") ||
          element.getAttribute("name") ||
          element.tagName.toLowerCase()
        )
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 160);
      }

      function submitsForm(element: Element): boolean {
        if (element instanceof HTMLButtonElement) {
          return element.type === "submit" && element.form !== null;
        }
        if (element instanceof HTMLInputElement) {
          return ["submit", "image"].includes(element.type) && element.form !== null;
        }
        return false;
      }

      return elements
        .filter(element => {
          if (!isVisible(element)) {
            return false;
          }
          if (element.matches(":disabled, [aria-disabled='true']")) {
            return false;
          }
          if (args.includeSelector && !element.matches(args.includeSelector)) {
            return false;
          }
          if (args.excludeSelector && element.matches(args.excludeSelector)) {
            return false;
          }
          return true;
        })
        .slice(0, args.maxElements)
        .map(element => {
          const tag = element.tagName.toLowerCase();
          return {
            selector: selectorFor(element),
            label: labelFor(element),
            tag,
            kind:
              element.getAttribute("role") ||
              (tag === "input" ? (element as HTMLInputElement).type : tag),
            href: element.getAttribute("href") || undefined,
            submitsForm: submitsForm(element)
          };
        });
    },
    { includeSelector, excludeSelector, maxElements }
  );

  return rawCandidates.map(({ href, ...candidate }, index) => ({
    ...candidate,
    index,
    ...(href ? { href } : {})
  }));
}

async function probeCandidate(
  browser: Browser,
  candidate: Candidate,
  options: AuditOptions,
  screenshotsDir: string
): Promise<InteractionResult> {
  const checks: ActivationCheck[] = [];
  for (const mode of ["pointer", "keyboard"] as const) {
    const context = await createContext(browser, options);
    try {
      checks.push(await probeActivation(context, candidate, mode, options, screenshotsDir));
    } finally {
      await context.close();
    }
  }

  const status = mergeCheckStatuses(checks);
  const notes: Evidence[] = [];
  if (status === "partial") {
    const failedModes = checks
      .filter(check => check.status !== "working")
      .map(check => `${check.mode} was ${check.status}`)
      .join("; ");
    notes.push({ type: "partial", message: `activation methods disagreed: ${failedModes}` });
  }
  return { candidate, status, notes, checks };
}

async function probeActivation(
  context: BrowserContext,
  candidate: Candidate,
  mode: ActivationMode,
  options: AuditOptions,
  screenshotsDir: string
): Promise<ActivationCheck> {
  const startedAt = Date.now();
  const page = await context.newPage();
  const errors: string[] = [];
  const evidence: Evidence[] = [];
  let beforeScreenshot: string | undefined;
  let afterScreenshot: string | undefined;

  try {
    await loadPage(page, options);
    const target = page.locator(candidate.selector).first();

    if ((await target.count()) === 0) {
      return makeCheck("blocked", "element was not present after a clean reload");
    }
    if (!(await target.isVisible())) {
      return makeCheck("blocked", "element was no longer visible after a clean reload");
    }

    const prefix = [
      String(candidate.index + 1).padStart(3, "0"),
      safeFileName(candidate.label),
      mode
    ].join("-");
    const beforeRelativePath = join("screenshots", `${prefix}-before.png`);
    const afterRelativePath = join("screenshots", `${prefix}-after.png`);
    const beforeVisual = await captureTargetImage(page, candidate.selector);
    if (
      await screenshotWithHighlight(
        page,
        candidate.selector,
        join(screenshotsDir, `${prefix}-before.png`)
      )
    ) {
      beforeScreenshot = beforeRelativePath;
    }

    const before = await captureSnapshot(page, candidate.selector);
    await installMutationObserver(page);

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    const dialogs: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    page.on("requestfailed", request => {
      failedRequests.push(
        `${request.method()} ${request.url()} — ${request.failure()?.errorText ?? "failed"}`
      );
    });
    page.on("response", response => {
      if (response.status() >= 400) {
        failedRequests.push(
          `${response.status()} ${response.request().method()} ${response.url()}`
        );
      }
    });
    page.on("dialog", async dialog => {
      dialogs.push(`${dialog.type()}: ${dialog.message()}`);
      await dialog.dismiss().catch(() => undefined);
    });

    try {
      await activate(target, page, candidate, mode, options.actionTimeoutMs);
    } catch (error) {
      errors.push(error instanceof Error ? firstLine(error.message) : String(error));
    }
    await page.waitForTimeout(options.settleMs);
    await clearTransientFocus(page);

    const after = await captureSnapshot(page, candidate.selector);
    const mutations = await readMutationSummary(page);
    const afterVisual = await captureTargetImage(page, candidate.selector);
    if (
      await screenshotWithHighlight(
        page,
        candidate.selector,
        join(screenshotsDir, `${prefix}-after.png`)
      )
    ) {
      afterScreenshot = afterRelativePath;
    }

    evidence.push(...compareSnapshots(before, after, mutations, dialogs));
    if (beforeVisual && afterVisual && !beforeVisual.equals(afterVisual)) {
      evidence.push({
        type: "visual",
        message: "the control's rendered appearance changed after activation"
      });
    }
    errors.push(...pageErrors, ...consoleErrors, ...failedRequests);

    if (errors.length > 0) {
      return makeCheck("broken");
    }
    if (evidence.length > 0) {
      return makeCheck("working");
    }
    return makeCheck(
      "dead",
      `${mode} activation produced no observable URL, state, dialog, text, structure, or visual change`
    );
  } catch (error) {
    errors.push(error instanceof Error ? firstLine(error.message) : String(error));
    return makeCheck("broken");
  }

  function makeCheck(status: ResultStatus, message?: string): ActivationCheck {
    if (message) {
      evidence.push({ type: status, message });
    }
    return {
      mode,
      status,
      evidence,
      errors: unique(errors),
      durationMs: Date.now() - startedAt,
      ...(beforeScreenshot ? { beforeScreenshot } : {}),
      ...(afterScreenshot ? { afterScreenshot } : {})
    };
  }
}

async function activate(
  target: Locator,
  page: Page,
  candidate: Candidate,
  mode: ActivationMode,
  timeoutMs: number
): Promise<void> {
  if (mode === "pointer") {
    await target.click({ timeout: timeoutMs });
    return;
  }

  await target.focus({ timeout: timeoutMs });
  await page.keyboard.press(keyboardKey(candidate));
}

function keyboardKey(candidate: Candidate): "Enter" | "Space" {
  if (["checkbox", "radio", "switch"].includes(candidate.kind)) {
    return "Space";
  }
  if (candidate.tag === "select" || candidate.tag === "summary") {
    return "Space";
  }
  return "Enter";
}

async function loadPage(page: Page, options: AuditOptions): Promise<void> {
  await page.goto(options.url, {
    waitUntil: "domcontentloaded",
    timeout: options.actionTimeoutMs
  });
  await page
    .waitForLoadState("load", { timeout: Math.min(options.actionTimeoutMs, 5_000) })
    .catch(() => undefined);
  if (options.waitForSelector) {
    await page.locator(options.waitForSelector).first().waitFor({
      state: "visible",
      timeout: options.actionTimeoutMs
    });
  }
}

async function captureSnapshot(page: Page, selector: string): Promise<PageSnapshot> {
  return page
    .evaluate(selectorValue => {
      const element = document.querySelector(selectorValue) as HTMLInputElement | null;
      const isVisible = (candidate: Element): boolean => {
        const htmlCandidate = candidate as HTMLElement;
        const style = getComputedStyle(htmlCandidate);
        const rect = htmlCandidate.getBoundingClientRect();
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const landmarks = Array.from(
        document.querySelectorAll("dialog, [role=dialog], [role=alert], [aria-live], [popover]")
      )
        .filter(isVisible)
        .map(
          candidate =>
            `${candidate.tagName}:${(candidate.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 200)}`
        )
        .sort();
      const visibleText = document.body.innerText.replace(/\s+/g, " ").trim();
      const targetState: Record<string, string | boolean | null> = {};
      for (const attribute of [
        "aria-expanded",
        "aria-pressed",
        "aria-checked",
        "aria-selected",
        "aria-current",
        "data-state",
        "open",
        "hidden"
      ]) {
        targetState[attribute] = element?.getAttribute(attribute) ?? null;
      }
      if (element) {
        targetState.checked = element.checked;
        targetState.value = element.value;
      }
      return {
        url: location.href,
        title: document.title,
        landmarks,
        visibleText,
        visibleTextLength: visibleText.length,
        targetState,
        structuralCount: document.querySelectorAll("body *").length
      };
    }, selector)
    .then(
      snapshot =>
        ({
          ...snapshot,
          visibleTextHash: hash(snapshot.visibleText),
          visibleText: undefined
        }) as unknown as PageSnapshot
    );
}

async function captureTargetImage(page: Page, selector: string): Promise<Buffer | undefined> {
  const target = page.locator(selector).first();
  if ((await target.count()) === 0 || !(await target.isVisible().catch(() => false))) {
    return undefined;
  }
  return target
    .screenshot({ animations: "disabled", caret: "hide", timeout: 2_000 })
    .catch(() => undefined);
}

async function clearTransientFocus(page: Page): Promise<void> {
  await page.mouse.move(0, 0).catch(() => undefined);
  await page
    .evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    })
    .catch(() => undefined);
}

async function installMutationObserver(page: Page): Promise<void> {
  await page.evaluate(() => {
    const summary = {
      addedNodes: 0,
      removedNodes: 0,
      meaningfulAttributes: [] as string[]
    };
    const meaningfulAttributes = new Set([
      "hidden",
      "open",
      "disabled",
      "checked",
      "value",
      "data-state",
      "aria-expanded",
      "aria-pressed",
      "aria-checked",
      "aria-selected",
      "aria-current",
      "aria-hidden"
    ]);
    const observer = new MutationObserver(records => {
      for (const record of records) {
        summary.addedNodes += record.addedNodes.length;
        summary.removedNodes += record.removedNodes.length;
        if (
          record.type === "attributes" &&
          record.attributeName &&
          meaningfulAttributes.has(record.attributeName)
        ) {
          summary.meaningfulAttributes.push(record.attributeName);
        }
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true
    });
    Object.assign(window, {
      __clickprobeMutationSummary: summary,
      __clickprobeObserver: observer
    });
  });
}

async function readMutationSummary(page: Page): Promise<MutationSummary> {
  return page
    .evaluate(() => {
      const clickProbeWindow = window as typeof window & {
        __clickprobeMutationSummary?: MutationSummary;
        __clickprobeObserver?: MutationObserver;
      };
      clickProbeWindow.__clickprobeObserver?.disconnect();
      return (
        clickProbeWindow.__clickprobeMutationSummary ?? {
          addedNodes: 0,
          removedNodes: 0,
          meaningfulAttributes: []
        }
      );
    })
    .catch(() => ({ addedNodes: 0, removedNodes: 0, meaningfulAttributes: [] }));
}

function compareSnapshots(
  before: PageSnapshot,
  after: PageSnapshot,
  mutations: MutationSummary,
  dialogs: string[]
): Evidence[] {
  const evidence: Evidence[] = [];
  if (before.url !== after.url) {
    evidence.push({ type: "navigation", message: `${before.url} → ${after.url}` });
  }
  if (before.title !== after.title) {
    evidence.push({ type: "title", message: `page title changed to “${after.title}”` });
  }
  if (JSON.stringify(before.targetState) !== JSON.stringify(after.targetState)) {
    evidence.push({
      type: "state",
      message: "the control's accessible or form state changed"
    });
  }
  if (JSON.stringify(before.landmarks) !== JSON.stringify(after.landmarks)) {
    evidence.push({
      type: "landmark",
      message: "a dialog, alert, live region, or popover changed"
    });
  }
  if (dialogs.length > 0) {
    evidence.push({ type: "dialog", message: dialogs.join("; ") });
  }
  if (mutations.addedNodes > 0 || mutations.removedNodes > 0) {
    evidence.push({
      type: "structure",
      message: `${mutations.addedNodes} node(s) added and ${mutations.removedNodes} removed`
    });
  }
  if (mutations.meaningfulAttributes.length > 0) {
    evidence.push({
      type: "attribute",
      message: `state attributes changed: ${unique(mutations.meaningfulAttributes).join(", ")}`
    });
  }
  const textLengthDelta = Math.abs(after.visibleTextLength - before.visibleTextLength);
  if (before.visibleTextHash !== after.visibleTextHash && textLengthDelta >= 4) {
    evidence.push({
      type: "content",
      message: `visible text changed by ${textLengthDelta} character(s)`
    });
  }
  return evidence;
}

async function screenshotWithHighlight(
  page: Page,
  selector: string,
  path: string
): Promise<boolean> {
  const highlighted = await page
    .evaluate(selectorValue => {
      const element = document.querySelector(selectorValue) as HTMLElement | null;
      if (!element) {
        return false;
      }
      element.dataset.clickprobePreviousOutline = element.style.outline;
      element.dataset.clickprobePreviousOutlineOffset = element.style.outlineOffset;
      element.style.outline = "3px solid #ff3b30";
      element.style.outlineOffset = "3px";
      element.scrollIntoView({ block: "center", inline: "center" });
      return true;
    }, selector)
    .catch(() => false);

  const captured = await page
    .screenshot({ path, fullPage: false, animations: "disabled", caret: "hide" })
    .then(() => true)
    .catch(() => false);

  if (highlighted) {
    await page
      .evaluate(selectorValue => {
        const element = document.querySelector(selectorValue) as HTMLElement | null;
        if (!element) {
          return;
        }
        element.style.outline = element.dataset.clickprobePreviousOutline ?? "";
        element.style.outlineOffset =
          element.dataset.clickprobePreviousOutlineOffset ?? "";
        delete element.dataset.clickprobePreviousOutline;
        delete element.dataset.clickprobePreviousOutlineOffset;
      }, selector)
      .catch(() => undefined);
  }
  return captured;
}

function mergeCheckStatuses(checks: ActivationCheck[]): ResultStatus {
  const statuses = checks.map(check => check.status);
  if (statuses.every(status => status === "working")) {
    return "working";
  }
  if (statuses.includes("working")) {
    return "partial";
  }
  if (statuses.includes("broken")) {
    return "broken";
  }
  if (statuses.every(status => status === "blocked")) {
    return "blocked";
  }
  if (statuses.includes("dead")) {
    return "dead";
  }
  return statuses[0] ?? "blocked";
}

function summarize(results: InteractionResult[]): AuditReport["summary"] {
  const summary: AuditReport["summary"] = {
    total: results.length,
    working: 0,
    partial: 0,
    dead: 0,
    broken: 0,
    blocked: 0,
    skipped: 0
  };
  for (const result of results) {
    summary[result.status] += 1;
  }
  return summary;
}

function safeFileName(value: string): string {
  const safe = value
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return safe || "control";
}

function firstLine(value: string): string {
  return value.split("\n")[0] ?? value;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function hash(value: string): string {
  return createHash("sha1").update(value).digest("hex");
}

export function relativeReportPath(outputDir: string): string {
  return join(outputDir, "index.html");
}

export function displayOutputName(outputDir: string): string {
  return basename(outputDir) || outputDir;
}
