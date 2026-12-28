import { setTimeout as delay } from 'node:timers/promises';
import { Blocked, accountAlias } from './values.js';
import { investActivity, investPositions } from './invest.js';

const detail = '/home/invest/account-detail';
const portfolio = '/home/invest/portfolio-detail';

// The site opens these panels in the same document. Never create a URL
// containing a private identifier, accept a link or navigate to a detail URL.
function check(page, path) {
  const url = new URL(page.url());
  if (url.pathname === '/login') throw new Blocked('sign_in_required');
  if (url.origin !== 'https://www.sarwa.co' || url.pathname !== path || url.hash) {
    throw new Blocked('unverified_address');
  }
  return url;
}

// Read only the active panel's fields. Never return an account number or title.
function fields({mode, path}) {
  if (location.origin !== 'https://www.sarwa.co' || location.pathname !== path || location.hash) return false;
  const visible = e => !e.closest('[hidden],[aria-hidden=true],input,textarea,select,[contenteditable],script,style,svg') &&
    e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length;
  if ([...document.querySelectorAll('input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i]')]
    .some(e => e.checkVisibility() && e.getClientRects().length)) return { auth:true };
  if ([...document.querySelectorAll('[aria-busy=true],[role=progressbar]')].some(visible)) return false;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let content = '';
  while (walker.nextNode()) {
    const el = walker.currentNode;
    if (visible(el.parentElement)) content += ' ' + el.data;
  }
  const text = content.replace(/\s+/g,' ').trim();
  if (mode === 'stats') {
    const stats = /Account Stats .*?Net Deposits ([-+]?)\s*\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\b.*?Portfolio Details/i.exec(text);
    if (stats) return { deposits:(stats[1] === '-' ? '-' : '') + stats[2].replaceAll(',', '') };
    return false;
  }
  if (mode === 'positions') {
    const current = /Current positions (?:Current positions )?([A-Z]{1,6} .+?USD Cash \(in USD\) [\d.]+ ?% ?\| ?\$ ?[\d,.]+)(?: |$)/i.exec(text);
    return current && current[1].includes('Market Value') ? { tokens:[current[1]] } : false;
  }
  const rows = /Transactions (?:Transactions )?([A-Z][a-z]{2} \d{1,2}, \d{4} .+)/i.exec(text)?.[1];
  const dated = rows?.match(/^.+\$ ?[\d,.]+/)?.[0];
  return dated ? { tokens:[dated] } : false;
}

async function panel(page, mode) {
  const path = mode === 'positions' ? portfolio : detail;
  const handle = await page.waitForFunction(fields, {mode,path}, { timeout:5_000, polling:200 });
  let data = await handle.jsonValue();
  await handle.dispose();
  // The activity screen renders the newest group before older groups.
  // Require a settled list. Never request another page or merge two reads.
  if (mode === 'activity' && !data.auth) {
    let stable = 0;
    for (let i = 0; i < 18 && stable < 7; i++) {
      await delay(300);
      const next = await page.evaluate(fields, {mode,path});
      if (next.auth) throw new Blocked('sign_in_required');
      stable = next && next.tokens[0] === data.tokens?.[0] ? stable + 1 : 0;
      data = next;
    }
    if (stable < 7) {
      check(page, path);
      return { tokens:[] };
    }
  }
  check(page, path);
  if (data.auth) throw new Blocked('sign_in_required');
  return data;
}

export async function readPortfolio(page, account, key, scope = 'snapshot') {
  check(page, '/home');
  const cards = await page.getByRole('button', { name:/^.{1,120} Risk [1-7]\/7 Account Balance Earnings [-+]?\$/i }).all();
  let selected;
  for (const card of cards) {
    // Read the current labels in one call. A re-render between count() and
    // innerText() could otherwise leave us waiting for a vanished heading.
    const headings = await card.getByRole('heading').allInnerTexts();
    if (headings.length !== 1) continue;
    const name = headings[0].replace(/\s+/g, ' ').trim();
    if (accountAlias('Invest', name, key) === account.alias) {
      if (selected) throw new Blocked('duplicate_account');
      selected = card;
    }
  }
  if (!selected) throw new Blocked('inventory_changed');
  const click = async (role, name) => page.getByRole(role, { name, exact:true }).click({ timeout:3_000 });
  try {
    await selected.click({ timeout:3_000 });
    const stats = await panel(page, 'stats');
    account.net_deposits = { amount:stats.deposits, currency:'USD' };
    const source = check(page, detail);
    if (!source.search) throw new Blocked('inventory_changed');
    if (scope === 'details') return;
    const transactions = async () => {
      await click('tab', 'transactions');
      if (check(page, detail).search !== source.search) throw new Blocked('inventory_changed');
      const data = await panel(page, 'activity');
      if (check(page, detail).search !== source.search) throw new Blocked('inventory_changed');
      account.activity = investActivity(data.tokens);
    };
    if (scope === 'activity') return await transactions();
    await click('button', 'View details');
    await page.waitForURL(url => url.pathname === portfolio, { timeout:4_000 });
    const current = check(page, portfolio);
    if (current.search !== source.search) throw new Blocked('inventory_changed');
    await click('tab', 'current_positions');
    const positions = investPositions((await panel(page, 'positions')).tokens);
    if (check(page, portfolio).search !== source.search) throw new Blocked('inventory_changed');
    if (positions) Object.assign(account, positions);
    if (scope === 'positions') return;
    // Sarwa can leave the previous panel's identically named button
    // mounted underneath this one. Only the top control is actionable.
    const back = page.getByRole('button', { name:'Go Back', exact:true });
    const active = await back.evaluateAll(buttons => buttons.flatMap((button, i) => {
      const { x,y,width,height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width/2,y + height/2)) ? [i] : [];
    }));
    if (active.length !== 1) return;
    await back.nth(active[0]).click({ timeout:3_000 });
    await page.waitForURL(url => url.href === source.href, { timeout:4_000 });
    await transactions();
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    const url = new URL(page.url());
    if (!['/home',detail,portfolio].includes(url.pathname)) throw new Blocked('unverified_address');
    check(page, url.pathname);
    // The verified overview remains useful if detail controls are missing.
  }
}
