// 只使用阅读页 #img 给出的地址。跨域图片走油猴请求，禁止跟随跳转或带出登录凭据。
function checkReaderImageURL(value) {
  const url = new URL(value);
  // 只识别站点提示图路径，画廊的第 509 张也可能恰好叫 509.jpg。
  if (/^\/(?:(?:g|img)\/)?509s?\.(gif|png|jpe?g|webp)$/i.test(url.pathname)) throw new Error('站点提示图片配额不足，请稍后继续。');
  if (url.protocol !== 'https:' || url.username || url.password ||
      !/(^|\.)(hath\.network|ehgt\.org|e-hentai\.org|exhentai\.org)$/i.test(url.hostname) ||
      /^\/(fullimg|archiver)(\.php)?(\/|$)/i.test(url.pathname)) {
    throw new Error('无法使用此阅读图地址。');
  }
  return url;
}

function requestReaderImage(url, signal) {
  if (url.origin === location.origin || typeof GM_xmlhttpRequest !== 'function') {
    return fetch(url.href, { credentials: 'same-origin', redirect: 'error', signal }).then(async response => ({
      status: response.status, response: await response.arrayBuffer(), finalUrl: response.url,
    }));
  }
  let abort;
  return new Promise((resolve, reject) => {
    const request = GM_xmlhttpRequest({
      method: 'GET', url: url.href, responseType: 'arraybuffer', anonymous: true, redirect: 'error',
      onload: resolve,
      onerror: () => reject(new Error('图片请求失败，请检查网络和油猴的图片域名权限。')),
      ontimeout: () => reject(new Error('图片请求超时。')),
      onabort: () => reject(new Error('图片请求已取消。')),
    });
    abort = () => {
      reject(signal.reason);
      request?.abort?.();
    };
    signal.addEventListener('abort', abort, { once: true });
  }).finally(() => signal.removeEventListener('abort', abort));
}

// 校验文件头，避免把登录页、错误文本或站点限额提示图打包为阅读图。
function readerImageExtension(bytes) {
  const header = String.fromCharCode(...bytes.subarray(0, 16));
  if (header.startsWith('\xff\xd8\xff')) return 'jpg';
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) return 'gif';
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'webp';
  if (/^ftypavi[fs]/.test(header.slice(4))) return 'avif';
  const message = new TextDecoder().decode(bytes.subarray(0, 1024));
  if (/image (viewing )?limit|509 bandwidth|insufficient GP|not have sufficient GP/i.test(message)) {
    throw new Error('站点提示图片配额不足，请稍后继续。');
  }
  throw new Error('未收到有效的阅读图，请检查登录状态或稍后重试。');
}

function readerZipName(gid) {
  const title = document.querySelector('#i1 h1, h1')?.textContent || document.title;
  const clean = title.replace(/\s*-\s*(?:E-Hentai Galleries|ExHentai\.org)$/i, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 100);
  return (clean || '画廊') + ' [' + gid + '].zip';
}

