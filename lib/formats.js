export class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const hosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const embeds = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const short = new Set(['youtu.be', 'www.youtu.be']);

export function youtubeId(value) {
  const invalid = new AppError(400, 'Paste a YouTube video link, such as youtube.com/watch?v=… or youtu.be/…');
  if (typeof value !== 'string' || value.length > 2048) throw invalid;
  const input = value.trim();
  if (!input || /[\s\\]/.test(input)) throw invalid;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
  } catch {
    throw invalid;
  }
  const { hostname, pathname, username, password, port } = url;
  if (username || password || port) throw invalid;

  let id;
  if (short.has(hostname)) id = pathname.match(/^\/([^/]+)\/?$/)?.[1];
  if (embeds.has(hostname)) id = pathname.match(/^\/embed\/([^/]+)\/?$/)?.[1];
  if (hosts.has(hostname)) {
    id = /^\/watch\/?$/.test(pathname)
      ? url.searchParams.get('v')
      : pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)\/?$/)?.[1];
  }
  if (!/^[\w-]{11}$/.test(id ?? '')) throw invalid;
  return id;
}

function bitrate(stream) {
  return Math.round(stream.abr || stream.tbr || 0);
}

function bytes(stream, duration) {
  return stream.filesize || stream.filesize_approx || Math.round(stream.tbr * 125 * duration) || null;
}

function codec(value) {
  return ({ av01: 'AV1', vp9: 'VP9', vp09: 'VP9', avc1: 'H.264', mp4a: 'AAC', opus: 'Opus' })[value?.split('.')[0]] || value;
}

function preferAudio(a, b) {
  return (b.language_preference ?? -1) - (a.language_preference ?? -1)
    || Number(!!a.format_note?.includes('DRC')) - Number(!!b.format_note?.includes('DRC'))
    || bitrate(b) - bitrate(a);
}

// A selector is constructed exclusively from the metadata returned by yt-dlp.
// Browser requests can only refer to an entry in this list by position.
export function buildChoices(info, limit) {
  if (info.is_live || info.live_status === 'is_upcoming' || info.live_status === 'post_live') {
    throw new AppError(422, 'Live and upcoming streams are unavailable. Try a recorded video.');
  }
  const streams = (info.formats || []).filter(f =>
    /^[a-zA-Z0-9_-]+$/.test(f.format_id || '') && !f.has_drm &&
    ['https', 'http', 'm3u8_native'].includes(f.protocol) &&
    ['mp4', 'webm', 'm4a'].includes(f.ext));
  const sound = f => f.acodec && f.acodec !== 'none';
  const audio = streams.filter(f => f.vcodec === 'none' && sound(f)).sort(preferAudio);
  const video = streams.filter(f => f.vcodec && f.vcodec !== 'none' && f.height > 0 && f.ext !== 'm4a')
    .sort((a, b) => b.height - a.height || (b.fps || 0) - (a.fps || 0)
      || Number(sound(a)) - Number(sound(b)) || (b.tbr || 0) - (a.tbr || 0));
  const choices = [];
  const seen = new Set();

  function add(kind, ext, quality, sources, codecs, options = {}) {
    const sizes = sources.map(f => bytes(f, info.duration));
    const total = sizes.every(Boolean) ? sizes.reduce((a, b) => a + b, 0) : null;
    const estimate = options.kbps && info.duration ? Math.round(options.kbps * 125 * info.duration) : total;
    const key = [kind, ext, quality].join('/');
    if (seen.has(key)) return;
    // Unknown sizes also take the bounded path. The finished file can be much
    // smaller than the input, for example when extracting an MP3 from a video.
    const multipart = !total || total > limit || estimate > limit;
    seen.add(key);
    choices.push({ kind, ext, quality, estimate, codecs, multipart, selector: sources.map(f => f.format_id).join('+'),
      sourceExt: sources[0].ext, ...options });
  }

  for (const f of video) {
    const quality = Math.min(f.width || f.height, f.height) + 'p' + (f.fps > 30 ? ' · ' + Math.round(f.fps) + ' fps' : '');
    const track = sound(f) ? f : audio.find(a => a.ext === (f.ext === 'mp4' ? 'm4a' : 'webm'));
    if (track) {
      add('video', f.ext, quality, f === track ? [f] : [f, track], codec(f.vcodec) + ' + ' + codec(track.acodec));
    }
    add('silent', f.ext, quality, [f], codec(f.vcodec), { strip: !!sound(f) });
  }
  if (audio.length || video.some(sound)) {
    const source = audio[0] || video.filter(sound).at(-1);
    for (const kbps of [192, 128, 96]) add('audio', 'mp3', kbps + ' kbps', [source], 'MP3', { kbps });
    for (const a of audio) {
      const quality = bitrate(a) ? bitrate(a) + ' kbps' : 'Original';
      if (a.ext === 'm4a') add('audio', 'm4a', quality, [a], codec(a.acodec));
      if (a.ext === 'webm' && a.acodec === 'opus') add('audio', 'opus', quality, [a], 'Opus');
    }
  }
  if (!choices.length) throw new AppError(422, 'No supported streams were found. Try another public video.');
  return choices;
}

export function sampleChoices() {
  const choices = [];
  for (const kind of ['video', 'silent']) {
    for (const ext of ['mp4', 'webm']) {
      for (const height of [720, 360]) {
        const codecs = ext === 'mp4' ? ['H.264', 'AAC'] : ['VP9', 'Opus'];
        choices.push({ kind, ext, height, quality: height + 'p', codecs: kind === 'silent' ? codecs[0] : codecs.join(' + ') });
      }
    }
  }
  for (const ext of ['mp3', 'm4a', 'opus']) {
    for (const kbps of [128, 96]) {
      choices.push({ kind: 'audio', ext, kbps, quality: kbps + ' kbps', estimate: kbps * 125 * 6,
        codecs: { mp3: 'MP3', m4a: 'AAC', opus: 'Opus' }[ext] });
    }
  }
  return choices;
}
