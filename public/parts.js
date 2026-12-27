import { requestError } from './access.js';

// A transport interruption can happen after the server generated the bytes.
// Re-request the same index before writing anything, never the next index.
async function getPart(ticket, index, signal, request) {
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    let response;
    try {
      response = await request(ticket.parts + '/' + index, { signal });
    } catch {
      signal.throwIfAborted();
    }
    if (response?.ok) {
      const length = Number(response.headers.get('Content-Length'));
      const final = response.headers.get('X-Final-Part');
      const expected = index === 0 ? (ticket.firstSize ?? ticket.size) : ticket.size;
      if (response.headers.get('X-Part-Index') !== String(index) || !['0', '1'].includes(final) ||
        !Number.isSafeInteger(length) || length <= 0 || length > ticket.size || (final === '0' && length !== expected)) {
        throw new Error('Unexpected download part. Please restart the download.');
      }
      const data = await response.arrayBuffer().catch(() => null);
      if (data?.byteLength === length) return { data, final: final === '1' };
    } else if (response && response.status !== 409) {
      const problem = await response.json().catch(() => ({}));
      throw requestError(problem, response.status, 'Couldn’t get the next part. Restart the download.');
    }
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
  }
  throw new Error('The transfer was interrupted. Please restart the download.');
}

export async function saveParts(ticket, writer, signal, report, request = fetch) {
  let bytes = 0;
  try {
    for (let index = 0; ; index++) {
      const { data, final } = await getPart(ticket, index, signal, request);
      signal.throwIfAborted();
      await writer.write(data);
      bytes += data.byteLength;
      report(index + 1, bytes);
      if (final) break;
    }
    signal.throwIfAborted();
    await writer.close();
    return bytes;
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  } finally {
    // Idle expiry also reclaims the worker if the tab closes or the network fails.
    await request(ticket.parts, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(() => {});
  }
}
