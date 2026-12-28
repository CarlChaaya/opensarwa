![OpenSarwa — Give your AI agent access to Sarwa.](assets/opensarwa.png)

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#connect-your-agent"><b>Connect your agent</b></a> ·
  <a href="#use-your-sarwa-account"><b>Sign in</b></a> ·
  <a href="#paper-trading"><b>Paper trading</b></a> ·
  <a href="#developer-reference"><b>Developers</b></a>
</p>

**OpenSarwa** lets you ask an AI agent about your Sarwa balances, holdings and recent transactions. You can also use it from a terminal or Node.js. It runs on your computer and connects to compatible agents through the Model Context Protocol (MCP).

**Real accounts support reads only.** Order execution works in a separate paper account with simulated money. OpenSarwa is an independent open-source project, unaffiliated with Sarwa.

> **You**  ·  Which of my demo accounts has the largest balance?
>
> **Agent**  ·  Invest has the most at **$520.31**, followed by Trade at **$127.50** and Save+ at **$0.00**. These are sample balances.

## Quick start

You can try the example above without signing in. You need a Mac or Linux computer and [Node.js](https://nodejs.org/en/download) **22.12 or newer**. If you're new to Node.js, choose the **LTS** installer. It includes npm, the tool used to install OpenSarwa.

**1. Open Terminal.** On a Mac, press **⌘ Space**, type **Terminal** and press Return. On Linux, open your terminal app.

**2. Copy the whole block below**, paste it into Terminal and press Return. This installs [the GitHub prerelease](https://github.com/CarlChaaya/opensarwa/releases/tag/v0.2.0) for your user account and displays three fictional accounts.

```sh
npm install --global --prefix "$HOME/.local" --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.2.0/opensarwa-0.2.0.tgz
export PATH="$HOME/.local/bin:$PATH"
opensarwa demo --format table
```

**3. Look for “Synthetic example.”** If you see Invest, Trade and Save+, the installation works. Choose what you want to do next.

| I want to… | Start here | Uses real data? |
| --- | --- | --- |
| Try an AI agent with sample accounts | [Connect your agent](#connect-your-agent) | No |
| See my actual balances or positions | [Sign in privately](#use-your-sarwa-account) | Yes, after approval |
| Practice buying and selling | [Paper trading](#paper-trading) | No |
| Build a script or integration | [Developer reference](#developer-reference) | You choose |

The `export` line works for the current Terminal window. If a new window says `command not found`, run it again or use `~/.local/bin/opensarwa` in place of `opensarwa`.

## Connect your agent

Start in **demo mode**. Your agent must support local MCP servers and run on the same computer. A browser-only chat cannot start this local process on its own.

**Step 1 · Generate settings.** Pick your app and run its command in Terminal. OpenSarwa prints a configuration using the exact paths on your computer. It never edits your other apps.

| App | Command | Where to put the result |
| --- | --- | --- |
| [Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) | `opensarwa config claude` | Settings → Developer → Edit Config |
| [Cursor](https://cursor.com/docs/context/mcp) | `opensarwa config cursor` | User MCP settings in `~/.cursor/mcp.json` |
| [VS Code with Copilot](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | `opensarwa config vscode` | Global Copilot settings in `~/.copilot/mcp-config.json` |
| [Codex](https://github.com/openai/codex/blob/main/codex-rs/cli/src/mcp_cmd.rs) | `opensarwa config codex` | Add the TOML block to `~/.codex/config.toml` |

**Step 2 · Save the settings.** In an empty configuration file, paste the whole result. If you already have other servers, add just the new entry under `mcpServers` or append the new Codex block. Keep your existing settings. The output contains local paths, so keep it private.

**Step 3 · Restart your app** and allow the local server if prompted. Try this question in a new conversation.

> Use OpenSarwa's demo accounts. Which account has the largest balance? Tell me whether the figures are real or simulated.

The demo exposes just `sarwa_demo_accounts`. No sign-in or browser is required. If you prefer, [test your actual account](#use-your-sarwa-account) before letting an agent see it.

### Choose what your agent can do

Add **one** flag to the configuration command. For example, `opensarwa config claude --balances` creates a server that can only list balances. To change access, **replace the old entry** and restart the client. Adding a second entry leaves the first one available.

| Flag | Access granted through this server |
| --- | --- |
| `--demo` (default) | Three fictional accounts |
| `--balances` | Approved account list, displayed balances and valuation dates |
| `--read` | Balances, account details, holdings and recent activity |
| `--paper` | Synthetic portfolio and simulated orders, separate from Sarwa |

> [!IMPORTANT]
> Your agent receives whatever its enabled tools return. Review the agent's data handling before giving it access to real balances. Never send a password, one-time code, cookie or browser profile to an agent. Keep sign-in in the Sarwa browser window.

## Use your Sarwa account

OpenSarwa reads the English web dashboard. Before connecting, verify you have permission for automated reads, stored browser sessions and use of the data by your chosen apps. You must be authorized to access every account displayed. If you are unsure, stay in demo mode. Read the [security guide](SECURITY.md) for the storage and access boundaries.

**1. Install the dedicated browser.** Run this once after installation and again after a browser dependency upgrade. The download can take a few minutes.

```sh
opensarwa browser install
opensarwa doctor
```

Look for `"chromium":"installed"`. A status of `disconnected` is normal before you sign in.

<details>
<summary><strong>Optional · Check compatibility once without saving a sign-in</strong></summary>

Use `opensarwa verify --confirm-permission` or, on a Mac with Swift command line tools, `opensarwa verify --guided`. Sign in privately and review the account list. OpenSarwa checks the balance, visible holdings and recent activity in a temporary browser. It closes the session and returns checks without printing account numbers, balances or transactions.

Look for `matched` or `matched_after_refresh`. If you see `mismatch`, `balance_changed` or `insufficient_evidence`, review the amounts independently. `checked` means the check ran. A one-time check leaves any existing approval unchanged. Continue below only if you want a reusable sign-in.

</details>

**2. Sign in privately.** Run the following command in Terminal. Only run it after reviewing the permissions above.

```sh
opensarwa login --confirm-permission
```

- In the new window, verify the address is [www.sarwa.co](https://www.sarwa.co/login). Enter your sign-in details and verification code **only in that window**.
- Wait until all your accounts are visible. Return to Terminal and press Return.
- Check the account count, products and ownership. Type `YES` only if the list matches and every account is authorized.

On a Mac with Swift command line tools, `opensarwa login --guided` offers the same review through dialogs.

**3. Check the result.** Compare the balances with your dashboard before relying on them. These commands print private information on your screen.

```sh
opensarwa accounts list --format table
opensarwa positions list --format table
opensarwa activities list --limit 5 --format table
```

Use `opensarwa review` for a private, interactive comparison. The browser has normal account rights. Close it when you finish. OpenSarwa does not refresh in the background.

**4. Ask your agent.** Once the figures look right, generate the configuration with `--balances` or `--read` and replace the demo entry. Try one of these questions.

> Show my visible balances by account and currency. Include the valuation dates and tell me which dates are missing.

> Which positions are visible in Trade? Does their value plus cash match the account balance?

> Show my five most recent visible transactions per account. Flag anything that might be incomplete or repeated.

**To stop access**, run `opensarwa disconnect`. This removes the local approval and the dedicated browser profiles. Remove the server entry from your agent as well. Provider-side sign-out and any data the agent retained are separate.

### What the results mean

| Term | Meaning |
| --- | --- |
| `partial` | A read succeeded. Only verified visible information is returned. |
| `unknown` or `null` | A field could not be established. Only a displayed zero means zero. |
| `blocked` | A check failed. No financial values are returned. |
| `retrieved_at` | When OpenSarwa performed the read. |
| `valuation_time` | When the provider valued the account, if displayed. [Invest and Save have their own update schedule](https://help.sarwa.co/hc/en-us/articles/23152718549789-How-often-does-my-Sarwa-Invest-and-Save-dashboard-update). |

The Home total is shown only when the visible balances reconcile. It can include joint accounts and different valuation times. Cash is already part of account value. Buying power, unsettled funds and [cash available to withdraw](https://help.sarwa.co/hc/en-us/articles/4410507848721-Why-is-my-Available-to-Withdraw-balance-less-than-my-cash-balance) have different meanings.

Invest and Trade have dedicated readers. Save variants and other products may expose only their overview or labeled fields. Recent activity can omit earlier pages or unsupported events. OpenSarwa cannot establish a complete ledger, live open orders or historical portfolio performance from those views.

## Paper trading

Practice without signing in. A new simulation starts with **$10,000 in fictional cash**. The two synthetic instruments are `TEST` and `FUND`. Only a market step can trigger fills.

```sh
opensarwa paper orders preview --account paper-usd --symbol TEST --side buy --qty 6.25 --type market
opensarwa paper orders submit --account paper-usd --symbol TEST --side buy --qty 6.25 --type market --client-order-id example-1
opensarwa paper market step
opensarwa paper orders get --account paper-usd --id example-1 --format table
```

In a fresh simulation, the first step fills five shares. Run `opensarwa paper market step` again to fill the remaining 1.25. Repeating the same submission with the same ID returns the existing order. You can also use `opensarwa config claude --paper` or the equivalent for your client.

<details>
<summary><strong>How prices, fees and order states work</strong></summary>

Paper orders support `buy` and `sell`, `market` and `limit`, and up to six decimal places in the quantity. Only limit orders take `--limit-price`. Day orders expire every fourth tick. Use `--time-in-force gtc` for orders that carry forward. Eligible orders share five shares of liquidity per instrument per tick, in submission order.

TEST cycles through $100, $100, $101, $99 and $98. FUND cycles through $50, $50.50, $48.50, $49.50 and $50. Fill values round to cents. Commission uses the greater of $1 and 0.25% of cumulative filled value per order, based on [Sarwa's published equity fees](https://help.sarwa.co/hc/en-us/articles/4410507627281-What-are-the-fees-for-Sarwa-Trade). Partial fills pay only the increase in commission. Synthetic fills cannot predict actual market execution.

The CLI and paper MCP server share a journal in `~/.opensarwa-paper`. Only use synthetic order IDs. Stop all paper clients and move this directory aside to start over. A book supports 2,000 state changes. The simulation has no connection to a trading provider.

</details>

## Troubleshooting

<details>
<summary><strong>Installation, login and missing data</strong></summary>

| Symptom | What to do |
| --- | --- |
| `npm: command not found` | Install Node.js LTS, then reopen Terminal. |
| `opensarwa: command not found` | Run `export PATH="$HOME/.local/bin:$PATH"` or use `~/.local/bin/opensarwa`. |
| The agent cannot find the tool | Regenerate its configuration, check the selected mode and restart the app. Node upgrades can change paths. |
| `permission_required` or `sign_in_required` | Sign in privately after checking permission. A configured profile alone cannot prove the session is valid. |
| `browser_unavailable` | Run `opensarwa browser install`, then `opensarwa doctor`. Linux may also require [Playwright system libraries](https://playwright.dev/docs/browsers#install-system-dependencies). |
| macOS displays “Keychain Not Found” | Choose **Cancel**. Do not reset your Keychain. Use `opensarwa verify --guided` for a temporary check. Persistent login requires a working OS credential store. |
| `busy` | Wait for the other operation to finish and close any review window. |
| `rate_limited` or `timeout` | Pause requests and check connectivity. Avoid automatic retries. |
| `inventory_changed` or `duplicate_account` | Check for renamed, added or indistinguishable accounts. Repeat approval only after verifying ownership. |
| `balance_mismatch`, `unverified_layout` or `unverified_address` | Stop and compare the intended English dashboard privately. Never share screenshots or credentials. |

To uninstall, disconnect first, remove agent settings, then run `npm uninstall --global --prefix "$HOME/.local" opensarwa`. The separate paper book can be archived independently.

</details>

## Developer reference

<details>
<summary><strong>Node.js library and API contracts</strong></summary>

Use the pinned release to install the library in your project.

```sh
npm install --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.2.0/opensarwa-0.2.0.tgz
```

```js
import { demo, listAccounts, listPositions, createPaperClient } from 'opensarwa';

const sample = await demo();
const paper = createPaperClient(); // Isolated in memory
const account = await paper.listAccounts();

// After interactive approval, request only the data you need.
const result = await listAccounts();
if (result.status === 'partial') {
  const trade = result.data.accounts.find(a => a.type === 'trade');
  if (trade) {
    const holdings = await listPositions({ account: trade.id });
    // Check status, coverage and positions_reconciled before consuming.
  }
}
```

| CLI | Library | MCP |
| --- | --- | --- |
| `accounts list` | `listAccounts()` | `sarwa_list_accounts` |
| `accounts get --account ID` | `getAccount({account})` | `sarwa_get_account` |
| `positions list` | `listPositions({account})` | `sarwa_list_positions` |
| `activities list` | `listActivities({account, from, to, limit})` | `sarwa_list_activities` |

Each operation uses versioned, validated JSON with `schema_version`, `status`, `data` and `error`. Use `--schema` for the complete input and output schema, and `--help` for usage. Money uses decimal strings and explicit currency. Account IDs persist within an approval and rotate on reauthorization. A targeted request still checks the approved inventory. The legacy `snapshot` command and `sarwa_snapshot` tool retain their earlier format.

The position reconciliation flag compares cash plus displayed holdings with the balance, allowing for displayed precision. On disagreement, the reader rechecks Home once. A remaining difference shows as `mismatch` or `balance_changed`. Do not total those holdings. Null indicates insufficient evidence. Check field coverage before using a value.

Activity dates are inclusive as displayed, with no assumed timezone. Use `--from YYYY-MM-DD`, `--to YYYY-MM-DD` and `--limit` from 1 to 100 per account (default 50). Coverage reports observed, accepted, ambiguous and unsupported rows before filtering. An empty array means no recognized rows matched the filter. Never automatically deduplicate identical trades.

Use `createPaperClient({persistent:true})` for the CLI's simulation. The client provides `listAccounts`, `getAccount`, `listPositions`, `listActivities`, `getPortfolioHistory`, `previewOrder`, `submitOrder`, `getOrder`, `listOrders`, `replaceOrder`, `cancelOrder` and `advanceMarket`. Use `client_order_id` for submissions and `id` for lookups. A replacement needs a new ID and the remaining quantity. Reusing an ID with different instructions produces `order_conflict`. Inspect the returned order status, including rejections.

</details>

<details>
<summary><strong>Run an MCP server directly or contribute</strong></summary>

```sh
opensarwa mcp --demo
opensarwa mcp --tools sarwa_list_accounts,sarwa_list_positions
opensarwa mcp --paper
```

Your client should start one of these as a child process over standard input and output. No server port is opened. Plain `opensarwa mcp` exposes all dashboard reads, including the broad legacy snapshot. No agent tool can log in, disconnect or navigate to an arbitrary page.

From a source checkout, install dependencies and Chromium once. The tests then run offline in disposable home directories with synthetic pages.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm test --offline
npm pack --dry-run --ignore-scripts --offline
```

Use `node src/cli.js` in place of `opensarwa` when working from source. Contribute synthetic regression tests only. Never include real account data, session material, browser logs or captures.

</details>

-----

[MIT license](LICENSE) · [Security and privacy](SECURITY.md) · [Releases](https://github.com/CarlChaaya/opensarwa/releases) · [Report a bug](https://github.com/CarlChaaya/opensarwa/issues)
