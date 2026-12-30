# Reference

[Read the numbers](#read-the-numbers) · [Node.js, JSON and MCP](#nodejs-json-and-mcp) · [Run a server or contribute](#run-a-server-or-contribute)

## Read the numbers

`opensarwa portfolio` returns balances, cash, buying power and holdings in one read. It skips transactions by default.

| If you want… | Run |
| --- | --- |
| Up to five recent events per account too | `opensarwa portfolio --activity-limit 5` |
| A single account | `opensarwa portfolio --account ACCOUNT_ID` |
| A fresh dashboard read | `opensarwa portfolio --refresh` |
| Your Trade account value over time | `opensarwa portfolio history --period 1y` |
| An Invest account over time | `opensarwa portfolio history --account ACCOUNT_ID` |

**How much can I trade with?** Look for **Equity buying power** under Trade. It overlaps with cash and withdrawable cash, so never add them together. Managed Invest cash stays in Invest.

```sh
opensarwa positions list
opensarwa activities list --limit 5
opensarwa activities list --history --from 2025-01-01
```

These commands display private information. Use `opensarwa review` to compare it with the site. The review window has normal account rights. Close it when you finish. Reads run on request.

**How has my account done?** `portfolio history` returns the balance and earnings Sarwa's chart shows for each date. Choose `1w`, `1m`, `3m`, `ytd`, `1y` or `all`. The balance includes deposits, so use earnings to judge performance. Long periods can skip days and take a minute. The latest point can still move.

**How to check the numbers.** The Home check compares the sum of the account balances with the dashboard total. The holdings check compares cash plus visible investments with the balance of each account separately. If the second check fails, use the verified dashboard balance and avoid summing holdings. Missing rows or amounts are unknown.

| Term | Meaning |
| --- | --- |
| `partial` | A read succeeded. Only verified visible information is returned. |
| `unknown` or `null` | A field could not be established. Only a displayed zero means zero. |
| `blocked` | A check failed. No financial values are returned. |
| `retrieved_at` | When OpenSarwa performed the read. |
| `valuation_time` | When the provider valued the account, if displayed. [Invest and Save have their own update schedule](https://help.sarwa.co/hc/en-us/articles/23152718549789-How-often-does-my-Sarwa-Invest-and-Save-dashboard-update). |

The Home total is shown only when the visible balances reconcile. It can include joint accounts and different valuation times. Cash is already part of account value. Buying power, unsettled funds and [cash available to withdraw](https://help.sarwa.co/hc/en-us/articles/4410507848721-Why-is-my-Available-to-Withdraw-balance-less-than-my-cash-balance) have different meanings.

Invest and Trade have dedicated readers. Save variants and other products may expose only their overview or labeled fields. Recent activity can omit earlier pages or unsupported events. Add `--history` for older Invest and Trade activity. OpenSarwa cannot establish live open orders from those views.

## Check the connection without displaying amounts

After `opensarwa login`, use this to check your saved session. It never opens a sign-in window.

```sh
opensarwa verify --saved
```

For a Trade check, run `opensarwa doctor --trade`. It uses your saved session to check Trade holdings and the Orders screen. It reports compatibility and timing without displaying financial amounts or order IDs. It cannot establish whether a real order will succeed.

To check a stock, ETF or crypto ticket, use `opensarwa doctor --trade SYMBOL` with its ticker. OpenSarwa checks the empty form and can open the order type menu. It leaves the side and size untouched.

For a **one-time check** without saving a sign-in, use `opensarwa verify` instead. It asks for a new sign-in each time and leaves existing approval alone. On a Mac with Swift command line tools, `opensarwa verify --guided` displays prompts. **Check once** is the last click.

The check reads holdings and recent activity together. It has a 90-second time limit after approval and prints no account numbers, balances or transactions. A temporary session closes automatically.

In JSON output, `checked` means the check ran. Look for `matched` or `matched_after_refresh` for holdings. Review `mismatch`, `balance_changed` and `insufficient_evidence` privately before relying on a breakdown. A late timeout can return `incomplete` with the last completed checks and a nonzero exit code. Treat the breakdown as unverified.

**When part of an account can't be read,** the account carries `issues`. This covers Invest, and activity in Trade. Holdings and activity are read separately, so one can fail while the other still works. Each issue has a `section` (`account`, `positions` or `activity`), the `stage` where the read stopped and a `reason`. These are fixed codes with no amounts, names or page text. The values in that section are unknown, not empty. The same `issues` appear in `verify`, portfolio, cash, holdings, activity and account results. A result with issues is never reused from memory.

| Reason | What happened |
| --- | --- |
| `control_missing` or `control_ambiguous` | An expected button or tab wasn't there, or there was more than one. Sarwa may have changed the page. |
| `click_timeout` or `navigation_timeout` | The control didn't respond, or the next page didn't open. |
| `panel_timeout` or `panel_unsettled` | The section opened, but its content didn't appear or kept changing. |
| `rows_rejected` | A row wasn't in a supported format, so none of that section was returned. |

## Node.js, JSON and MCP

Install the same package locally in your project.

```sh
npm install --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.4.0-rc.23/opensarwa-0.4.0-rc.23.tgz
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
| `activities list` | `listActivities({account, from, to, limit, history})` | `sarwa_list_activities` |
| `portfolio history` | `getPortfolioHistory({period, account})` | `sarwa_get_portfolio_history` |
| `trade quote` | `getQuote({symbol})` | `sarwa_get_quote` |
| `trade history` | `getPriceHistory({symbol, period})` | `sarwa_get_price_history` |
| `trade options` | `getOptions({symbol, expiry, type, strike})` | `sarwa_get_options` |
| `orders prepare` | `prepareOrder({symbol, side, type, qty, limit_price})` | `sarwa_prepare_order` |

Use `createTradingClient()` or `mcp --trade` for supervised orders. For [direct orders](trading.md#direct-live-trading), choose `createLiveClient()` or `mcp --live` and replace the CLI prefix `trade` with `live`.

These clients have every read above, plus orders.

| CLI | Node.js | MCP |
| --- | --- | --- |
| `trade preview` | `previewOrder(order)` | `sarwa_preview_order` |
| `trade submit` | `submitOrder(order)` | `sarwa_submit_order` |
| `trade list` | `listOrders({account})` | `sarwa_list_orders` |
| `trade get` | `getOrder({account, client_order_id})` or `getOrder({account, id})` | `sarwa_get_order` |
| `trade cancel` | `cancelOrder({account, client_order_id})` or `cancelOrder({account, id})` | `sarwa_cancel_order` |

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

Activity dates are inclusive as displayed, with no assumed timezone. Use `--from YYYY-MM-DD`, `--to YYYY-MM-DD` and `--limit` from 1 to 1000 per account (default 50, or 1000 with `--history`). Coverage reports observed, accepted, ambiguous and unsupported rows before filtering. An empty array means no recognized rows matched the filter. Never automatically deduplicate identical trades.

**Older activity.** Add `--history`, or `history: true` in Node.js or MCP, to scroll back through Sarwa's Invest and Trade lists. Add `--from` to stop at a date, which is faster. A long list can take a minute or more, so allow at least four minutes per tool call.

- `coverage.complete` is `true` only if every row back to `--from`, or to Sarwa's own end-of-list note, was read and recognized. If time runs out, you get the newest rows with `complete: false`.
- `coverage.truncated` is separate. It means more rows matched than `--limit` allows. Narrow the dates to see the rest.
- OpenSarwa checks that rows it already read stay the same while older ones load. If they change, activity is `null` with an entry in `issues`. Try again.
- A negative `Dividend` in Trade is one Sarwa took back.

Use `createPaperClient({persistent:true})` for the CLI's simulation. The client provides `listAccounts`, `getAccount`, `listPositions`, `listActivities`, `getPortfolioHistory`, `previewOrder`, `submitOrder`, `getOrder`, `listOrders`, `replaceOrder`, `cancelOrder` and `advanceMarket`. Use `client_order_id` for submissions and `id` for lookups. A replacement needs a new ID and the remaining quantity. Reusing an ID with different instructions produces `order_conflict`. Inspect the returned order status, including rejections.

## Run a server or contribute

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

The last command creates `opensarwa-0.4.0-rc.23.tgz` locally. Use `node src/cli.js` in place of `opensarwa` when working from source. The [contributing guide](https://github.com/CarlChaaya/opensarwa/blob/main/CONTRIBUTING.md) explains how to write tests and propose changes.
