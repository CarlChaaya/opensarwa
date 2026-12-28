import { Blocked } from './values.js';

export const explanations = {
  client_closed: 'This client is closed. Create a new OpenSarwa client to continue.',
  browser_install_failed: 'Chromium installation failed. Check the connection, available disk space and Playwright platform support.',
  unsupported_language: 'The reader supports English views. Check the language in your browser.',
  rate_limited: 'The site limited this request. Stop automatic retries and wait before reading again.',
  timeout: 'The approved page did not respond in time. Check connectivity before trying again.',
  login_timeout: 'The Sarwa sign-in page did not load in time. If macOS shows Keychain Not Found, choose Cancel and leave the Keychain unchanged. Use opensarwa verify for a temporary check without a saved profile.',
  browser_unavailable: 'Chromium could not start. Run doctor and check for an active browser.',
  live_trading_unavailable: 'This command has no trading access. Use the separate trade commands for supervised orders.',
  trade_account_required: 'Select the single verified USD Trade account by its current account ID.',
  order_unverified: 'Could not verify the exact Trade ticket, asset, fees or available funds. No order was placed by OpenSarwa.',
  trade_search_unavailable: 'Trade search did not accept the ticker. No order was sent.',
  trade_asset_unverified: 'Could not verify exactly one matching stock or ETF in Sarwa search. No order was sent.',
  trade_ticket_unavailable: 'The asset page did not show a supported ticket for that symbol and order type. No order was sent.',
  trade_amount_unverified: 'Could not verify the entered amount in the Trade ticket. No order was sent.',
  trade_estimate_unverified: 'The ticket did not show a verified price, share estimate, fee and buying power. No order was sent.',
  trade_price_unverified: 'Could not verify the quoted price on the ticket. No order was sent.',
  trade_shares_unverified: 'Could not verify the estimated share quantity. No order was sent.',
  trade_fee_unverified: 'Could not verify a single fee on the ticket. No order was sent.',
  trade_buying_power_unverified: 'Could not verify buying power on the ticket. No order was sent.',
  order_changed: 'The reviewed order changed or expired. No confirmation was sent.',
  trade_declined: 'The local operator declined or did not approve the exact order.',
  order_uncertain: 'An order may have been sent. Do not retry with another ID. Check Orders in Sarwa before taking any further action.',
  invalid_order_record: 'The local order record is unreadable. Check Orders in Sarwa. Do not submit again.',
  trade_terminal_required: 'Use a private interactive terminal for a real trade, or the dedicated trade MCP mode with local Mac confirmation.',
  unsupported_view: 'No verified dashboard reader exists for this operation.',
  invalid_paper_book: 'Cannot replay the simulation. Check the local paper book.',
  paper_limit: 'The simulation has reached its 2,000-event limit. Start a new paper book.',
  order_closed: 'This simulated order is no longer open. Check its fills.',
  order_conflict: 'The client order ID is already in use for different instructions.',
  order_not_found: 'Check the simulated order ID using paper orders list.',
  order_too_small: 'The simulated notional rounds to zero cents.',
  insufficient_cash: 'The simulated account lacks sufficient buying power.',
  insufficient_shares: 'The simulated account has insufficient unreserved shares.',
  account_not_found: 'Choose an account ID returned by accounts list under the current approval.',
  invalid_arguments: 'Check the operation parameters with --schema or --help.',
  invalid_result: 'The result did not match its schema. No values were returned.',
  balance_mismatch: 'The visible balances do not match the overall balance. Check the dashboard.',
  cash_changed: 'Trade cash changed between the holdings and cash views. Refresh to verify the balance.',
  invalid_command: 'Run opensarwa --help to see the accepted commands.',
  terminal_required: 'Use a private interactive terminal for sign-in.',
  permission_required: 'Access is off. If your agreements permit it, run opensarwa login in a private terminal.',
  unsafe_storage: 'Use a private, owner-only local profile. Check ownership, permissions and symlinks.',
  invalid_approval: 'Local approval is unreadable. Review the local setup before authorizing again.',
  approval_cancelled: 'Recurring reads were not enabled.',
  busy: 'Another operation may be using the profile. Wait for it to finish.',
  debug_enabled: 'Disable debug logging before using the browser.',
  unexpected_browser_state: 'The private browser did not start with a single blank tab.',
  sign_in_required: 'Sign-in or verification is required. Run opensarwa login in a private terminal.',
  unverified_address: 'The displayed address is outside the approved dashboard scope.',
  unverified_layout: 'A supported visible account inventory could not be verified.',
  incomplete_inventory: 'The account inventory is ambiguous or incomplete.',
  duplicate_account: 'Two accounts have the same identity. No values were returned.',
  identity_unverified: 'A displayed product or account identity could not be verified.',
  balance_unverified: 'An account balance or currency could not be verified.',
  inventory_changed: 'The approved account list could not be matched. Review it privately before running opensarwa login --renew.',
  unavailable: 'The operation failed. Check the private profile, Chromium installation and connection.'
};

export async function run(task) {
  try { return await task(); }
  catch (error) {
    const reason = error instanceof Blocked && Object.hasOwn(explanations, error.message) ? error.message : 'unavailable';
    return { status: 'blocked', reason, message: explanations[reason] };
  }
}
