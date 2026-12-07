# ClickProbe development guide

This is a personal open-source project. Do not copy code, data, credentials, or internal references from private repositories into this project. ClickProbe does not require a GPU or a remote development machine.

## Commands

- Install dependencies with `npm install`.
- Install the test browser with `npx playwright install chromium`.
- Run type checks with `npm run check`.
- Run tests with `npm test`.
- Build the CLI with `npm run build`.

Keep the default audit safe. Potentially destructive controls and external navigation must remain skipped unless a user explicitly opts in.
