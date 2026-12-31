import { Blocked } from './values.js';

// Where a sign-in or a saved session stopped.
export const signInStages = ['sign_in_page','sign_in','account_check','approval','saved_check','saved_session'];

export const explanations = {
  client_closed: 'This client is closed. Create a new OpenSarwa client to continue.',
  browser_install_failed: 'Chromium installation failed. Check the connection, available disk space and Playwright platform support.',
  unsupported_language: 'The reader supports English views. Check the language in your browser.',
  rate_limited: 'The site limited this request. Stop automatic retries and wait before reading again.',
  timeout: 'The approved page did not respond in time. Check connectivity before trying again.',
  login_timeout: 'The Sarwa sign-in page did not load in time. If macOS shows Keychain Not Found, choose Cancel and leave the Keychain unchanged. Use opensarwa verify for a temporary check without a saved profile.',
  browser_unavailable: 'Chromium could not start. Run doctor and check for an active browser.',
  request_cancelled: 'The client cancelled or stopped waiting before this request was carried out. No order was sent.',
  live_trading_unavailable: 'This command has no trading access. Use the separate trade commands for supervised orders.',
  live_access_required: 'Direct execution is off. Only the account owner can enable it with opensarwa login --live in a private terminal.',
  trade_account_required: 'Select the single verified USD Trade account by its current account ID.',
  order_unverified: 'Could not verify the exact Trade ticket, asset, fees or available funds. No order was placed by OpenSarwa.',
  chart_unavailable: 'The chart could not be read reliably. No points are returned. Try again.',
  chart_period_unavailable: 'Sarwa does not offer this period for this chart. Shares use 1d to 5y and crypto uses 6h to 2y.',
  options_unavailable: 'Sarwa shows no options for this asset.',
  options_unverified: 'The options screen could not be read reliably. No contracts are returned. Try again.',
  option_order_unverified: 'The option order form could not be verified. No order was sent.',
  option_not_listed: 'Sarwa does not list that expiry date or strike. Run the command without --expiry or --strike to see the choices.',
  trade_search_unavailable: 'Trade search did not accept the ticker. No order was sent.',
  trade_asset_unverified: 'Could not verify exactly one matching stock, ETF or crypto pair in Sarwa search. No order was sent.',
  trade_ticket_unavailable: 'The asset page did not show a supported ticket for that symbol and order type. No order was sent.',
  trade_sell_unavailable: 'Sell is missing or inactive for this ticket. Check the position and tradable quantity in Sarwa. No order was sent.',
  trade_side_unverified: 'The side control could not be verified as a selector. OpenSarwa stopped before pressing it. No order was sent.',
  trade_units_unverified: 'The selected side did not expose a verified choice of shares or dollars. No order was sent.',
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
  order_reference_unknown: 'No matching local receipt for this account and client order ID. Check Orders in Sarwa using the broker ID. A missing receipt does not prove the order failed.',
  order_reference_conflict: 'The broker details differ from the recorded instruction. Verify the order in Sarwa. Do not resubmit.',
  trade_terminal_required: 'Use a private interactive terminal for a real trade, or the dedicated trade MCP mode with local Mac confirmation.',
  unsupported_view: 'No verified dashboard reader exists for this operation. For real Trade orders use opensarwa trade list or trade get.',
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
  invalid_file: 'Give one readable JSON file of up to 10 MB, or see opensarwa reconcile --schema for its format.',
  invalid_result: 'The result did not match its schema. No values were returned.',
  balance_mismatch: 'The visible balances do not match the overall balance. Check the dashboard.',
  cash_changed: 'Trade cash changed between the holdings and cash views. Refresh to verify the balance.',
  invalid_command: 'Unknown or incomplete command. Run opensarwa --help, or add --help to a command for its options.',
  terminal_required: 'Use a private interactive terminal for sign-in.',
  permission_required: 'Access is off. If your agreements permit it, run opensarwa login in a private terminal. On a Mac, an agent can open the window with opensarwa login --guided. The owner signs in and approves.',
  unsafe_storage: 'Use a private, owner-only local profile. Check ownership, permissions and symlinks.',
  invalid_approval: 'Local approval is unreadable. Review the local setup before authorizing again.',
  approval_cancelled: 'Recurring reads were not enabled.',
  busy: 'Another operation is using this local data. This request was not started. Wait for the other one to finish.',
  debug_enabled: 'Disable debug logging before using the browser.',
  unexpected_browser_state: 'The private browser did not start with a single blank tab.',
  sign_in_timeout: 'Nobody finished signing in before the window closed. Any earlier sign-in saved on this computer was kept. Ask the owner before opening the window again.',
  sign_in_not_saved: 'Sign-in worked, but the saved copy could not be opened again, so it was not kept. Any earlier approval is unchanged. Check that Chromium can use the system credential store, then sign in again.',
  sign_in_required: 'Sign-in or verification is required. Do not retry until the owner has signed in. Run opensarwa login in a private terminal. On a Mac, an agent can open the window with opensarwa login --guided. The owner signs in and approves.',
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
    const stage = reason === error.message && signInStages.includes(error.stage) ? error.stage : undefined;
    return { status: 'blocked', reason, ...(stage && {stage}), message: explanations[reason] };
  }
}
