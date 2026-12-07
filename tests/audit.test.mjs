import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { auditUrl } from "../dist/audit.js";

const fixture = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>ClickProbe fixture</title></head>
<body>
  <button id="working">Open details</button>
  <button id="toggle" aria-expanded="false">Toggle panel</button>
  <div id="mouse-only" role="button" tabindex="0">Mouse only</div>
  <button id="dead">Do absolutely nothing</button>
  <button id="broken">Run broken action</button>
  <button id="delete">Delete account</button>
  <form><button id="save" type="submit">Save changes</button></form>
  <div id="panel" hidden>Panel content is visible now.</div>
  <script>
    document.querySelector('#working').addEventListener('click', () => {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      dialog.textContent = 'Useful details';
      document.body.append(dialog);
    });
    document.querySelector('#toggle').addEventListener('click', event => {
      const button = event.currentTarget;
      const open = button.getAttribute('aria-expanded') === 'true';
      button.setAttribute('aria-expanded', String(!open));
      document.querySelector('#panel').hidden = open;
    });
    document.querySelector('#mouse-only').addEventListener('click', event => {
      event.currentTarget.style.backgroundColor = 'rgb(20, 120, 60)';
    });
    document.querySelector('#broken').addEventListener('click', () => {
      throw new Error('fixture click failed');
    });
  </script>
</body>
</html>`;

test("classifies pointer, keyboard, broken, and unsafe controls", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(fixture);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  assert(address && typeof address === "object");
  const outputDir = await mkdtemp(join(tmpdir(), "clickprobe-test-"));

  try {
    const report = await auditUrl({
      url: `http://127.0.0.1:${address.port}`,
      outputDir,
      maxElements: 10,
      actionTimeoutMs: 5_000,
      settleMs: 100,
      headless: true,
      includeDestructive: false,
      allowExternal: false
    });

    const statusByLabel = new Map(
      report.results.map(result => [result.candidate.label, result.status])
    );
    assert.equal(statusByLabel.get("Open details"), "working");
    assert.equal(statusByLabel.get("Toggle panel"), "working");
    assert.equal(statusByLabel.get("Mouse only"), "partial");
    assert.equal(statusByLabel.get("Do absolutely nothing"), "dead");
    assert.equal(statusByLabel.get("Run broken action"), "broken");
    assert.equal(statusByLabel.get("Delete account"), "skipped");
    assert.equal(statusByLabel.get("Save changes"), "skipped");

    assert.deepEqual(report.summary, {
      total: 7,
      working: 2,
      partial: 1,
      dead: 1,
      broken: 1,
      blocked: 0,
      skipped: 2
    });

    const mouseOnly = report.results.find(result => result.candidate.label === "Mouse only");
    assert(mouseOnly);
    assert.equal(mouseOnly.checks.find(check => check.mode === "pointer")?.status, "working");
    assert.equal(mouseOnly.checks.find(check => check.mode === "keyboard")?.status, "dead");
    assert(
      mouseOnly.checks
        .find(check => check.mode === "pointer")
        ?.evidence.some(item => item.type === "visual")
    );

    const html = await readFile(join(outputDir, "index.html"), "utf8");
    assert.match(html, /Interaction audit/);
    assert.match(html, /Partially working/);
    assert.match(html, /Do absolutely nothing/);
  } finally {
    server.close();
    await rm(outputDir, { recursive: true, force: true });
  }
});
