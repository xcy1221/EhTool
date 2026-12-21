import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const script = readFileSync('dist/eh-search-tool.user.js', 'utf8');
const url = i => 'https://e-hentai.org/s/token' + i + '/12-' + i;
const image = i => 'https://img.hath.network:5123/h/' + i + '.jpg';
const jpeg = Uint8Array.of(255, 216, 255, 224, 255, 217);
function page(i, total, src = image(i)) {
  return '<h1>Test: A/B</h1><div class="sn"><span>' + i + '</span>/<span>' + total + '</span></div>' +
    (i > 1 ? '<a id="prev" href="' + url(i - 1) + '">Prev</a>' : '') +
    (i < total ? '<a id="next" href="' + url(i + 1) + '">Next</a>' : '') +
    '<img id="img" width="500" height="700" src="' + src + '">';
}

async function until(check) {
  const end = Date.now() + 3500;
  while (!check()) {
    if (Date.now() > end) assert.fail('Timeout waiting for ' + check);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
function open(t, { total = 1, start = 1, html = page(start, total), ahead = 0 } = {}) {
  const dom = new JSDOM(html, { url: url(start), runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  t.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); });
  const pages = [], images = [], downloads = [], revoked = [];
  Object.assign(window, { TextEncoder, TextDecoder, Blob });
  Object.defineProperties(window.document.querySelector('#img'), {
    complete: { value: true }, naturalWidth: { value: 500 }, naturalHeight: { value: 700 },
  });
  window.localStorage.setItem('eh-search-tool:ui:v1', JSON.stringify({ reader: { ahead, behind: 0 } }));
  window.fetch = async (href, options) => {
    const index = Number(href.split('-').at(-1));
    pages.push({ href, options });
    return { ok: true, url: href, text: async () => page(index, total) };
  };
  window.GM_xmlhttpRequest = options => {
    images.push(options);
    return { abort() { options.aborted = true; options.onabort(); } };
  };
  window.URL.createObjectURL = () => 'blob:https://e-hentai.org/test';
  window.URL.revokeObjectURL = href => revoked.push(href);
  window.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
  window.eval(script);
  const root = window.document.querySelector('#eh-continuous-reader').shadowRoot;
  const button = root.getElementById('reader-download');
  return { window, root, button, cancel: root.getElementById('reader-download-cancel'), status: root.getElementById('reader-download-status'),
    pages, images, downloads, revoked, label: () => button.textContent.trim(),
    respond(i, status = 200, bytes = jpeg) { images[i].onload({ status, response: bytes.buffer, finalUrl: images[i].url }); } };
}

test('download shares prefetched pages, pauses at 509, retries only the failed page and can save twice', async t => {
  const app = open(t, { total: 2, ahead: 1 });
  await until(() => app.pages.length === 1);
  assert.equal(app.images.length, 0);
  app.button.click();
  await until(() => app.images.length === 1);
  assert.equal(app.images[0].anonymous, true);
  assert.equal(app.images[0].redirect, 'error');
  app.respond(0);
  await until(() => app.images.length === 2);
  assert.deepEqual(app.pages.map(p => p.href), [url(2)]);
  app.respond(1, 509);
  await until(() => app.label() === '重试下载');
  assert.match(app.status.textContent, /第 2 张.*限制/);
  assert.deepEqual(app.downloads, []);
  app.button.click();
  await until(() => app.images.length === 3);
  assert.deepEqual(app.images.map(r => r.url), [image(1), image(2), image(2)]);
  assert.equal(app.pages[1].href, url(2));
  assert.equal(app.pages[1].options.credentials, 'same-origin');
  app.respond(2);
  await until(() => app.label() === '再次保存');
  app.button.click();
  assert.deepEqual(app.downloads, ['Test_ A_B [12].zip', 'Test_ A_B [12].zip']);
  assert.equal(app.images.length, 3);
  app.cancel.click();
  assert.equal(app.revoked.length, 1);
  assert.equal(app.label(), '下载画廊');
});

test('pause, cancel and exit abort transfers and ignore late results', async t => {
  const app = open(t);
  for (const [i, action] of ['pause', 'cancel', 'exit'].entries()) {
    app.button.click();
    await until(() => app.images.length === i + 1);
    if (action === 'exit') app.root.getElementById('reader-close').click();
    else if (action === 'cancel') app.cancel.click();
    else app.button.click();
    assert.ok(app.images[i].aborted);
    app.respond(i);
    await new Promise(resolve => setTimeout(resolve, 10));
    if (action === 'pause') assert.equal(app.label(), '继续下载');
    if (action === 'cancel') assert.ok(app.status.parentElement.hidden);
    assert.deepEqual(app.downloads, []);
  }
});

test('a normal 509.jpg can be saved again after a local error without fetching it twice', async t => {
  const app = open(t, { html: page(1, 1, image(509)) });
  const createURL = app.window.URL.createObjectURL;
  app.window.URL.createObjectURL = () => { throw new Error('Blob unavailable'); };
  app.button.click();
  await until(() => app.images.length === 1);
  app.respond(0);
  await until(() => app.label() === '重试保存');
  app.window.URL.createObjectURL = createURL;
  app.button.click();
  await until(() => app.downloads.length === 1);
  assert.equal(app.pages.length, 0);
  assert.equal(app.images.length, 1);
});

test('a missing first link uses earlier pages once without moving the reading window', async t => {
  const app = open(t, { start: 3, total: 3 });
  app.button.click();
  for (let i = 0; i < 3; i++) {
    await until(() => app.images.length === i + 1);
    assert.equal(app.images[i].url, image(i + 1));
    app.respond(i);
  }
  await until(() => app.downloads.length === 1);
  assert.deepEqual(app.pages.map(r => r.href), [url(2), url(1)]);
  assert.equal(app.root.querySelectorAll('figure').length, 1);
  assert.equal(app.root.querySelector('figure').dataset.page, '3');
});

test('rejects original and archive URLs, unexpected hosts, 509 placeholders and truncated galleries', async t => {
  for (const html of [
    ...['/fullimg.php?t=1', '/fullimg/1/2', '/archiver.php?gid=12', 'https://hath.network.example/h/1.jpg',
      'https://ehgt.org/g/509.gif'].map(src => page(1, 1, src)),
    page(1, 2).replace(url(2), 'https://exhentai.org/s/token2/12-2'),
    page(1, 1).replace(/<div class="sn">.*?<\/div>/, ''),
  ]) {
    const app = open(t, { html });
    app.button.click();
    await until(() => app.label() === '重试下载');
    assert.equal(app.pages.length + app.images.length + app.downloads.length, 0);
  }
});

test('the reader joins an in-flight download page without a second page request', async t => {
  const app = open(t, { start: 2, total: 2 });
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const fetch = app.window.fetch;
  app.window.fetch = async (...args) => {
    const response = await fetch(...args);
    await wait;
    return response;
  };
  await until(() => !app.root.getElementById('reader-prev').disabled);
  app.button.click();
  await until(() => app.pages.length === 1);
  const behind = app.root.getElementById('reader-behind');
  behind.value = '1';
  behind.dispatchEvent(new app.window.Event('change'));
  await until(() => app.root.querySelector('[data-page="1"]')?.dataset.state === 'fetching');
  release();
  await until(() => app.images.length === 1 && app.root.querySelector('[data-page="1"] img'));
  assert.deepEqual(app.pages.map(r => r.href), [url(1)]);
});

test('rejects HTML and quota text returned with status 200', async t => {
  const app = open(t);
  for (const [i, message] of ['<html>Login</html>', 'You have exceeded your image viewing limits'].entries()) {
    app.button.click();
    await until(() => app.images.length === i + 1);
    app.respond(i, 200, new TextEncoder().encode(message));
    await until(() => app.label() === '重试下载');
    assert.match(app.status.textContent, i ? /配额/ : /阅读图/);
    assert.equal(app.downloads.length, 0);
  }
});
