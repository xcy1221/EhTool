import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({ headless: true, ...(existsSync(edge) ? { executablePath: edge } : {}) });
const script = await readFile('dist/eh-search-tool.user.js', 'utf8');
const search = '<style>body{font:16px system-ui;background:#eceee6}.itg{width:760px;margin:100px auto;background:#fff;border-collapse:collapse}.itg td{padding:22px;border-bottom:1px solid #ccc}@media(max-width:900px){.itg{width:90%}}</style><form><input name="f_search"></form><table class="itg"><tr id="gallery"><td id="cover">模拟画廊封面</td><td><a href="/g/123/abcdef/"><span class="glink">示例画廊：标签预览</span></a></td></tr><tr><td colspan="2">搜索结果区域</td></tr></table>';
const detail = `<h1 id="gn">示例画廊：标签预览</h1><div id="taglist"><div id="td_language:chinese">chinese</div><div id="td_artist:sample_artist">sample artist</div><div id="td_parody:original">original</div><div id="td_other:full_color">full color</div><div id="td_other:comic">comic</div></div>
  <div id="gdt">
    <a href="/s/abc/123-1"><img src="/mock-thumbnails/page-1.svg" width="60" height="90" alt="1"></a>
    <div class="gdtm"><div style="width:60px;height:90px;background:transparent url('/mock-thumbnails/sprite.svg') -60px 0 no-repeat"><a href="/s/abc/123-2"><img src="/mock-thumbnails/placeholder.gif" alt="2"></a></div></div>
    ${Array.from({ length: 7 }, (_, index) => {
      const page = index + 3;
      if (page === 4) return `<a href="/s/abc/123-4"><div style="width:60px;height:90px;background:transparent url('/mock-thumbnails/sprite.svg') 0px 0px no-repeat"></div></a>`;
      return `<a href="/s/abc/123-${page}"><img src="/mock-thumbnails/page-${page}.svg" width="60" height="90" alt="${page}"></a>`;
    }).join('')}
    <a href="/s/abc/123-10"><div style="width:60px;height:90px;background:transparent url('/mock-thumbnails/page-10.svg') 0px 0px no-repeat"></div></a>
  </div>`;
const thumbnail = '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="90"><rect width="60" height="90" fill="blue"/></svg>';
const sprite = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="60" height="90" fill="red"/><rect x="60" width="60" height="90" fill="#00ff00"/></svg>';

// Playwright fulfills the fixture in one go. Hold the second chunk until the tags are visible.
async function holdThumbnailMarkup(page) {
  return page.evaluateHandle(() => {
    const originalFetch = window.fetch;
    let release;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      if (!new URL(response.url).pathname.startsWith('/g/')) return response;
      window.fetch = originalFetch;
      const html = await response.text();
      const split = html.indexOf('<div id="gdt">');
      if (split < 0) throw new Error('Missing thumbnail fixture');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(html.slice(0, split)));
          release = () => {
            controller.enqueue(encoder.encode(html.slice(split)));
            controller.close();
          };
        }
      }), { headers: response.headers });
    };
    return () => release();
  });
}

async function waitForThumbnails(page, count) {
  await page.waitForFunction(expected => {
    const root = document.getElementById('eh-gallery-hover').shadowRoot;
    const grid = root.querySelector('#hover-thumbnails .thumbnails');
    if (grid?.children.length !== expected) return false;
    return [...grid.children].every(item => item instanceof HTMLCanvasElement
      ? item.getContext('2d').getImageData(0, 0, 1, 1).data[3] > 0
      : item.naturalWidth > 0);
  }, count, { polling: 50 });
}

function thumbnailLayout(thumbnails) {
  return thumbnails.evaluate(grid => {
    const style = getComputedStyle(grid);
    return {
      columns: style.gridTemplateColumns.split(/\s+/).length,
      rows: style.gridTemplateRows.split(/\s+/).length,
      width: Math.round(grid.firstElementChild.getBoundingClientRect().width)
    };
  });
}

