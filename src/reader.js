function readerPage(value, base = location.href) {
  try {
    const url = new URL(value, base);
    const source = new URL(base);
    const match = url.pathname.match(/^\/s\/[a-z0-9]+\/(\d+)-([1-9]\d*)\/?$/i);
    if (url.origin !== source.origin || !['https:', 'http:'].includes(url.protocol) || !match) return null;
    return { url: url.href, gid: match[1], index: Number(match[2]) };
  } catch { return null; }
}
function parseReaderPage(doc, value) {
  const page = readerPage(value);
  const image = doc.querySelector('#img');
  if (!page || !image) throw new Error('无法识别图片页，可能需要重新登录或已达到站点限制。');
  let imageUrl;
  try { imageUrl = new URL(image.getAttribute('src'), value); } catch {}
  if (!image.getAttribute('src') || !imageUrl || !['https:', 'http:'].includes(imageUrl.protocol)) throw new Error('图片地址不可用。');
  const links = [...doc.querySelectorAll('a[href]')];
  const reloadControl = doc.querySelector('#loadfail, a[onclick*="nl("]');
  const reloadToken = reloadControl?.getAttribute('onclick')?.match(/\bnl\(\s*(?:'([\w-]{1,200})'|"([\w-]{1,200})"|(\d{1,200}))\s*\)/);
  const reload = new URL(page.url);
  if (reloadToken) reload.searchParams.set('nl', reloadToken[1] || reloadToken[2] || reloadToken[3]);
  function adjacent(delta, selector) {
    const preferred = doc.querySelector(selector);
    for (const link of [preferred, ...links]) {
      if (!link) continue;
      const info = readerPage(link.getAttribute('href'), value);
      if (info?.gid === page.gid && info.index === page.index + delta) return info.url;
    }
    return null;
  }
  const counter = doc.querySelector('#i2 .sn, #i4 .sn, .sn');
  const count = counter?.textContent.replace(/,/g, '').match(/(\d+)\s*\/\s*(\d+)/);
  const last = readerPage(doc.querySelector('a#last[href]')?.getAttribute('href'), value);
  const total = Number(count?.[1]) === page.index && Number(count[2]) >= page.index ? Number(count[2])
    : last?.gid === page.gid && last.index >= page.index ? last.index : null;
  const gallery = links.map(link => {
    try {
      const url = new URL(link.getAttribute('href'), value);
      return url.origin === new URL(value).origin && new RegExp('^/g/' + page.gid + '/[a-z0-9]+/?$', 'i').test(url.pathname) ? url.href : null;
    } catch { return null; }
  }).find(Boolean);
  return {
    ...page, imageUrl: imageUrl.href, reloadUrl: reloadToken ? reload.href : null, prev: adjacent(-1, '#prev'), next: adjacent(1, '#next'), first: page.index === 1 ? page.url : adjacent(1 - page.index, '#first'), total, gallery,
    animated: /\.(?:gif|apng)$|[-/]gif\//i.test(imageUrl.pathname),
    last: last?.gid === page.gid && last.index === total ? last.url : null,
    width: image.naturalWidth || Number(image.getAttribute('width')) || parseFloat(image.style.width) || 0,
    height: image.naturalHeight || Number(image.getAttribute('height')) || parseFloat(image.style.height) || 0,
  };
}
// 阅读、跳转和下载共享正在读取的页面和已解析的地址。
function createReaderPageLoader(initial) {
  const pages = new Map([[initial.index, initial]]);
  const links = new Map();
  let perPage = 0;
  function remember(info) {
    for (const url of [info.first, info.prev, info.url, info.next, info.last]) {
      if (url) links.set(readerPage(url).index, url);
    }
    return info;
  }
  remember(initial);
  async function request(url, index, signal, refresh) {
    const target = readerPage(url);
    if (target?.gid !== initial.gid || target.index !== index) throw new Error('缺少同一画廊的图片页地址。');
    const response = await fetch(url, { credentials: 'same-origin', cache: refresh ? 'reload' : 'default', signal, redirect: 'error' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const page = readerPage(response.url || url);
    if (page?.gid !== initial.gid || page.index !== index) throw new Error('图片页发生跳转，请返回原页检查。');
    const html = await response.text();
    signal.throwIfAborted();
    return remember(parseReaderPage(new DOMParser().parseFromString(html, 'text/html'), page.url));
  }
  async function readPage(url, index, signal, refresh = false) {
    if (!refresh && pages.has(index)) {
      try { return await pages.get(index); }
      catch (error) { if (error.name !== 'AbortError') throw error; }
    }
    signal.throwIfAborted();
    const pending = request(url, index, signal, refresh);
    pages.set(index, pending);
    try { return await pending; }
    catch (error) {
      if (pages.get(index) === pending) pages.delete(index);
      throw error;
    }
  }
  async function readIndex(number, signal) {
    if (!initial.gallery) throw new Error('未找到画廊目录链接。');
    const url = new URL(initial.gallery);
    url.hash = ''; url.search = '';
    if (number) url.searchParams.set('p', number);
    const response = await fetch(url.href, { credentials: 'same-origin', redirect: 'error', signal });
    if (!response.ok) throw new Error('读取画廊目录失败（HTTP ' + response.status + '）。');
    const final = new URL(response.url || url.href);
    if (final.origin !== url.origin || final.pathname !== url.pathname) throw new Error('画廊目录发生跳转。');
    const html = await response.text();
    signal.throwIfAborted();
    let max = 0;
    // 每张图的地址都有独立令牌，只使用当前画廊实际提供的链接。
    for (const link of galleryDocument(html).querySelectorAll('#gdt a[href]')) {
      const page = readerPage(link.getAttribute('href'), url);
      if (page?.gid !== initial.gid || (initial.total && page.index > initial.total)) continue;
      links.set(page.index, page.url);
      max = Math.max(max, page.index);
    }
    if (!max) throw new Error('未找到画廊目录，请检查访问权限。');
    if (!number) perPage = max;
  }
  async function locate(index, signal) {
    if (!links.has(index) && !perPage) await readIndex(0, signal);
    if (!links.has(index) && index > perPage) await readIndex(Math.floor((index - 1) / perPage), signal);
    if (!links.has(index)) throw new Error('目录中没有第 ' + index + ' 张。');
    return readPage(links.get(index), index, signal);
  }
  return { readPage, locate };
}
function readerBounds(first, last, direction, config, total) {
  return {
    first: Math.max(1, first - (direction > 0 ? config.behind : config.ahead)),
    last: Math.min(total || Infinity, last + (direction > 0 ? config.ahead : config.behind)),
  };
}
function readerWindow(first, last, direction, config, total) {
  const bounds = readerBounds(first, last, direction, config, total), indices = new Set();
  for (let index = bounds.first; index <= bounds.last; index++) indices.add(index);
  const overflow = total ? Math.min(total, Math.max(0, last + (direction > 0 ? config.ahead : config.behind) - total)) : 0;
  for (let index = 1; index <= overflow; index++) indices.add(index);
  return indices;
}

function setupContinuousReader() {
  if (!readerPage(location.href) || document.getElementById('eh-continuous-reader')) return;
  if (!document.querySelector('#img')) {
    const observer = new MutationObserver(() => {
      if (document?.querySelector('#img')) { observer.disconnect(); clearTimeout(timeout); setupContinuousReader(); }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const timeout = setTimeout(() => observer.disconnect(), 10000);
    window.addEventListener('pagehide', () => { observer.disconnect(); clearTimeout(timeout); }, { once: true });
    return;
  }
  let initial;
  try { initial = parseReaderPage(document, location.href); } catch { return; }
  const nativeImage = document.querySelector('#img');
  let restoreSource = nativeImage.getAttribute('src');
  const nativeStyle = nativeImage.getAttribute('style');
  const nativeMarker = document.createComment('eh-reader-image');
  nativeImage.before(nativeMarker);
  function restoreNative() {
    if (nativeMarker.parentNode) nativeMarker.parentNode.insertBefore(nativeImage, nativeMarker.nextSibling);
    if (nativeStyle === null) nativeImage.removeAttribute('style'); else nativeImage.setAttribute('style', nativeStyle);
  }
  const host = document.createElement('div');
  host.id = 'eh-continuous-reader';
  const root = host.attachShadow({ mode: 'open' });
  document.body.append(host);
  let stop = () => {};
  function launcher() {
    host.classList.add('inactive');
    root.innerHTML = '<style>' + READER_STYLE + '</style><button id="reader-start">连续阅读</button>';
    host.dataset.theme = readUI().theme;
    root.getElementById('reader-start').addEventListener('click', () => {
      try { updateUI({ reader: { enabled: true } }); } catch {}
      start();
    });
  }
  function start() {
    try { initial = parseReaderPage(document, location.href); } catch {}
    host.classList.remove('inactive');
    root.innerHTML = `<style>${READER_STYLE}</style>
      <header class="reader-bar">
        <div class="reader-heading">
          <a id="reader-gallery">‹ 画廊</a>
          <h1>连续阅读</h1><span id="reader-progress" role="status"></span>
          <form class="reader-jump" novalidate>
            <input id="reader-jump-page" type="text" inputmode="numeric" autocomplete="off" placeholder="页码" aria-label="跳转至第几页" aria-describedby="reader-jump-status">
            <button id="reader-jump" type="submit">跳转</button>
            <span id="reader-jump-status" role="status"></span>
          </form>
          <button id="reader-download" type="button" title="整本阅读图打包为 ZIP，会消耗浏览配额">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>
            <span>下载画廊</span>
          </button>
        </div>
        <div class="reader-actions">
          <div class="reader-pagination" role="group" aria-label="逐页浏览">
            <button id="reader-prev" type="button" aria-label="上一页" title="上一页" disabled>‹</button>
            <button id="reader-next" type="button" aria-label="下一页" title="下一页" disabled>›</button>
          </div>
          <button id="reader-auto-toggle" type="button" aria-pressed="false">自动翻页</button>
          <details data-section="reader-settings">
            <summary aria-controls="reader-settings">阅读设置</summary>
            <aside id="reader-settings" class="reader-settings" aria-labelledby="reader-settings-title">
              <h2 id="reader-settings-title">阅读设置</h2>
              <section>
                <h3>自动翻页</h3>
                <label>翻页方式<select id="reader-auto-mode"><option value="page">整页翻页</option><option value="smooth">平滑翻页</option></select></label>
                <label>自动循环画廊<input id="reader-auto-loop" type="checkbox"></label>
                <label id="reader-auto-interval-label">翻页 / 循环间隔（秒）<input id="reader-auto-interval" type="number" min="1" max="300"></label>
                <label id="reader-auto-speed-unit-label">速度单位<select id="reader-auto-speed-unit"><option value="pixels">像素/秒</option><option value="seconds">秒/页</option></select></label>
                <label id="reader-auto-speed-label">速度（像素/秒）<input id="reader-auto-speed" type="number" min="10" max="1000"></label>
                <label id="reader-auto-page-seconds-label">速度（秒/页）<input id="reader-auto-page-seconds" type="number" min="1" max="300"></label>
                <p class="reader-hint">整页逐张贴顶，平滑翻页按一屏计算秒数。开启循环后，到末尾等待上述间隔再回首图。手动操作或切到后台时暂停。</p>
              </section>
              <section>
                <h3>图片与缓存</h3>
                <label>显示比例（%）<input id="reader-scale" type="number" min="25" max="200"></label>
                <input id="reader-scale-slider" type="range" min="25" max="200" aria-label="调整图片显示比例">
                <label>最大宽度<input id="reader-width" type="number" min="320" max="2400" step="10"></label>
                <label>图片间距<input id="reader-gap" type="number" min="0" max="40"></label>
                <label>沿方向预加载<input id="reader-ahead" type="number" min="0" max="20"></label>
                <label>反方向保留<input id="reader-behind" type="number" min="0" max="20"></label>
                <p class="reader-hint">图片可按适配宽度缩放，放大后可横向滚动。末尾预加载从首图接续，共用上述张数。</p>
              </section>
              <section>
                <h3>加载重试</h3>
                <label>自动重试次数<input id="reader-retries" type="number" min="0" max="20"></label>
                <label>重试间隔（秒）<input id="reader-retry-interval" type="number" min="0" max="300"></label>
                <p class="reader-hint">0 次关闭自动重试。手动重试立即执行。</p>
              </section>
              <p id="reader-status" role="status"></p>
            </aside>
          </details>
          <button id="reader-theme" type="button"></button>
          <button id="reader-close" type="button">返回原页</button>
        </div>
        <div class="reader-transfer" hidden>
          <span id="reader-download-status" role="status"></span>
          <progress id="reader-download-progress" aria-label="画廊下载进度"></progress>
          <button id="reader-download-cancel" type="button">取消下载</button>
        </div>
      </header>
      <main id="reader-scroll" tabindex="0" aria-label="纵向连续阅读"><div id="reader-pages"></div></main>`;
    const $ = id => root.getElementById(id);
    const scroll = $('reader-scroll'), list = $('reader-pages');
    const gallery = $('reader-gallery');
    if (initial.gallery) gallery.href = initial.gallery; else gallery.hidden = true;
    setupTheme(root, $('reader-theme'), message => { $('reader-status').textContent = message; });
    setupSections(root, message => { $('reader-status').textContent = message; });
    let config = readUI().reader;
    let nativeTaken = false, restoring = false;
    let active = true, direction = 1, lastTop = 0, frame = 0, total = initial.total || (!initial.next ? initial.index : null);
    let autoRunning = false, autoFrame = 0, autoLast = null, autoElapsed = 0, autoDistance = 0, loopElapsed = 0;
    let firstUrl = initial.first;
    let bounds = readerBounds(initial.index, initial.index, direction, config, total);
    let windowIndices = readerWindow(initial.index, initial.index, direction, config, total);
    const records = new Map(), tasks = new Map();
    const { readPage, locate } = createReaderPageLoader(initial);
    const stopDownload = setupReaderDownload($, initial, readPage);
    let viewAnchor = null, viewWidth = scroll.clientWidth, viewCenter = 0.5;
    function inside(index) { return windowIndices.has(index); }
    function windowRecords() { return Array.from(windowIndices, index => records.get(index)).filter(Boolean); }
    // 已挂载的占位始终按页码连续排列，滚动时不必测量全部历史页。
    function firstInView(top) {
      const items = list.children;
      let low = 0, high = items.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (items[mid].getBoundingClientRect().bottom <= top + 1) low = mid + 1;
        else high = mid;
      }
      return items[low] || list.lastElementChild;
    }
    function visible() {
      const viewport = scroll.getBoundingClientRect();
      const first = firstInView(viewport.top);
      let last = first;
      while (last.nextElementSibling && last.nextElementSibling.getBoundingClientRect().top < viewport.bottom - 1) {
        last = last.nextElementSibling;
      }
      return { first: Number(first.dataset.page), last: Number(last.dataset.page) };
    }
    function updateImageVisibility(pages, range) {
      // 已加载的上下各一张保持就绪，离屏动图下载期间无需播放不完整的帧。
      for (const record of pages) {
        const distance = Math.max(range.first - record.index, record.index - range.last);
        const pending = record.info?.animated && record.element.dataset.state === 'loading';
        record.element.toggleAttribute('data-offscreen', distance > 1 || (distance > 0 && pending));
        if (pending && distance <= 0 && record.image !== nativeImage && record.image.fetchPriority === 'low') {
          record.image.fetchPriority = 'high';
        }
      }
    }
    function alignToPage(record) {
      scroll.scrollTop += record.element.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      lastTop = scroll.scrollTop; direction = 1;
      // 循环或跳页可能跨过相邻图片，立即显示已经缓存的目标区域。
      updateImageVisibility(windowRecords(), visible());
      schedule();
    }
    function preservePosition(change) {
      const anchor = firstInView(scroll.getBoundingClientRect().top);
      const before = anchor?.getBoundingClientRect().top;
      change();
      updatePagePadding();
      if (anchor) scroll.scrollTop += anchor.getBoundingClientRect().top - before;
      lastTop = scroll.scrollTop;
    }
    function layout(record) {
      const info = record.info;
      const width = info?.width || initial.width || config.maxWidth;
      const height = info?.height || initial.height || width * 1.4;
      record.element.style.width = Math.min(width, config.maxWidth, scroll.clientWidth || config.maxWidth) * config.scale / 100 + 'px';
      record.element.style.aspectRatio = width + ' / ' + height;
    }
    function updatePagePadding() {
      const last = list.lastElementChild;
      // A short final image still needs enough scroll range to align its top.
      const alignTop = !autoRunning || config.autoMode === 'page';
      const padding = alignTop && last ? Math.max(8, scroll.clientHeight - last.getBoundingClientRect().height) : 8;
      list.style.paddingBottom = padding + 'px';
    }
    function add(index, url, info = null) {
      if (records.has(index)) {
        const record = records.get(index);
        if (!record.element.isConnected && index >= bounds.first && index <= bounds.last) mount(record);
        return record;
      }
      const element = document.createElement('figure');
      element.dataset.page = index;
      element.dataset.state = 'idle';
      const caption = document.createElement('figcaption'); caption.textContent = '第 ' + index + ' 张';
      const placeholder = document.createElement('div'); placeholder.className = 'placeholder'; placeholder.textContent = '等待加载';
      element.append(caption, placeholder);
      const record = { index, url, info, element, placeholder, image: null, error: false, reloadUrl: info?.reloadUrl, refresh: false, recoveries: 0, retryTimer: null, retryStarted: 0, retryError: null };
      records.set(index, record); layout(record);
      if (index >= bounds.first && index <= bounds.last) mount(record);
      return record;
    }
    function mount(record) {
      // Separately cached ranges must not collapse an undiscovered gap in the reading flow.
      const first = list.firstElementChild, last = list.lastElementChild;
      const prepend = first && Number(first.dataset.page) === record.index + 1;
      if (!prepend && last && Number(last.dataset.page) !== record.index - 1) return;
      preservePosition(() => list.insertBefore(record.element, prepend ? first : null));
      // 短图可能让新挂载的缓存页也进入视口。
      schedule();
    }
    function neighbors(range) {
      function extend(start, end, step) {
        for (let i = start; step > 0 ? i < end : i > end; i += step) {
          const index = i + step;
          const url = records.get(index)?.url || records.get(i)?.info?.[step < 0 ? 'prev' : 'next'];
          if (!url) break;
          add(index, url);
        }
      }
      extend(range.first, bounds.first, -1);
      extend(range.last, bounds.last, 1);
      if (bounds.first > 1 && inside(1) && firstUrl) {
        add(1, firstUrl);
        let end = 1;
        while (end + 1 < bounds.first && inside(end + 1)) end++;
        extend(1, end, 1);
      }
    }
    function release(record) {
      if (record.image) {
        if (record.image === nativeImage) {
          if (!restoring) nativeImage.removeAttribute('src');
          restoreNative();
        } else { record.image.removeAttribute('src'); record.image.remove(); }
        record.image = null;
      }
      if (!record.error && record.element.dataset.state !== 'idle') {
        record.element.dataset.state = 'idle'; record.placeholder.hidden = false; record.placeholder.textContent = '滚动到此处重新加载';
      }
    }
    function clearRetry(record) {
      if (record.retryTimer !== null) clearTimeout(record.retryTimer);
      record.retryTimer = null;
    }
    function waitRetry(record, error, started = Date.now()) {
      clearRetry(record);
      record.error = false; record.info = null; record.refresh = true;
      record.retryStarted = started; record.retryError = error;
      release(record);
      record.element.dataset.state = 'retry-wait';
      const delay = Math.max(0, config.retryInterval * 1000 - (Date.now() - started));
      const text = document.createElement('span');
      text.textContent = '加载失败，' + Math.ceil(delay / 1000) + ' 秒后重试（' + record.recoveries + '/' + config.imageRetries + '）';
      const button = document.createElement('button'); button.textContent = '立即重试';
      button.addEventListener('click', () => retryRecord(record));
      record.placeholder.replaceChildren(text, button);
      record.retryTimer = setTimeout(() => {
        record.retryTimer = null;
        if (!active || !inside(record.index)) return;
        record.element.dataset.state = 'idle';
        record.placeholder.textContent = '正在重试…';
        schedule();
      }, delay);
    }
    function applyRetryConfig() {
      for (const record of records.values()) {
        if (!inside(record.index)) continue;
        if (record.retryTimer !== null) {
          if (record.recoveries > config.imageRetries) fail(record, record.retryError);
          else waitRetry(record, record.retryError, record.retryStarted);
        } else if (record.error && record.recoveries < config.imageRetries) {
          record.recoveries++; waitRetry(record, record.retryError);
        }
      }
      schedule();
    }
    function fail(record, error) {
      clearRetry(record); record.retryError = error;
      record.error = true; record.element.dataset.state = 'error';
      record.placeholder.hidden = false; record.placeholder.replaceChildren();
      const text = document.createElement('span'); text.textContent = '第 ' + record.index + ' 张加载失败：' + error.message;
      const retry = document.createElement('button'); retry.textContent = '重试';
      retry.addEventListener('click', () => {
        retryRecord(record);
      });
      record.placeholder.append(text, retry);
    }
    function retryRecord(record) {
      clearRetry(record);
      tasks.get(record.index)?.cancel(); tasks.delete(record.index);
      record.error = false; record.info = null; record.refresh = true; record.recoveries = 0;
      release(record); schedule();
    }
    function finish(record, task, error) {
      if (tasks.get(record.index) !== task) return;
      tasks.delete(record.index);
      if (!active || task.cancelled) return;
      if (error && record.recoveries < config.imageRetries) {
        record.recoveries++; waitRetry(record, error);
      } else if (error) fail(record, error);
      schedule();
    }
    function fetchPage(record) {
      const controller = new AbortController();
      const task = { kind: 'page', cancelled: false, cancel() { this.cancelled = true; controller.abort(); clearTimeout(timer); } };
      tasks.set(record.index, task); record.element.dataset.state = 'fetching';
      record.placeholder.textContent = '正在读取图片页…';
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, config.timeout);
      (async () => {
        const target = record.refresh && record.reloadUrl ? record.reloadUrl : record.url;
        const info = await readPage(target, record.index, controller.signal, record.refresh);
        if (!active || task.cancelled) return;
        preservePosition(() => { record.info = info; record.reloadUrl = info.reloadUrl; record.refresh = false; layout(record); });
        if (info.total) total = info.total;
        if (!info.next) total = info.index;
        if (info.first) firstUrl = info.first;
      })().then(() => finish(record, task), error => finish(record, task, timedOut ? new Error('请求超时') : error)).finally(() => clearTimeout(timer));
    }
    function loadImage(record, visibleNow) {
      const useNative = !nativeTaken && record.index === initial.index && nativeImage.getAttribute('src') && nativeImage.src === record.info.imageUrl;
      const image = useNative ? nativeImage : document.createElement('img');
      if (useNative) { nativeTaken = true; nativeImage.removeAttribute('style'); }
      else {
        image.alt = '第 ' + record.index + ' 张'; image.decoding = 'async';
        if (record.info.animated) image.fetchPriority = visibleNow ? 'high' : 'low';
      }
      const task = { kind: 'image', cancelled: false, finished: false, cancel() { this.cancelled = true; cleanup(); release(record); } };
      tasks.set(record.index, task); record.image = image;
      record.element.dataset.state = 'loading'; record.placeholder.textContent = '正在加载图片…';
      const timer = setTimeout(() => done(new Error('图片加载超时')), config.timeout);
      const onLoad = () => done();
      const onError = () => done(new Error('图片地址失效或网络异常'));
      function cleanup() { clearTimeout(timer); image.removeEventListener('load', onLoad); image.removeEventListener('error', onError); }
      function done(error) {
        if (task.cancelled || task.finished || !active) return;
        task.finished = true; cleanup();
        if (error) release(record);
        else {
          preservePosition(() => {
            record.info.width = image.naturalWidth || record.info.width;
            record.info.height = image.naturalHeight || record.info.height;
            layout(record);
          });
          if (record.index === initial.index) restoreSource = record.info.imageUrl;
          record.recoveries = 0; record.retryError = null;
          record.element.dataset.state = 'loaded'; record.placeholder.hidden = true;
        }
        finish(record, task, error);
      }
      image.addEventListener('load', onLoad); image.addEventListener('error', onError);
      record.element.append(image);
      if (!useNative) image.src = record.info.imageUrl;
      else if (image.complete) queueMicrotask(() => done(image.naturalWidth ? undefined : new Error('原站图片未加载成功')));
    }
    function reconcile() {
      frame = 0;
      if (!active) return;
      const range = visible();
      const anchorRect = records.get(range.first)?.element.getBoundingClientRect();
      if (anchorRect?.height) viewAnchor = { index: range.first, fraction: (scroll.getBoundingClientRect().top - anchorRect.top) / anchorRect.height };
      viewWidth = scroll.clientWidth;
      viewCenter = (scroll.scrollLeft + viewWidth / 2) / (scroll.scrollWidth || 1);
      // Automatic reading needs a next image even when manual preloading is disabled.
      const loadingConfig = autoRunning ? { ...config, ahead: Math.max(1, config.ahead) } : config;
      const previous = windowIndices;
      bounds = readerBounds(range.first, range.last, direction, loadingConfig, total);
      windowIndices = readerWindow(range.first, range.last, direction, loadingConfig, total);
      const heading = '第 ' + range.first + ' 张' + (total ? ' / ' + total : '');
      if ($('reader-progress').textContent !== heading) $('reader-progress').textContent = heading;
      const movement = direction > 0 ? 'down' : 'up';
      if (host.dataset.direction !== movement) host.dataset.direction = movement;
      if (Number(host.dataset.first) !== bounds.first) host.dataset.first = bounds.first;
      if (Number(host.dataset.last) !== bounds.last) host.dataset.last = bounds.last;
      $('reader-prev').toggleAttribute('disabled', !adjacentPage(range.first, -1));
      $('reader-next').toggleAttribute('disabled', !adjacentPage(range.first, 1));
      neighbors(range);
      for (const [index, task] of tasks) if (!inside(index)) { task.cancel(); tasks.delete(index); }
      for (const index of previous) if (!inside(index)) {
        const record = records.get(index);
        if (!record) continue;
        clearRetry(record); record.recoveries = 0; release(record);
      }
      const pages = windowRecords();
      const inView = record => record.index >= range.first && record.index <= range.last;
      const priority = record => {
        if (inView(record)) return -1000;
        if (record.index < bounds.first && inside(record.index)) return direction > 0 ? total - range.last + record.index : 100 + total - range.last + record.index;
        return direction > 0
          ? record.index > range.last ? record.index - range.last : 100 + range.first - record.index
          : record.index < range.first ? range.first - record.index : 100 + record.index - range.last;
      };
      const queue = pages.filter(record => !record.image && !record.error && record.retryTimer === null && !tasks.has(record.index)).sort((a, b) => priority(a) - priority(b));
      // 动图逐帧到达。保留可见图片的并发，后台动图逐张传输，目录和图片页仍可提前解析。
      const loading = [...tasks].filter(([, task]) => task.kind === 'image').map(([index]) => records.get(index));
      for (const record of queue) {
        if (tasks.size >= config.concurrency) break;
        if (!record.info) { fetchPage(record); continue; }
        const visibleNow = inView(record);
        if (!visibleNow && loading.length && (record.info.animated || loading.some(item => item.info.animated))) continue;
        loadImage(record, visibleNow);
        loading.push(record);
      }
      updateImageVisibility(pages, range);
    }
    function schedule() { if (active && !frame) frame = requestAnimationFrame(reconcile); }
    function resetAutoClock() {
      autoLast = null; autoElapsed = 0; loopElapsed = 0;
      if (autoDistance) scroll.scrollTop += autoDistance;
      autoDistance = 0; list.style.transform = '';
    }
    function pauseAuto(message = '') {
      autoRunning = false; cancelAnimationFrame(autoFrame); autoFrame = 0;
      resetAutoClock();
      if (active) updatePagePadding();
      $('reader-auto-toggle').textContent = '自动翻页';
      $('reader-auto-toggle').setAttribute('aria-pressed', 'false');
      if (message) $('reader-status').textContent = message;
      schedule();
    }
    function atGalleryEnd(elapsed) {
      if (!config.autoLoop) { pauseAuto('已到最后一张，自动翻页已停止。'); return; }
      if (!firstUrl && !records.has(1)) { pauseAuto('无法获取首图地址，循环已暂停。'); return; }
      loopElapsed += elapsed;
      if ($('reader-status').textContent !== '已到末尾，等待循环回首图…') $('reader-status').textContent = '已到末尾，等待循环回首图…';
      schedule();
      const first = records.get(1);
      if (first?.error) { pauseAuto('首图加载失败，循环已暂停。'); return; }
      if (loopElapsed < config.autoInterval * 1000 || first?.element.dataset.state !== 'loaded') return;
      resetAutoClock();
      const prefix = [];
      for (let index = 1; records.has(index); index++) prefix.push(records.get(index).element);
      // Keep separately cached head images out of the scrolling tail until the wrap.
      list.replaceChildren(...prefix); updatePagePadding();
      scroll.scrollTop = 0;
      alignToPage(first);
      $('reader-status').textContent = '已循环回首图。';
    }
    function autoTick(timestamp) {
      autoFrame = 0;
      if (!active || !autoRunning) return;
      const elapsed = autoLast === null ? 0 : Math.min(100, timestamp - autoLast);
      autoLast = timestamp;
      const pages = windowRecords().filter(record => record.index >= bounds.first && record.element.isConnected), last = pages.at(-1);
      const remaining = Math.max(0, scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop);
      if (remaining <= 1 && last?.element.dataset.state === 'loaded' && !last.info.next) {
        atGalleryEnd(elapsed);
        if (autoRunning) autoFrame = requestAnimationFrame(autoTick);
        return;
      }
      const viewport = scroll.getBoundingClientRect();
      if (config.autoMode === 'page') {
        const current = records.get(visible().first), next = current && records.get(current.index + 1);
        if (current?.element.dataset.state === 'loaded' && !current.info.next) {
          atGalleryEnd(elapsed);
          if (autoRunning) autoFrame = requestAnimationFrame(autoTick);
          return;
        }
        if (current?.element.dataset.state === 'loaded' && next?.element.dataset.state === 'loaded') {
          autoElapsed += elapsed;
          if (autoElapsed >= config.autoInterval * 1000) {
            scroll.scrollTop += next.element.getBoundingClientRect().top - viewport.top; autoElapsed = 0;
          }
        } else { autoElapsed = 0; schedule(); }
        autoFrame = requestAnimationFrame(autoTick); return;
      }
      loopElapsed = 0;
      let readyBottom = viewport.top;
      for (const record of pages) {
        const rect = record.element.getBoundingClientRect();
        if (rect.bottom <= viewport.top + 1) continue;
        if (record.element.dataset.state !== 'loaded') break;
        readyBottom = rect.bottom;
        if (record === last && !record.info.next) readyBottom = viewport.bottom + remaining;
      }
      // Do not scroll an unloaded image or an error placeholder past the reader.
      const available = Math.min(remaining, Math.max(0, readyBottom - viewport.bottom));
      if (available >= 1) {
        const speed = config.autoSpeedUnit === 'seconds' ? scroll.clientHeight / config.autoPageSeconds : config.autoSpeed;
        autoDistance += Math.min(speed * elapsed / 1000, available);
        const amount = Math.floor(autoDistance);
        if (amount >= 1) {
          const before = scroll.scrollTop;
          scroll.scrollTop += amount; autoDistance -= scroll.scrollTop - before;
        }
        // Native scroll offsets round to pixels; keep the fractional motion on a compositor layer.
        list.style.transform = 'translate3d(0,' + -autoDistance + 'px,0)';
      } else { autoElapsed = 0; schedule(); }
      autoFrame = requestAnimationFrame(autoTick);
    }
    const jumpPage = $('reader-jump-page'), jumpStatus = $('reader-jump-status');
    let jumpController = null;
    function cancelJump() {
      jumpController?.abort();
      jumpController = null;
      if (jumpStatus.textContent) jumpStatus.textContent = '';
    }
    function onManualScroll() {
      cancelJump();
      if (autoRunning) pauseAuto('自动翻页已暂停。');
    }
    jumpPage.addEventListener('input', cancelJump);
    jumpPage.form.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        cancelJump(); jumpPage.value = ''; scroll.focus({ preventScroll: true });
      }
      event.stopPropagation();
    });
    jumpPage.form.addEventListener('submit', async event => {
      event.preventDefault();
      cancelJump();
      const value = jumpPage.value.trim(), index = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(index) || index < 1 || (total && index > total)) {
        jumpStatus.textContent = total ? '请输入 1–' + total + ' 之间的整数页码。' : '请输入正整数页码。';
        jumpPage.select(); return;
      }
      if (autoRunning) pauseAuto('自动翻页已暂停。');
      const controller = jumpController = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(config.timeout)]);
      jumpStatus.textContent = '正在定位第 ' + index + ' 张…';
      try {
        // 先确认目标页可读，再切换阅读位置，失败时仍可从原处继续。
        const info = await locate(index, signal);
        signal.throwIfAborted();
        const target = add(index, info.url, info);
        if (!target.info || target.error) {
          clearRetry(target);
          target.error = false; target.retryError = null; target.recoveries = 0;
          target.info = info; target.reloadUrl = info.reloadUrl; target.refresh = false;
          layout(target);
        }
        if (info.total) total = info.total;
        if (info.first) firstUrl = info.first;
        if (!target.element.isConnected) list.replaceChildren(target.element);
        updatePagePadding();
        alignToPage(target);
        jumpPage.value = ''; jumpStatus.textContent = '';
        scroll.focus({ preventScroll: true });
      } catch (error) {
        if (controller.signal.aborted) return;
        jumpStatus.textContent = signal.aborted ? '定位超时，请重试。' : '跳转失败，' + error.message;
        jumpPage.select();
      } finally {
        if (jumpController === controller) jumpController = null;
      }
    });
    function onVisibility() { if (document.hidden && autoRunning) pauseAuto('页面已隐藏，自动翻页已暂停。'); }
    $('reader-auto-toggle').addEventListener('click', () => {
      cancelJump();
      if (autoRunning) { pauseAuto(); return; }
      autoRunning = true; direction = 1; resetAutoClock(); updatePagePadding();
      $('reader-auto-toggle').textContent = '暂停翻页';
      $('reader-auto-toggle').setAttribute('aria-pressed', 'true');
      $('reader-status').textContent = '自动翻页已开始。';
      schedule(); autoFrame = requestAnimationFrame(autoTick);
    });
    function onScroll() {
      const delta = scroll.scrollTop - lastTop;
      if (Math.abs(delta) > 1) direction = delta > 0 ? 1 : -1;
      lastTop = scroll.scrollTop; schedule();
    }
    function adjacentPage(index, step) {
      const adjacentIndex = index + step;
      const current = records.get(index);
      const url = records.get(adjacentIndex)?.url || (step === -1 ? current?.info?.prev : current?.info?.next);
      return url ? { index: adjacentIndex, url } : null;
    }
    function goToAdjacentPage(step) {
      const adjacent = adjacentPage(visible().first, step);
      if (!adjacent) return;
      onManualScroll();
      const page = add(adjacent.index, adjacent.url);
      if (!page.element.isConnected) mount(page);
      if (!page.element.isConnected) return;
      page.element.removeAttribute('data-offscreen');
      const distance = page.element.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      scroll.scrollBy({ top: distance, behavior: 'auto' });
      onScroll();
    }
    $('reader-prev').addEventListener('click', () => goToAdjacentPage(-1));
    $('reader-next').addEventListener('click', () => goToAdjacentPage(1));
    function onKey(event) {
      const target = event.composedPath()[0];
      if (event.ctrlKey || event.metaKey || event.altKey || target?.matches?.('input, select, textarea, button, summary, a') || target?.isContentEditable) return;
      let amount = 0;
      const key = event.key.toLowerCase();
      if (['arrowdown', 's'].includes(key)) amount = 80;
      else if (['arrowup', 'w'].includes(key)) amount = -80;
      else if (key === 'pagedown' || key === ' ') amount = scroll.clientHeight * (event.shiftKey ? -0.85 : 0.85);
      else if (key === 'pageup') amount = -scroll.clientHeight * 0.85;
      else if (key === 'home') amount = -scroll.scrollTop;
      else if (key === 'end') amount = scroll.scrollHeight;
      else if (['arrowleft', 'arrowright', 'a', 'd'].includes(key)) {
        goToAdjacentPage(['arrowleft', 'a'].includes(key) ? -1 : 1);
      } else if (key === 'r') {
        const record = records.get(visible().first);
        if (record) retryRecord(record);
      } else if (key === 'escape') { stop(); launcher(); }
      else return;
      event.preventDefault(); event.stopImmediatePropagation();
      onManualScroll();
      if (amount) scroll.scrollBy({ top: amount, behavior: 'auto' });
    }
    function applyConfig(preserveFraction = false) {
      const anchor = preserveFraction ? records.get(visible().first)?.element : null;
      const before = anchor?.getBoundingClientRect();
      const fraction = before?.height ? Math.max(0, (scroll.getBoundingClientRect().top - before.top) / before.height) : 0;
      const center = (scroll.scrollLeft + scroll.clientWidth / 2) / (scroll.scrollWidth || 1);
      preservePosition(() => { list.style.gap = config.gap + 'px'; for (const record of records.values()) layout(record); });
      if (anchor && fraction > 0) {
        const rect = anchor.getBoundingClientRect();
        scroll.scrollTop += rect.top - scroll.getBoundingClientRect().top + fraction * rect.height;
        lastTop = scroll.scrollTop;
      }
      if (preserveFraction) scroll.scrollLeft = center * scroll.scrollWidth - scroll.clientWidth / 2;
      schedule();
    }
    function onResize() {
      resetAutoClock();
      const saved = viewAnchor, widthChanged = scroll.clientWidth !== viewWidth;
      host.style.setProperty('--reader-panel-height', `${Math.max(0, scroll.clientHeight - 12)}px`);
      applyConfig();
      const page = saved && records.get(saved.index)?.element;
      if (widthChanged && page) {
        const rect = page.getBoundingClientRect();
        scroll.scrollTop += rect.top - scroll.getBoundingClientRect().top + saved.fraction * rect.height;
        lastTop = scroll.scrollTop;
      }
      if (widthChanged) scroll.scrollLeft = viewCenter * scroll.scrollWidth - scroll.clientWidth / 2;
      viewWidth = scroll.clientWidth;
    }
    function showAutoMode() {
      $('reader-auto-mode').value = config.autoMode;
      $('reader-auto-speed-unit').value = config.autoSpeedUnit;
      $('reader-auto-loop').checked = config.autoLoop;
      $('reader-auto-interval-label').hidden = config.autoMode !== 'page' && !config.autoLoop;
      $('reader-auto-speed-unit-label').hidden = config.autoMode !== 'smooth';
      $('reader-auto-speed-label').hidden = config.autoMode !== 'smooth' || config.autoSpeedUnit !== 'pixels';
      $('reader-auto-page-seconds-label').hidden = config.autoMode !== 'smooth' || config.autoSpeedUnit !== 'seconds';
      resetAutoClock();
    }
    showAutoMode();
    $('reader-auto-loop').addEventListener('change', () => {
      try {
        updateUI({ reader: { autoLoop: $('reader-auto-loop').checked } }); config = readUI().reader;
        showAutoMode(); applyConfig(); $('reader-status').textContent = '已保存并应用。';
      } catch { showAutoMode(); $('reader-status').textContent = '无法保存阅读设置。'; }
    });
    for (const [id, key, values] of [['reader-auto-mode', 'autoMode', ['page', 'smooth']], ['reader-auto-speed-unit', 'autoSpeedUnit', ['pixels', 'seconds']]]) {
      $(id).addEventListener('change', () => {
        const value = $(id).value;
        if (!values.includes(value)) { showAutoMode(); return; }
        try {
          updateUI({ reader: { [key]: value } }); config = readUI().reader; showAutoMode();
          applyConfig();
          $('reader-status').textContent = '已保存并应用。';
        } catch { showAutoMode(); $('reader-status').textContent = '无法保存阅读设置。'; }
      });
    }
    const scaleSlider = $('reader-scale-slider');
    scaleSlider.value = config.scale;
    scaleSlider.addEventListener('change', () => {
      const scale = $('reader-scale');
      scale.value = scaleSlider.value;
      scale.dispatchEvent(new Event('change'));
    });
    for (const [id, key, min, max] of [['reader-ahead', 'ahead', 0, 20], ['reader-behind', 'behind', 0, 20], ['reader-width', 'maxWidth', 320, 2400], ['reader-scale', 'scale', 25, 200], ['reader-gap', 'gap', 0, 40], ['reader-retries', 'imageRetries', 0, 20], ['reader-retry-interval', 'retryInterval', 0, 300], ['reader-auto-interval', 'autoInterval', 1, 300], ['reader-auto-speed', 'autoSpeed', 10, 1000], ['reader-auto-page-seconds', 'autoPageSeconds', 1, 300]]) {
      $(id).value = config[key];
      $(id).addEventListener('change', () => {
        const value = Number($(id).value);
        if ($(id).value === '' || !Number.isInteger(value) || value < min || value > max) { $(id).value = config[key]; $('reader-status').textContent = '请输入 ' + min + '–' + max + ' 的整数。'; return; }
        try {
          updateUI({ reader: { [key]: value } }); config = readUI().reader;
          if (['autoInterval', 'autoSpeed', 'autoPageSeconds'].includes(key)) resetAutoClock();
          else if (key === 'imageRetries' || key === 'retryInterval') applyRetryConfig();
          else { resetAutoClock(); applyConfig(key === 'scale' || key === 'maxWidth'); }
          $('reader-status').textContent = '已保存并应用。';
        }
        catch { $(id).value = config[key]; $('reader-status').textContent = '无法保存阅读设置。'; }
        if (key === 'scale') scaleSlider.value = config.scale;
      });
    }
    stop = () => {
      if (!active) return;
      restoring = true; active = false; cancelAnimationFrame(frame);
      cancelJump();
      stopDownload();
      pauseAuto();
      for (const task of tasks.values()) task.cancel();
      tasks.clear();
      for (const record of records.values()) { clearRetry(record); release(record); }
      records.clear();
      scroll.removeEventListener('scroll', onScroll);
      for (const event of ['wheel', 'touchstart', 'pointerdown']) scroll.removeEventListener(event, onManualScroll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey, true);
      resizeObserver?.disconnect();
      restoreNative();
      if (nativeImage.getAttribute('src') !== restoreSource) nativeImage.setAttribute('src', restoreSource);
    };
    $('reader-close').addEventListener('click', () => { stop(); launcher(); });
    scroll.addEventListener('scroll', onScroll, { passive: true });
    for (const event of ['wheel', 'touchstart', 'pointerdown']) scroll.addEventListener(event, onManualScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey, true);
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    resizeObserver?.observe(scroll);
    add(initial.index, initial.url, { ...initial });
    applyConfig();
    scroll.focus({ preventScroll: true });
  }
  window.addEventListener('pagehide', () => { stop(); launcher(); });
  window.addEventListener('pageshow', event => { if (event.persisted && readUI().reader.enabled) start(); });
  if (readUI().reader.enabled) start(); else launcher();
}
