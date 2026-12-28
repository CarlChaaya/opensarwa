import { withReader } from './session.js';
import { Blocked } from './values.js';

const lifetime = 10_000;

// One short-lived, process-local session per client. Only the most recent
// validated answer is reusable, under the same approval, command and filters.
export function createReader() {
  const queue = [];
  let worker, wake, closed = false;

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
    let last;
    while (queue.length && !closed) {
      const {key,refresh,perform,resolve} = queue[0];
      validate();
      const age = last && Date.now() - last.time;
      let result;
      if (last && !refresh && key === last.key && age >= 0 && age < lifetime &&
          performance.now() - last.started < lifetime) {
        result = structuredClone(last.result);
        result.data.freshness = {cached:true,age_ms:age};
      } else {
        last = undefined;
        const started = performance.now();
        result = await perform(read);
        await park();
        validate();
        // Legacy snapshots, failed checks and uncertain totals are always re-read.
        if (key && result.data.home_earnings_reconciled !== false &&
            result.data.inventory?.home_earnings_reconciled !== false &&
            !result.data.accounts?.some(a => 'positions_reconciled' in a && a.positions_reconciled !== true)) {
          last = {key,started,time:Date.parse(result.data.retrieved_at),result:structuredClone(result)};
        }
      }
      queue.shift();
      resolve(result);
      if (!queue.length && !closed && !await pause(onIdle)) break;
    }
  }

  function rejectAll(error) {
    for (const job of queue.splice(0)) job.reject(error);
  }

  async function drain() {
    try {
      while (queue.length && !closed) await withReader(serve);
    } catch (error) {
      rejectAll(error);
    } finally {
      worker = undefined;
      if (closed) rejectAll(new Blocked('client_closed'));
    }
  }

  return {
    request(key,refresh,perform) {
      if (closed) throw new Blocked('client_closed');
      if (queue.length >= 32) throw new Blocked('busy');
      return new Promise((resolve,reject) => {
        queue.push({key,refresh,perform,resolve,reject});
        wake?.();
        worker ??= drain();
      });
    },
    async close() {
      closed = true;
      wake?.();
      await worker;
    }
  };
}
