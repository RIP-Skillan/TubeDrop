// Only a deliberate navigation may carry a public video ID to the local app.
// Never probe the user's machine or send the original URL, cookies or tickets.
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
const videoId = /^[\w-]{11}$/;

export function localLink(hostname, code, id) {
  if (loopback.has(hostname) || !['youtube_verification', 'youtube_forbidden'].includes(code)) return null;
  if (typeof id !== 'string' || !videoId.test(id)) return null;
  return 'http://127.0.0.1:3000/#video=' + id;
}

export function prefillUrl({ hostname, hash }) {
  if (!loopback.has(hostname)) return null;
  const match = /^#video=([\w-]{11})$/.exec(hash);
  return match ? 'https://www.youtube.com/watch?v=' + match[1] : null;
}

export function requestError(problem, status, fallback) {
  return Object.assign(new Error(problem.error || fallback), {
    status, code: problem.code, stage: problem.stage, videoId: problem.videoId,
  });
}
