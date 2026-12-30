# Troubleshooting

Run `opensarwa doctor` first. It checks the setup without reading balances.

**What does “ownership unverified” mean?** OpenSarwa recognized the product but couldn't confirm whether it is an individual, joint or corporate account. Check the account in Sarwa before approving access. If you're unsure, close the window.

**Prefer to download the package?** Get it from the [release page](https://github.com/CarlChaaya/opensarwa/releases/tag/v0.4.0-rc.22), which also has checksums and build verification instructions. Then run this command.

```sh
npm install --global --ignore-scripts ~/Downloads/opensarwa-0.4.0-rc.22.tgz
```

**Upgrading?** Install the new version and restart your agent. Your saved sign-in keeps working while it is valid.

| Symptom | What to do |
| --- | --- |
| `npm: command not found` | Install Node.js LTS, then reopen Terminal. |
| `opensarwa: command not found` | Reopen Terminal or run `export PATH="$(npm prefix -g)/bin:$PATH"`. |
| Installation says `EACCES` | Add `--prefix "$HOME/.local"` after `--global` in the install command. Then run `export PATH="$HOME/.local/bin:$PATH"`. |
| The agent cannot find the tool | Regenerate its configuration, check the selected mode and restart the app. Node upgrades can change paths. |
| `permission_required` or `sign_in_required` | Sign in privately after checking permission. A configured profile alone cannot prove the session is valid. Sarwa decides how long a sign-in lasts. OpenSarwa waits for the site to renew it, but cannot extend it. |
| `live_access_required` | Direct access is off for this login. Use [supervised trading](trading.md#supervised-trading) for per-order confirmation or review [direct access](trading.md#direct-live-trading) privately. |
| `browser_unavailable` | Run `opensarwa browser install`, then `opensarwa doctor`. Linux may also require [Playwright system libraries](https://playwright.dev/docs/browsers#install-system-dependencies). |
| macOS displays “Keychain Not Found” | Choose **Cancel**. Do not reset your Keychain. A saved sign-in needs a working macOS credential store. For a check that skips saved credentials, use `opensarwa verify`. |
| `busy` | This request was not started. Wait for the other operation to finish and close any review window. |
| `request_cancelled` | Your app cancelled or stopped waiting before an order was sent. No order was placed. |
| `login_timeout` | Check whether the Sarwa sign-in page opened. If Chromium is waiting for a system prompt, follow the Keychain guidance above. |
| `rate_limited` or `timeout` | Pause requests and check connectivity. Avoid automatic retries. |
| `inventory_changed` or `duplicate_account` | Check for renamed, added or indistinguishable accounts. Use `opensarwa login --renew` only after verifying the list and ownership. |
| Holdings, cash or activity `unknown` in Invest | Run `opensarwa verify --saved` and look for `issues`. Try once more. If the same `stage` and `reason` return, [report them](https://github.com/CarlChaaya/opensarwa/issues/new?template=bug.yml). They contain no account details. |
| `balance_mismatch`, `unverified_layout` or `unverified_address` | Stop and compare the intended English dashboard privately. Never share screenshots or credentials. |

To uninstall, disconnect first, remove agent settings, then run `npm uninstall --global opensarwa` (include `--prefix "$HOME/.local"` if you used it at install time). The separate paper book can be archived independently.
