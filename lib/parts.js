import { once } from 'node:events';
import { AppError } from './formats.js';

// Cut a single muxed byte stream, never a sequence of independent MP4 files.
// Hold the last part until all producers exit successfully, even if the size
// is an exact multiple of the part size.
export async function* splitParts(source, size, firstSize = size) {
  let part = Buffer.allocUnsafe(firstSize), used = 0;
  for await (const chunk of source) {
    let start = 0;
    while (start < chunk.length) {
      if (used === part.length) {
        yield { data: part, final: false };
        part = Buffer.allocUnsafe(size);
        used = 0;
      }
      const copied = chunk.copy(part, used, start, start + Math.min(part.length - used, chunk.length - start));
      used += copied;
      start += copied;
    }
  }
  if (!used) throw new AppError(502, 'The source returned an empty file.');
  yield { data: part.subarray(0, used), final: true };
}

const idle = 120_000;

// A token owns a sequential reader and one replayable part. The browser
// requests the next part only after the current one has reached local disk.
export class Transfer {
  controller = new AbortController();
  expires = Date.now() + idle;
  index = -1;
  active = false;

  constructor(open, size, attachment, type) {
    this.open = open;
    this.size = size;
    this.attachment = attachment;
    this.type = type;
  }

  close() {
    this.controller.abort();
    void this.reader?.return().catch(() => {});
    this.part = null;
  }

  // Validate real media bytes during POST /prepare, while errors can still be
  // shown in the page. Do not restart the source for the subsequent GET.
  async prime(signal) {
    const cancel = () => this.close();
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      this.reader = splitParts(this.open(this.controller.signal), this.size, Math.min(65536, this.size));
      const first = await this.read(0);
      signal.throwIfAborted();
      this.pending = true;
      return first.data.length;
    } catch (error) {
      this.close();
      throw signal.aborted ? signal.reason : error;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  async read(index) {
    if (this.active) throw new AppError(409, 'Wait for the previous part to finish.');
    if (this.pending) {
      if (index !== 0) throw new AppError(409, 'Request the first part before continuing.');
      this.pending = false;
      return this.part;
    }
    if (index === this.index && this.part && this.replays < 2) {
      this.replays++;
      return this.part;
    }
    if (index !== this.index + 1 || this.part?.final) {
      throw new AppError(409, 'Unexpected part number. Restart the download.');
    }

    this.active = true;
    this.part = null;
    const timer = setTimeout(() => this.controller.abort(new AppError(504, 'This part timed out. Try again.')), 300_000);
    try {
      const { signal } = this.controller;
      this.reader ??= splitParts(this.open(signal), this.size);
      const { value } = await this.reader.next();
      signal.throwIfAborted();
      this.part = value;
      this.index = index;
      this.replays = 0;
      this.expires = Date.now() + idle;
      return this.part;
    } catch (error) {
      this.close();
      throw error;
    } finally {
      clearTimeout(timer);
      this.active = false;
    }
  }

  async *attachmentBytes() {
    if (!this.pending) {
      yield* this.open(this.controller.signal);
      return;
    }
    this.pending = false;
    yield this.part.data;
    this.part = null;
    for await (const part of this.reader) yield part.data;
  }

  // Browsers without a writable file picker can save a native streaming
  // attachment. Wait for backpressure instead of buffering the whole file.
  async download(res) {
    if (this.active || (this.reader && !this.pending)) throw new AppError(409, 'Download already started.');
    this.active = true;
    const { signal } = this.controller;
    res.on('close', () => this.close());
    try {
      for await (const chunk of this.attachmentBytes()) {
        signal.throwIfAborted();
        if (!res.headersSent) res.writeHead(200, {
          'Content-Disposition': this.attachment, 'Content-Type': this.type,
          'Accept-Ranges': 'none', 'X-Accel-Buffering': 'no',
        });
        if (!res.write(chunk)) await once(res, 'drain', { signal });
      }
      if (!res.headersSent) throw new AppError(502, 'The source returned an empty file.');
      res.end();
    } catch (error) {
      // Never append JSON to a partly written media stream.
      if (res.headersSent) res.destroy();
      else throw error;
    } finally {
      this.close();
      this.active = false;
    }
  }
}
