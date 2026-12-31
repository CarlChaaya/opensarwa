# Reference

[Read the numbers](#read-the-numbers) · [Returns and cost](#returns-and-cost) · [Check statements](#check-statements) · [Node.js, JSON and MCP](#nodejs-json-and-mcp) · [Run a server or contribute](#run-a-server-or-contribute)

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

## Returns and cost

Trade holdings carry the return Sarwa shows beside each one.

```json
{
  "symbol": "XYZ", "quantity": "10",
  "market_value": {"amount": "1120.00", "currency": "USD"},
  "displayed_return": {"amount": {"amount": "120.00", "currency": "USD"}, "percent": "12.00", "period": "all"},
  "implied_entry_value": {
    "amount": {"amount": "1000.00", "currency": "USD"},
    "plus_or_minus": {"amount": "0.01", "currency": "USD"},
    "source": "market_value_minus_all_return"
  }
}
```

- **`period`** is the tab selected on the page: `all`, `1d` or `unknown`. Never read `1d` or `unknown` as performance since purchase.
- **`implied_entry_value`** is market value minus the `all` return. It appears only if the percentage agrees. It comes from rounded figures and is not the amount you paid, which can include fees and several purchases. It can also differ from the average price on the asset's page in Sarwa.
- **`positions_observed_at`** is when the holdings were on screen.

Invest holdings show units, value, weight and a rounded percentage, but not what a fund cost. For that, ask what each purchase bought:

```sh
opensarwa activities list --account ACCOUNT_ID --history --fills
```

```json
{
  "date": "2026-01-06", "kind": "Funds invested", "amount": {"amount": "960.00", "currency": "USD"}, "status": "unknown",
  "fills": [
    {"symbol": "AAA", "quantity": "5.0000", "price": {"amount": "110.00", "currency": "USD"}, "amount": {"amount": "550.00", "currency": "USD"}},
    {"symbol": "BBB", "quantity": "4.0000", "price": {"amount": "102.50", "currency": "USD"}, "amount": {"amount": "410.00", "currency": "USD"}}
  ]
}
```

- `fills` add up to the row's `amount`. Never count both. Dividends list a symbol and an amount.
- Each row takes one to two seconds and a read stops after three minutes, purchases and sales first. Allow four minutes per tool call. `coverage.fills` says how many were `expected` and `read`. For the rest, ask again with `--from` and `--to`.
- Pass the rows to [`reconcile`](#check-statements) to get the cost of each fund.

### What each view can tell you

| | Trade | Invest | With statements |
| --- | --- | --- | --- |
| Quantity and value | Yes | Yes | Quantity |
| Return in dollars | Yes, for the selected tab | No | No |
| Entry value | Derived from the `all` return | No | No |
| Purchase cost | No | Yes, from `--history --fills` with `reconcile` | If printed |
| Purchases and sales per symbol | Yes, with total cost or credit | Yes, with `--fills` | If printed |
| Commission shown separately | No | No | If printed |
| Settlement status or transaction number | No | No | If printed |
| Value over time | Yes | Yes | No |
| Closed accounts | No | No | Yes |

`capabilities.value_history` and `capabilities.activity_history` say what an account supports. The older `capabilities.history` is always `false`. Closed or archived accounts can't be discovered, so a missing account is never reported as empty.

## Check statements

`reconcile` checks records you already have, such as a statement you typed out or a saved activity list. It runs on your computer without signing in, and saves nothing. It answers two questions: does the cash add up, and what did each holding cost?

```sh
opensarwa reconcile statement.json --format table
```

```json
{
  "accounts": [{
    "account": "my-invest", "currency": "USD", "from": "2026-01-01", "to": "2026-01-31",
    "opening_cash": {"amount": "0", "currency": "USD"},
    "closing_cash": {"amount": "40.07", "currency": "USD"},
    "opening_positions": [],
    "sources": [{
      "from": "2026-01-01", "to": "2026-01-31", "complete": true,
      "entries": [
        {"date": "2026-01-05", "kind": "Deposit", "amount": {"amount": "1000", "currency": "USD"}},
        {"date": "2026-01-06", "kind": "Funds invested", "amount": {"amount": "960", "currency": "USD"}, "reference": "P1"},
        {"date": "2026-01-06", "kind": "Buy", "symbol": "AAA", "quantity": "5", "amount": {"amount": "550", "currency": "USD"}, "parent": "P1"},
        {"date": "2026-01-06", "kind": "Buy", "symbol": "BBB", "quantity": "4", "amount": {"amount": "410", "currency": "USD"}, "parent": "P1"}
      ]
    }]
  }]
}
```

This leaves 40.00 USD in cash, so the result is `unexplained` with a `residual` of 0.07 USD. The two fills count once, inside their deployment, and give each fund its cost. Without them, both costs are `null` and `missing` lists `executions`.

**Filling in the file**

- Copy only what a document prints. Use `null` for an opening or closing balance it doesn't show. An empty `opening_positions` list means you held nothing.
- Rows from `activities list` fit as `entries`, including their `fills`. Copy `complete`, `truncated` and `covered_from` from their `coverage`.
- Give one item in `accounts` per account and currency, and put all its documents in `sources`. Accounts are never merged.
- Add `reference` where a document prints a transaction number. For a sale that closed a holding, add `closes_position` or `quantity_after` only if the document says so.
- Give one cash total per entry: `amount` as displayed, or `net` with its sign. Add `gross`, `commission` and `tax` when printed.

**Reading the result**

| Cash status | Meaning |
| --- | --- |
| `matched` | Everything adds up and no dates are missing. |
| `unexplained` | The dates are covered, but `residual` is left over. |
| `unverified` | Some dates aren't covered. See `coverage.uncovered`. |
| `unknown` | A balance or amount is missing. See `missing`. |

- Equal rows in one source are all kept. A row repeated in another source counts once. `merged_without_reference` counts repeats that no transaction number proves.
- Entries without a status count as settled. `assumed_settled` says how many. Pending entries are in `unsettled`.
- `cost` covers purchases since the last proven exit, including `fees`. When it is `null`, `reason` says why.

| Reason | What would settle it |
| --- | --- |
| `opening_positions` or `opening_cost` | What you held at the start, and its cost |
| `activity` | A source for the uncovered dates |
| `executions` | The individual fills of a deployment or sale. Read Invest activity with `--fills` |
| `disposal_method` | Nothing to add. Part of the holding was sold, and OpenSarwa doesn't choose a method such as FIFO |
| `exit_unproven` | A document that says the holding was closed. Share counts can be rounded |
| `order_unclear` | Times for purchases and sales on the same day |
| `transfer_cost` | The cost of shares moved in or out |
| `cash_amount`, `amounts_disagree`, `quantity_mismatch` or `reference_conflict` | A correction to the entries |

For the full format, run `opensarwa reconcile --schema`.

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
npm install --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.4.0-rc.24/opensarwa-0.4.0-rc.24.tgz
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
| `reconcile FILE` | `reconcileStatements({accounts})` | `sarwa_reconcile_statements` |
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

**Scripts and agents with a shell.** Piped commands print one JSON object. Exit code 1 means `status` is `blocked` or a check was `incomplete`. Every blocked result has `error.reason`, a stable code, and `error.message`, the next step. Sign-in failures can add `error.stage`, [the step that stopped](troubleshooting.md#how-long-does-a-sign-in-last). After `sign_in_required`, stop and ask the owner to sign in. Retrying cannot help, and reads never open a window. For `invalid_arguments`, `error.fields` lists the parameters to correct when they can be identified. `opensarwa accounts list --schema` prints a contract without signing in, and every operation supports the same flag.

**Parallel calls.** Reads made through one client or MCP server wait for each other. Separate dashboard commands do not, so run them one at a time or use a single `portfolio` read. A real order or cancellation never waits in line. If another request is running it returns `busy` and nothing is sent.

**Cancelled calls.** If an MCP client cancels, times out or disconnects before an order is sent, OpenSarwa does not send it. If the order was already sent, OpenSarwa tries to record the receipt. Check with `sarwa_get_order` and the same `client_order_id` before doing anything else. Allow at least two minutes per tool call in your client, since a slow dashboard can take longer than a typical 60-second limit.

Each operation uses versioned, validated JSON with `schema_version`, `status`, `data` and `error`. Use `--schema` for the complete input and output schema, and `--help` for usage. Money uses decimal strings and explicit currency. Account IDs stay the same when you sign in again after expiry. They change after `opensarwa login --renew` or `opensarwa disconnect`. A targeted request still checks the approved inventory. The legacy `snapshot` command and `sarwa_snapshot` tool retain their earlier format.

**How the portfolio balances are checked**

`visible_cash_total` covers the returned accounts and includes managed cash. It is `null` if cash is missing or currencies differ. The holdings check compares cash plus visible positions against the balance for each account, allowing for displayed precision. The `balance_source` field identifies the comparison figure.

| Source | Meaning |
| --- | --- |
| `home` or `dashboard` | The balance shown on the account overview. |
| `trade` | A labeled balance displayed alongside Trade holdings. |
| `trade_components` | A calculated balance using net deposits plus the **dollar** total return on the Trade screen. OpenSarwa checks net deposits independently against Home. Daily return and percentage return cannot substitute for the dollar total. |

If the holdings had to be read twice, `changed_during_read` says what differed: `prices_only` or `cash_or_quantities`.

When Trade supplies the comparison figure, `home_balance` preserves the Home value. If the overview and holdings disagree, the reader can recheck Home once and refresh the Trade panel when the balance moves. A remaining discrepancy is marked `mismatch` or `balance_changed`.

`balance_difference` is the comparison figure minus cash and visible holdings. A positive value means the components fall short. A negative value means they exceed the balance. Never add the difference to cash or infer missing assets. A null difference indicates insufficient evidence.

Activity dates are inclusive as displayed, with no assumed timezone. Use `--from YYYY-MM-DD`, `--to YYYY-MM-DD` and `--limit` from 1 to 1000 per account (default 50, or 1000 with `--history`). Coverage reports observed, accepted, ambiguous and unsupported rows before filtering. An empty array means no recognized rows matched the filter. Never automatically deduplicate identical trades.

**Older activity.** Add `--history`, or `history: true` in Node.js or MCP, to scroll back through Sarwa's Invest and Trade lists. Add `--from` to stop at a date, which is faster. A long list can take a minute or more, so allow at least four minutes per tool call.

- `coverage.complete` is `true` only if every row back to `--from`, or to Sarwa's own end-of-list note, was read and recognized. If time runs out, you get the newest rows with `complete: false`.
- `coverage.truncated` is separate. It means more rows matched than `--limit` allows. Read again with `--to` set to `coverage.next_to` for the older rows. That date appears in both results, so replace its rows. If `next_to` is absent, use a higher limit.
- `coverage.covered_from` is the first date from which every row is there. Anything earlier is uncovered. `null` means no date is certain.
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

The last command creates `opensarwa-0.4.0-rc.24.tgz` locally. Use `node src/cli.js` in place of `opensarwa` when working from source. The [contributing guide](https://github.com/CarlChaaya/opensarwa/blob/main/CONTRIBUTING.md) explains how to write tests and propose changes.
