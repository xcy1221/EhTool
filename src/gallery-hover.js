function parseGalleryTags(doc) {
  const list = doc.getElementById('taglist');
  if (!list) throw new Error('未找到画廊标签，请检查登录状态或访问权限。');
  const tags = new Map();
  for (const node of list.querySelectorAll('[id^="td_"], [id^="ta_"], .gt, .gtl, .gtw')) {
    const anchor = node.matches('a') ? node : node.querySelector('a');
    let key = (node.id || anchor?.id || '').replace(/^(?:td|ta)_/, '');
    if (!key.includes(':') && anchor?.getAttribute('href')) {
      try { key = decodeURIComponent(new URL(anchor.getAttribute('href'), location.origin).pathname.match(/^\/tag\/(.+)$/)?.[1] || ''); } catch { /* Use the row namespace below. */ }
    }
    const row = node.closest('tr');
    const namespace = row?.querySelector('.tc, td')?.textContent.trim().replace(/:$/, '').toLowerCase();
    if (!key.includes(':')) key = `${namespace}:${node.textContent.trim()}`;
    const split = key.indexOf(':');
    const tag = normalizeTag({ namespace: key.slice(0, split), tag: key.slice(split + 1).replace(/_/g, ' ') });
    if (tag) tags.set(tagKey(tag), tag);
  }
  return { title: (doc.getElementById('gn') || doc.getElementById('gj'))?.textContent.trim() || '画廊标签', tags: [...tags.values()] };
}

function galleryThumbnailUrl(value, base) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

