import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError, buildChoices, sampleChoices, youtubeId } from './formats.js';

const demo = fileURLToPath(new URL('../sample.webm', import.meta.url));
const localTool = fileURLToPath(new URL('../.tubedrop-media/bin/yt-dlp', import.meta.url));
export const downloader = existsSync(localTool) ? localTool : 'yt-dlp';
// Keep short-lived media URLs and request headers off the public session object.
const snapshots = new WeakMap();
const youtube = id => 'https://www.youtube.com/watch?v=' + id;
const flags = [
  '--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-cache-dir',
  '--no-colors', '--js-runtimes', 'node', '--socket-timeout', '12',
  '--retries', '1', '--fragment-retries', '1', '--extractor-retries', '1',
];
const tooLarge = () => new AppError(413, 'The file was larger than expected. Download in parts is now selected. Try again.');

// Only return fixed messages. stderr can contain private URLs and headers.
export function mediaError(stderr, tool = 'yt-dlp') {
  const lines = stderr.trim().split('\n');
  const error = lines.findLast(line => /ERROR:/i.test(line)) || lines.at(-1);
  if (/Failed to resolve|Name or service not known|Network is unreachable|timed out|Temporary failure in name resolution/i.test(error)) {
    return new AppError(502, 'The server couldn’t reach YouTube. Check its network connection or try the sample.', 'youtube_network');
  }
  if (/\b429\b|too many requests|rate.limit/i.test(error)) {
    return new AppError(429, 'YouTube is rate-limiting this server. Wait before retrying.', 'youtube_rate_limit');
  }
  if (/private video|members.only|join this channel|age.restrict|confirm your age|not available in your country|geo.restrict/i.test(error)) {
    return new AppError(403, 'This video is private, age-restricted, for members only or unavailable in this region. Choose another public recording.', 'restricted_video');
  }
  if (/\bbot\b|sign in|login required/i.test(error)) {
    return new AppError(403, 'YouTube requires verification from this server. TubeDrop can’t sign in to YouTube.', 'youtube_verification');
  }
  if (/no supported javascript runtime|challenge solving failed|no usable challenge solver|signature extraction failed|nsig extraction failed|failed to load challenge solver/i.test(stderr)) {
    return new AppError(503, 'YouTube player support failed. Update yt-dlp and its EJS package on the server.', 'youtube_player');
  }
  if (/\b403\b|\bforbidden\b/i.test(error)) {
    return new AppError(403, 'YouTube refused this server’s request (HTTP 403).', 'youtube_forbidden');
  }
  if (/unavailable|not available|Unsupported URL|no video formats/i.test(error)) {
    return new AppError(422, 'This video or format is unavailable. Refresh the options or try another format.');
  }
  if (/larger than|file is too large/i.test(error)) return tooLarge();
  if (tool === 'ffmpeg') return new AppError(502, 'FFmpeg couldn’t process the selected tracks. Try another format or resolution.');
  return new AppError(502, 'yt-dlp couldn’t retrieve the media. Check the server’s media tools or try a different format.');
}

