import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChoices, youtubeId } from '../lib/formats.js';
import { downloadArgs } from '../lib/media.js';

const id = 'abc-d_fgh12';

test('normalizes watch, short, embedded and mobile YouTube links to a single ID', () => {
  for (const path of [
    'https://youtube.com/watch?list=xx&v=' + id + '&t=1', 'https://youtu.be/' + id + '?si=123',
    'www.youtube.com/shorts/' + id + '/', 'http://m.youtube.com/watch?v=' + id,
    'https://youtube-nocookie.com/embed/' + id, 'music.youtube.com/watch?v=' + id,
    'https://www.youtube.com/live/' + id,
  ]) assert.equal(youtubeId(path), id);
});

test('rejects malformed links, playlists and unexpected destinations', () => {
  for (const path of [null, [], id, '', 'youtube.com/watch?v=hi', 'youtu.be/' + id + 'extra',
    'https://youtube.com.evil.test/watch?v=' + id, 'https://user@youtu.be/' + id,
    'https://youtube.com:8080/watch?v=' + id, 'ftp://youtu.be/' + id,
    'file:///tmp/file', 'https://127.0.0.1/watch?v=' + id, 'youtube.com/playlist?list=' + id,
  ]) assert.throws(() => youtubeId(path), { status: 400 });
});

const video = { format_id: '137', ext: 'mp4', vcodec: 'avc1.123', acodec: 'none', height: 1080, fps: 30, filesize: 2100, protocol: 'https' };
const audio = { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, filesize: 500, protocol: 'https' };
const combined = { ...video, format_id: '18', height: 360, acodec: 'mp4a.40.2', filesize: 1050 };
const webm = { ...video, format_id: '248', ext: 'webm', vcodec: 'vp9', fps: 60 };
const opus = { ...audio, format_id: '251', ext: 'webm', acodec: 'opus', abr: 160 };

test('pairs compatible tracks and shows honest, deduplicated choices', () => {
  const formats = [video, audio, combined, video, opus, webm, { ...video, height: 4320, has_drm: true },
    { ...video, format_id: 'bad+filter', height: 1440 }];
  const choices = buildChoices({ formats, duration: 30 }, 1e7);
  const videos = choices.filter(o => o.kind === 'video');
  assert.deepEqual(videos.map(o => o.selector), ['248+251', '137+140', '18']);
  assert.equal(videos[0].quality, '1080p · 60 fps');
  assert.equal(videos[1].estimate, 2600);
  assert.equal(videos[1].codecs, 'H.264 + AAC');
  assert.equal(videos[2].estimate, 1050);
  assert.equal(choices.find(o => o.kind === 'silent' && o.quality === '360p').strip, true);
  assert.equal(choices.find(o => o.ext === 'mp3').selector, '251');
  assert.equal(choices.find(o => o.ext === 'm4a').quality, '128 kbps');
  assert.equal(choices.find(o => o.ext === 'opus').quality, '160 kbps');
  const args = downloadArgs(videos[1], 1e7);
  assert.deepEqual(args.slice(-2), ['--load-info-json', '-']);
  assert.equal(args[args.indexOf('--format') + 1], '137+140');
  assert.equal(args[args.indexOf('--merge-output-format') + 1], 'mp4');
  assert.ok(args.includes('--no-playlist'));
  assert.ok(!args.includes('--enable-file-urls'));
});

test('handles portrait video, size limits, absent sound and live streams', () => {
  const choices = buildChoices({ formats: [{ ...video, height: 1920, width: 1080 }, audio] }, 2200);
  assert.equal(choices[0].quality, '1080p');
  assert.equal(choices[0].kind, 'video');
  assert.equal(choices[0].multipart, true);
  assert.equal(choices.find(o => o.kind === 'silent').multipart, false);
  assert.equal(buildChoices({ formats: [video] }, 2000)[0].multipart, true);
  assert.equal(buildChoices({ formats: [{ ...video, filesize: null }] }, 250e6)[0].multipart, true);
  const large = buildChoices({ formats: [{ ...video, filesize: 300 * 1024 ** 2 }, audio] }, 250 * 1024 ** 2);
  assert.equal(large[0].selector, '137+140');
  assert.ok(large[0].multipart);
  assert.equal(large.find(o => o.ext === 'm4a').multipart, false);
  assert.throws(() => buildChoices({ is_live: true, formats: [combined] }, 1e7), { status: 422 });
});
