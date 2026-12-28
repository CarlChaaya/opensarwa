![OpenSarwa — Give your AI agent access to Sarwa.](assets/opensarwa.png)

<p align="center">
  <a href="#quick-start"><b>Install</b></a> ·
  <a href="#use-your-sarwa-account"><b>Sign in</b></a> ·
  <a href="#connect-your-agent"><b>Connect your agent</b></a> ·
  <a href="#troubleshooting"><b>Help</b></a> ·
  <a href="#developer-reference"><b>Developers</b></a>
</p>

**OpenSarwa** gives your agent access to balances, holdings and recent transactions across your Sarwa accounts. You can also use it from Terminal or a Node.js script.

> How much do I have across Trade, Invest and Save? Show each balance, its currency and the valuation date if available.

OpenSarwa runs on your computer and reads the English Sarwa dashboard. The published package can [prepare an order](#prepare-an-order) or [practice with simulated money](#paper-trading). The release candidate adds [a combined portfolio view](#see-your-portfolio) and [supervised trading](#supervised-trading). This project is independent of Sarwa.

## Quick start

**Already have the 0.4.0-rc.4 bundle?** Unzip it, open Terminal in that folder and follow [the candidate setup](#install-the-release-candidate). Already connected? Run `opensarwa --version` and skip sign-in. For the public version, start below.

**1. Install OpenSarwa.** On a Mac or Linux computer, install [Node.js LTS](https://nodejs.org/en/download) (22.12 or newer). The command below installs [0.3.0-rc.4](https://github.com/CarlChaaya/opensarwa/releases/tag/v0.3.0-rc.4) directly from GitHub.

Open Terminal (on a Mac, press **⌘ Space** and type **Terminal**). Paste the following line and press Return.

```sh
npm install --global --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.3.0-rc.4/opensarwa-0.3.0-rc.4.tgz
```

<details>
<summary>Already downloaded the file?</summary>

If you saved the compressed package in Downloads, use this command instead. The [release page](https://github.com/CarlChaaya/opensarwa/releases/tag/v0.3.0-rc.4) includes checksums and build verification instructions.

```sh
npm install --global --ignore-scripts ~/Downloads/opensarwa-0.3.0-rc.4.tgz
```

</details>

## Use your Sarwa account

**2. Sign in once.** Check that your agreements allow automated reads, local sign-in storage and access by your chosen apps. If you're unsure, [try sample accounts](#try-sample-accounts) instead.

```sh
opensarwa login
```

- The first run downloads Chromium if needed. It leaves your default browser and existing logins alone.
- In the new window, check the address is [www.sarwa.co](https://www.sarwa.co/login). Enter your password and verification code **only there**.
- When all accounts appear, return to Terminal and press Return. Review the list and type `YES` only if you're authorized for every account.

**3. Check your balances.** Run this privately and compare the table with Sarwa.

```sh
opensarwa accounts list
```

You're ready. Future reads use your saved sign-in and run only when requested. If you run `opensarwa login` again, it checks your existing session first. You only need the browser for sign-in, renewal or manual review.

<details>
<summary>What does “ownership unverified” mean?</summary>

OpenSarwa recognized the product but couldn't confirm whether it is an individual, joint or corporate account. Check the account in Sarwa before approving access. If you're unsure, close the window.

</details>

### See your portfolio

**Requires the [release candidate](#install-the-release-candidate).** Start with one command to see balances, buying power, cash and holdings across your accounts.

```sh
opensarwa portfolio
```

The default skips transactions. Add `--activity-limit 5` for the five most recent visible events per account. To focus on one account, copy its ID from `opensarwa accounts list` and add `--account ACCOUNT_ID`. For cash alone, run `opensarwa cash`.

Home and Trade can update at different times. Check each account’s reconciliation result before adding up holdings. If the numbers disagree, use the balance Sarwa displays and check the detailed view. An unavailable value is never treated as zero.

## Connect your agent

**Choose your app.** It must support local tools through the Model Context Protocol (MCP) on this computer. Start with balances. Your agent and its provider may receive financial data. Check their privacy settings before connecting.

Run **one** command below. It prints the settings to copy into your app. OpenSarwa never edits the app for you.

<details>
<summary><b>Claude Desktop</b></summary>

```sh
opensarwa config claude --balances
```

Open [Settings → Developer → Edit Config](https://modelcontextprotocol.io/docs/develop/connect-local-servers). Paste the output into an empty file. Already have tools? Add just the `opensarwa-balances` entry inside `mcpServers`.

</details>

<details>
<summary><b>Codex</b></summary>

```sh
opensarwa config codex --balances
```

Append the printed block to `~/.codex/config.toml`. If you already have an `[mcp_servers.opensarwa-balances]` section, replace that section.

</details>

<details>
<summary><b>Cursor</b></summary>

```sh
opensarwa config cursor --balances
```

Open [user MCP settings](https://cursor.com/docs/context/mcp) in `~/.cursor/mcp.json`. Paste the output into an empty file or add the `opensarwa-balances` entry inside your existing `mcpServers`.

</details>

<details>
<summary><b>VS Code with Copilot</b></summary>

```sh
opensarwa config vscode --balances
```

Use the [global Copilot configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) at `~/.copilot/mcp-config.json`. Paste the output into an empty file or add the `opensarwa-balances` entry inside your existing `mcpServers`.

</details>

**Save, restart your app** and approve the tool if prompted. In a new chat, ask the question at the top of this page. Compare the answer with the table from step 3.

**Want holdings and transactions too?** Replace `--balances` with `--read` in your app's command, replace the previous settings and restart the app. This mode also lets your agent prepare unsent drafts. Try asking *“Which holdings are visible in Trade? Does their value plus cash match the account balance?”*

**Using the candidate with an agent?** Choose `--read` and try *“Use the portfolio tool once. Show each account, the cash I can trade with and any holdings that don’t reconcile.”* This reads related information together. Existing clients with a generated tool list need the new configuration to see the portfolio tool. Your saved login still works.

**Need the latest figure?** Ask your agent to refresh. It can reuse the last identical result for up to 10 seconds. A refresh makes a new dashboard request. Sarwa's own valuation date may be earlier.

**To disconnect**, run the command below and remove the OpenSarwa entry from your app. This deletes OpenSarwa's saved sign-in and approval on this computer. Sarwa sessions elsewhere and data already shared with an agent are separate. See [Security and privacy](SECURITY.md).

```sh
opensarwa disconnect
```

## More ways to use OpenSarwa

<details>
<summary><strong>Check holdings and recent activity in Terminal</strong></summary>

```sh
opensarwa positions list
opensarwa activities list --limit 5
```

These commands display private information. Use `opensarwa review` to compare it with the site. The review window has normal account rights. Close it when you finish. Reads run on request.

**How to check the numbers.** The Home check compares the sum of the account balances with the dashboard total. The holdings check compares cash plus visible investments with the balance of each account separately. If the second check fails, use the verified dashboard balance and avoid summing holdings. Missing rows or amounts are unknown.

| Term | Meaning |
| --- | --- |
| `partial` | A read succeeded. Only verified visible information is returned. |
| `unknown` or `null` | A field could not be established. Only a displayed zero means zero. |
| `blocked` | A check failed. No financial values are returned. |
| `retrieved_at` | When OpenSarwa performed the read. |
| `valuation_time` | When the provider valued the account, if displayed. [Invest and Save have their own update schedule](https://help.sarwa.co/hc/en-us/articles/23152718549789-How-often-does-my-Sarwa-Invest-and-Save-dashboard-update). |

The Home total is shown only when the visible balances reconcile. It can include joint accounts and different valuation times. Cash is already part of account value. Buying power, unsettled funds and [cash available to withdraw](https://help.sarwa.co/hc/en-us/articles/4410507848721-Why-is-my-Available-to-Withdraw-balance-less-than-my-cash-balance) have different meanings.

Invest and Trade have dedicated readers. Save variants and other products may expose only their overview or labeled fields. Recent activity can omit earlier pages or unsupported events. OpenSarwa cannot establish a complete ledger, live open orders or historical portfolio performance from those views.

</details>

<details>
<summary><strong>Check the connection without displaying amounts</strong></summary>

After `opensarwa login`, use this to check your saved session. It never opens a sign-in window.

```sh
opensarwa verify --saved
```

For a **one-time check** without saving a sign-in, use `opensarwa verify` instead. It asks for a new sign-in each time and leaves existing approval alone. On a Mac with Swift command line tools, `opensarwa verify --guided` displays prompts. **Check once** is the last click.

The check reads holdings and recent activity together. It has a 90-second time limit after approval and prints no account numbers, balances or transactions. A temporary session closes automatically.

In JSON output, `checked` means the check ran. Look for `matched` or `matched_after_refresh` for holdings. Review `mismatch`, `balance_changed` and `insufficient_evidence` privately before relying on a breakdown. A late timeout can return `incomplete` with the last completed checks and a nonzero exit code. Treat the breakdown as unverified.

</details>

### Try sample accounts

<details>
<summary><strong>Use fictional balances without signing in</strong></summary>

After installing the package, try this without signing in. Sample accounts and paper trading work without Chromium.

```sh
opensarwa demo
```

For an agent, use `--demo` in place of `--balances` in the app instructions above. A configuration command without a mode also defaults to demo.

> **You** · Which of my sample accounts has the largest balance?
>
> **Agent** · Invest has the most at **$520.31**, followed by Trade at **$127.50** and Save+ at **$0.00**. These are fictional balances.

</details>

## Prepare an order

Your agent can draft a stock or ETF order. **Drafts never send an order.** This is the only real-account order feature in the published 0.3.0-rc.4 package.

<details>
<summary><strong>Prepare an unsent order and review it in Sarwa Trade</strong></summary>

This example uses a sample symbol and contacts no broker.

```sh
opensarwa orders prepare --symbol XYZ --side buy --type limit --qty 2 --limit-price 10.25
```

The result says **Not submitted**. At that limit, two shares would cost $20.50 before fees. For a market draft, specify shares with `--qty` or a USD amount with `--notional`. The draft checks the fields and arithmetic only. It cannot verify availability, funds, prices or fees.

If you want to proceed, open the dashboard from a private terminal. This requires a saved sign-in and one verified Trade account.

```sh
opensarwa review --trade
```

Nothing is prefilled. Check the account, symbol, side, size, price and fees in Sarwa. You [enter and confirm the order in Sarwa Trade](https://help.sarwa.co/hc/en-us/articles/4706615831325-How-do-I-place-an-order). Check order status there before considering another submission. Close the window when finished.

</details>

## Supervised trading

> **Release candidate only · Real money.** Version 0.4.0-rc.4 uses the English Sarwa Trade website. Real order submission and cancellation have not been verified with the broker. Use these commands only for an intended trade and only where your agreement permits automated order entry. For testing, use [paper trading](#paper-trading).

### Install the release candidate

**Already installed?** Run `opensarwa --version`. If you received the candidate archive, open Terminal in its folder, verify the checksum and install it locally. The public quick start installs the earlier version.

```sh
shasum -a 256 -c SHA256SUMS
npm install --global --ignore-scripts ./opensarwa-0.4.0-rc.4.tgz
```

If you are already connected, keep your saved login. Otherwise run `opensarwa login` once. On a Mac you can use `opensarwa login --guided` for local prompts. Use your regular operating system account and leave the browser's credential protection enabled. Later commands reuse the saved session. The optional one-time `verify` check does not save a login.

```sh
opensarwa cash
opensarwa trade preview SYMBOL --side buy --notional 20
```

Replace `SYMBOL` with a ticker. Preview selects the only verified Trade account and defaults to a market order. It checks the quote, fee and available funds or shares without submitting. The `checks` field reports the result. The `estimated_total` includes the fee for a buy or deducts it for a sale. A passed check is an estimate and gives no approval to trade. The price and share estimate may change before a fill.

| What you want | What to expect |
| --- | --- |
| Buy an amount in USD | Use `--side buy --notional 20`. Check the fee and total cost. |
| Buy or sell by share count | Use `--side buy --qty 2` or `--side sell --qty 2`. A sell requires a verified available share count. |
| Limit the price | A separate review screen must show the symbol, side, shares and limit. OpenSarwa stops if the website lacks this flow. |
| Check status | Use the order ID from Sarwa. An accepted or pending order may still change. |

OpenSarwa supports the on-page dollar ticket. Other share units require a matching ticket or clearly identified tabs and menus. A missing control or an unsupported layout stops the command.

**How much can I use for stocks or ETFs?** Look for **Equity buying power** under Trade. Buying power, held funds and withdrawable cash overlap with your cash balance. Managed Invest cash stays within that portfolio.

**How much cash do I have in total?** `opensarwa cash` adds the cash shown in the returned accounts once each. It omits the total if a figure is missing or currencies differ. Use `opensarwa cash --account ACCOUNT_ID` for one account. The Node.js method is `getCash()` and the MCP tool is `sarwa_get_cash` in read and trade modes. Both return `visible_cash_total`, which is `null` when a combined figure is unavailable.

<details>
<summary><strong>Preview, submit and check an order</strong></summary>

Use `opensarwa accounts list` to find the Trade account ID. Your saved login works here too. OpenSarwa checks that you have exactly one Trade account and that your account balances match the total on Home.

Start with a **preview**. Replace the placeholders with your own values. A background browser opens the ticket. Preview stops before submission. If OpenSarwa cannot verify the ticket, it reports which check failed.

```sh
opensarwa trade preview --account ACCOUNT_ID --symbol SYMBOL --side buy --type limit --qty SHARES --limit-price PRICE
```

**Only when you intend to trade**, supply your account ID and a unique reference for this one order. Replace all placeholders. This example requests a real USD market buy.

```sh
opensarwa trade submit SYMBOL --side buy --notional 20 --account ACCOUNT_ID --client-order-id UNIQUE_ID
```

Check every value in your private terminal. Press Return to stop. Entering the displayed phrase authorizes an immediate order. Approval expires after 60 seconds. If Sarwa displays another review page, OpenSarwa compares the terms and fee and requires a **second confirmation**. If the first action might already have sent an order, check Orders in Sarwa before doing anything else.

Keep the same client order ID for the same instruction. The duplicate check applies on this computer only. Reusing the ID with different terms is blocked.

**Recover an order after an interruption.** Run the first command to look up a recorded submission using your own reference. It checks the current status on Sarwa without placing another order. The second command lists recognizable order IDs visible in Sarwa.

```sh
opensarwa trade get --account ACCOUNT_ID --client-order-id UNIQUE_ID
opensarwa trade list --account ACCOUNT_ID
```

This lookup requires a matching local receipt created by version 0.4.0-rc.2 or later. A list of visible orders can be incomplete. If a receipt is missing, the status is uncertain or details conflict, check the Orders screen in Sarwa and look up the exact broker ID. Never infer that a missing order failed or match it by a similar quantity or timestamp.

- Buy or sell a stock or ETF by share quantity. For a market order, use `--type market` and omit the limit price. Market buys also accept `--notional` in USD instead of `--qty`. Market prices can change.
- A receipt reports the observed order status. A pending order can still fill. A replay returns the original receipt. Check the current status using Sarwa’s order ID, which differs from the local client order ID.
- If you see `order_uncertain`, **stop and check Orders in Sarwa**. An order or cancellation may already have gone through. Never repeat it under a different ID or from a different machine.

```sh
opensarwa trade get --account ACCOUNT_ID --id SARWA_ORDER_ID
opensarwa trade cancel --account ACCOUNT_ID --id SARWA_ORDER_ID
```

Cancellation requires its own confirmation. A pending cancellation can still fill. Verify the final status in [Sarwa Orders](https://help.sarwa.co/hc/en-us/articles/4410508346385-How-do-I-cancel-a-pending-order). Unknown views or missing fields stop the operation. OpenSarwa never falls back to a market order or automatically cancels and replaces an order.

**Agents on macOS** can use `opensarwa config codex --trade` or the equivalent for Claude, Cursor or VS Code. This creates settings for the separate `mcp --trade` server. It requests local approval in a Mac dialog for every submission and cancellation. Swift command line tools are required. The default, balances, read and paper servers have no real order submission tools.

The trading server and SDK also support fresh account, cash, holdings and activity reads. They skip the answer cache.

**Node.js** callers can use `createTradingClient()` with `previewOrder`, `submitOrder`, `listOrders`, `getOrder` and `cancelOrder`. Writes require a private interactive terminal. Inspect arguments with `opensarwa trade submit --schema`. The browser uses ordinary dashboard controls and has no broker API credentials. See [security and storage](SECURITY.md).

</details>

## Paper trading

Practice buying and selling in a separate simulated account.

<details>
<summary><strong>Place a simulated order</strong></summary>

Practice without signing in. A new simulation starts with **$10,000 in fictional cash**. The two synthetic instruments are `TEST` and `FUND`. Only a market step can trigger fills.

```sh
opensarwa paper orders preview --account paper-usd --symbol TEST --side buy --qty 6.25 --type market
opensarwa paper orders submit --account paper-usd --symbol TEST --side buy --qty 6.25 --type market --client-order-id example-1
opensarwa paper market step
opensarwa paper orders get --account paper-usd --id example-1
```

In a fresh simulation, the first step fills five shares. Run `opensarwa paper market step` again to fill the remaining 1.25. Repeating the same submission with the same ID returns the existing order. You can also use `opensarwa config claude --paper` or the equivalent for your client.

**How prices, fees and order states work**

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
| `opensarwa: command not found` | Reopen Terminal or run `export PATH="$(npm prefix -g)/bin:$PATH"`. |
| Installation says `EACCES` | Add `--prefix "$HOME/.local"` after `--global` in the install command. Then run `export PATH="$HOME/.local/bin:$PATH"`. |
| The agent cannot find the tool | Regenerate its configuration, check the selected mode and restart the app. Node upgrades can change paths. |
| `permission_required` or `sign_in_required` | Sign in privately after checking permission. A configured profile alone cannot prove the session is valid. |
| `browser_unavailable` | Run `opensarwa browser install`, then `opensarwa doctor`. Linux may also require [Playwright system libraries](https://playwright.dev/docs/browsers#install-system-dependencies). |
| macOS displays “Keychain Not Found” | Choose **Cancel**. Do not reset your Keychain. A saved sign-in needs a working macOS credential store. For a check that skips saved credentials, use `opensarwa verify`. |
| `busy` | Wait for the other operation to finish and close any review window. |
| `login_timeout` | Check whether the Sarwa sign-in page opened. If Chromium is waiting for a system prompt, follow the Keychain guidance above. |
| `rate_limited` or `timeout` | Pause requests and check connectivity. Avoid automatic retries. |
| `inventory_changed` or `duplicate_account` | Check for renamed, added or indistinguishable accounts. Use `opensarwa login --renew` only after verifying the list and ownership. |
| `balance_mismatch`, `unverified_layout` or `unverified_address` | Stop and compare the intended English dashboard privately. Never share screenshots or credentials. |

To uninstall, disconnect first, remove agent settings, then run `npm uninstall --global opensarwa` (include `--prefix "$HOME/.local"` if you used it at install time). The separate paper book can be archived independently.

</details>

## Developer reference

<details>
<summary><strong>Node.js library and API contracts</strong></summary>

Install the same package locally in your project.

```sh
npm install --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.3.0-rc.4/opensarwa-0.3.0-rc.4.tgz
```

After interactive login, use `listAccounts()` for a single call. For a series of requests, use `createClient()` and close it when finished.

```js
import { createClient } from 'opensarwa';

const client = createClient();
try {
  const result = await client.listAccounts();
  if (result.status === 'blocked') throw new Error(result.error.message);

  const trade = result.data.accounts.find(a => a.type === 'trade');
  if (trade) {
    const holdings = await client.listPositions({ account: trade.id, refresh: true });
    if (holdings.status === 'blocked') throw new Error(holdings.error.message);
    const account = holdings.data.accounts[0];
    if (!account.positions_reconciled) {
      console.warn('Check holdings and cash in Sarwa before adding them.');
    }
  }
} finally {
  await client.close();
}
```

| CLI | Library | MCP |
| --- | --- | --- |
| `accounts list` | `listAccounts()` | `sarwa_list_accounts` |
| `accounts get --account ID` | `getAccount({account})` | `sarwa_get_account` |
| `positions list` | `listPositions({account})` | `sarwa_list_positions` |
| `activities list` | `listActivities({account, from, to, limit})` | `sarwa_list_activities` |
| `orders prepare` | `prepareOrder({symbol, side, type, qty, limit_price})` | `sarwa_prepare_order` |

The candidate also supports the following operations. The last five require the dedicated trading client or server.

| CLI | Node.js | MCP |
| --- | --- | --- |
| `portfolio` | `getPortfolio({account, activity_limit})` | `sarwa_get_portfolio` |
| `cash` | `getCash({account})` | `sarwa_get_cash` |
| `trade preview` | `previewOrder(order)` | `sarwa_preview_order` |
| `trade submit` | `submitOrder(order)` | `sarwa_submit_order` |
| `trade list` | `listOrders({account})` | `sarwa_list_orders` |
| `trade get` | `getOrder({account, client_order_id})` or `getOrder({account, id})` | `sarwa_get_order` |
| `trade cancel` | `cancelOrder({account, id})` | `sarwa_cancel_order` |

A true `capabilities.trading` on a trading client means that the verified account is eligible for a supervised request. It does not establish permission, tradability or broker acceptance. Default read clients cannot submit orders.

**Freshness and scope.** The CLI prints tables in Terminal and JSON when piped. Append `--format json` for explicit JSON. Standalone CLI commands and top-level Node.js functions make fresh reads. The candidate’s read MCP server and `createClient()` keep up to eight validated answers per client in memory for up to 10 seconds after retrieval. Exact repeat questions reuse a result. The portfolio result can also answer narrower cash and positions requests for the same or a selected account without exposing unrelated fields. The trading client always makes fresh requests. The browser closes after 10 seconds of inactivity. No scheduled polling or hosted service is involved.

- `data.freshness.cached` indicates reuse. `age_ms` is the age of a reused result, zero on a new read. `retrieved_at` stays unchanged on a cache hit. `valuation_time` is the provider's timestamp when shown.
- Use `refresh: true` in Node.js or MCP, or `--refresh` in the CLI, for a new read. A refresh clears all cached answers for the client. Failed refreshes never fall back to a previous result. Unreconciled holdings always trigger another read.
- During a burst, one browser handles requests in order. Disconnect or a new login can reclaim an idle session. An active operation may return `busy` to a second process.

Each operation uses versioned, validated JSON with `schema_version`, `status`, `data` and `error`. Use `--schema` for the complete input and output schema, and `--help` for usage. Money uses decimal strings and explicit currency. Account IDs persist within an approval and rotate on reauthorization. A targeted request still checks the approved inventory. The legacy `snapshot` command and `sarwa_snapshot` tool retain their earlier format.

The position reconciliation flag compares cash plus displayed holdings with the balance, allowing for displayed precision. For candidate builds, `balance_source` identifies where the balance came from. A unique Trade total shown with the holdings takes precedence for that comparison. The earlier Home figure remains in `home_balance`. If no such Trade total is available and the figures differ, the reader rechecks Home once. If the balance moved, it can refresh the whole Trade panel once while time remains. A remaining difference shows as `mismatch` or `balance_changed`. The positions result includes `balance_difference`, the displayed balance minus cash and visible holdings. A positive difference means those components fall short. A negative one means they exceed the balance. Never add the difference to cash or infer missing assets. Null indicates insufficient evidence. Check field coverage before using a value.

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
npm run benchmark --offline
npm pack --ignore-scripts --offline
```

The benchmark measures the CLI, fresh MCP portfolio reads and cached answers on synthetic pages. It checks the number of Home visits. Actual website response times depend on Sarwa and the connection.

The last command creates `opensarwa-0.4.0-rc.4.tgz` locally. The quick start above installs the published version. Use `node src/cli.js` in place of `opensarwa` when working from source. Contribute synthetic regression tests only. Never include real account data, session material, browser logs or captures.

</details>

-----

[MIT license](LICENSE) · [Security and privacy](SECURITY.md) · [Releases](https://github.com/CarlChaaya/opensarwa/releases) · [Report a bug](https://github.com/CarlChaaya/opensarwa/issues)
