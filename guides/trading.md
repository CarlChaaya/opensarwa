# Trading guide

Orders go through the Trade ticket on the Sarwa website. [Practice with paper trading](#paper-trading) first, then choose how much control to keep.

| Mode | Command | Before each order |
| --- | --- | --- |
| [Paper](#paper-trading) | `opensarwa paper` | Simulated money. Nothing reaches Sarwa. |
| [Supervised](#supervised-trading) | `opensarwa trade` | You confirm it yourself. |
| [Direct](#direct-live-trading) | `opensarwa live` | No confirmation. You enable it once per login. |

| | Stocks and ETFs | Crypto | Options |
| --- | --- | --- | --- |
| Current and past prices | Yes | Yes | Current only |
| Market order | Yes | Yes | No |
| Limit order | Yes | Yes | Preview a buy only |
| Stop, stop limit and trailing stop | Yes | No | No |

You can also check an order, list visible pending orders and cancel one. OpenSarwa cannot place recurring orders or change an order that is already open.

## Supervised trading

> **Experimental · Real money.** Real order submission and cancellation have not been verified with the broker. These commands can move real money. Only use them for an intended transaction where your agreement permits automated order entry. For tests, use [paper trading](#paper-trading).

Use `trade` to review each submission and cancellation yourself. Enabling direct live trading separately never removes these prompts from `trade` commands.

### Get a price

```sh
opensarwa trade quote SYMBOL
```

This reads the USD price on the Sarwa ticket and whether the market is open, when shown. It enters no order. The price may be delayed and is not a guaranteed fill price.

For crypto, use the USD pair, such as `BTCUSD` or `ETHUSD`. `BTC` alone is an ETF.

**Past prices** come from the chart on Sarwa. They suit a trend, not an exact fill.

```sh
opensarwa trade history SYMBOL --period 1y
```

Stocks and ETFs offer `1d`, `1w`, `1m`, `3m`, `1y`, `2y` and `5y`. Crypto offers `6h`, `24h`, `1w`, `1m`, `3m`, `1y` and `2y`. Points are daily for `1m` and `3m`, and weekly from `1y`. Long periods can take a minute.

### Look up options

```sh
opensarwa trade options SYMBOL
opensarwa trade options SYMBOL --expiry 2027-01-15 --type put
opensarwa trade options SYMBOL --expiry 2027-01-15 --type put --strike 150
```

The first command lists expiration dates. The second lists every strike for one date, with its price, breakeven and change. The third adds the bid, ask, volume, open interest and greeks for one contract. Prices are indicative and per share. A contract normally covers 100 shares.

Each contract has a symbol, such as `AAPL270115C00340000`. Use it to see the real fee and total for a buy. This opens Sarwa's order form and stops there. OpenSarwa cannot submit option orders.

```sh
opensarwa trade preview AAPL270115C00340000 --side buy --type limit --qty 1 --limit-price 6.00
```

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
| Limit the price | Use `--type limit --qty SHARES --limit-price PRICE`. The estimate uses your limit, not the current price. |
| Trigger at a price | Use `--type stop --qty SHARES --stop-price PRICE`. It becomes a market order once triggered, so the fill can be worse than the stop. |
| Trigger, then limit | Use `--type stop_limit --qty SHARES --stop-price PRICE --limit-price PRICE`. It may not fill at all. |
| Follow the price | Use `--type trailing_stop --qty SHARES` with `--trail-price USD` or `--trail-percent PERCENT`. The preview shows the first trigger price. |
| Keep an order open | These orders last until the market closes and never trade in extended hours. Add `--time-in-force gtc` to keep one for up to 90 days. |
| Check status | Use the order ID from Sarwa. An accepted or pending order may still change. |

**Preview a sale by shares.** Replace `SYMBOL` with the ticker of a holding and choose your own quantity. This example previews half a share and sends no order.

```sh
opensarwa trade preview SYMBOL --side sell --qty 0.5
```

- **Stop already reached.** `stop_already_reached` in `checks` means the stop is on the wrong side of the current price, so Sarwa would trigger it at once. OpenSarwa will not submit it.
- **Crypto.** Use the USD pair with `--notional`, or `--qty` for units. Market and limit orders are supported, and a limit always lasts up to 90 days. Sarwa shows no fee on the crypto ticket, so `fee` is absent and the price can already include one. Sarwa asks you to accept its crypto agreement before your first crypto order. Read and accept it yourself in Sarwa. Selling crypto has not been tried on a real account yet, so preview it first.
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

### Preview, submit and check an order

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

**Node.js** callers can use `createTradingClient()` with `previewOrder`, `submitOrder`, `listOrders`, `getOrder` and `cancelOrder`. Writes require a private interactive terminal. Inspect arguments with `opensarwa trade submit --schema`. The browser uses ordinary dashboard controls and has no broker API credentials. See [security and storage](../SECURITY.md).

## Direct live trading

> **Experimental · Real money without per-order confirmation.** Once enabled, a script or agent with live access can submit or cancel real orders immediately. Matching second-step reviews can proceed automatically. Broker receipts remain unverified. Only enable this if your agreement permits automated trading and you trust software running under your OS account. For practice, use [paper trading](#paper-trading).

**Enable once per login.** In a private interactive terminal, run `opensarwa login --live`. It reuses a valid saved login when possible. Check the account and type `LIVE` only if you want to authorize direct orders for the single approved USD Trade account. Run `opensarwa status --format json` and look for `"live":true`. This reports local authorization. Sarwa can still require a new sign-in.

**Turn direct orders off** with `opensarwa live disable`. You keep account reads and the option to trade with confirmation. Closing Terminal or running plain `opensarwa login` with the same saved session leaves direct access enabled. Disabling access cannot cancel an existing order. After market close, an order may [queue for the next market open](https://help.sarwa.co/hc/en-us/articles/4706615831325-How-do-I-place-an-order).

### Use direct orders from Terminal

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

### Give a trusted agent or script direct order access

For Codex, `opensarwa config codex --live` prints settings for the separate `mcp --live` server. You can replace `codex` with `claude`, `cursor` or `vscode`. Install the settings only in a trusted client. Configuration and agent tool arguments alone cannot enable live authorization.

In Node.js, `createLiveClient()` makes fresh reads and provides the same order methods as `createTradingClient()`. The `account` argument is optional for direct orders. For a real submission, `client.submitOrder({symbol, side, notional, client_order_id})` can send the order without a prompt. The example below only previews it.

```js
import { createLiveClient } from 'opensarwa';

const client = createLiveClient();
const preview = await client.previewOrder({ symbol: 'SYMBOL', side: 'buy', notional: '20' });
if (preview.status === 'blocked') throw new Error(preview.error.message);
console.log(preview.data.estimated_total);
```

## Paper trading

Practice buying and selling in a separate simulated account.

### Place a simulated order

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

## Prepare an order

Your agent can draft a stock, ETF or crypto order. **Drafts never send an order.**

### Prepare an unsent order and review it in Sarwa Trade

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
