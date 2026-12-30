import { Blocked } from './values.js';

export const portfolioPeriods = ['1w','1m','3m','ytd','1y','all'];
export const pricePeriods = ['6h','1d','24h','1w','1m','3m','1y','2y','5y'];

// Sarwa draws charts as pictures and shows the exact figures of the point under
// the pointer in read-only fields. Return only those fields and the chart's
// position. "settle" waits for two painted frames that show the same figures.
async function look({kind, period, settle, original}) {
  if (location.origin !== 'https://www.sarwa.co' ||
      !(kind === 'price' ? /^\/trade\/asset\/[A-Z.-]+$/ : /^\/trade$/).test(location.pathname)) return {error:true};
  const visible = el => el.checkVisibility({ opacityProperty:true, visibilityProperty:true }) && el.getClientRects().length;
  if ([...document.querySelectorAll('input[type=password],input[autocomplete~="one-time-code" i],[role=dialog]')].some(visible)) return {error:true};
  // Earlier screens stay mounted underneath, so everything must be on top.
  const top = el => {
    const { x,y,width,height } = el.getBoundingClientRect();
    return width > 0 && el.contains(document.elementFromPoint(x + width/2,y + height/2));
  };
  const role = kind === 'price' ? 'radio' : 'tab';
  const groups = [...document.querySelectorAll(kind === 'price' ? '[role=radiogroup]' : '[role=tablist]')].filter(group =>
    (kind === 'price' ? /^chart period$/i.test(group.ariaLabel?.trim()) :
      [...group.querySelectorAll('[role=tab]')].some(tab => tab.innerText.trim() === 'YTD')) && visible(group));
  if (groups.length !== 1) return groups.length ? {error:true} : false;
  const controls = [...groups[0].querySelectorAll('[role=' + role + ']')];
  const names = controls.map(el => el.innerText.trim().toLowerCase());
  const control = controls[names.indexOf(period)];
  if (!control) return names.every(Boolean) && names.length > 3 ? {missing:true} : false;
  const chosen = control.matches(kind === 'price' ? '[aria-checked=true]' : '[aria-selected=true]');
  if (!settle) {
    if (chosen) return {ready:true};
    if (!original) return control;
    if (control !== original || !top(control) || control.closest('a,form')) return {error:true};
    control.click();
    return {clicked:true};
  }
  if (!chosen) return false;
  const edge = groups[0].getBoundingClientRect().top;
  const canvas = [...document.querySelectorAll('canvas')].map(el => el.getBoundingClientRect()).filter(box =>
    box.width > 250 && box.height > 90 && box.bottom <= edge + 4 && box.top > edge - 420 &&
    (kind === 'portfolio' || box.bottom > edge - 130)).at(-1);
  if (!canvas) return false;
  const values = () => [...document.querySelectorAll('input[readonly]')].filter(el => {
    const box = el.getBoundingClientRect();
    return visible(el) && box.width > 2 && box.top > canvas.top - 130 && box.top < edge && (kind === 'portfolio' || top(el));
  }).map(el => el.value.trim());
  const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  let shown = values(), same = false;
  for (let i = 0; i < 12 && !same; i++) {
    await frame();
    const next = values();
    same = JSON.stringify(next) === JSON.stringify(shown);
    shown = next;
  }
  // The press that starts reading a price chart must land on the chart only. A
  // control can cover that place while the chart loads.
  const under = document.elementFromPoint(canvas.x + 2,canvas.y + canvas.height/2);
  if (under?.closest('button,[role=button],a,form')) return false;
  return {same,values:shown,box:[canvas.x,canvas.y + canvas.height/2,canvas.width]};
}

const months = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');
function day(month, date, year) {
  const value = (year.length === 2 ? '20' : '') + year + '-' + String(months.indexOf(month.toUpperCase()) + 1).padStart(2,'0') + '-' + date.padStart(2,'0');
  return !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value) ? value : null;
}
function usd(text) {
  const match = /^(-?)\$ ?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?)$/.exec(text);
  return match ? {amount:match[1] + match[2].replaceAll(',',''),currency:'USD'} : null;
}

