![OpenSarwa — Give your AI agent access to Sarwa.](assets/opensarwa.png)

<p align="center">
  <a href="https://github.com/CarlChaaya/opensarwa/actions/workflows/offline.yml"><img src="https://github.com/CarlChaaya/opensarwa/actions/workflows/offline.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="https://github.com/CarlChaaya/opensarwa/releases"><img src="https://img.shields.io/github/v/release/CarlChaaya/opensarwa?include_prereleases&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#connect-your-agent"><b>Connect your agent</b></a> ·
  <a href="#trade"><b>Trade</b></a> ·
  <a href="#nodejs"><b>Node.js</b></a> ·
  <a href="#guides"><b>Guides</b></a>
</p>

**OpenSarwa lets you, your scripts and your AI agent use your Sarwa account.** Check balances, follow your portfolio over time, look up prices and options, and place orders from the command line, an MCP server or Node.js.

> **You** · How much do I have in Sarwa, and what can I invest today?
>
> **Agent** · You have **$647.81** across three accounts, with **$42.10** in Trade ready to invest.

<sub>Example with fictional amounts.</sub>

- **Private.** It runs on your computer. You sign in on Sarwa's own page, and OpenSarwa never asks for your password.
- **Read-only by default.** Agents can't place orders unless you turn that on.
- **Careful with numbers.** Balances are checked against Sarwa's totals. Anything it can't confirm is shown as unknown, never guessed.
- **Made for agents.** Clear JSON, published schemas and errors that say what to do next.

> [!IMPORTANT]
> OpenSarwa is an independent, experimental project and is not affiliated with Sarwa. It works through the English Sarwa website, so a site change can break it. Real order submission and cancellation have not been verified with the broker. Check that your agreements allow automated access.

## Quick start