// Keep subprocess output bounded, and terminate the whole process group on
// cancellation so yt-dlp's FFmpeg children do not outlive the HTTP request.
function launch(tool, args, { signal, cwd, inputs = [], metadata }) {
  signal.throwIfAborted();
  const detached = process.platform !== 'win32';
  const command = tool === 'yt-dlp' ? downloader : tool;
  const child = spawn(command, args, { cwd, detached, stdio: [metadata ? 'pipe' : 'ignore', 'pipe', 'pipe', ...inputs] });
  if (metadata) {
    // Use stdin rather than passing signed URLs on the process command line.
    child.stdin.on('error', () => {}); // An early child exit is handled via close.
    child.stdin.end(metadata, () => child.stdin.destroy());
  }
  let err = '', failure;
  function stop(reason) {
    if (failure) return;
    failure = reason;
    try {
      if (detached && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill();
    } catch { /* already stopped */ }
  }
  const abort = () => stop(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  child.stderr.setEncoding('utf8').on('data', chunk => { err = (err + chunk).slice(-8192); });
  const done = new Promise((resolve, reject) => {
    child.on('error', () => stop(new AppError(503, 'The server needs ' + tool + ' installed and available on PATH.')));
    child.on('close', code => {
      signal.removeEventListener('abort', abort);
      if (failure) return reject(failure);
      if (code !== 0) return reject(mediaError(err, tool));
      resolve();
    });
  });
  return { stdout: child.stdout, done, stop };
}

async function run(tool, args, options) {
  const { stdout, done, stop } = launch(tool, args, options);
  let out = '';
  stdout.setEncoding('utf8').on('data', chunk => {
    out += chunk;
    if (options.onProgress) {
      const lines = out.split('\n');
      out = lines.pop();
      for (const line of lines) {
        const match = /^progress:(\d+)/.exec(line);
        if (match) options.onProgress({ stage: 'Receiving stream', bytes: Number(match[1]) });
      }
    }
    if (out.length > 12 * 1024 * 1024) stop(new AppError(502, 'Too much metadata for this video.'));
  });
  await done;
  return out;
}

export async function inspect(body, limit, signal) {
  if (body.sample === true) {
    return { title: 'A soft landing', channel: 'TubeDrop sample', duration: 6, sample: true, choices: sampleChoices() };
  }
  const id = youtubeId(body.url);
  let data;
  try {
    data = await run('yt-dlp', [...flags, '--dump-single-json', '--', youtube(id)], { signal });
  } catch (error) {
    // A local copy can prefill the validated ID without forwarding the input URL.
    if (error instanceof AppError && ['youtube_verification', 'youtube_forbidden'].includes(error.code)) {
      error.videoId = id;
    }
    throw error;
  }
  let info;
  try { info = JSON.parse(data); } catch { throw mediaError(''); }
  if (!info || info.id !== id || info.extractor_key !== 'Youtube') throw mediaError('unavailable');
  return inspectedItem(info, limit);
}

export function inspectedItem(info, limit) {
  const available = (info.formats || []).filter(track => /^https?:\/\//i.test(track.url) && !track.has_drm);
  const item = {
    id: info.id, title: (info.title || 'YouTube video').slice(0, 200), channel: info.channel || info.uploader || 'YouTube',
    duration: info.duration || null, choices: buildChoices({ ...info, formats: available }, limit),
  };
  // The same track IDs must refer to the same extraction for both the video
  // and audio. Discard thumbnails, descriptions, subtitles and unrelated tracks.
  const selected = new Set(item.choices.flatMap(choice => choice.selector.split('+')));
  const formats = new Map();
  for (const track of available) {
    if (!selected.has(track.format_id)) continue;
    const { format_id, ext, url, protocol, http_headers = info.http_headers, downloader_options, vcodec, acodec,
      width, height, fps, filesize, filesize_approx, abr, tbr, language } = track;
    formats.set(format_id, { format_id, ext, url, protocol, http_headers, downloader_options, vcodec, acodec,
      width, height, fps, filesize, filesize_approx, abr, tbr, language });
  }
  snapshots.set(item, formats);
  return item;
}

function selectedMetadata(item, ids) {
  const snapshot = snapshots.get(item);
  const formats = ids.map(id => snapshot?.get(id));
  if (formats.some(track => !track)) throw new AppError(410, 'Stream details expired. Refresh the video options.');
  return JSON.stringify({ id: item.id, title: item.title, duration: item.duration, extractor: 'youtube',
    extractor_key: 'Youtube', formats });
}

const ffmpeg = ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe'];
const audioCodec = { mp3: 'libmp3lame', opus: 'libopus', m4a: 'aac' };

async function sampleArgs(choice, opts, streaming = false) {
  const { ext, kind, kbps, height } = choice;
  const args = [...ffmpeg, '-i', demo];
  if (kind === 'audio') {
    args.push('-vn', '-c:a', audioCodec[ext], '-b:a', kbps + 'k');
  } else {
    if (kind === 'silent') args.push('-an');
    if (height !== 720) args.push('-vf', 'scale=-2:' + height);
    if (ext === 'mp4') {
      const encoders = await run('ffmpeg', ['-hide_banner', '-encoders'], opts);
      args.push(...(encoders.includes('libx264') ? ['-c:v', 'libx264', '-preset', 'veryfast'] :
        ['-c:v', 'libopenh264', '-b:v', '1800k']), '-c:a', 'aac', ...(streaming ? [] : ['-movflags', '+faststart']));
    } else {
      args.push('-c:a', 'copy', ...(height === 720 ? ['-c:v', 'copy'] :
        ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '5']));
    }
  }
  return [...args, '-threads', '2'];
}

export function downloadArgs(choice, limit) {
  const merge = choice.selector.includes('+') ? ['--merge-output-format', choice.ext] : [];
  return [...flags, '--quiet', '--progress', '--newline', '--progress-delta', '0.5',
    '--progress-template', 'download:progress:%(progress.downloaded_bytes)s', '--max-filesize', String(limit),
    '--abort-on-unavailable-fragments', '--format', choice.selector, ...merge,
    '--output', 'source.%(ext)s', '--load-info-json', '-'];
}

export async function prepare(item, choice, cwd, limit, parent, report) {
  const guard = new AbortController();
  const signal = AbortSignal.any([parent, guard.signal]);
  const opts = { cwd, signal };
  const name = 'download.' + choice.ext;
  let file = name;
  // Unknown stream lengths and merging require an extra working space budget.
  const watch = setInterval(async () => {
    try {
      const files = await readdir(cwd);
      const sizes = await Promise.all(files.map(f => stat(join(cwd, f)).then(s => s.size, () => 0)));
      if (sizes.some(n => n > limit) || sizes.reduce((a, b) => a + b, 0) > 2.1 * limit) guard.abort(tooLarge());
    } catch { /* directory already removed */ }
  }, 400);
  try {
    if (item.sample) {
      report({ stage: 'Preparing sample' });
      await run('ffmpeg', [...await sampleArgs(choice, opts), name], opts);
    } else {
      report({ stage: 'Connecting to YouTube' });
      const metadata = selectedMetadata(item, choice.selector.split('+'));
      await run('yt-dlp', downloadArgs(choice, limit), { ...opts, metadata, onProgress: report });
      const original = 'source.' + choice.sourceExt;
      if (!(await stat(join(cwd, original)).catch(() => null))) throw tooLarge();
      if (choice.strip || choice.sourceExt !== choice.ext) {
        report({ stage: choice.strip ? 'Removing audio' : 'Preparing audio' });
        const convert = choice.strip ? ['-an', '-c:v', 'copy'] :
          choice.ext === 'opus' ? ['-vn', '-c:a', 'copy'] : ['-vn', '-c:a', 'libmp3lame', '-b:a', choice.kbps + 'k'];
        await run('ffmpeg', [...ffmpeg, '-i', original, ...convert, name], opts);
        await unlink(join(cwd, original));
      } else {
        file = original;
      }
    }
    signal.throwIfAborted();
    const path = join(cwd, file);
    const { size } = await stat(path);
    if (size > limit) throw tooLarge();
    if (!size) throw mediaError('');
    return { path, size };
  } finally {
    clearInterval(watch);
  }
}

// A separate pipe for each source keeps a slow audio track from blocking video
// input (or vice versa). No seekable, full-length intermediate file is needed.
export function streamArgs(format) {
  return [...flags, '--quiet', '--no-progress', '--abort-on-unavailable-fragments',
    '--http-chunk-size', '8M', '--downloader', 'm3u8:ffmpeg', '--hls-use-mpegts',
    '--format', format, '--output', '-', '--load-info-json', '-'];
}

function pipeOutput(ext) {
  // A conventional MP4 index requires seeking back through the output.
  // Fragmented MP4 puts the information for each fragment beside its data.
  if (ext === 'mp4' || ext === 'm4a') {
    return ['-movflags', '+frag_keyframe+empty_moov+default_base_moof',
      '-frag_duration', '2000000', '-f', 'mp4', 'pipe:1'];
  }
  return ['-f', ext, 'pipe:1'];
}

function muxArgs(choice, count) {
  const args = ['-nostdin', '-v', 'error', '-xerror'];
  for (let i = 0; i < count; i++) args.push('-protocol_whitelist', 'pipe', '-i', 'pipe:' + (3 + i));
  if (choice.kind !== 'audio') args.push('-map', '0:v:0', '-c:v', 'copy');
  if (choice.kind !== 'silent') {
    args.push('-map', (count - 1) + ':a:0', '-c:a', choice.ext === 'mp3' ? 'libmp3lame' : 'copy');
    if (choice.ext === 'mp3') args.push('-b:a', choice.kbps + 'k');
  }
  return args;
}

export function streamMedia(item, choice, signal) {
  const inputs = item.sample ? [] : choice.selector.split('+').map(id => ({
    args: streamArgs(id), metadata: selectedMetadata(item, [id]),
    protocol: snapshots.get(item).get(id).protocol,
  }));
  return pipeMedia(inputs, choice, signal);
}

export async function* pipeMedia(inputs, choice, parent) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, parent]);
  const tasks = [];
  function start(tool, args, pipes, metadata) {
    const { stdout, done } = launch(tool, args, { signal, inputs: pipes, metadata });
    tasks.push(done.catch(error => controller.abort(error)));
    return stdout;
  }

  const pipes = [];
  try {
    const args = inputs.length ? muxArgs(choice, inputs.length) : await sampleArgs(choice, { signal }, true);
    for (const { args, metadata } of inputs) pipes.push(start('yt-dlp', args, [], metadata));
    // Pass the descriptors directly to FFmpeg. Close Node's redundant read
    // ends immediately so backpressure and cancellation reach the producers.
    // A complete HTTP file with the requested tracks already has a container.
    // Pass its bytes through unchanged, including MP4s whose index is at EOF.
    const ready = inputs.length === 1 && ['http', 'https'].includes(inputs[0].protocol) &&
      choice.sourceExt === choice.ext && !choice.strip;
    const output = ready ? pipes[0] : start('ffmpeg', [...args, ...pipeOutput(choice.ext)], pipes);
    if (!ready) for (const pipe of pipes) pipe.destroy();
    for await (const bytes of output) {
      signal.throwIfAborted();
      yield bytes;
    }
    await Promise.all(tasks);
    signal.throwIfAborted();
  } finally {
    controller.abort();
    for (const pipe of pipes) pipe.destroy();
    await Promise.all(tasks);
  }
}
