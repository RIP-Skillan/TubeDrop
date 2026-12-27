import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitParts, Transfer } from '../lib/parts.js';
import { saveParts } from '../public/parts.js';

async function* example() {
  for (const text of ['abc', 'defghijkl', 'mn']) yield Buffer.from(text);
}

test('part boundaries preserve every byte, including an exactly full final part', async () => {
  for (const size of [1, 4, 7, 14, 32]) {
    const parts = await Array.fromAsync(splitParts(example(), size));
    assert.equal(parts.length, Math.ceil(14 / size));
    assert.equal(Buffer.concat(parts.map(p => p.data)).toString(), 'abcdefghijklmn');
    for (const [i, part] of parts.entries()) {
      assert.equal(part.final, i === parts.length - 1);
      assert.ok(part.data.length <= size);
    }
  }
  await assert.rejects(splitParts([], 5).next(), { status: 502 });
});

test('a failed producer never marks a truncated transfer complete', async () => {
  async function* broken() {
    yield Buffer.from('abcdefgh');
    throw new Error('source failure');
  }
  const job = new Transfer(broken, 4);
  assert.equal((await job.read(0)).final, false);
  await assert.rejects(job.read(1), /source failure/);
  assert.ok(job.controller.signal.aborted);
});

test('only the most recent part can be retried, and only twice', async () => {
  const job = new Transfer(example, 4);
  await assert.rejects(job.read(1), { status: 409 });
  const first = await job.read(0);
  assert.deepEqual(await job.read(0), first);
  assert.deepEqual(await job.read(0), first);
  await assert.rejects(job.read(0), { status: 409 });
  await job.read(1);
  await assert.rejects(job.read(0), { status: 409 });
  job.close();
});

test('client retries a missing part before writing more bytes and commits once', async () => {
  const job = new Transfer(example, 4);
  const writes = [], requests = [];
  let dropped = false, commits = 0;
  const writer = {
    write: async data => writes.push(Buffer.from(data)),
    close: async () => commits++,
    abort: async () => assert.fail('should succeed'),
  };
  const request = async (path, opts) => {
    if (opts.method === 'DELETE') {
      job.close();
      return;
    }
    const index = Number(path.split('/').at(-1));
    requests.push(index);
    const { data, final } = await job.read(index);
    if (!dropped && index === 1) {
      dropped = true;
      throw new Error('lost response');
    }
    return new Response(data, { headers: {
      'X-Part-Index': index, 'X-Final-Part': final ? '1' : '0', 'Content-Length': data.length,
    } });
  };
  const total = await saveParts({ parts: '/test', size: 4 }, writer, new AbortController().signal, () => {}, request);
  assert.equal(total, 14);
  assert.equal(commits, 1);
  assert.deepEqual(requests, [0, 1, 1, 2, 3]);
  assert.equal(Buffer.concat(writes).toString(), 'abcdefghijklmn');
  assert.ok(job.controller.signal.aborted);
});

test('canceling or receiving an out-of-order part discards the client file and cancels the job', async () => {
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    let aborted = false, deleted = false;
    const writer = { abort: async () => { aborted = true; }, close: async () => assert.fail('unexpected commit') };
    const request = async (_, opts) => {
      if (opts.method === 'DELETE') { deleted = true; return; }
      return new Response('bad', { headers: { 'X-Part-Index': '1', 'X-Final-Part': '1', 'Content-Length': '3' } });
    };
    if (cancel) controller.abort();
    await assert.rejects(saveParts({ parts: '/test', size: 4 }, writer, controller.signal, () => {}, request),
      cancel ? { name: 'AbortError' } : /Unexpected download part/);
    assert.ok(aborted && deleted);
  }
});

test('first part is verified before handoff and is reused without restarting the source', async () => {
  let starts = 0;
  const bytes = Buffer.alloc(200000, 7);
  const job = new Transfer(async function* () { starts++; yield bytes; }, 131072);
  const signal = new AbortController().signal;
  assert.equal(await job.prime(signal), 65536);
  assert.equal(starts, 1);
  await assert.rejects(job.read(1), { status: 409 });
  const writes = [];
  const writer = { write: async b => writes.push(Buffer.from(b)), close: async () => {}, abort: async () => {} };
  const request = async (path, options) => {
    if (options.method === 'DELETE') return job.close();
    const index = Number(path.split('/').at(-1));
    const { data, final } = await job.read(index);
    return new Response(data, { headers: {
      'X-Part-Index': index, 'X-Final-Part': final ? '1' : '0', 'Content-Length': data.length,
    } });
  };
  await saveParts({ parts: '/test', size: job.size, firstSize: 65536 }, writer, signal, () => {}, request);
  assert.deepEqual(writes.map(b => b.length), [65536, 131072, 3392]);
  assert.deepEqual(Buffer.concat(writes), bytes);
  assert.equal(starts, 1);
});

test('an upstream startup failure is returned before a browser gets a download link', async () => {
  const job = new Transfer(async function* () {
    yield Buffer.from('header');
    throw new Error('media refused');
  }, 8 * 1024 * 1024);
  await assert.rejects(job.prime(new AbortController().signal), /media refused/);
  assert.ok(job.controller.signal.aborted);
});

test('a verification refusal during a part stops the writer and keeps its cause', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push(options.method || 'GET');
    if (options.method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ error: 'Verification required', code: 'youtube_verification', stage: 'part transfer' },
      { status: 403 });
  };
  const writer = { abort: async () => calls.push('abort') };
  await assert.rejects(saveParts({ parts: '/parts', size: 1024 }, writer, new AbortController().signal,
    () => {}, request), { status: 403, code: 'youtube_verification', stage: 'part transfer' });
  assert.deepEqual(calls, ['GET', 'abort', 'DELETE']);
});
