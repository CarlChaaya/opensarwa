import { Blocked } from './values.js';

export const portfolioPeriods = ['1w','1m','3m','ytd','1y','all'];
export const pricePeriods = ['6h','1d','24h','1w','1m','3m','1y','2y','5y'];

// Sarwa draws charts as pictures and shows the exact figures of the point under
// the pointer in read-only fields. Return only those fields and the chart's
// position. "settle" waits for two painted frames that show the same figures.
async function look({kind, period, settle, original, current}) {
  if (location.origin !== 'https://www.sarwa.co' ||
      !{price:/^\/trade\/asset\/[A-Z.-]+$/,portfolio:/^\/trade$/,invest:/^\/home\/invest\/account-detail$/}[kind].test(location.pathname)) return {error:true};
  const visible = el => el.checkVisibility({ opacityProperty:true, visibilityProperty:true }) && el.getClientRects().length;
  // Earlier screens stay mounted underneath, so everything must be on top.
  const top = el => {
    const { x,y,width,height } = el.getBoundingClientRect();
    return width > 0 && el.contains(document.elementFromPoint(x + width/2,y + height/2));
  };
  const role = kind === 'price' ? 'radio' : 'tab';
  const groups = [...document.querySelectorAll(kind === 'price' ? '[role=radiogroup]' : '[role=tablist]')].filter(group =>
    (kind === 'price' ? /^chart period$/i.test(group.ariaLabel?.trim()) :
      [...group.querySelectorAll('[role=tab]')].some(tab => tab.innerText.trim() === 'YTD')) && visible(group));
  if ([...document.querySelectorAll('input[type=password],input[autocomplete~="one-time-code" i]')].some(visible)) return {error:true};
  // An Invest account opens in a dialog of its own, and its chart comes later.
  // No other dialog may be open.
  const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(visible);
  if (kind === 'invest' && !groups.length) return false;
  if (dialogs.some(el => kind !== 'invest' || !el.contains(groups[0]))) return {error:true};
  if (groups.length !== 1) return groups.length ? {error:true} : false;
  if (kind === 'invest' && !settle) groups[0].scrollIntoView({block:'end',behavior:'instant'});
  // The panel can still be sliding into place.
  if (!original && !settle && !current) {
    const place = () => { const {x,y} = groups[0].getBoundingClientRect(); return x + ' ' + y; };
    const now = place();
    await new Promise(done => setTimeout(done,150));
    if (place() !== now) return false;
  }
  const controls = [...groups[0].querySelectorAll('[role=' + role + ']')];
  const names = controls.map(el => el.innerText.trim().toLowerCase());
  const active = kind === 'price' ? '[aria-checked=true]' : '[aria-selected=true]';
  if (current) return {selected:names[controls.findIndex(el => el.matches(active))]};
  const control = controls[names.indexOf(period)];
  if (!control) return names.every(Boolean) && names.length > 3 ? {missing:true} : false;
  const chosen = control.matches(active);
  if (!settle) {
    if (chosen) return {ready:true};
    if (!original) return control;
    if (control !== original || !top(control) || control.closest('a,form')) return {error:true};
    control.click();
    return {clicked:true};
  }
  if (!chosen) return false;
  const {top:edge,left,right} = groups[0].getBoundingClientRect();
  const canvas = [...document.querySelectorAll('canvas')].map(el => el.getBoundingClientRect()).filter(box =>
    box.width > 250 && box.height > 90 && box.left < right && box.right > left && box.bottom <= edge + 4 && box.top > edge - 500 &&
    (kind !== 'price' || box.bottom > edge - 130)).at(-1);
  if (!canvas) return false;
  const values = () => [...document.querySelectorAll('input[readonly]')].filter(el => {
    const box = el.getBoundingClientRect();
    return visible(el) && box.width > 2 && box.top > canvas.top - 130 && box.top < edge && box.left < right && box.right > left && (kind !== 'price' || top(el));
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
  function point(label,balance,earnings) {
    const parts = /^([A-Z]{3}) (\d{1,2}), (\d{2}|\d{4})$/i.exec(label ?? '');
    const read = parts && {date:day(...parts.slice(1)),balance:usd(balance),earnings:usd(earnings)};
    return read && Object.values(read).every(Boolean) ? read : null;
  }
  if (kind === 'invest') {
    const shown = values.filter(Boolean);
    return shown.length === 3 ? point(...shown) : null;
  }
  // The headline repeats the balance and date shown beside the pointer.
  const [headline,,,when,label,balance,earnings] = values;
  return values.length === 7 && when === label && headline === balance ? point(label,balance,earnings) : null;
}

export async function readChart(page, kind, period, timeout = 12_000) {
  const failed = () => new Blocked('chart_unavailable');
  // waitForFunction does not poll again after an async check, so poll here.
  async function shown(args) {
    for (const until = performance.now() + timeout;;) {
      const handle = await page.evaluateHandle(look,{kind,...args});
      if (handle.asElement() || await handle.jsonValue()) return handle;
      await handle.dispose();
      if (performance.now() > until) throw failed();
      await page.waitForTimeout(200);
    }
  }
  const name = point => [point.date,point.time].filter(Boolean).join(' ');

  async function soon(check) {
    for (const end = performance.now() + 1500; performance.now() < end; await page.waitForTimeout(50)) {
      if (await check()) return true;
    }
    return false;
  }

  // Hold the pointer on the chart while "work" reads single positions.
  async function reading(name, work) {
    const ready = await shown({period:name,settle:true}), first = await ready.jsonValue();
    await ready.dispose();
    if (first.error) throw failed();
    const [x,y,width] = first.box;
    let pressed = false;
    try {
      await page.mouse.move(x + 2,y);
      const read = async () => {
        const view = await page.evaluate(look,{kind,period:name,settle:true});
        if (!view || view.error || view.box[0] !== x || view.box[2] !== width) throw failed();
        return view.same && chartPoint(kind,view.values);
      };
      // A price chart shows its points after a still press of about half a
      // second, and moving earlier cancels it. A press can also be lost while
      // the chart loads, so try again. The last one stays held for late figures.
      for (let tries = 0, held = false; kind === 'price' && !held && tries < 3; tries++) {
        if (pressed) await page.mouse.up();
        // Figures left from an earlier press must be gone first.
        await soon(async () => !await read());
        await page.mouse.down();
        pressed = true;
        held = await soon(read);
      }
      return await work(async offset => {
        await page.mouse.move(x + offset,y);
        for (let i = 0; i < 4; i++) {
          const point = await read();
          if (point) return point;
        }
        return null;
      },width - .1); // On a dense chart the last point covers only the very edge.
    } finally {
      if (pressed) await page.mouse.up();
      await page.mouse.move(2,2);
    }
  }
  const ends = async (at, last) => [await at(0),await at(last)].map(point => String(point && name(point))).join();

  const control = await shown({period});
  let before, latest;
  try {
    let state = control.asElement() ? null : await control.jsonValue();
    if (!state) {
      const {selected} = await page.evaluate(look,{kind,period,current:true}) || {};
      if (!selected) throw failed();
      before = await reading(selected,async (at, last) => {
        // On a dense portfolio chart no pointer position shows the latest day.
        // The chart open first has the same figures and shows that day.
        for (const end = performance.now() + timeout; kind !== 'price' && !latest && performance.now() < end;) {
          latest = await at(last) || await at(last - 1);
        }
        return ends(at,last);
      });
      state = await page.evaluate(look,{kind,period,original:control});
    }
    if (state?.missing) throw new Blocked('chart_period_unavailable');
    if (!state?.clicked && !state?.ready) throw failed();
  } finally { await control.dispose(); }

  const seen = new Map(), moved = new Set();
  await reading(period,async (at, last) => {
    // The figures can arrive after the picture, and a new period keeps showing
    // the old points until its own have loaded. Wait for ends that differ from
    // the old ones and stay the same. An account younger than both periods
    // shows the same points, so stop waiting after the timeout.
    let previous, same = 0;
    for (const until = performance.now() + timeout; same < 2 && performance.now() < until;) {
      const now = await ends(at,last);
      same = now !== 'null,null' && now === previous && now !== before ? same + 1 : 0;
      previous = now;
      if (same < 2) await page.waitForTimeout(300);
    }
    async function add(offset) {
      const point = await at(offset);
      if (!point) return null;
      const key = name(point), known = seen.get(key);
      if (known && JSON.stringify(known.point) !== JSON.stringify(point)) moved.add(key);
      if (moved.size > 1) throw failed();
      seen.set(key,{point,offset:Math.max(offset,known?.offset ?? 0)});
      return key;
    }
    // Halve each gap until both ends show the same point or touch.
    async function between(low, high, from, to) {
      if (high - low <= 1 || (from && from === to)) return;
      const middle = Math.ceil((low + high)/2), key = await add(middle);
      await between(low,middle,from,key);
      await between(middle,high,key,to);
    }
    const first = await add(0), final = await add(last);
    if (!first && !final) throw failed();
    // Start from fixed steps so that no gap between equal labels is skipped.
    let low = 0, from = first;
    for (let next = 16; next < last; next += 16) {
      const key = await add(next);
      await between(low,next,from,key);
      low = next; from = key;
    }
    await between(low,last,from,final);
  });
  if (latest && [...seen.keys()].every(key => key < name(latest))) seen.set(name(latest),{point:latest,offset:Infinity});
  const points = [...seen.values()].sort((a,b) => a.offset - b.offset).map(entry => entry.point);
  // One date must always show the same figures. Only the latest point is live
  // and can move while the chart is read. Its newest figures are kept.
  if (moved.size && !moved.has(name(points.at(-1)))) throw failed();
  if (points.length < 2 || points.some((point,i) => i && point.date && name(point) <= name(points[i - 1]))) throw failed();
  return points;
}