function setupReaderDownload($, initial, readPage) {
  const button = $('reader-download'), label = button.querySelector('span'), hint = button.title;
  const cancel = $('reader-download-cancel'), status = $('reader-download-status');
  const strip = status.parentElement, progress = $('reader-download-progress');
  let job = null, controller = null, saved = null, expiry;

  function show(action, message, failed = false) {
    label.textContent = action;
    button.title = message ? action : hint;
    strip.hidden = !message;
    strip.toggleAttribute('data-error', failed);
    status.textContent = message;
    cancel.textContent = saved ? '关闭' : '取消下载';
    progress.hidden = failed || !!saved;
    if (job?.total) {
      progress.max = job.total;
      progress.value = job.index - 1;
    } else progress.removeAttribute('value');
  }
  function reset() {
    controller?.abort();
    controller = job = null;
    clearTimeout(expiry);
    if (saved) URL.revokeObjectURL(saved.href);
    saved = null;
    show('下载画廊', '');
  }
  function save() {
    saved.click();
    clearTimeout(expiry);
    expiry = setTimeout(reset, 60000);
  }
  function report(paused = false) {
    const count = (job.index - 1) + (job.total ? ' / ' + job.total : '') + ' 张';
    show(paused ? '继续下载' : '暂停下载', (paused ? '已暂停 · ' : '阅读图 · ') + count);
  }
  function pageInfo(url, index, signal, refresh = false) {
    // 下载不附带原站强制换源的 nl 参数，重试时也只读取普通页面。
    return readPage(url?.split(/[?#]/)[0], index, AbortSignal.any([signal, AbortSignal.timeout(30000)]), refresh);
  }

  async function run(current, signal) {
    try {
      report();
      // 某些页面缺少首图链接，沿同一画廊的上一页回溯，保留解析结果供正序下载使用。
      while (!current.url && current.head.index > 1) {
        const head = current.head;
        const previous = await pageInfo(head.prev, head.index - 1, signal);
        signal.throwIfAborted();
        current.head = previous;
        current.url = previous.first;
        if (!current.url) {
          show('暂停下载', '正在定位首图 · 第 ' + previous.index + ' 张');
          await new Promise(resolve => setTimeout(resolve, 400));
          signal.throwIfAborted();
        }
      }
      while (!current.total || current.index <= current.total) {
        const { url, index } = current;
        const info = await pageInfo(url, index, signal, current.refresh);
        signal.throwIfAborted();
        current.refresh = false;
        current.total ||= info.total;
        if (!current.total || current.total < initial.index || (info.total && info.total !== current.total) ||
            !!info.next !== (index < current.total)) {
          throw new Error('页数或翻页链接不完整，请检查画廊。');
        }
        const image = checkReaderImageURL(info.imageUrl);
        const response = await requestReaderImage(image, AbortSignal.any([signal, AbortSignal.timeout(45000)]));
        signal.throwIfAborted();
        if (response.status === 429 || response.status === 509) throw new Error('站点限制了请求，请稍后继续。');
        if (response.status !== 200) throw new Error('图片请求失败（HTTP ' + response.status + '）。');
        if (response.finalUrl) checkReaderImageURL(response.finalUrl);
        const bytes = new Uint8Array(response.response);
        const extension = readerImageExtension(bytes);
        const width = Math.max(4, String(current.total).length);
        current.zip.add(String(index).padStart(width, '0') + '.' + extension, bytes);
        current.index++;
        if (!info.next) break;
        current.url = info.next;
        report();
        // 单路请求，给正常的阅读预加载留出时间。
        await new Promise(resolve => setTimeout(resolve, 400));
        signal.throwIfAborted();
      }
      const link = document.createElement('a');
      link.download = readerZipName(initial.gid);
      link.href = URL.createObjectURL(current.zip.finish());
      saved = link;
      save();
      controller = job = null;
      show('再次保存', '已生成 ZIP · ' + (current.index - 1) + ' 张阅读图');
    } catch (error) {
      if (signal.aborted) return;
      controller = null;
      if (current.total && current.index > current.total) {
        if (saved) URL.revokeObjectURL(saved.href);
        saved = null;
        show('重试保存', '无法保存 ZIP，请检查浏览器的下载权限和可用空间。', true);
        return;
      }
      current.refresh = true;
      const reason = error.name === 'TimeoutError' ? '请求超时。' : error.message;
      show('重试下载', '第 ' + current.index + ' 张 · ' + reason, true);
    }
  }
  button.addEventListener('click', () => {
    if (saved) { save(); return; }
    if (controller) {
      controller.abort();
      controller = null;
      report(true);
      return;
    }
    job ||= { zip: createReaderZip(), index: 1, url: initial.first, head: initial, total: initial.total };
    controller = new AbortController();
    run(job, controller.signal);
  });
  cancel.addEventListener('click', () => { reset(); button.focus(); });
  return reset;
}