You need macOS or Linux and [Node.js](https://nodejs.org/en/download) 22.12 or newer.

**1. Install**

```sh
npm install --global --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.4.0-rc.24/opensarwa-0.4.0-rc.24.tgz
```

**2. Try it with sample accounts.** No sign-in needed.

```sh
opensarwa demo
```

```text
Account ID        Type    Ownership   Balance     Valuation date
748a201daae78bed  Invest  Individual  520.31 USD  unknown
9ae8c11931c94370  Trade   Individual  127.50 USD  unknown
a42e9afad6385669  Save+   Individual  0.00 USD    unknown
```

**3. Connect your account**

```sh
opensarwa login
```

A separate browser window opens. Sign in at `www.sarwa.co`, wait for your accounts to appear, then return to Terminal and press Return. Check the list and type `YES` to approve it.

**4. See your money**

```sh
opensarwa accounts list
opensarwa portfolio
```

That's it. Your sign-in is saved on this computer until it expires or you run `opensarwa disconnect`.

## Connect your agent

**Claude Code** takes one command.

```sh
claude mcp add --scope user opensarwa -- opensarwa mcp
```

**Other apps** need a block of settings. Run the command for your app, then paste the output into its settings file.

| App | Command | Paste into |
| --- | --- | --- |
| Claude Desktop | `opensarwa config claude --read` | Settings → Developer → Edit Config |
| Codex | `opensarwa config codex --read` | `~/.codex/config.toml` |
| Cursor | `opensarwa config cursor --read` | `~/.cursor/mcp.json` |
| VS Code | `opensarwa config vscode --read` | `~/.copilot/mcp-config.json` |

Restart the app and ask:

> Show my Sarwa balances, holdings and buying power. Point out anything that doesn't add up.

**When your sign-in expires**, an agent that can run commands on your Mac can open the window for you with `opensarwa login --guided`. You enter your password and approve. The agent never sees it. One successful sign-in is enough: OpenSarwa checks that it was saved, and your account IDs stay the same.

Your agent and its provider will see the data it reads. To share balances only, use `--balances` instead of `--read`.

## Commands

| To… | Run |
| --- | --- |
| See everything at once | `opensarwa portfolio` |
| List balances | `opensarwa accounts list` |
| Check cash and buying power | `opensarwa cash` |
| List holdings | `opensarwa positions list` |
| See recent activity | `opensarwa activities list` |
| See older activity | `opensarwa activities list --history` |
| See your account value over time | `opensarwa portfolio history --period 1y` |
| Get a price | `opensarwa trade quote AAPL` |
| Get past prices | `opensarwa trade history AAPL --period 1y` |
| Look up options | `opensarwa trade options AAPL` |
| Check statements for gaps | `opensarwa reconcile statement.json` |
| Practice trading | `opensarwa paper --help` |
| Check your setup | `opensarwa doctor` |
| Remove access | `opensarwa disconnect` |

Prices work for stocks, ETFs and crypto. Name crypto by its USD pair, such as `BTCUSD`.

You get tables in Terminal and JSON in scripts. Add `--help` to any command for its options, or `--schema` for its exact input and output.

```sh
opensarwa cash | jq '.data.accounts'
```

## Trade

Start with a preview. It fills in the Sarwa ticket, shows the price, fee and total, then stops.

```sh
opensarwa trade preview AAPL --side buy --notional 20
```

When you're ready, choose how much control to keep.

| Mode | What happens | Agent flag |
| --- | --- | --- |
| **Paper** | Simulated money and symbols. Nothing reaches Sarwa. | `--paper` |
| **Supervised** | You confirm every real order yourself. | `--trade` (macOS) |
| **Direct** | Real orders go out without per-order confirmation. | `--live` |

For an agent, use the flag in place of `--read` in the setup command. For Claude Code, add it after `opensarwa mcp`.

> [!WARNING]
> Supervised and direct orders use real money. Direct mode stays off until you run `opensarwa login --live`. Turn it off again with `opensarwa live disable`.

| Order type | Stocks and ETFs | Crypto |
| --- | --- | --- |
| Market, in dollars or by quantity | Yes | Yes |
| Limit | Yes | Yes |
| Stop, stop limit and trailing stop | Yes | No |

You can also check an order and cancel it. Give each order its own reference. Sending the same request with the same reference on this computer won't place it twice. If you ever see `order_uncertain`, check Orders in Sarwa before doing anything else.

**[Read the trading guide](guides/trading.md) before your first real order.**

## Node.js

```sh
npm install --ignore-scripts https://github.com/CarlChaaya/opensarwa/releases/download/v0.4.0-rc.24/opensarwa-0.4.0-rc.24.tgz
```

```js
import { createClient } from 'opensarwa';

const client = createClient();
try {
  const result = await client.getPortfolio();
  if (result.status === 'blocked') throw new Error(result.error.message);

  for (const { type, balance } of result.data.accounts) {
    console.log(type, balance?.amount ?? 'unknown', balance?.currency ?? '');
  }
} finally {
  await client.close();
}
```

## How it works

```mermaid
flowchart LR
  A["You, a script or an agent"] --> B["OpenSarwa<br/>on your computer"]
  B --> C["Private browser<br/>with your saved sign-in"]
  C --> D["sarwa.co"]
```

OpenSarwa opens the Sarwa website in its own background browser, reads what's on the page and checks it before returning anything. There is no OpenSarwa cloud service, account or API key. If a page looks different from what it expects, it stops and tells you why.

## Guides

- **[Trading](guides/trading.md)** · Previews, supervised and direct orders, cancelling, recovery and paper trading
- **[Reference](guides/reference.md)** · Every tool and method, JSON results, freshness, balance checks and contributing
- **[Troubleshooting](guides/troubleshooting.md)** · Installation, sign-in and error codes
- **[Security and privacy](SECURITY.md)** · What is stored, where it lives and how to remove it

## Help improve it

- **Try it on your account.** [Tell us what worked](https://github.com/CarlChaaya/opensarwa/issues/new?template=tester.yml), without any amounts or account details.
- **Found a bug?** [Report it](https://github.com/CarlChaaya/opensarwa/issues/new?template=bug.yml). Send security problems [privately](https://github.com/CarlChaaya/opensarwa/security/advisories/new).
- **Want to change the code?** Start with the [contributing guide](https://github.com/CarlChaaya/opensarwa/blob/main/CONTRIBUTING.md).

[MIT license](LICENSE)