// Null while the pointer shows no single, complete point.
export function chartPoint(kind, values) {
  if (kind === 'price') {
    const price = usd(values[0] ?? ''), label = values[2] ?? '';
    const dated = /^([A-Z]{3}) (\d{1,2}), (\d{4})(?:, ([0-2]\d:[0-5]\d))?$/i.exec(label);
    const timed = /^([0-2]\d:[0-5]\d)(?: ([A-Z][A-Z -]*))?$/i.exec(label);
    if (!price || price.amount.startsWith('-') || !(dated || timed)) return null;
    if (timed) return {time:timed[1],price};
    const date = day(dated[1],dated[2],dated[3]);
    return date && {date,...(dated[4] && {time:dated[4]}),price};
  }
  // The headline repeats the balance and date shown beside the pointer.
  const [headline,,,when,label,balance,earnings] = values;
  const parts = /^([A-Z]{3}) (\d{1,2}), (\d{2}|\d{4})$/i.exec(label ?? '');
  if (values.length !== 7 || when !== label || headline !== balance || !parts) return null;
  const point = {date:day(...parts.slice(1)),balance:usd(balance),earnings:usd(earnings)};
  return Object.values(point).every(Boolean) ? point : null;
}

export async function readChart(page, kind, period, timeout = 12_000) {
  const failed = () => new Blocked('chart_unavailable');
  // waitForFunction does not poll again after an async check, so poll here.
  async function shown(args) {
    for (const until = performance.now() + timeout;;) {
      const handle = await page.evaluateHandle(look,args);
      if (handle.asElement() || await handle.jsonValue()) return handle;
      await handle.dispose();
      if (performance.now() > until) throw failed();
      await page.waitForTimeout(200);
    }
  }
  const control = await shown({kind,period});
  try {
    const state = control.asElement() ? await page.evaluate(look,{kind,period,original:control}) : await control.jsonValue();
    if (state?.missing) throw new Blocked('chart_period_unavailable');
    if (!state?.clicked && !state?.ready) throw failed();
  } finally { await control.dispose(); }
  const ready = await shown({kind,period,settle:true}), first = await ready.jsonValue();
  await ready.dispose();
  if (first.error) throw failed();
  const [x,y,width] = first.box, seen = new Map(), moved = new Set(), key = point => [point.date,point.time].filter(Boolean).join(' ');
  async function at(offset) {
    await page.mouse.move(x + offset,y);
    for (let i = 0; i < 4; i++) {
      const view = await page.evaluate(look,{kind,period,settle:true});
      if (!view || view.error || view.box[0] !== x || view.box[2] !== width) throw failed();
      const point = view.same && chartPoint(kind,view.values);
      if (!point) continue;
      const name = key(point), known = seen.get(name);
      if (known && JSON.stringify(known.point) !== JSON.stringify(point)) moved.add(name);
      if (moved.size > 1) throw failed();
      seen.set(name,{point,offset:Math.max(offset,known?.offset ?? 0)});
      return name;
    }
    return null;
  }
  // Halve each gap until both ends show the same point or touch.
  async function between(low, high, from, to) {
    if (high - low <= 1 || (from && from === to)) return;
    const middle = Math.floor((low + high)/2), name = await at(middle);
    await between(low,middle,from,name);
    await between(middle,high,name,to);
  }
  const last = Math.floor(width) - 1;
  let pressed = false;
  try {
    await page.mouse.move(x + 2,y);
    if (kind === 'price') { await page.mouse.down(); pressed = true; await page.waitForTimeout(400); }
    const from = await at(0), to = await at(last);
    if (!from && !to) throw failed();
    // Start from fixed steps so that no gap between equal labels is skipped.
    let low = 0, name = from;
    for (let next = 16; next < last; next += 16) {
      const label = await at(next);
      await between(low,next,name,label);
      low = next; name = label;
    }
    await between(low,last,name,to);
  } finally {
    if (pressed) await page.mouse.up();
    await page.mouse.move(2,2);
  }
  const points = [...seen.values()].sort((a,b) => a.offset - b.offset).map(entry => entry.point);
  // One date must always show the same figures. Only the latest point is live
  // and can move while the chart is read. Its newest figures are kept.
  if (moved.size && !moved.has(key(points.at(-1)))) throw failed();
  if (points.length < 2 || points.some((point,i) => i && point.date && key(point) <= key(points[i - 1]))) throw failed();
  return points;
}
