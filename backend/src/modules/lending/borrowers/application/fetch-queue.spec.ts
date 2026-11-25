import { describe, expect, it } from 'vitest';
import { FetchQueue } from './fetch-queue.js';

function controlled() {
  const started: string[] = [];
  const finish = new Map<string, (error?: Error) => void>();
  const task = (key: string) => () => {
    started.push(key);
    return new Promise<void>((resolve, reject) => finish.set(key, (e) => (e ? reject(e) : resolve())));
  };
  return { started, finish, task };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('the fetch queue', () => {
  it('runs three at a time, the rest in the order they came', async () => {
    const queue = new FetchQueue({ workers: 3, maxWaiting: 10 });
    const { started, finish, task } = controlled();
    const jobs = ['a', 'b', 'c', 'd', 'e'].map((k) => queue.run(k, task(k))!);
    await settle();
    expect(started).toEqual(['a', 'b', 'c']);
    expect(queue.state).toEqual({ active: 3, waiting: 2 });
    finish.get('b')!();
    await settle();
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    finish.get('a')!(new Error('the bank is down'));
    await settle();
    expect(started).toEqual(['a', 'b', 'c', 'd', 'e']);
    for (const k of ['c', 'd', 'e']) finish.get(k)!();
    await Promise.all(jobs);
    expect(queue.state).toEqual({ active: 0, waiting: 0 });
  });

  it('joins a job that is already running or waiting', async () => {
    const queue = new FetchQueue({ workers: 1, maxWaiting: 10 });
    const { started, finish, task } = controlled();
    const first = queue.run('a', task('a'));
    const waiting = queue.run('b', task('b'));
    expect(queue.run('a', task('a'))).toBe(first);
    expect(queue.run('b', task('b'))).toBe(waiting);
    expect(queue.has('b')).toBe(true);
    await settle();
    finish.get('a')!();
    await settle();
    finish.get('b')!();
    await waiting;
    expect(started).toEqual(['a', 'b']);
    expect(queue.has('a')).toBe(false);
  });

  it('drops a job when too many are waiting, and takes it later', async () => {
    const queue = new FetchQueue({ workers: 1, maxWaiting: 1 });
    const { finish, task } = controlled();
    void queue.run('a', task('a'));
    const b = queue.run('b', task('b'));
    expect(queue.run('c', task('c'))).toBeNull();
    await settle();
    finish.get('a')!();
    await settle();
    finish.get('b')!();
    await b;
    const c = queue.run('c', task('c'));
    await settle();
    finish.get('c')!();
    await expect(c).resolves.toBeUndefined();
  });
});
