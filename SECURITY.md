# Security and privacy

## Trust boundary

OpenSarwa is an independent local connector. Access begins disconnected. An owner's approval cannot grant provider permission. Check the agreements applicable to your accounts, automated access, stored sessions, data use and intended host. Keep access disabled if permission is unclear.

The browser has the full rights of the signed-in account. The default MCP server restricts dashboard automation to visible reads. Supervised trading requires a separate command, client or server. A website can still load resources, make background requests or follow a redirect before the connector rejects it. A dedicated profile and MCP read-only annotations cannot enforce provider-side restrictions.

Use a private OS account on a computer you control. Enter sign-in details and verification codes only in the dedicated browser on Sarwa's site. Never paste credentials, session material or codes into an assistant. The interactive review browser has normal account rights. Sign-in, review and disconnect are local operator commands.

## Storage and revocation

Interactive `opensarwa login` and `opensarwa verify` install the matching Playwright Chromium build if it is missing. No agent tool can start a download or a login. Use `opensarwa verify` for a one-time check in a [nonpersistent browser context](https://playwright.dev/docs/api/class-browsercontext). It leaves any approved profile alone and returns verification results only. On macOS, cancel an unexpected Keychain prompt and avoid [resetting your default Keychain](https://support.apple.com/en-euro/guide/keychain-access/kyca2429/mac).

The private directory `~/.opensarwa` contains an approval, inventory fingerprint, alias key, operation lock and a dedicated Chromium profile. Chromium can retain session material and site caches. Plain login checks any existing approval first. `verify --saved` checks a saved session without opening a login window. `login --renew` stages a fresh profile in the inactive slot (`browser` or `browser-next`). A successful approval atomically changes the active slot. A cancelled replacement discards the staged profile. A process interruption can leave an inactive slot until cleanup.

Keep the directory outside backups, synchronization, project files and logs. Stop using the connector and run `opensarwa disconnect` when access should end. Local disconnect removes both slots, including interrupted setup state. Sign out or revoke the session with the provider separately.

Read MCP servers and Node.js clients created with `createClient()` can reuse up to eight validated answers for up to 10 seconds after retrieval within a single approved session. A verified portfolio may answer narrower portfolio, cash, positions and activity requests. Only the requested fields and account scope are returned. Date-filtered activity requires enough rows and verified coverage for the requested filters and limit. Trading clients and the legacy snapshot always read fresh data.

A cache hit rechecks local approval. Changes at the provider, including sign-out and changes to the account list, can go undetected during that window. Use `refresh: true` to recheck the dashboard and inventory. Refreshes, failed reads and uncertain reconciliations discard cached answers.

Between requests the browser leaves the dashboard and waits on a blank page. A short-lived empty `idle` file signals that another process can request the browser to close. The profile remains locked until Chromium exits. Disconnect clears local access when it succeeds. If an active read returns `busy` to disconnect, let the read finish and retry disconnect.

CLI output and MCP results can contain private financial data. Use an approved host, restrict the available tools and disable logging of results. The reader writes no balance history, traces, screenshots or page dumps. It never takes a custom URL or selector. Errors use fixed descriptions. The host and terminal can independently record what they receive.

`opensarwa doctor --trade` uses your saved session to check the Trade and Orders views. Its report covers compatibility and timings without displaying balance amounts or order IDs. Treat the report as private because it can reveal which checks succeeded and whether pending orders are visible. A successful check cannot establish broker acceptance.

Order drafts are local calculations. They do not open a browser, access an account or submit orders. Command arguments may appear in shell history and agent conversations. Only a local operator can open `review --trade`. The window has full account rights.

### Supervised trading

**Real order submission and cancellation have not been verified with the broker.** `trade submit` and `trade cancel` can send real instructions using the saved browser session. Only use this mode if your agreement permits automated trading. The experimental connector follows visible Trade controls, requires one approved Trade account, checks order fields and asks the owner to confirm each real instruction locally. Preview enters the order terms and stops before a submission control. An on-page Buy or Sell button can itself place the order. A second review requires its own confirmation.

**If you see `order_uncertain`, stop.** A missing receipt, changed terms, cancellation of a second prompt or an interrupted connection after a potentially binding action can leave the outcome unknown. Check the exact order in Sarwa. Never send it again under another reference. “No pending orders” applies only to the visible pending tab. It excludes recurring orders and history and cannot establish whether a prior order filled or was cancelled. The website can change, and synthetic tests cannot establish the behavior of unverified controls.

Use only a trusted device and client. The terminal confirmation protects against accidental submissions. It cannot defend against software controlling the computer, terminal or browser. The separate `mcp --trade` mode requires a native Mac confirmation for writes. A caller cannot supply approval in a tool argument. Never enable trading for untrusted agents.

Private records under `~/.opensarwa-orders` contain an instruction fingerprint and any confirmed order ID and status. When shown by the broker, the local receipt also retains the explicit filled share quantity (`filled_qty`) and average fill price (`average_fill_price`). New submissions include fingerprints of the account with the client reference and the normalized terms. A client reference lookup requires a confirmed receipt for that account. The current order must match the recorded terms. Fingerprints are not encryption and the records must remain private. They survive disconnect to prevent duplicate submissions. Protect this directory like the browser profile. Reusing a client ID replays the original receipt or stops if the result is uncertain. This safeguard applies only to this local store. Sarwa does not receive the client ID. Changing the ID or deleting the records defeats local duplicate protection. Check outstanding orders in Sarwa before removing records. Disconnect removes the browser session and leaves orders at the broker unchanged.

The paper broker uses synthetic data and the separate `~/.opensarwa-paper` directory. Persistent simulations record validated paper commands, including caller-supplied order IDs. Use synthetic IDs. Never put private identifiers, personal holdings or authentication information into a simulation. No simulation command can reach a trading provider.

## Reporting and development

Keep real statements, screenshots, private account data, logs, browser storage, cookies and traces out of issues, source control, tests and support requests. [Report a vulnerability privately](https://github.com/CarlChaaya/opensarwa/security/advisories/new) with a minimal synthetic reproduction and the affected version.

Tests must use disposable homes and synthetic offline pages. Verify the complete inventory before returning financial data. Treat page text as untrusted input. Stop on unexpected addresses, challenges, ambiguous identity or a failed balance check. Do not implement private API discovery or authentication bypasses.
