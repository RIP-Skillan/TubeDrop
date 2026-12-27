import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { downloader, downloadArgs, inspectedItem, mediaError, pipeMedia, streamArgs } from '../lib/media.js';
import { buildChoices } from '../lib/formats.js';
import { localLink, prefillUrl, requestError } from '../public/access.js';

const run = promisify(execFile);

test('yt-dlp downloads two local fixture streams and FFmpeg merges both', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'tube-fixture-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const type of ['video', 'audio']) {
    await run('ffmpeg', ['-v', 'error', '-i', 'sample.webm', type === 'video' ? '-an' : '-vn',
      '-c', 'copy', join(cwd, type + '.webm')]);
  }
  const formats = [
    { format_id: '248', ext: 'webm', vcodec: 'vp9', acodec: 'none', height: 720, url: pathToFileURL(join(cwd, 'video.webm')).href },
    { format_id: '251', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 128, url: pathToFileURL(join(cwd, 'audio.webm')).href },
  ];
  const id = 'a1234567890';
  const metadata = JSON.stringify({
    id, title: 'TubeDrop', duration: 6, formats, extractor_key: 'Youtube', extractor: 'youtube',
  });
  await writeFile(join(cwd, 'fixture.json'), metadata);
  const limit = 1024 * 1024;
  const choices = buildChoices({ formats: formats.map(f => ({ ...f, protocol: 'https' })) }, limit);
  const choice = choices.find(c => c.kind === 'video');
  const args = downloadArgs(choice, limit);
  // This test alone permits file URLs, exclusively for our own generated tracks.
  // Replace the YouTube destination so it never contacts the network.
  args.splice(-2, 2, '--enable-file-urls', '--load-info-json', 'fixture.json');
  const { stdout } = await run(downloader, args, { cwd, timeout: 20_000 });
  assert.match(stdout, /progress:\d+/);
  const result = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', 'source.webm'], { cwd });
  assert.deepEqual(JSON.parse(result.stdout).streams.map(stream => stream.codec_name), ['vp9', 'opus']);

  const inputs = choice.selector.split('+').map(format => {
    const input = streamArgs(format);
    assert.ok(!input.includes('--enable-file-urls'));
    assert.equal(input[input.indexOf('--output') + 1], '-');
    assert.deepEqual(input.slice(-2), ['--load-info-json', '-']);
    input.unshift('--enable-file-urls');
    return { args: input, metadata: JSON.stringify({ ...JSON.parse(metadata),
      formats: formats.filter(f => f.format_id === format) }) };
  });
  const bytes = [];
  for await (const data of pipeMedia(inputs, choice, AbortSignal.timeout(20_000))) bytes.push(data);
  await writeFile(join(cwd, 'streamed.webm'), Buffer.concat(bytes));
  const streamed = await run('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,nb_read_frames',
    '-of', 'json', 'streamed.webm'], { cwd });
  const tracks = JSON.parse(streamed.stdout).streams;
  assert.deepEqual(tracks.map(s => s.codec_name), ['vp9', 'opus']);
  assert.equal(Number(tracks[0].nb_read_frames), 144);

  const passthrough = [];
  const silent = choices.find(c => c.kind === 'silent');
  const direct = [{ ...inputs[0], protocol: 'https' }];
  for await (const data of pipeMedia(direct, silent, AbortSignal.timeout(20_000))) passthrough.push(data);
  assert.deepEqual(Buffer.concat(passthrough), await readFile(join(cwd, 'video.webm')));
});

test('access errors distinguish verification, permissions, network, setup and rate limits', () => {
  for (const [text, status, match] of [
    ['ERROR: HTTP Error 429: Too Many Requests', 429, /rate-limiting/],
    ['ERROR: Sign in to confirm you’re not a bot', 403, /verification/],
    ['ERROR: Sign in to confirm your age', 403, /age-restricted/],
    ['ERROR: Private video. Sign in if you have access', 403, /private/],
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', 403, /HTTP 403/],
    ['WARNING: n challenge solving failed\nERROR: requested format is not available', 503, /EJS/],
    ['ERROR: Failed to resolve www.youtube.com', 502, /network/],
    ['ERROR: Both streams are unavailable', 422, /unavailable/],
  ]) {
    const error = mediaError(text + ' https://example.invalid/?private=secret');
    assert.equal(error.status, status);
    assert.match(error.message, match);
    assert.doesNotMatch(error.message, /example.invalid|secret/);
  }
});

test('only server refusals offer a local link, carrying only a valid video ID', () => {
  const id = 'a_23-567890';
  const hostname = 'example.org';
  for (const [reason, code] of [
    ['Sign in to confirm you’re not a bot', 'youtube_verification'],
    ['HTTP Error 403: Forbidden', 'youtube_forbidden'],
  ]) {
    const refusal = mediaError('ERROR: [youtube] ' + id + ': ' + reason);
    assert.equal(refusal.code, code);
    const problem = requestError({ error: refusal.message, code, stage: 'lookup', videoId: id }, 403);
    const url = localLink(hostname, problem.code, problem.videoId);
    assert.equal(url, 'http://127.0.0.1:3000/#video=' + id);
    assert.equal(prefillUrl(new URL(url)), 'https://www.youtube.com/watch?v=' + id);
    for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(localLink(host, code, id), null);
    for (const input of [undefined, 'too-short', id + '&token=private', 'https://example.org/']) {
      assert.equal(localLink(hostname, code, input), null);
    }
  }
  for (const reason of ['Sign in to confirm your age', 'Private video. Sign in to view',
    'Sign in to join this channel', 'Not available in your country', 'HTTP 429', 'No supported JavaScript runtime']) {
    assert.equal(localLink(hostname, mediaError('ERROR: ' + reason).code, id), null);
  }
  assert.equal(prefillUrl({ hostname, hash: '#video=' + id }), null);
  assert.equal(prefillUrl({ hostname: 'localhost', hash: '#video=' + id + '&extra' }), null);
  assert.equal(prefillUrl({ hostname: '127.0.0.1.evil.invalid', hash: '#video=' + id }), null);
});

test('inspection keeps signed URLs, headers and unavailable tracks out of public metadata', () => {
  const base = { ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', protocol: 'https', height: 720 };
  const item = inspectedItem({
    id: '12345678901', title: 'Test', duration: 100, http_headers: { 'User-Agent': 'test-secret' },
    formats: [
      { ...base, format_id: '18', url: 'https://example.invalid/media?secret=1' },
      { ...base, format_id: '99', height: 1080, url: 'file:///secret.mp4' },
    ],
  }, 100000);
  assert.ok(item.choices.every(c => c.selector === '18'));
  assert.doesNotMatch(JSON.stringify(item), /secret|example.invalid|http_headers/);
});
