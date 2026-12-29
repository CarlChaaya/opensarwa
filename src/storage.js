import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Blocked } from './values.js';

export const privateFile = {mode:0o600, flag:'wx'};

export function exists(file, folder = false) {
  const stat = lstatSync(file, {throwIfNoEntry:false});
  if (!stat) return false;
  if (!process.getuid || stat.uid !== process.getuid() || (stat.mode & 0o077) ||
      !(folder ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) throw new Blocked('unsafe_storage');
  return true;
}

export function atomicWrite(file, value) {
  const staged = file + '.next';
  if (exists(staged)) unlinkSync(staged);
  writeFileSync(staged, JSON.stringify(value), {...privateFile, flush:true});
  renameSync(staged, file);
}

function removeDeadOwner(lock) {
  if (lstatSync(lock, {throwIfNoEntry:false})?.isFile()) throw new Blocked('busy'); // legacy lock
  if (!exists(lock, true)) return;
  const entries = readdirSync(lock);
  if (!entries.length) return;
  const [owner] = entries;
  const pid = /^([1-9]\d{0,9})-[a-f0-9]{32}$/.exec(owner)?.[1];
  if (entries.length !== 1 || !pid || !exists(join(lock, owner))) throw new Blocked('busy');
  try { process.kill(Number(pid), 0); }
  catch (error) {
    if (error.code === 'ESRCH') {
      // Only remove this dead owner's unique entry. Another claimant may
      // already have installed a new, non-empty directory.
      unlinkSync(join(lock, owner));
      return;
    }
  }
  throw new Blocked('busy');
}

// Run calls from one process in arrival order instead of letting them collide
// on the lock. A real order passes wait:false and is refused, never delayed.
export function createTurns(limit = 32) {
  let last = Promise.resolve(), pending = 0;
  return async (task, {wait = true} = {}) => {
    if (pending >= (wait ? limit : 1)) throw new Blocked('busy');
    pending++;
    const previous = last;
    let done;
    last = new Promise(resolve => { done = resolve; });
    try {
      await previous;
      return await task();
    } finally {
      pending--;
      done();
    }
  };
}

export async function withLock(lock, task) {
  const owner = process.pid + '-' + randomBytes(16).toString('hex');
  const staged = lock + '-' + owner;
  mkdirSync(staged, {mode:0o700});
  try {
    writeFileSync(join(staged,owner), '', privateFile);
    removeDeadOwner(lock);
    // POSIX rename can replace an empty directory, never a live non-empty lock.
    renameSync(staged, lock);
  } catch (error) {
    if (exists(join(staged,owner))) unlinkSync(join(staged,owner));
    rmdirSync(staged);
    if (['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code)) throw new Blocked('busy');
    throw error;
  }
  try { return await task(); }
  finally {
    unlinkSync(join(lock,owner));
    try { rmdirSync(lock); }
    catch (error) {
      if (!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code)) throw error;
    }
  }
}