const errors = [];
try {
  await mkdir('test-results', { recursive: true });
  for (const site of ['e-hentai.org', 'exhentai.org']) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    let requests = 0, spriteRequests = 0;
    let failNinthThumbnail = false, failedThumbnailRequests = 0;
    const thumbnailRequests = new Set();
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== `https://${site}`) return route.abort();
      if (url.pathname.startsWith('/g/')) {
        requests++;
        const body = failNinthThumbnail ? detail.replace('/page-9.svg', '/page-9.svg?fail=1') : detail;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
      }
      if (url.pathname.startsWith('/mock-thumbnails/')) {
        thumbnailRequests.add(url.pathname);
        if (url.pathname.endsWith('/sprite.svg')) spriteRequests++;
        if (url.pathname.endsWith('/page-9.svg') && url.searchParams.has('fail')) {
          failedThumbnailRequests++;
          return route.fulfill({ status: 404, body: '' });
        }
        return route.fulfill({ contentType: 'image/svg+xml', body: url.pathname.endsWith('/sprite.svg') ? sprite : thumbnail });
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: search });
    });
    const load = async () => { await page.goto('https://' + site + '/'); await page.addScriptTag({ content: script }); };
    await load();
    const tool = page.locator('#eh-search-tool'), preview = page.locator('#eh-gallery-hover');
    await page.locator('#cover').hover(); await page.waitForTimeout(300); await page.mouse.move(900, 400); await page.waitForTimeout(800);
    assert.equal(requests, 0, 'Brief hover must not request gallery details');
    const releaseMarkup = await holdThumbnailMarkup(page);
    await page.locator('#cover').hover();
    await preview.locator('[title="other:comic"]').waitFor({ timeout: 5000 });
    assert.equal(requests, 1); assert.equal(await preview.locator('[title="language:chinese"]').textContent(), '中文');
    const thumbnails = preview.locator('#hover-thumbnails .thumbnails');
    assert.equal(await thumbnails.locator(':scope > *').count(), 0);
    assert.equal(thumbnailRequests.size, 0);
    await page.mouse.move(900, 400);
    await releaseMarkup.evaluate(release => release());
    await releaseMarkup.dispose();
    await waitForThumbnails(page, 9);
    assert.deepEqual(await thumbnailLayout(thumbnails), { columns: 3, rows: 3, width: 60 });
    assert.equal(await preview.getAttribute('data-theme'), 'dark');
    const previewCount = preview.locator('#hover-thumbnail-count');
    assert.equal(await previewCount.textContent(), '9 张');
    const firstStarts = await page.evaluate(() => {
      return performance.getEntriesByType('resource')
        .filter(entry => new URL(entry.name).pathname.startsWith('/mock-thumbnails/'))
        .slice(0, 3)
        .map(entry => ({ path: new URL(entry.name).pathname, time: entry.startTime }));
    });
    assert.deepEqual(firstStarts.map(entry => entry.path), [
      '/mock-thumbnails/page-1.svg', '/mock-thumbnails/sprite.svg', '/mock-thumbnails/page-3.svg'
    ]);
    const intervals = firstStarts.slice(1).map((entry, index) => entry.time - firstStarts[index].time);
    assert.ok(intervals.every(interval => interval >= 45 && interval <= 320), 'Expected staggered requests, got ' + intervals.join(', ') + ' ms');
    assert.deepEqual(await thumbnails.locator('canvas').evaluateAll(canvases => canvases.map(canvas =>
      Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data))), [[0, 255, 0, 255], [255, 0, 0, 255]]);
    assert.equal(spriteRequests, 1, 'Pages sharing a sprite should reuse its loaded image');
    assert.ok(await preview.locator('[title="other:comic"]').evaluate(tag =>
      tag.compareDocumentPosition(tag.getRootNode().getElementById('hover-thumbnails')) & Node.DOCUMENT_POSITION_FOLLOWING));
    assert.ok(!thumbnailRequests.has('/mock-thumbnails/page-10.svg'), 'Only the first nine thumbnails should be requested');
    const list = await page.locator('.itg').boundingBox(), box = await preview.boundingBox();
    assert.ok(box.x >= list.x + list.width, 'Desktop preview should occupy right blank space');
    await page.mouse.move(box.x + 20, box.y + 80); assert.equal(await preview.isVisible(), true);
    await tool.locator('#show-settings').click();
    await tool.locator('[data-hover-group=artist]').uncheck(); await tool.locator('[data-hover-group=parody]').uncheck();
    assert.equal(await preview.locator('[title="artist:sample artist"]').count(), 0);
    const rows = tool.locator('#hover-thumbnail-rows'), columns = tool.locator('#hover-thumbnail-columns');
    const width = tool.locator('#hover-thumbnail-width');
    assert.equal(await rows.inputValue(), '3');
    assert.equal(await columns.inputValue(), '3');
    assert.equal(await width.inputValue(), '60');
    await rows.fill('2'); await rows.press('Tab');
    assert.equal(await thumbnails.locator(':scope > *').count(), 6);
    assert.equal(await previewCount.textContent(), '6 张');
    await columns.fill('5'); await columns.press('Tab');
    await width.fill('48'); await width.press('Tab');
    await waitForThumbnails(page, 10);
    assert.deepEqual(await thumbnailLayout(thumbnails), { columns: 5, rows: 2, width: 48 });
    assert.equal(await previewCount.textContent(), '10 张');
    assert.ok(thumbnailRequests.has('/mock-thumbnails/page-10.svg'), 'Larger grids should request additional thumbnails');
    assert.equal(requests, 1, 'Changing thumbnail settings should reuse the open gallery details');
    await tool.locator('#hover-delay').fill('0.2'); await tool.locator('#hover-delay').press('Tab');
    await tool.locator('#toggle').click(); await page.locator('#cover').hover();
    await preview.locator('[title="other:full color"]').waitFor(); assert.equal(requests, 1, 'Same gallery should be cached');
    await waitForThumbnails(page, 10);
    await page.screenshot({ path: `test-results/hover-${site}.png` });
    failNinthThumbnail = true;
    await load();
    await tool.locator('#launcher').click();
    await tool.locator('#show-settings').click();
    assert.equal(await tool.locator('#hover-delay').inputValue(), '0.2');
    assert.equal(await tool.locator('[data-hover-group=artist]').isChecked(), false);
    assert.equal(await rows.inputValue(), '2');
    assert.equal(await columns.inputValue(), '5');
    assert.equal(await width.inputValue(), '48');
    await tool.locator('#toggle').click();
    await page.locator('#cover').hover(); await preview.locator('.tag').first().waitFor();
    await waitForThumbnails(page, 9);
    assert.deepEqual(await thumbnailLayout(thumbnails), { columns: 5, rows: 2, width: 48 });
    assert.equal(await previewCount.textContent(), '9 张');
    assert.ok(failedThumbnailRequests > 0, 'The failed thumbnail should be requested and removed');
    await page.mouse.move(5, 5);
    assert.equal(await preview.isVisible(), true);
    await page.setViewportSize({ width: 1100, height: 510 });
    await page.waitForFunction(() => document.getElementById('eh-gallery-hover').dataset.placement === 'bottom');
    const fallback = await preview.boundingBox();
    assert.ok(fallback.y > 250 && fallback.y + fallback.height <= 510, 'A narrow side margin should use the bottom corner');
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await preview.boundingBox();
    assert.ok(mobile.x >= 0 && mobile.x + mobile.width <= 390 && mobile.y >= 0 && mobile.y + mobile.height <= 844);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: `test-results/hover-mobile-${site}.png` });
    const lastThumbnail = thumbnails.locator(':scope > *').last();
    await lastThumbnail.scrollIntoViewIfNeeded();
    const lastBox = await lastThumbnail.boundingBox();
    assert.ok(lastBox.y >= mobile.y && lastBox.y + lastBox.height <= mobile.y + mobile.height);
    await preview.locator('#hover-close').click(); assert.equal(await preview.isVisible(), false);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('Hover browser passed: EH/EX delay, cancellation, progressive tags, filtering, configurable staggered thumbnails, cache, persistence and mobile layout.');
} finally { await browser.close(); }
