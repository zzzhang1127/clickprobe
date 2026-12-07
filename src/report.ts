import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ActivationCheck,
  AuditReport,
  Evidence,
  InteractionResult,
  ResultStatus
} from "./types.js";

const labels: Record<ResultStatus, string> = {
  working: "Working",
  partial: "Partially working",
  dead: "No observable effect",
  broken: "Broken",
  blocked: "Blocked",
  skipped: "Skipped for safety"
};

export async function writeReport(report: AuditReport, outputDir: string): Promise<void> {
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(join(outputDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`),
    writeFile(join(outputDir, "index.html"), renderHtml(report))
  ]);
}

function renderHtml(report: AuditReport): string {
  const cards = report.results.map(renderResult).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ClickProbe report — ${escapeHtml(report.url)}</title>
  <style>
    :root { color-scheme:dark; --bg:#0b0d10; --panel:#14181d; --panel-2:#101419; --line:#293039; --muted:#9aa6b2; --text:#f7f9fb; --green:#49d17d; --amber:#ff9667; --yellow:#f4bf4f; --red:#ff6b6b; --blue:#63a9ff; --gray:#82909f; }
    * { box-sizing:border-box; }
    body { margin:0; background:radial-gradient(circle at top left,#17202b 0,#0b0d10 45%); color:var(--text); font:15px/1.55 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    main { width:min(1180px,calc(100% - 32px)); margin:0 auto; padding:56px 0 80px; }
    header { margin-bottom:28px; }
    .eyebrow { color:var(--blue); font-weight:700; letter-spacing:.12em; text-transform:uppercase; font-size:12px; }
    h1 { margin:8px 0 10px; font-size:clamp(32px,5vw,58px); line-height:1; letter-spacing:-.04em; }
    .url { color:var(--muted); overflow-wrap:anywhere; }
    .summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:12px; margin:28px 0 36px; }
    .metric { border:1px solid var(--line); background:rgba(20,24,29,.85); border-radius:16px; padding:16px; }
    .metric strong { display:block; font-size:30px; line-height:1.1; }
    .metric span { color:var(--muted); font-size:13px; }
    .results { display:grid; gap:18px; }
    article { border:1px solid var(--line); background:rgba(20,24,29,.92); border-radius:18px; padding:20px; box-shadow:0 18px 60px rgba(0,0,0,.18); }
    .result-head,.check-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
    h2 { margin:0; font-size:20px; letter-spacing:-.015em; overflow-wrap:anywhere; }
    h3 { margin:0; font-size:15px; text-transform:capitalize; }
    .meta,.duration { color:var(--muted); font-size:13px; }
    .pill { display:inline-flex; border:1px solid currentColor; border-radius:999px; padding:4px 10px; font-size:12px; font-weight:750; white-space:nowrap; }
    .working { color:var(--green); } .partial { color:var(--amber); } .dead { color:var(--yellow); } .broken { color:var(--red); } .blocked { color:var(--blue); } .skipped { color:var(--gray); }
    code { color:#c9e1ff; background:#0c1117; border:1px solid #232b34; border-radius:7px; padding:2px 6px; overflow-wrap:anywhere; }
    ul { margin:12px 0 0; padding-left:20px; }
    .notes { margin-top:14px; }
    .errors { color:#ffaaaa; }
    .checks { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin-top:18px; }
    .check { min-width:0; border:1px solid var(--line); background:var(--panel-2); border-radius:14px; padding:16px; }
    .shots { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; margin-top:16px; }
    figure { margin:0; }
    figcaption { color:var(--muted); font-size:12px; margin-bottom:6px; }
    img { display:block; width:100%; border-radius:10px; border:1px solid var(--line); background:#080a0c; }
    footer { margin-top:28px; color:var(--muted); font-size:13px; }
    @media (max-width:800px) { .checks{grid-template-columns:1fr} }
    @media (max-width:700px) { main{width:min(100% - 20px,1180px);padding-top:28px}.result-head{display:block}.result-head>.pill{margin-top:10px}.shots{grid-template-columns:1fr} }
  </style>
</head>
<body>
<main>
  <header>
    <div class="eyebrow">ClickProbe ${escapeHtml(report.version)}</div>
    <h1>Interaction audit</h1>
    <div class="url">${escapeHtml(report.url)}</div>
  </header>
  <section class="summary" aria-label="Audit summary">
    ${metric(report.summary.total, "Controls found")}
    ${metric(report.summary.working, "Working")}
    ${metric(report.summary.partial, "Partial")}
    ${metric(report.summary.dead, "No effect")}
    ${metric(report.summary.broken, "Broken")}
    ${metric(report.summary.blocked, "Blocked")}
    ${metric(report.summary.skipped, "Skipped safely")}
  </section>
  <section class="results">${cards || "<article>No matching interactive controls were found.</article>"}</section>
  <footer>Generated locally in ${(report.durationMs / 1000).toFixed(1)} seconds. Pointer and keyboard checks each ran in a fresh browser context.</footer>
</main>
</body>
</html>`;
}

function renderResult(result: InteractionResult): string {
  const notes = renderEvidence(result.notes, "notes");
  const checks = result.checks.length
    ? `<div class="checks">${result.checks.map((check, index) => renderCheck(check, result, index)).join("")}</div>`
    : "";
  const durationMs = result.checks.reduce((total, check) => total + check.durationMs, 0);
  return `<article>
    <div class="result-head">
      <div>
        <h2>${escapeHtml(result.candidate.label)}</h2>
        <div class="meta">${escapeHtml(result.candidate.kind)} · <code>${escapeHtml(result.candidate.selector)}</code>${durationMs ? ` · ${durationMs} ms` : ""}</div>
      </div>
      <span class="pill ${result.status}">${labels[result.status]}</span>
    </div>
    ${notes}${checks}
  </article>`;
}

function renderCheck(
  check: ActivationCheck,
  result: InteractionResult,
  index: number
): string {
  const evidence = renderEvidence(check.evidence);
  const errors = check.errors.length
    ? `<ul class="errors">${check.errors.map(error => `<li>${escapeHtml(error)}</li>`).join("")}</ul>`
    : "";
  const screenshots = check.beforeScreenshot && check.afterScreenshot
    ? `<div class="shots">
        <figure><figcaption>Before</figcaption><img loading="lazy" src="${escapeHtml(check.beforeScreenshot)}" alt="Before ${escapeHtml(check.mode)} activation of ${escapeHtml(result.candidate.label)}"></figure>
        <figure><figcaption>After</figcaption><img loading="lazy" src="${escapeHtml(check.afterScreenshot)}" alt="After ${escapeHtml(check.mode)} activation of ${escapeHtml(result.candidate.label)}"></figure>
      </div>`
    : "";
  return `<section class="check" aria-labelledby="check-${result.candidate.index}-${index}">
    <div class="check-head">
      <div>
        <h3 id="check-${result.candidate.index}-${index}">${escapeHtml(check.mode)}</h3>
        <div class="duration">${check.durationMs} ms</div>
      </div>
      <span class="pill ${check.status}">${labels[check.status]}</span>
    </div>
    ${evidence}${errors}${screenshots}
  </section>`;
}

function renderEvidence(items: Evidence[], className = ""): string {
  return items.length
    ? `<ul${className ? ` class="${className}"` : ""}>${items
        .map(
          item =>
            `<li><strong>${escapeHtml(item.type)}</strong> — ${escapeHtml(item.message)}</li>`
        )
        .join("")}</ul>`
    : "";
}

function metric(value: number, label: string): string {
  return `<div class="metric"><strong>${value}</strong><span>${label}</span></div>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;"
  })[character] ?? character);
}
