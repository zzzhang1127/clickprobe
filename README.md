# ClickProbe

**Find the controls that look finished but do nothing.**

AI can generate a polished web interface in minutes. Verifying every button, toggle, dialog, and link still takes manual work. ClickProbe activates each visible control with a pointer and a keyboard in separate browser contexts, then records whether anything meaningful happened.

```bash
npx clickprobe http://localhost:3000
```

The result is a local HTML report with before-and-after screenshots and machine-readable JSON.

## What it catches

- **No-op controls** that accept a click but produce no observable result.
- **Pointer-only controls** that work with a mouse and fail from the keyboard.
- **Broken interactions** that throw JavaScript errors or trigger failed requests.
- **Blocked controls** that cannot be reached or clicked after a clean reload.
- **Missing interaction state** where toggles never update accessible or form state.
- **Visual-only changes** such as a selected color or CSS class with no text change.
- **Unexpectedly inert dialogs and links** through URL, structure, text, and landmark checks.

ClickProbe does not use a model or send page content to an API.

## Safe by default

Every pointer and keyboard check runs in a fresh, isolated Chromium context. ClickProbe skips form submissions and controls whose names suggest destructive or external actions, including delete, pay, submit, publish, and logout. Use it on local development or staging environments.

```bash
# Limit the audit to a stable part of the page
npx clickprobe http://localhost:3000 --include "main button" --max 20

# Show the browser while debugging
npx clickprobe http://localhost:3000 --headed

# Reuse an authenticated Playwright session and wait for the app shell
npx clickprobe https://staging.example.com \
  --storage-state ./playwright/.auth/user.json \
  --wait-for "[data-app-ready]"

# Explicitly opt into controls that are skipped by default
npx clickprobe http://localhost:3000 --include-destructive --allow-external
```

## How detection works

For each visible button, link, checkbox, radio, switch, summary, and keyboard-focusable control, ClickProbe compares the page before and after pointer and keyboard activation. It looks for navigation, changed accessible state, dialogs and alerts, added or removed elements, meaningful state attributes, visible text changes, rendered control changes, browser errors, and failed requests.

Each activation starts from the original URL in a clean browser context. One broken flow cannot contaminate the next result. A control is reported as **partially working** when one activation method works and the other does not.

## Install from source

```bash
git clone https://github.com/your-name/clickprobe.git
cd clickprobe
npm install
npx playwright install chromium
npm run build
node dist/cli.js http://localhost:3000
```

To run the included fixture and inspect a real report:

```bash
npm run demo
node dist/cli.js http://127.0.0.1:4173 --soft-fail
```

## Command line

```text
clickprobe <url> [options]

-o, --out <directory>       Report directory
    --max <number>          Maximum controls to probe
    --timeout <ms>          Navigation and click timeout
    --settle <ms>           Observation time after each click
    --include <selector>    Probe only matching controls
    --exclude <selector>    Skip matching controls
    --wait-for <selector>   Wait before discovering controls
    --storage-state <file>  Reuse Playwright authentication state
    --headed                Show Chromium
    --allow-external        Permit another origin
    --include-destructive   Permit potentially destructive controls
    --soft-fail             Exit 0 when issues are found
```

The default exit code is `2` when ClickProbe finds a partial, dead, broken, or blocked control, which makes the command useful in continuous integration.

## Roadmap

- Multi-page crawling with an explicit route allowlist.
- Focus-order and keyboard-trap audits.
- Pull request annotations for changed interactions.
- Framework adapters for React, Vue, Svelte, and generated static HTML.
- Region-level visual change detection for canvas-heavy interfaces.

Contributions should keep the audit deterministic, local-first, and safe by default.
