import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';

await mkdir('test-results', { recursive: true });
const script = await readFile('dist/eh-search-tool.user.js', 'utf8');
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({ headless: true, ...(existsSync(edge) ? { executablePath: edge } : {}) });
const errors = [];
const pages = [1, 2, 3];
const source = index => '/s/token' + index + '/123-' + index;
function html(index, image) {
  return '<!doctype html><meta charset="utf-8"><title>阅读下载模拟</title><h1>阅读下载模拟</h1>' +
    '<div id="i2"><div class="sn"><span>' + index + '</span> / <span>3</span></div></div>' +
    '<a id="first" href="' + source(1) + '">First</a>' +
    (index > 1 ? '<a id="prev" href="' + source(index - 1) + '">Prev</a>' : '') +
    (index < 3 ? '<a id="next" href="' + source(index + 1) + '">Next</a>' : '') +
    '<a href="/g/123/abcdef/">Gallery</a><a href="/archiver.php?gid=123">Archive Download</a>' +
    '<a href="/fullimg.php?gid=123&page=' + index + '">Download Original</a><img id="img" src="' + image + '">';
}

function checkArchive(zip, images) {
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), pages.length);
  let offset = 0;
  for (const index of pages) {
    assert.equal(zip.readUInt32LE(offset), 0x04034b50);
    assert.equal(zip.readUInt16LE(offset + 8), 0, 'Expected stored PNG data');
    const nameEnd = offset + 30 + zip.readUInt16LE(offset + 26);
    const name = zip.toString('utf8', offset + 30, nameEnd);
    assert.match(name, new RegExp('^0*' + index + '\\.png$'));
    const start = nameEnd + zip.readUInt16LE(offset + 28);
    offset = start + zip.readUInt32LE(offset + 18);
    assert.deepEqual(zip.subarray(start, offset), images[index - 1]);
  }
  assert.equal(offset, zip.readUInt32LE(zip.length - 6), 'Unexpected extra entry');
}

try {
  for (const [origin, width] of [['https://e-hentai.org', 1200], ['https://exhentai.org', 390]]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    const crossOrigin = origin.includes('exhentai');
    const urls = pages.map(index => (crossOrigin ? 'https://cdn.hath.network' : origin) + '/h/' + index + '.png');
    const data = await page.evaluate(pages => pages.map(index => {
      const canvas = document.createElement('canvas');
      canvas.width = 540; canvas.height = 1440;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = ['#c9e2ee', '#cddae7', '#c8dfd9'][index - 1];
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#34475b'; ctx.font = '54px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Page ' + index, 270, 420);
      return canvas.toDataURL().split(',')[1];
    }), pages);
    const images = data.map(encoded => Buffer.from(encoded, 'base64'));
    const requested = [];
    await page.route('**/*', route => {
      const url = route.request().url();
      requested.push(url);
      const index = pages.find(i => origin + source(i) === url);
      if (index) return route.fulfill({ contentType: 'text/html', body: html(index, urls[index - 1]) });
      if (urls.includes(url)) return route.fulfill({ contentType: 'image/png', body: images[urls.indexOf(url)] });
      return route.abort();
    });
    await page.goto(origin + source(2));
    await page.evaluate(({ urls, data }) => {
      localStorage.setItem('eh-search-tool:ui:v1', JSON.stringify({ reader: { ahead: 0, behind: 0 } }));
      window.gmRequests = [];
      window.GM_xmlhttpRequest = ({ url, responseType, onload, onerror }) => {
        window.gmRequests.push(url);
        const timer = setTimeout(() => {
          if (!urls.includes(url) || responseType !== 'arraybuffer') return onerror({});
          const response = Uint8Array.from(atob(data[urls.indexOf(url)]), c => c.charCodeAt(0)).buffer;
          onload({ status: 200, response, finalUrl: url, responseHeaders: 'Content-Type: image/png\r\n' });
        }, 50);
        return { abort: () => clearTimeout(timer) };
      };
    }, { urls, data });
    await page.addScriptTag({ content: script });
    const host = page.locator('#eh-continuous-reader');
    const button = host.locator('.reader-bar #reader-download');
    await host.locator('[data-page="2"][data-state="loaded"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.gmRequests), []);
    assert.ok(!requested.includes(origin + source(1)) && !requested.includes(origin + source(3)));
    assert.equal((await button.textContent()).trim(), '下载画廊');
    const box = await button.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y < 150);
    assert.ok(await host.locator('.reader-bar').evaluate(el => el.scrollWidth <= el.clientWidth));
    const scroll = host.locator('#reader-scroll');
    const position = await scroll.evaluate(el => { el.scrollTop = 120; return el.scrollTop; });
    assert.ok(position > 0);
    await page.screenshot({ path: 'test-results/download-' + width + '.png' });
    const pending = page.waitForEvent('download');
    await button.click();
    await host.locator('#reader-download-progress').waitFor();
    assert.ok(await host.locator('.reader-bar').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.screenshot({ path: 'test-results/download-active-' + width + '.png' });
    const download = await pending;
    assert.match(download.suggestedFilename(), /\.zip$/i);
    checkArchive(await readFile(await download.path()), images);
    const gm = await page.evaluate(() => window.gmRequests);
    if (crossOrigin) assert.deepEqual(gm, urls);
    assert.ok(!requested.concat(gm).some(url => /\/(fullimg|archiver)\b/.test(url)), 'Original or archive requested');
    assert.equal(await scroll.evaluate(el => el.scrollTop), position);
    assert.equal(await host.locator('#reader-progress').textContent(), '第 2 张 / 3');
    assert.equal(page.url(), origin + source(2));
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('Reader download passed: EH/EX, desktop and split view, ordered reading images in ZIP, reading position retained.');
} finally { await browser.close(); }
