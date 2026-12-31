# Security and privacy

## Trust boundary

OpenSarwa is an independent local connector. Access begins disconnected. An owner's approval cannot grant provider permission. Check the agreements applicable to your accounts, automated access, stored sessions, data use and intended host. Keep access disabled if permission is unclear.

The browser has the full rights of the signed-in account. The default MCP server restricts dashboard automation to visible reads. Supervised and direct trading each require a separate command, client or server. A website can still load resources, make background requests or follow a redirect before the connector rejects it. A dedicated profile and MCP read-only annotations cannot enforce provider-side restrictions.

Use a private OS account on a computer you control. Enter sign-in details and verification codes only in the dedicated browser on Sarwa's site. Never paste credentials, session material or codes into an assistant. The interactive review browser has normal account rights. Sign-in, review and disconnect are local operator commands.

## Storage and revocation

Interactive `opensarwa login` and `opensarwa verify` install the matching Playwright Chromium build if it is missing. No agent tool can start a download or a login. Use `opensarwa verify` for a one-time check in a [nonpersistent browser context](https://playwright.dev/docs/api/class-browsercontext). It leaves any approved profile alone and returns verification results only. On macOS, cancel an unexpected Keychain prompt and avoid [resetting your default Keychain](https://support.apple.com/en-euro/guide/keychain-access/kyca2429/mac).

The private directory `~/.opensarwa` contains an approval, inventory fingerprint, alias key, operation lock, the times of the last sign-in and successful read, and a dedicated Chromium profile. While Sarwa renews a saved session, a read allows one reload through the sign-in page and back to the approved address. It never reads or fills in that page. Chromium can retain session material and site caches. Plain login checks any existing approval first. `verify --saved` checks a saved session without opening a login window. `login --renew` stages a fresh profile in the inactive slot (`browser` or `browser-next`). After approval, a separate headless browser must read the approved accounts from the staged profile. Only then does the active slot change, atomically. A cancelled replacement discards the staged profile. A process interruption can leave an inactive slot until cleanup.

Keep the directory outside backups, synchronization, project files and logs. Stop using the connector and run `opensarwa disconnect` when access should end. Local disconnect removes both slots, including interrupted setup state. Sign out or revoke the session with the provider separately.

Read MCP servers and Node.js clients created with `createClient()` can reuse up to eight validated answers for up to 10 seconds after retrieval within a single approved session. A verified portfolio may answer narrower portfolio, cash, positions and activity requests. Only the requested fields and account scope are returned. Date-filtered activity requires enough rows and verified coverage for the requested filters and limit. Trading clients and the legacy snapshot always read fresh data.

A cache hit rechecks local approval. Changes at the provider, including sign-out and changes to the account list, can go undetected during that window. Use `refresh: true` to recheck the dashboard and inventory. Refreshes, failed reads and uncertain reconciliations discard cached answers.

Between requests the browser leaves the dashboard and waits on a blank page. A short-lived empty `idle` file signals that another process can request the browser to close. The profile remains locked until Chromium exits. Disconnect clears local access when it succeeds. If an active read returns `busy` to disconnect, let the read finish and retry disconnect.

CLI output and MCP results can contain private financial data. Use an approved host, restrict the available tools and disable logging of results. The reader writes no balance history, traces, screenshots or page dumps. It never takes a custom URL or selector. Errors use fixed descriptions. The host and terminal can independently record what they receive.

`opensarwa doctor --trade` uses your saved session to check the Trade and Orders views. Its report covers compatibility and timings without displaying balance amounts or order IDs. Treat the report as private because it can reveal which checks succeeded and whether pending orders are visible. A successful check cannot establish broker acceptance.

Order drafts are local calculations. They do not open a browser, access an account or submit orders. Command arguments may appear in shell history and agent conversations. Only a local operator can open `review --trade`. The window has full account rights.

## Real-money access

**Real order submission and cancellation have not been verified with the broker.** Only use these experimental features if your agreement permits automated trading. Both modes use the saved browser session and require one approved USD Trade account. A preview enters order terms and stops before submission. The website can change. Unknown controls must stop the operation. An on-page Buy or Sell button may itself place an order.

On supported tickets, a paired Buy/Sell switch can select Sell while the entered size is zero and the separate `Buy SYMBOL` action is disabled. A missing or inactive selector may trigger `trade_sell_unavailable`. This can happen without a holding. An ambiguous control must remain untouched.

`position_qty` is the position displayed on the ticket. It gives no assurance about reserved shares or how much can be sold. `available_shares` requires an explicit available quantity. Optional `market_status` reports `open` or `closed` only when shown. A market order after close can queue for the next market open. A successful preview cannot confirm execution.

### Supervised trading

`trade submit` and `trade cancel` ask for a local confirmation each time. A second review requires a second confirmation. The terminal and `createTradingClient()` require an interactive operator. The separate `mcp --trade` mode uses a native Mac prompt for writes. An agent cannot supply approval in a tool argument. These prompts remain in place for the supervised client even when direct trading is enabled.

### Direct live trading

**Direct access permits real orders and cancellations without per-order confirmation.** In a private interactive terminal, `opensarwa login --live` can reuse a valid saved session. Typing `LIVE` authorizes the single approved USD Trade account for this login. `opensarwa status --format json` reports `"live":true` when local authorization is active. That flag does not verify the session with Sarwa.

Treat this as permission for software running under your OS account. The `live` commands, `createLiveClient()` and the separate `mcp --live` server can act on this grant. Matching second-step reviews can proceed automatically. Configuration alone and tool arguments cannot grant live access. Keep the live server away from untrusted agents, content and shared accounts. A local confirmation cannot protect against software controlling your terminal or browser.

The authorization persists across restarts and plain login checks of the same session. Any new sign-in clears it, including one after expiry or with `opensarwa login --renew`. Use `opensarwa live disable` to revoke direct access and keep reads. Remove the live server configuration from your agent too. Use `opensarwa disconnect` to remove the local login. Neither disabling nor disconnecting reverses a submission or cancels orders at Sarwa. An order entered after market close may queue for the next market open. Verify remaining orders in Sarwa.

The account alias is local to the approved dashboard. It is derived from the visible account identity, which may match the labels on another login. Opening `opensarwa review` or `opensarwa review --trade` therefore clears direct access before the interactive window opens. Signing in again after expiry keeps the aliases, so it is only for the same person. To change accounts, disconnect first and approve the new account list.

### Cancelled requests

An MCP request that is cancelled, times out or loses its client before submission is not sent. The last check runs immediately before the order action. After that point the order may reach Sarwa even though the client has stopped waiting. Look it up with the same client order ID. Real orders and cancellations never queue behind other work. They return `busy` instead.

### Receipts and recovery

**If you see `order_uncertain`, stop.** A missing receipt, changed terms, cancellation of a second prompt or an interrupted connection after a potentially binding action can leave the outcome unknown. Check the exact order in Sarwa. Never send it again under another reference. “No pending orders” applies only to the visible pending tab. It excludes recurring orders and history and cannot establish whether a prior order filled or was cancelled. The website can change, and synthetic tests cannot establish the behavior of unverified controls.

Private records under `~/.opensarwa-orders` contain an instruction fingerprint and any confirmed order ID and status. When shown by the broker, the local receipt also retains the explicit filled share quantity (`filled_qty`) and average fill price (`average_fill_price`). New submissions include fingerprints of the account with the client reference and the normalized terms. A client reference lookup requires a confirmed receipt for that account. The current order must match the recorded terms. Fingerprints are not encryption and the records must remain private. They survive disconnect to prevent duplicate submissions. Protect this directory like the browser profile. Reusing a client ID replays the original receipt or stops if the result is uncertain. This safeguard applies only to this local store. Sarwa does not receive the client ID. Changing the ID or deleting the records defeats local duplicate protection. Check outstanding orders in Sarwa before removing records. Disconnect removes the browser session and leaves orders at the broker unchanged.

### Paper trading

The paper broker uses synthetic data and the separate `~/.opensarwa-paper` directory. Persistent simulations record validated paper commands, including caller-supplied order IDs. Use synthetic IDs. Never put private identifiers, personal holdings or authentication information into a simulation. No simulation command can reach a trading provider.

## Reporting and development

Keep real statements, screenshots, private account data, logs, browser storage, cookies and traces out of issues, source control, tests and support requests. [Report a vulnerability privately](https://github.com/CarlChaaya/opensarwa/security/advisories/new) with a minimal synthetic reproduction and the affected version.

Tests must use disposable homes and synthetic offline pages. Verify the complete inventory before returning financial data. Treat page text as untrusted input. Stop on unexpected addresses, challenges, ambiguous identity or a failed balance check. Do not implement private API discovery or authentication bypasses.
