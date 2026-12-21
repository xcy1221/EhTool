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
    width: image.naturalWidth || Number(image.getAttribute('width')) || parseFloat(image.style.width) || 0,
    height: image.naturalHeight || Number(image.getAttribute('height')) || parseFloat(image.style.height) || 0,
  };
}
// 两个入口共享正在读取的页面和已解析的地址。取消其中一方时，另一方仍可单独继续。
function createReaderPageLoader(initial) {
  const pages = new Map([[initial.index, initial]]);
  async function request(url, index, signal, refresh) {
    const target = readerPage(url);
    if (target?.gid !== initial.gid || target.index !== index) throw new Error('缺少同一画廊的图片页地址。');
    const response = await fetch(url, { credentials: 'same-origin', cache: refresh ? 'reload' : 'default', signal, redirect: 'error' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const page = readerPage(response.url || url);
    if (page?.gid !== initial.gid || page.index !== index) throw new Error('图片页发生跳转，请返回原页检查。');
    return parseReaderPage(new DOMParser().parseFromString(await response.text(), 'text/html'), page.url);
  }
  return async (url, index, signal, refresh = false) => {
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
  };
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
      if (document.querySelector('#img')) { observer.disconnect(); clearTimeout(timeout); setupContinuousReader(); }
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
    const readPage = createReaderPageLoader(initial);
    const stopDownload = setupReaderDownload($, initial, readPage);
    let viewAnchor = null, viewWidth = scroll.clientWidth, viewCenter = 0.5;
    function ordered() { return [...records.values()].sort((a, b) => a.index - b.index); }
    function inside(index) { return windowIndices.has(index); }
    function visible() {
      const viewport = scroll.getBoundingClientRect();
      const pages = ordered().filter(record => {
        if (!record.element.isConnected) return false;
        const rect = record.element.getBoundingClientRect();
        return rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1;
      });
      if (pages.length) return { first: pages[0].index, last: pages.at(-1).index };
      // A resize or an exceptionally long gap can temporarily leave no page intersecting.
      const nearest = ordered().reduce((best, record) => {
        if (!record.element.isConnected) return best;
        const distance = Math.abs(record.element.getBoundingClientRect().top - viewport.top);
        return !best || distance < best.distance ? { index: record.index, distance } : best;
      }, null);
      return { first: nearest?.index || initial.index, last: nearest?.index || initial.index };
    }
    function preservePosition(change) {
      const viewport = scroll.getBoundingClientRect();
      const anchor = ordered().find(record => record.element.isConnected && record.element.getBoundingClientRect().bottom > viewport.top + 1);
      const before = anchor?.element.getBoundingClientRect().top;
      change();
      updatePagePadding();
      if (anchor) scroll.scrollTop += anchor.element.getBoundingClientRect().top - before;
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
      const padding = config.autoMode === 'page' && last ? Math.max(8, scroll.clientHeight - last.getBoundingClientRect().height) : 8;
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
      const mounted = ordered().filter(other => other.element.isConnected);
      const preceding = mounted.findLast(other => other.index < record.index), following = mounted.find(other => other.index > record.index);
      // Separately cached ranges must not collapse an undiscovered gap in the reading flow.
      if ((preceding && preceding.index !== record.index - 1) || (following && following.index !== record.index + 1)) return;
      preservePosition(() => list.insertBefore(record.element, following?.element || null));
    }
    function neighbors() {
      if (inside(1) && firstUrl) add(1, firstUrl);
      for (const record of ordered()) {
        if (!record.info) continue;
        for (const [index, url] of [[record.index - 1, record.info.prev], [record.index + 1, record.info.next]]) {
          if (url && inside(index)) add(index, url);
        }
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
      if (!record.error) { record.element.dataset.state = 'idle'; record.placeholder.hidden = false; record.placeholder.textContent = '滚动到此处重新加载'; }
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
    function loadImage(record) {
      const useNative = !nativeTaken && record.index === initial.index && nativeImage.getAttribute('src') && nativeImage.src === record.info.imageUrl;
      const image = useNative ? nativeImage : document.createElement('img');
      if (useNative) { nativeTaken = true; nativeImage.removeAttribute('style'); }
      else { image.alt = '第 ' + record.index + ' 张'; image.decoding = 'async'; }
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
      bounds = readerBounds(range.first, range.last, direction, loadingConfig, total);
      windowIndices = readerWindow(range.first, range.last, direction, loadingConfig, total);
      host.dataset.direction = direction > 0 ? 'down' : 'up';
      host.dataset.first = bounds.first; host.dataset.last = bounds.last;
      $('reader-progress').textContent = '第 ' + range.first + ' 张' + (total ? ' / ' + total : '');
      $('reader-prev').disabled = !adjacentPage(range.first, -1);
      $('reader-next').disabled = !adjacentPage(range.first, 1);
      neighbors();
      for (const [index, task] of tasks) if (!inside(index)) { task.cancel(); tasks.delete(index); }
      for (const record of records.values()) if (!inside(record.index)) {
        clearRetry(record); record.recoveries = 0; release(record);
      }
      const priority = record => {
        if (record.index >= range.first && record.index <= range.last) return -1000;
        if (record.index < bounds.first && inside(record.index)) return direction > 0 ? total - range.last + record.index : 100 + total - range.last + record.index;
        return direction > 0
          ? record.index > range.last ? record.index - range.last : 100 + range.first - record.index
          : record.index < range.first ? range.first - record.index : 100 + record.index - range.last;
      };
      const queue = ordered().filter(record => inside(record.index) && !record.image && !record.error && record.retryTimer === null && !tasks.has(record.index)).sort((a, b) => priority(a) - priority(b));
      for (const record of queue) {
        if (tasks.size >= config.concurrency) break;
        if (record.info) loadImage(record); else fetchPage(record);
      }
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
      scroll.scrollTop += first.element.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      lastTop = scroll.scrollTop; direction = 1;
      $('reader-status').textContent = '已循环回首图。'; schedule();
    }
    function autoTick(timestamp) {
      autoFrame = 0;
      if (!active || !autoRunning) return;
      const elapsed = autoLast === null ? 0 : Math.min(100, timestamp - autoLast);
      autoLast = timestamp;
      const pages = [...records.values()].filter(record => inside(record.index)).sort((a, b) => a.index - b.index), last = pages.at(-1);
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
    function onManualScroll() { if (autoRunning) pauseAuto('自动翻页已暂停。'); }
    function onVisibility() { if (document.hidden && autoRunning) pauseAuto('页面已隐藏，自动翻页已暂停。'); }
    $('reader-auto-toggle').addEventListener('click', () => {
      if (autoRunning) { pauseAuto(); return; }
      autoRunning = true; direction = 1; resetAutoClock();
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
