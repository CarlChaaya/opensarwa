# Contributing to OpenSarwa

Thank you for helping. OpenSarwa reads and trades on real accounts, so two rules come before everything else.

1. **Never share real account data.** No amounts, account names, order IDs, screenshots, page HTML, cookies, traces or browser logs in issues, commits or tests.
2. **When the page is unclear, stop.** OpenSarwa returns `unknown` or `blocked`. It never guesses a number or presses a control it can't identify.

## Set up

You need macOS or Linux and Node.js 22.12 or newer.

```sh
git clone https://github.com/CarlChaaya/opensarwa.git
cd opensarwa
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm test --offline
```

The full suite takes several minutes. It uses made-up pages in throwaway home folders, with no network and no Sarwa account. To run one file, use `node scripts/test.js test/paper.test.js`.

Use `node src/cli.js` in place of `opensarwa` to run your copy. Outside the tests it uses the same saved sign-in as an installed copy.

## Make a change

1. **Write a failing test first.** Describe the page with fictional data. [`test/offline.js`](test/offline.js) serves the pages and [`test/fixtures.js`](test/fixtures.js) builds them.
2. **Make it pass** with the smallest change that works. Avoid new dependencies.
3. **Run the full suite**, then open a pull request that says what changed for the user.

Keep results compatible. Agents rely on field names, error reasons and schemas, so add fields rather than renaming them.

| Path | What it does |
| --- | --- |
| `src/cli.js`, `src/mcp.js`, `src/index.js` | Command line, MCP server and Node.js client |
| `src/session.js` | Sign-in, saved session and moving between pages |
| `src/dashboard.js`, `src/invest.js`, `src/portfolio.js`, `src/trade.js`, `src/activity.js` | Reading what Sarwa shows |
| `src/ticket.js`, `src/execution.js` | Quotes, previews and real orders |
| `src/ledger.js` | Checking statements offline |
| `src/paper.js`, `src/paper-book.js` | Simulated trading |
| `src/errors.js` | Every error reason and what to do next |

## When Sarwa changes its website

Open a bug report with the command, the error reason and what changed in words. For a fix, rebuild the new layout as a small page with invented values. Don't paste Sarwa's HTML.

## Changes to trading

Previews must stop before submission. An order is recorded on the computer before it is sent, and an uncertain result is never retried. A pull request that touches these steps needs tests for the failure cases too. Never place a real order to test a contribution.

## Out of scope

Private Sarwa APIs, ways around sign-in or verification, and moving money in or out of an account.

## Be kind

Be respectful and assume good intent. The maintainer may remove comments or block people who don't.

By contributing, you agree that your work is released under the [MIT license](LICENSE).