function galleryThumbnailSprite(style, base) {
  if (!style) return null;
  const image = style.backgroundImage.match(/^url\((?:"([^"]+)"|'([^']+)'|([^"'()]+))\)$/);
  const src = galleryThumbnailUrl(image?.[1] || image?.[2] || image?.[3], base);
  const width = Number(style.width.match(/^([1-9]\d*)px$/)?.[1]);
  const height = Number(style.height.match(/^([1-9]\d*)px$/)?.[1]);
  const position = (style.backgroundPosition || '0px 0px').match(/^(-?\d+)px\s+(-?\d+)px$/);
  if (!src || !position || !(width <= 4096 && height <= 4096)) return null;
  const [, x, y] = position;
  return { src, width, height, x: -Number(x), y: -Number(y) };
}

function parseGalleryThumbnails(doc, galleryUrl) {
  const thumbnails = [];
  const gid = galleryUrl.pathname.split('/')[2];
  const seen = new Set();
  for (const link of doc.querySelectorAll('#gdt a[href]')) {
    const page = readerPage(link.getAttribute('href'), galleryUrl);
    if (page?.gid !== gid || seen.has(page.index)) continue;
    const candidates = [link.parentElement, link, ...link.querySelectorAll('[style]')];
    let sprite = null;
    for (const candidate of candidates) {
      sprite = galleryThumbnailSprite(candidate.style, galleryUrl);
      if (sprite) break;
    }
    const image = link.querySelector('img');
    const src = sprite?.src || galleryThumbnailUrl(image?.getAttribute('data-src'), galleryUrl)
      || galleryThumbnailUrl(image?.getAttribute('src'), galleryUrl);
    if (!src) continue;
    thumbnails.push({ src, sprite, index: page.index });
    seen.add(page.index);
  }
  const maxCount = HOVER_THUMBNAIL_FIELDS.thumbnailRows.max * HOVER_THUMBNAIL_FIELDS.thumbnailColumns.max;
  return thumbnails.sort((first, second) => first.index - second.index).slice(0, maxCount);
}

function loadGallerySprite(src, sprites) {
  if (!sprites.has(src)) {
    const image = new Image();
    const loaded = new Promise(resolve => {
      image.addEventListener('load', () => resolve(image), { once: true });
      image.addEventListener('error', () => resolve(null), { once: true });
    });
    sprites.set(src, loaded);
    image.src = src;
  }
  return sprites.get(src);
}

function setupGalleryHover(toolRoot, displayName) {
  if (/^\/(?:g|s)\//.test(location.pathname) || document.getElementById('eh-gallery-hover')) return;
  let config = readUI().hover;
  let hovered = null, timer = null, request = null, revision = 0, current = null;
  let thumbnailPreview = null;
  const cache = new Map();
  const host = document.createElement('aside');
  host.id = 'eh-gallery-hover'; host.hidden = true;
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style'); style.textContent = HOVER_STYLE;
  root.append(style);
  const panel = document.createElement('section'); panel.setAttribute('aria-label', '画廊悬停预览');
  panel.innerHTML = `
    <header>
      <div class="gallery-heading"><span class="eyebrow">画廊预览</span><h2 id="hover-title"></h2></div>
      <button type="button" id="hover-close" aria-label="关闭画廊预览">×</button>
    </header>
    <div id="hover-content"><div id="hover-tags" role="status" aria-live="polite"></div></div>`;
  root.append(panel);
  const title = root.getElementById('hover-title');
  const content = root.getElementById('hover-content');
  const tagList = root.getElementById('hover-tags');
  function syncTheme() { host.dataset.theme = toolRoot.host.dataset.theme || readUI().theme; }
  syncTheme();
  const themeObserver = new MutationObserver(syncTheme);
  themeObserver.observe(toolRoot.host, { attributes: true, attributeFilter: ['data-theme'] });
  function place() {
    const list = document.querySelector('.itg');
    const gap = list ? window.innerWidth - list.getBoundingClientRect().right - 24 : 320;
    const bottom = window.innerWidth <= 900 || gap < 220;
    host.dataset.placement = bottom ? 'bottom' : 'side';
    host.style.width = `${bottom ? 320 : Math.min(360, gap)}px`;
  }
  function setTitle(text) {
    title.textContent = text;
    title.title = text;
  }
  function message(text) { tagList.textContent = text; }
  function renderTags(info) {
    const list = document.createElement('dl');
    list.className = 'gallery-tags';
    for (const namespace of config.groups) {
      const tags = info.tags.filter(tag => tag.namespace === namespace);
      if (!tags.length) continue;
      const heading = document.createElement('dt'); heading.textContent = NAMESPACES[namespace];
      const chips = document.createElement('dd'); chips.className = 'tags';
      for (const tag of tags) {
        const chip = document.createElement('span'); chip.className = 'tag';
        chip.textContent = displayName(tag); chip.title = tagKey(tag); chips.append(chip);
      }
      list.append(heading, chips);
    }
    if (list.childElementCount) tagList.replaceChildren(list);
    else message(config.groups.length ? '该画廊没有所选组的标签。' : '未选择标签组，请在“设置 → 悬停预览”中勾选。');
  }
  function render(info) {
    setTitle(info.title);
    renderTags(info);
    renderThumbnails(info.thumbnails);
  }
  function updateThumbnailCount(preview) {
    const count = preview.grid.childElementCount;
    preview.countLabel.textContent = `${count} 张`;
    preview.element.hidden = count === 0;
  }
  function createThumbnail({ src, sprite, index }, preview) {
    const label = `第 ${index} 页缩略图`;
    const item = document.createElement(sprite ? 'canvas' : 'img');
    function removeFailedImage() {
      item.remove();
      updateThumbnailCount(preview);
    }
    if (!sprite) {
      item.decoding = 'async';
      item.alt = label;
      item.addEventListener('error', removeFailedImage, { once: true });
      return { item, start() { item.src = src; } };
    }
    const { width, height, x, y } = sprite;
    item.width = width;
    item.height = height;
    item.setAttribute('role', 'img');
    item.setAttribute('aria-label', label);
    return {
      item,
      async start() {
        const image = await loadGallerySprite(src, preview.sprites);
        if (!item.isConnected) return;
        if (image) item.getContext('2d')?.drawImage(image, x, y, width, height, 0, 0, width, height);
        else removeFailedImage();
      },
    };
  }
  function startThumbnails(preview) {
    preview.timer = null;
    if (preview.next >= preview.items.length) return;
    preview.items[preview.next++].start();
    preview.timer = setTimeout(() => startThumbnails(preview), 80);
  }
  function renderThumbnails(thumbnails) {
    if (!thumbnails.length) return;
    if (!thumbnailPreview) {
      const element = document.createElement('div'); element.id = 'hover-thumbnails';
      const header = document.createElement('div'); header.className = 'thumbnail-heading';
      const heading = document.createElement('h3'); heading.textContent = '首页缩略图';
      const countLabel = document.createElement('span'); countLabel.id = 'hover-thumbnail-count';
      header.append(heading, countLabel);
      const grid = document.createElement('div'); grid.className = 'thumbnails';
      element.append(header, grid);
      content.append(element);
      thumbnailPreview = { element, grid, countLabel, items: [], sprites: new Map(), next: 0, timer: null };
    }
    const preview = thumbnailPreview;
    const { thumbnailRows, thumbnailColumns, thumbnailWidth } = config;
    preview.grid.style.setProperty('--thumbnail-columns', thumbnailColumns);
    preview.grid.style.setProperty('--thumbnail-width', `${thumbnailWidth}px`);
    const count = Math.min(thumbnails.length, thumbnailRows * thumbnailColumns);
    while (preview.items.length > count) preview.items.pop().item.remove();
    preview.next = Math.min(preview.next, count);
    for (let index = preview.items.length; index < count; index++) {
      const entry = createThumbnail(thumbnails[index], preview);
      preview.items.push(entry);
      preview.grid.append(entry.item);
    }
    updateThumbnailCount(preview);
    if (preview.timer === null) startThumbnails(preview);
  }
  function hide() {
    host.hidden = true;
    if (!thumbnailPreview) return;
    clearTimeout(thumbnailPreview.timer);
    thumbnailPreview.element.remove();
    thumbnailPreview = null;
  }
  function cancel() {
    clearTimeout(timer); timer = null; revision++;
    if (request) { clearTimeout(request.timeout); request.controller.abort(); request = null; hide(); }
  }
  function galleryAt(target) {
    if (!target?.closest || host.contains(target) || toolRoot.host.contains(target)) return null;
    const element = target.closest('.itg tr') || target.closest('.gl1t, .gl1e, [data-gallery]') || target.closest('a[href]');
    if (!element) return null;
    const links = element.matches('a[href]') ? [element] : element.querySelectorAll('a[href]');
    for (const link of links) {
      try {
        const url = new URL(link.href);
        if (url.origin === location.origin && url.protocol === 'https:' && ['e-hentai.org', 'exhentai.org'].includes(url.hostname) && /^\/g\/\d+\/[a-z0-9]+\/?$/i.test(url.pathname)) {
          return { element, url: `${url.origin}${url.pathname.replace(/\/?$/, '/')}`, title: element.querySelector('.glink')?.textContent.trim() || link.textContent.trim() || '画廊预览' };
        }
      } catch { /* Ignore unrelated links. */ }
    }
    return null;
  }
  async function show(gallery, ticket) {
    if (ticket !== revision || !gallery.element.isConnected) return;
    place(); host.hidden = false; current = null;
    content.scrollTop = 0;
    setTitle(gallery.title);
    if (cache.has(gallery.url)) {
      current = cache.get(gallery.url); cache.delete(gallery.url); cache.set(gallery.url, current); render(current); return;
    }
    message('正在读取画廊预览…');
    const task = { controller: new AbortController(), timeout: null, timedOut: false };
    request = task;
    task.timeout = setTimeout(() => { task.timedOut = true; task.controller.abort(); }, 15000);
    try {
      const response = await fetch(gallery.url, { credentials: 'same-origin', signal: task.controller.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const finalUrl = new URL(response.url || gallery.url);
      if (finalUrl.origin !== location.origin || finalUrl.pathname.replace(/\/?$/, '/') !== new URL(gallery.url).pathname) throw new Error('画廊发生跳转，请打开详情页检查。');
      const html = await response.text();
      if (ticket !== revision) return;
      const template = document.createElement('template');
      template.innerHTML = html;
      const info = parseGalleryTags(template.content);
      info.thumbnails = parseGalleryThumbnails(template.content, finalUrl);
      cache.set(gallery.url, info);
      if (cache.size > 50) cache.delete(cache.keys().next().value);
      current = info; render(info);
    } catch (error) {
      if (ticket === revision) message(task.timedOut ? '读取超时，移开后重新悬停可重试。' : '预览读取失败：' + error.message + ' 移开后重新悬停可重试。');
    } finally {
      clearTimeout(task.timeout);
      if (request === task) request = null;
    }
  }
  function enter(event) {
    if (!config.enabled) return;
    const next = galleryAt(event.target);
    if (next?.element === hovered?.element && next?.url === hovered?.url) return;
    cancel(); hovered = next;
    if (!next) return;
    hide();
    const ticket = revision;
    timer = setTimeout(() => show(next, ticket), config.delay * 1000);
  }
  function leave(event) {
    if (!hovered || !hovered.element.contains(event.target)) return;
    const next = galleryAt(event.relatedTarget);
    if (next?.element === hovered.element && next.url === hovered.url) return;
    cancel(); hovered = null;
  }
  root.getElementById('hover-close').addEventListener('click', () => { cancel(); hide(); });
  document.addEventListener('mouseover', enter);
  document.addEventListener('mouseout', leave);
  window.addEventListener('resize', place);
  const listObserver = new MutationObserver(() => {
    if (hovered && !hovered.element.isConnected) { cancel(); hovered = null; hide(); }
  });
  listObserver.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('pagehide', event => {
    cancel(); hovered = null; hide();
    if (event.persisted) return;
    document.removeEventListener('mouseover', enter); document.removeEventListener('mouseout', leave);
    window.removeEventListener('resize', place); themeObserver.disconnect(); listObserver.disconnect();
  });
  return { refresh() {
    config = readUI().hover;
    if (!config.enabled) { cancel(); hovered = null; hide(); }
    else if (current && !host.hidden) {
      renderTags(current);
      renderThumbnails(current.thumbnails);
    }
    else if (hovered) { const next = hovered; cancel(); timer = setTimeout(() => show(next, revision), config.delay * 1000); }
  } };
}
