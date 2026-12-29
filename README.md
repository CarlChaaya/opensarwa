![OpenSarwa — Give your AI agent access to Sarwa.](assets/opensarwa.png)

<p align="center">
  <a href="#quick-start"><b>Install</b></a> ·
  <a href="#use-your-sarwa-account"><b>Sign in</b></a> ·
  <a href="#connect-your-agent"><b>Connect your agent</b></a> ·
  <a href="#troubleshooting"><b>Help</b></a> ·
  <a href="#developer-reference"><b>Developers</b></a>
</p>

**OpenSarwa** connects your Sarwa accounts to your AI agent, Terminal or Node.js app. Check balances, holdings and recent activity in a single request.

> How much do I have across Trade, Invest and Save? Show the balance and currency for each account.

[See your portfolio](#see-your-portfolio) · [Try sample accounts](#try-sample-accounts) · [Practice trading](#paper-trading)

OpenSarwa is independent of Sarwa. It runs on your computer and uses the English Sarwa website. **The default agent tools cannot place orders.** Both real-money modes are experimental. [Supervised trading](#supervised-trading) prompts for each order or cancellation. [Direct live trading](#direct-live-trading) lets trusted software act without further prompts after you enable it for a login.

## Quick start

**1. Install OpenSarwa.** On macOS or Linux, install [Node.js LTS](https://nodejs.org/en/download) version 22.12 or newer. Open Terminal. On a Mac, press **⌘ Space** and type **Terminal**.

Paste this command and press Return to install [OpenSarwa 0.4.0-rc.18](https://github.com/CarlChaaya/opensarwa/releases/tag/v0.4.0-rc.18) from GitHub.

```sh
npm install --global --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.4.0-rc.18/opensarwa-0.4.0-rc.18.tgz
```

Run `opensarwa demo` to try fictional accounts without signing in. If you’re upgrading, check `opensarwa --version` and skip to [step 3](#check-balances) while your saved login is valid.

<details>
<summary>Already downloaded the file?</summary>

If you saved the compressed package in Downloads, use this command. The [release page](https://github.com/CarlChaaya/opensarwa/releases/tag/v0.4.0-rc.18) includes checksums and build verification instructions.

```sh
npm install --global --ignore-scripts ~/Downloads/opensarwa-0.4.0-rc.18.tgz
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

<a id="check-balances"></a>

**3. Check your balances.** Run this privately and compare the table with Sarwa.

```sh
opensarwa accounts list
```

You’re connected. Later commands use a background browser with your saved sign-in. You can close Terminal. If you run `opensarwa login` again, it checks the existing session first.

<details>
<summary>What does “ownership unverified” mean?</summary>

OpenSarwa recognized the product but couldn't confirm whether it is an individual, joint or corporate account. Check the account in Sarwa before approving access. If you're unsure, close the window.

</details>

### See your portfolio

Use one command for balances, cash, buying power and holdings. It skips transactions by default.

```sh
opensarwa portfolio
```

| If you want… | Run |
| --- | --- |
| Cash and spending limits | `opensarwa cash` |
| The portfolio plus up to five recent events per account | `opensarwa portfolio --activity-limit 5` |
| A single account | `opensarwa portfolio --account ACCOUNT_ID` |
| A fresh dashboard read | `opensarwa portfolio --refresh` |

Replace `ACCOUNT_ID` with an ID from `opensarwa accounts list`. Cash and activity cover visible data only. A missing amount is unknown. Only an explicit zero means zero.

**How much can I trade with?** Look for **Equity buying power** under Trade. Buying power and withdrawable cash overlap with cash. Managed Invest cash stays in Invest. OpenSarwa adds cash once per returned account and omits the combined figure when amounts are missing or currencies differ.

**Do the holdings add up?** Home and Trade can update at different times. If a breakdown fails to reconcile, use the balance shown by Sarwa and check the individual holdings there before adding anything. [Learn how the checks work](#more-ways-to-use-opensarwa).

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
<summary><b>Claude Code</b></summary>

This command adds the server directly.

```sh
claude mcp add --scope user opensarwa-balances -- opensarwa mcp --tools sarwa_list_accounts
```

For holdings, cash and activity too, use `claude mcp add --scope user opensarwa-read -- opensarwa mcp` instead.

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

**Want holdings and recent activity too?** Generate a new configuration using `--read` in place of `--balances`. For example, run this for Codex.

```sh
opensarwa config codex --read
```

Remove the previous OpenSarwa entry, paste the new one and restart your app. If you upgraded, regenerate the settings to expose the new tools. You can keep your saved login. Read mode also supports [unsent order drafts](#prepare-an-order).

> Use the portfolio tool once. Show the cash available for stocks separately from managed cash. Flag any holdings that don’t match the account balance.

**Need the latest figure?** Ask your agent to refresh. It can reuse verified results for up to 10 seconds. A refresh makes a new dashboard request. Sarwa's own valuation date may be earlier.

**To disconnect**, run the command below and remove the OpenSarwa entry from your app. This deletes OpenSarwa's saved sign-in and approval on this computer. It leaves existing broker orders, Sarwa sessions elsewhere and data already shared with an agent unchanged. See [Security and privacy](SECURITY.md).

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

For a Trade check, run `opensarwa doctor --trade`. It uses your saved session to check Trade holdings and the Orders screen. It reports compatibility and timing without displaying financial amounts or order IDs. It cannot establish whether a real order will succeed.

To check a stock or ETF ticket, use `opensarwa doctor --trade SYMBOL` with its ticker. OpenSarwa checks the empty form and can open the order type menu. It leaves the side and size untouched.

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

Your agent can draft a stock or ETF order. **Drafts never send an order.**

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

> **Experimental · Real money.** Real order submission and cancellation have not been verified with the broker. These commands can move real money. Only use them for an intended transaction where your agreement permits automated order entry. For tests, use [paper trading](#paper-trading).

Use `trade` to review each submission and cancellation yourself. Enabling direct live trading separately never removes these prompts from `trade` commands.

### Get a price

```sh
opensarwa trade quote SYMBOL
```

This reads the USD price on the Sarwa ticket and whether the market is open, when shown. It enters no order. The price may be delayed and is not a guaranteed fill price.

### Preview an order

Use your saved login and one approved USD Trade account. A preview checks the ticket without submitting an order.

```sh
opensarwa trade preview SYMBOL --side buy --notional 20
```

Replace `SYMBOL` with a ticker. Preview selects the only verified Trade account and defaults to a market order. The `checks` field reports the ticket checks. The `estimated_total` includes the fee for a buy or deducts it for a sale. Prices and share estimates can change before a fill.

When the ticket shows market hours, `market_status` is `open` or `closed`. An absent field means the status is unknown. A market order placed after close may [queue for the next market open](https://help.sarwa.co/hc/en-us/articles/4706615831325-How-do-I-place-an-order).

| What you want | What to expect |
| --- | --- |
| Buy an amount in USD | Use `--side buy --notional 20`. Check the fee and total cost. |
| Buy or sell by share count | Use `--qty` with the number of shares you intend to trade. Sales require a share quantity. |
| Limit the price | Use `--type limit --qty SHARES --limit-price PRICE`. A separate review screen must show the symbol, side, shares and limit. OpenSarwa stops if the website lacks this flow. |
| Check status | Use the order ID from Sarwa. An accepted or pending order may still change. |

**Preview a sale by shares.** Replace `SYMBOL` with the ticker of a holding and choose your own quantity. This example previews half a share and sends no order.

```sh
opensarwa trade preview SYMBOL --side sell --qty 0.5
```

- **Position and availability.** `position_qty` is the holding shown under **Positions**. It does not establish how many shares are reserved or available to sell. `available_shares` appears only when Sarwa explicitly shows a tradable quantity. Check availability in Sarwa before selling.
- **Choosing Sell.** On supported tickets, OpenSarwa can use a paired Buy/Sell switch while the size is zero and a separate `Buy SYMBOL` action is disabled. If the switch is missing or inactive, you may see `trade_sell_unavailable`. Sell may stay inactive without a holding.
- **Unrecognized controls.** `trade_side_unverified` means OpenSarwa could not safely distinguish the selector from an order action. It stops before pressing the ambiguous control. A successful buy preview cannot establish that a sale will work.

Supervised share quantities support up to nine decimal places when the website preserves them exactly. A verified broker receipt can include `filled_qty` and `average_fill_price` when Sarwa displays them. The quantity of a completed purchase can differ from the preview. Never use an estimate, an account balance change or a pre-existing holding to size a follow-up sale. Check the final order status and exact fill in Sarwa.

### Check pending orders

Use the Trade ID from `opensarwa accounts list`.

```sh
opensarwa trade list --account ACCOUNT_ID
```

**No pending orders** describes the visible pending tab only. This view excludes recurring orders and history. An empty list cannot tell you whether an earlier order was filled, rejected or cancelled. Check the specific order in Sarwa before acting on it.

<details>
<summary><strong>Preview, submit and check an order</strong></summary>

Use `opensarwa accounts list` to find the Trade account ID. Your saved login works here too. OpenSarwa checks that you have exactly one Trade account and that your account balances match the total on Home.

Start with a **preview**. Replace the placeholders with your own values. This example checks a $20 market buy before fees. A background browser opens the ticket. Preview stops before submission. If OpenSarwa cannot verify the ticket, it reports which check failed.

```sh
opensarwa trade preview SYMBOL --side buy --notional 20 --account ACCOUNT_ID
```

**Only when you intend to trade**, supply your account ID and a unique reference for this one order. Replace all placeholders. This example requests a real USD market buy.

```sh
opensarwa trade submit SYMBOL --side buy --notional 20 --account ACCOUNT_ID --client-order-id UNIQUE_ID
```

Check every value in your private terminal. Press Return to stop. Entering the displayed phrase authorizes an immediate order. Approval expires after 60 seconds. If Sarwa displays another review page, OpenSarwa compares the terms and fee and requires a **second confirmation**. If the first action might already have sent an order, check Orders in Sarwa before doing anything else.

Keep the same client order ID for the same instruction. The duplicate check applies on this computer only. Reusing the ID with different terms is blocked.

**Recover an order after an interruption.** If you see `order_uncertain`, **stop and check Orders in Sarwa**. The submission or cancellation may have gone through. Never retry under a different reference or from another machine.

Look up your local reference if OpenSarwa saved a confirmed receipt on this computer. The command uses that receipt to check the exact order in Sarwa.

```sh
opensarwa trade get --account ACCOUNT_ID --client-order-id UNIQUE_ID
```

A replay returns the original receipt. For the current status, use the lookup above or the exact broker ID shown in Sarwa. A receipt alone cannot confirm a fill. If details conflict or no receipt is available, check Sarwa directly. Never identify an order by matching a similar time or quantity.

```sh
opensarwa trade get --account ACCOUNT_ID --id SARWA_ORDER_ID
```

**Cancel only an order you intend to cancel.** Verify the broker ID and remaining quantity first.

```sh
opensarwa trade cancel --account ACCOUNT_ID --id SARWA_ORDER_ID
```

If OpenSarwa saved a confirmed receipt for the order, you can use `--client-order-id UNIQUE_ID` in place of `--id`. It cancels only if the order in Sarwa still matches the recorded terms.

Cancellation requires its own confirmation. A pending cancellation can still fill. Verify the final status in [Sarwa Orders](https://help.sarwa.co/hc/en-us/articles/4410508346385-How-do-I-cancel-a-pending-order). Unknown views or missing fields stop the operation. OpenSarwa never falls back to a market order or automatically cancels and replaces an order.

**Agents on macOS** can use `opensarwa config codex --trade` or the equivalent for Claude, Cursor or VS Code. This creates settings for the separate `mcp --trade` server. It requests local approval in a Mac dialog for every submission and cancellation. Swift command line tools are required. The default, balances, read and paper servers have no real order submission tools.

The trading server and SDK also support fresh account, cash, holdings and activity reads. They skip the answer cache.

**Node.js** callers can use `createTradingClient()` with `previewOrder`, `submitOrder`, `listOrders`, `getOrder` and `cancelOrder`. Writes require a private interactive terminal. Inspect arguments with `opensarwa trade submit --schema`. The browser uses ordinary dashboard controls and has no broker API credentials. See [security and storage](SECURITY.md).

</details>

## Direct live trading

> **Experimental · Real money without per-order confirmation.** Once enabled, a script or agent with live access can submit or cancel real orders immediately. Matching second-step reviews can proceed automatically. Broker receipts remain unverified. Only enable this if your agreement permits automated trading and you trust software running under your OS account. For practice, use [paper trading](#paper-trading).

**Enable once per login.** In a private interactive terminal, run `opensarwa login --live`. It reuses a valid saved login when possible. Check the account and type `LIVE` only if you want to authorize direct orders for the single approved USD Trade account. Run `opensarwa status --format json` and look for `"live":true`. This reports local authorization. Sarwa can still require a new sign-in.

**Turn direct orders off** with `opensarwa live disable`. You keep account reads and the option to trade with confirmation. Closing Terminal or running plain `opensarwa login` with the same saved session leaves direct access enabled. Disabling access cannot cancel an existing order. After market close, an order may [queue for the next market open](https://help.sarwa.co/hc/en-us/articles/4706615831325-How-do-I-place-an-order).

<details>
<summary><strong>Use direct orders from Terminal</strong></summary>

Opening `opensarwa review` or `opensarwa review --trade` turns direct access off because you can switch accounts in the window. Run `opensarwa login --live` to enable it again.

Start with a preview. Replace `SYMBOL` with a ticker. You can add `--account ACCOUNT_ID` to target the authorized Trade account explicitly. An unrecognized control or a different account blocks the request.

```sh
opensarwa live preview SYMBOL --side buy --notional 20
```

**The next command can place a real $20 market buy plus fees immediately.** Check the fee and total first. Use a unique reference for this instruction and keep it for lookup.

```sh
opensarwa live submit SYMBOL --side buy --notional 20 --client-order-id UNIQUE_ID
```

Check visible orders and look up a confirmed local receipt. If you see `order_uncertain`, stop and verify the exact order in Sarwa. Never resend it under a new ID. An empty pending tab cannot confirm a fill.

```sh
opensarwa live list
opensarwa live get --client-order-id UNIQUE_ID
```

**A cancellation request also goes out without a prompt.** Use `opensarwa live cancel --id ORDER_ID` only with the exact broker ID you intend to cancel, or use `--client-order-id UNIQUE_ID` for an order with a confirmed local receipt. An order can fill before cancellation takes effect. Check the final status in Sarwa.

</details>

<details>
<summary><strong>Give a trusted agent or script direct order access</strong></summary>

For Codex, `opensarwa config codex --live` prints settings for the separate `mcp --live` server. You can replace `codex` with `claude`, `cursor` or `vscode`. Install the settings only in a trusted client. Configuration and agent tool arguments alone cannot enable live authorization.

In Node.js, `createLiveClient()` makes fresh reads and provides the same order methods as `createTradingClient()`. The `account` argument is optional for direct orders. For a real submission, `client.submitOrder({symbol, side, notional, client_order_id})` can send the order without a prompt. The example below only previews it.

```js
import { createLiveClient } from 'opensarwa';

const client = createLiveClient();
const preview = await client.previewOrder({ symbol: 'SYMBOL', side: 'buy', notional: '20' });
if (preview.status === 'blocked') throw new Error(preview.error.message);
console.log(preview.data.estimated_total);
```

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
| `live_access_required` | Direct access is off for this login. Use [supervised trading](#supervised-trading) for per-order confirmation or review [direct access](#direct-live-trading) privately. |
| `browser_unavailable` | Run `opensarwa browser install`, then `opensarwa doctor`. Linux may also require [Playwright system libraries](https://playwright.dev/docs/browsers#install-system-dependencies). |
| macOS displays “Keychain Not Found” | Choose **Cancel**. Do not reset your Keychain. A saved sign-in needs a working macOS credential store. For a check that skips saved credentials, use `opensarwa verify`. |
| `busy` | This request was not started. Wait for the other operation to finish and close any review window. |
| `request_cancelled` | Your app cancelled or stopped waiting before an order was sent. No order was placed. |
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
npm install --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.4.0-rc.18/opensarwa-0.4.0-rc.18.tgz
```

For balances alone, call `listAccounts()`. For a full read, use `getPortfolio()`. Reuse a client for related requests and close it when finished.

```js
import { createClient } from 'opensarwa';

const client = createClient();
try {
  const result = await client.getPortfolio({ activity_limit: 5 });
  if (result.status === 'blocked') throw new Error(result.error.message);

  for (const account of result.data.accounts) {
    console.log(account.type, account.balance.amount, account.balance.currency);
    if (account.positions_reconciled !== true) {
      console.warn('Check holdings in Sarwa before adding them.', account.reconciliation);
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
| `portfolio` | `getPortfolio({account, activity_limit})` | `sarwa_get_portfolio` |
| `cash` | `getCash({account})` | `sarwa_get_cash` |
| `positions list` | `listPositions({account})` | `sarwa_list_positions` |
| `activities list` | `listActivities({account, from, to, limit})` | `sarwa_list_activities` |
| `orders prepare` | `prepareOrder({symbol, side, type, qty, limit_price})` | `sarwa_prepare_order` |

Use `createTradingClient()` or `mcp --trade` for supervised orders. For [direct orders](#direct-live-trading), choose `createLiveClient()` or `mcp --live` and replace the CLI prefix `trade` with `live`.

| CLI | Node.js | MCP |
| --- | --- | --- |
| `trade quote` | `getQuote({symbol})` | `sarwa_get_quote` |
| `trade preview` | `previewOrder(order)` | `sarwa_preview_order` |
| `trade submit` | `submitOrder(order)` | `sarwa_submit_order` |
| `trade list` | `listOrders({account})` | `sarwa_list_orders` |
| `trade get` | `getOrder({account, client_order_id})` or `getOrder({account, id})` | `sarwa_get_order` |
| `trade cancel` | `cancelOrder({account, client_order_id})` or `cancelOrder({account, id})` | `sarwa_cancel_order` |

**Coming from the Alpaca CLI?** The flow is similar, but OpenSarwa works through the Sarwa website instead of a broker API.

| Task | OpenSarwa |
| --- | --- |
| Account and buying power | `accounts list`, `cash` |
| Positions | `positions list` |
| Account activity | `activities list` (recent rows only) |
| Latest price, market open or closed | `trade quote SYMBOL` |
| Market order by dollars or shares | `trade submit` or `live submit` |
| Order status, by broker or client order ID | `trade get` |
| Open orders | `trade list` (visible pending orders only) |
| Cancel an order | `trade cancel` |
| Practice account | `paper` (simulated symbols only) |
| Limit order | Only on ticket layouts with a separate review screen |
| Stop orders, options, crypto, replacing a real order, price history, streaming | Not supported |

A true `capabilities.trading` indicates that the account supports a trading request in the selected client. It does not establish permission, tradability or broker acceptance. Default read clients cannot submit orders.

**Freshness and scope.** The CLI prints tables in Terminal and JSON when piped. Append `--format json` for explicit JSON. Standalone CLI commands, top-level Node.js functions and trading clients make fresh reads. Website response times vary.

The read MCP server and `createClient()` can keep up to eight validated answers per client in memory for up to 10 seconds after retrieval. A verified portfolio can answer repeat or narrower requests for a portfolio, cash, holdings or recent activity without another visit. Reuse requires matching account scope and sufficient coverage. For date filters and limits, OpenSarwa checks that the saved rows can answer the whole request. Otherwise it reads the dashboard again. Each result contains only the requested fields and accounts. The browser closes after 10 seconds of inactivity.

- `data.freshness.cached` indicates reuse. `age_ms` is the age of a reused result, zero on a new read. `retrieved_at` stays unchanged on a cache hit. `valuation_time` is the provider's timestamp when shown.
- Use `refresh: true` in Node.js or MCP, or `--refresh` in the CLI, for a new read. A refresh clears all cached answers for the client. Failed refreshes never fall back to a previous result. Unreconciled holdings always trigger another read.
- During a burst, one browser handles requests in order. Disconnect or a new login can reclaim an idle session. An active operation may return `busy` to a second process.

**Scripts and agents with a shell.** Piped commands print one JSON object. Exit code 1 means `status` is `blocked` or a check was `incomplete`. Every blocked result has `error.reason`, a stable code, and `error.message`, the next step. For `invalid_arguments`, `error.fields` lists the parameters to correct when they can be identified. `opensarwa accounts list --schema` prints a contract without signing in, and every operation supports the same flag.

**Parallel calls.** Reads made through one client or MCP server wait for each other. Separate dashboard commands do not, so run them one at a time or use a single `portfolio` read. A real order or cancellation never waits in line. If another request is running it returns `busy` and nothing is sent.

**Cancelled calls.** If an MCP client cancels, times out or disconnects before an order is sent, OpenSarwa does not send it. If the order was already sent, OpenSarwa tries to record the receipt. Check with `sarwa_get_order` and the same `client_order_id` before doing anything else. Allow at least two minutes per tool call in your client, since a slow dashboard can take longer than a typical 60-second limit.

Each operation uses versioned, validated JSON with `schema_version`, `status`, `data` and `error`. Use `--schema` for the complete input and output schema, and `--help` for usage. Money uses decimal strings and explicit currency. Account IDs persist within an approval and rotate on reauthorization. A targeted request still checks the approved inventory. The legacy `snapshot` command and `sarwa_snapshot` tool retain their earlier format.

**How the portfolio balances are checked**

`visible_cash_total` covers the returned accounts and includes managed cash. It is `null` if cash is missing or currencies differ. The holdings check compares cash plus visible positions against the balance for each account, allowing for displayed precision. The `balance_source` field identifies the comparison figure.

| Source | Meaning |
| --- | --- |
| `home` or `dashboard` | The balance shown on the account overview. |
| `trade` | A labeled balance displayed alongside Trade holdings. |
| `trade_components` | A calculated balance using net deposits plus the **dollar** total return on the Trade screen. OpenSarwa checks net deposits independently against Home. Daily return and percentage return cannot substitute for the dollar total. |

When Trade supplies the comparison figure, `home_balance` preserves the Home value. If the overview and holdings disagree, the reader can recheck Home once and refresh the Trade panel when the balance moves. A remaining discrepancy is marked `mismatch` or `balance_changed`.

`balance_difference` is the comparison figure minus cash and visible holdings. A positive value means the components fall short. A negative value means they exceed the balance. Never add the difference to cash or infer missing assets. A null difference indicates insufficient evidence.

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

The last command creates `opensarwa-0.4.0-rc.18.tgz` locally. Use `node src/cli.js` in place of `opensarwa` when working from source. Contribute synthetic regression tests only. Never include real account data, session material, browser logs or captures.

</details>

-----

[MIT license](LICENSE) · [Security and privacy](SECURITY.md) · [Releases](https://github.com/CarlChaaya/opensarwa/releases) · [Report a bug](https://github.com/CarlChaaya/opensarwa/issues)
