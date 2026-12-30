import { withReader } from './session.js';
import { Blocked } from './values.js';

const lifetime = 10_000;
const maxAnswers = 8;

// Reuse only validated answers in the same locked browser and approval.
export function createReader() {
  const queue = [];
  let worker, wake, running, closed = false;
  let turn = Promise.resolve();

  async function pause(onIdle) {
    let timer, clear;
    try {
      const resume = await new Promise(resolve => {
        wake = () => resolve(true);
        timer = setTimeout(() => resolve(false),lifetime);
        clear = onIdle(() => resolve(false));
      });
      return clear() && resume && !closed;
    } finally {
      clearTimeout(timer);
      wake = undefined;
    }
  }

  async function serve({read,validate,park,onIdle}) {
    const answers=new Map();
    while (queue.length && !closed) {
      const {key,refresh,perform,resolve,reject,project} = queue[0];
      let failure;
      validate();
      if (refresh || !key) answers.clear();
      const now=Date.now(), tick=performance.now();
      for (const [name,entry] of answers) {
        const elapsed=tick-entry.completed,age=now-entry.retrieved;
        if (age<0 || elapsed<0 || Math.max(age,elapsed)>=lifetime) answers.delete(name);
      }
      let hit=answers.get(key);
      let result=hit && structuredClone(hit.result);
      if (!hit && project) {
        for (const entry of answers.values()) {
          if (entry.result.data.source!=='portfolio') continue;
          result=project(entry.result.data);
          if (result) {hit=entry; break;}
        }
      }
      if (hit) {
        result.data.freshness = {cached:true,age_ms:Math.floor(Math.max(now-hit.retrieved,tick-hit.completed))};
      } else {
        // A wrong account ID belongs to one caller. Any other failure can
        // affect the session or dashboard, so it ends the whole queue.
        result = await perform(read).catch(error => {
          if (!(error instanceof Blocked) || error.message!=='account_not_found') throw error;
          failure=error;
        });
        await park();
        validate();
        // Legacy snapshots, unread sections, failed checks and uncertain totals
        // are always re-read.
        if (key && !failure && result.data.home_earnings_reconciled !== false &&
            result.data.inventory?.home_earnings_reconciled !== false &&
            !result.data.account?.issues && !result.data.accounts?.some(a => a.issues ||
              ('positions_reconciled' in a && a.positions_reconciled !== true))) {
          if (result.data.source==='portfolio') answers.clear();
          else if (result.data.filters) {
            // A wider activity read supersedes older slices for the same
            // accounts, including any portfolio containing those events.
            const updated=new Set(result.data.accounts.map(a=>a.id));
            for (const [name,{result:previous}] of answers) {
              if (previous.data.accounts?.some(a=>'activity' in a && updated.has(a.id))) answers.delete(name);
            }
          }
          if (answers.size>=maxAnswers) answers.delete(answers.keys().next().value);
          answers.set(key,{completed:performance.now(),retrieved:Date.parse(result.data.retrieved_at),result:structuredClone(result)});
        } else answers.clear();
      }
      queue.shift();
      if (failure) reject(failure);
      else resolve(result);
      if (!queue.length && !closed && !await pause(onIdle)) break;
    }
  }

  function rejectAll(error) {
    for (const job of queue.splice(0)) job.reject(error);
  }

  async function drain() {
    try {
      while (running) await running;
      while (queue.length && !closed) await withReader(serve);
    } catch (error) {
      rejectAll(error);
    } finally {
      worker = undefined;
      if (closed) rejectAll(new Blocked('client_closed'));
    }
  }

  return {
    request(key,refresh,perform,project) {
      if (closed) throw new Blocked('client_closed');
      if (queue.length >= 32) throw new Blocked('busy');
      return new Promise((resolve,reject) => {
        queue.push({key,refresh,perform,resolve,reject,project});
        wake?.();
        worker ??= drain();
      });
    },
    // Run a read that needs the saved login for itself. Finish waiting reads
    // first and hold back new ones until it is done.
    aside(task) {
      const result = turn.then(async () => {
        while (worker) { wake?.(); await worker; }
        if (closed) throw new Blocked('client_closed');
        const read = task();
        running = read.catch(() => {}).finally(() => { running = undefined; });
        return read;
      });
      turn = result.catch(() => {}).then(() => running);
      return result;
    },
    async close() {
      closed = true;
      wake?.();
      await worker;
      await running;
    }
  };
}
