import { saveParts } from './parts.js';
import { localLink, prefillUrl, requestError } from './access.js';
const $ = selector => document.querySelector(selector);
const input = $('#url');
const notice = $('#notice');
const submit = $('#submit');
const picker = $('#picker');
const format = $('#format');
const quality = $('#quality');
const download = $('#download');
const progress = $('#progress');
const parts = $('#parts');
const canWrite = typeof window.showSaveFilePicker === 'function';
let preferParts = false;
const buttons = [...document.querySelectorAll('[data-kind]')];
let video, lookup, transfer, lookupTime, kind, expiry;

function size(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 ** 2) return Math.ceil(n / 1024) + ' KiB';
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + ' MiB';
  return (n / 1024 ** 3).toFixed(2) + ' GiB';
}

function duration(seconds) {
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map((n, i) => i ? String(n).padStart(2, '0') : n).join(':');
}

async function post(path, data, signal) {
  let response;
  try {
    response = await fetch('/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal,
    });
  } catch {
    throw new Error('Can’t reach the TubeDrop server. Check your connection and try again.');
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw requestError(problem, response.status, 'The server is unavailable. Try again in a moment.');
  }
  return response;
}

function showFailure(target, error, id) {
  target.textContent = error.message;
  const href = localLink(location.hostname, error.code, id);
  if (!href) return;
  const help = $('#local-help').content.cloneNode(true);
  help.querySelector('[data-local]').href = href;
  target.append(help);
}

function updateInput() {
  notice.textContent = '';
  input.removeAttribute('aria-invalid');
  $('#clear').hidden = !input.value;
  $('#paste').hidden = !!input.value;
}
input.addEventListener('input', updateInput);
$('#clear').onclick = () => {
  input.value = '';
  updateInput();
  input.focus();
};
$('#paste').onclick = async () => {
  input.focus();
  try {
    const pasted = (await navigator.clipboard.readText()).trim();
    if (!pasted) throw new Error();
    input.value = pasted;
    updateInput();
  } catch {
    notice.textContent = 'Clipboard unavailable. Paste directly into the link field.';
  }
};
const prefill = prefillUrl(location);
if (prefill) {
  input.value = prefill;
  history.replaceState(null, '', location.pathname + location.search);
}
updateInput();

async function getOptions(sample) {
  if (lookup) return;
  if (!sample && !input.value.trim()) {
    notice.textContent = 'Paste a YouTube link first.';
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  notice.textContent = '';
  lookup = new AbortController();
  input.readOnly = true;
  for (const btn of [submit, $('#paste'), $('#clear'), $('#sample')]) btn.disabled = true;
  submit.setAttribute('aria-busy', 'true');
  submit.querySelector('span').textContent = 'Checking';
  $('#stop').hidden = false;
  const start = performance.now();
  try {
    const response = await post('inspect', sample ? { sample } : { url: input.value }, lookup.signal);
    video = await response.json();
    lookupTime = Math.round(performance.now() - start);
    showChoices();
  } catch (err) {
    if (!lookup.signal.aborted) showFailure(notice, err, err.videoId);
  } finally {
    lookup = null;
    for (const btn of [submit, $('#paste'), $('#clear'), $('#sample')]) btn.disabled = false;
    input.readOnly = false;
    submit.removeAttribute('aria-busy');
    submit.querySelector('span').textContent = 'Get options';
    $('#stop').hidden = true;
  }
}
$('#lookup').onsubmit = e => { e.preventDefault(); getOptions(false); };
$('#sample').onclick = () => getOptions(true);
$('#stop').onclick = () => lookup?.abort();

function showChoices() {
  $('#name').textContent = video.title;
  $('#byline').textContent = video.channel + (video.duration ? ' · ' + duration(video.duration) : '');
  const image = $('#thumbnail');
  image.classList.toggle('sample', !!video.sample);
  image.onerror = () => {
    image.onerror = null;
    image.classList.add('sample');
    image.src = '/mark.svg';
  };
  image.src = video.sample ? '/drop.svg' : 'https://i.ytimg.com/vi/' + video.id + '/mqdefault.jpg';
  for (const btn of buttons) btn.hidden = !video.choices.some(o => o.kind === btn.dataset.kind);
  $('#rights').hidden = !!video.sample;
  $('#network').open = false;
  preferParts = false;
  setKind(buttons.find(btn => !btn.hidden).dataset.kind);
  picker.showModal();
  picker.scrollTop = 0;
}

function setKind(value) {
  kind = value;
  for (const btn of buttons) btn.setAttribute('aria-pressed', btn.dataset.kind === kind);
  const choices = video.choices.filter(o => o.kind === kind);
  const formats = [...new Set(choices.map(o => o.ext))].sort((a, b) =>
    Number(['mp4', 'mp3'].includes(b)) - Number(['mp4', 'mp3'].includes(a)));
  format.replaceChildren(...formats.map(ext => new Option(ext.toUpperCase(), ext)));
  setQuality();
}
function setQuality() {
  const choices = video.choices.filter(o => o.kind === kind && o.ext === format.value);
  quality.replaceChildren(...choices.map(o => new Option(o.quality, o.index)));
  updateChoice();
}

function stat(key, value) {
  const title = document.createElement('dt'), detail = document.createElement('dd');
  title.textContent = key;
  detail.textContent = value;
  $('#stats').append(title, detail);
}
function updateChoice() {
  clearTimeout(expiry);
  progress.textContent = '';
  progress.classList.remove('error');
  const choice = video.choices[quality.value];
  download.querySelector('span').textContent = 'Download' + (choice.estimate ? '  ·  ~' + size(choice.estimate) : '');
  $('#stats').replaceChildren();
  stat('POST /api/inspect', '200 · ' + lookupTime + ' ms');
  stat('Source', video.sample ? 'Local sample' : 'YouTube');
  if (choice.streams) stat('Stream IDs', choice.streams.join(' + '));
  stat('Output', choice.ext.toUpperCase() + ' · ' + choice.codecs);
  stat('Temporary file limit', video.limitMB + ' MiB');
  parts.checked = choice.multipart || preferParts;
  parts.disabled = choice.multipart;
  const mode = parts.checked ? (canWrite ? 'Ordered parts' : 'Continuous stream') : 'Prepared file';
  stat('Delivery', mode);
  if (canWrite && parts.checked) stat('Part size', size(video.partSize));
  $('#parts-info').textContent = !parts.checked ? 'Save one file without storing it on the server.' :
    (choice.multipart ? 'Selected automatically. ' : '') + (canWrite ?
      'Choose a destination and keep this tab open. Parts are joined into one file.' :
      'Your browser will save one continuous stream. Track it in Downloads.');
}
for (const btn of buttons) btn.onclick = () => setKind(btn.dataset.kind);
format.onchange = setQuality;
quality.onchange = updateChoice;
parts.onchange = () => {
  preferParts = parts.checked;
  updateChoice();
};

// One line is one event. A network chunk can contain several lines, or just
// part of a UTF-8 character. Decode first and retain the incomplete last line.
async function readEvents(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error('Connection interrupted. Please try downloading again.');
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.error) throw requestError(event, event.status);
      if (event.href) return event;
      progress.textContent = event.stage + (event.bytes ? ' · ' + size(event.bytes) : '…');
    }
  }
}

async function downloadParts(signal) {
  const choice = video.choices[quality.value];
  let handle;
  if (canWrite) {
    const title = [...video.title.replace(/[\p{C}<>:"/\\|?*]/gu, ' ').trim()].slice(0, 50).join('') || 'TubeDrop';
    try {
      handle = await window.showSaveFilePicker({ suggestedName: title + ' - ' + choice.quality + '.' + choice.ext });
    } catch (err) {
      if (!['SecurityError', 'NotSupportedError', 'TypeError'].includes(err.name)) throw err;
      // Some embedded contexts expose the picker but only allow native downloads.
    }
  }
  signal.throwIfAborted();
  progress.textContent = 'Checking the selected streams and preparing the first part…';
  const response = await post('prepare', { session: video.session, index: choice.index, parts: true }, signal);
  const ticket = await response.json();
  if (!ticket.parts) throw new Error('Restart TubeDrop and refresh the page to use part downloads.');
  if (!handle) {
    const link = document.createElement('a');
    link.href = ticket.parts + '/download';
    link.download = ticket.name;
    link.textContent = 'Start download';
    stat('File request', 'GET /api/parts/…/download');
    progress.replaceChildren('Check Downloads. If nothing happens, ', link, '.');
    link.click();
    return;
  }
  let writer;
  try {
    signal.throwIfAborted();
    writer = await handle.createWritable();
  } catch (err) {
    void fetch(ticket.parts, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
  stat('Part requests', 'GET /api/parts/…/{index}');
  const bytes = await saveParts(ticket, writer, signal, (count, received) => {
    progress.textContent = 'Part ' + count + ' saved · ' + size(received);
  });
  stat('File size', size(bytes));
  progress.textContent = 'Saved ' + handle.name + ' · ' + size(bytes);
}

download.onclick = async () => {
  if (transfer) return;
  updateChoice();
  transfer = new AbortController();
  download.disabled = $('#settings').disabled = true;
  download.setAttribute('aria-busy', 'true');
  $('#cancel').hidden = false;
  const start = performance.now();
  try {
    if (parts.checked) {
      await downloadParts(transfer.signal);
      return;
    }
    const response = await post('prepare', { session: video.session, index: Number(quality.value) }, transfer.signal);
    const file = await readEvents(response);
    if (transfer.signal.aborted) return;
    stat('POST /api/prepare', '200 · ' + Math.round(performance.now() - start) + ' ms');
    stat('File size', size(file.size));
    stat('File request', 'GET /api/file/…');
    const link = document.createElement('a');
    link.href = file.href;
    link.download = '';
    link.textContent = 'Save file';
    progress.replaceChildren('Your file is ready. ', link);
    link.click();
    expiry = setTimeout(() => { progress.textContent = 'File link expired. Download again to make a new one.'; }, 120_000);
  } catch (err) {
    if (err.status === 413) {
      preferParts = true;
      updateChoice();
    }
    const canceled = transfer.signal.aborted || err.name === 'AbortError';
    if (canceled) progress.textContent = 'Download canceled.';
    else {
      showFailure(progress, err, video.id);
      if (err.stage) stat('Failed during', err.stage + ' · ' + err.status);
    }
    progress.classList.toggle('error', !canceled);
  } finally {
    transfer = null;
    download.removeAttribute('aria-busy');
    download.disabled = $('#settings').disabled = false;
    $('#cancel').hidden = true;
  }
};
$('#cancel').onclick = () => transfer?.abort();
picker.addEventListener('close', () => { transfer?.abort(); clearTimeout(expiry); });
for (const btn of document.querySelectorAll('[data-source]')) btn.onclick = () => $('#source').showModal();
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').onclick = () => dialog.close();
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dialog.close();
  });
}
