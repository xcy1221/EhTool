// ==UserScript==
// @name         eh工具
// @namespace    https://github.com/xcy1221/EhTool
// @version      0.5.18
// @description  左侧浮动eh工具：标签组合与搜索、画廊悬停标签、评论区收起、明暗配色、连续阅读与阅读图下载
// @match        https://e-hentai.org/*
// @match        https://exhentai.org/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_openInTab
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// @connect      hath.network
// @connect      ehgt.org
// @connect      e-hentai.org
// @connect      exhentai.org
// @homepageURL  https://github.com/xcy1221/EhTool
// @supportURL   https://github.com/xcy1221/EhTool/issues
// @updateURL    https://raw.githubusercontent.com/xcy1221/EhTool/main/dist/eh-search-tool.meta.js
// @downloadURL  https://raw.githubusercontent.com/xcy1221/EhTool/main/dist/eh-search-tool.user.js
// ==/UserScript==

(() => {
'use strict';
const NAMESPACES = {
  language: '语言', artist: '作者', group: '社团', parody: '作品', character: '角色',
  cosplayer: 'Cosplayer', female: '女性', male: '男性', mixed: '混合',
  other: '其他', reclass: '分类', location: '地点',
};
const ALIASES = {
  l: 'language', lang: 'language', a: 'artist', g: 'group', circle: 'group',
  p: 'parody', series: 'parody', c: 'character', char: 'character', cos: 'cosplayer',
  f: 'female', m: 'male', x: 'mixed', o: 'other', r: 'reclass', loc: 'location',
};
const SEED_TAGS = [
  ['language', 'chinese', '中文'], ['language', 'english', '英语'],
  ['language', 'japanese', '日语'], ['language', 'korean', '韩语'],
  ['language', 'spanish', '西班牙语'], ['language', 'french', '法语'],
  ['language', 'german', '德语'], ['language', 'translated', '翻译'],
  ['other', 'full color', '全彩'], ['other', 'comic', '漫画'],
  ['other', 'anthology', '合集'], ['other', 'artbook', '画集'],
  ['other', 'story arc', '连续故事'], ['parody', 'original', '原创'],
].map(([namespace, tag, name]) => ({ namespace, tag, name }));

function normalizeTag(value) {
  if (!value || typeof value !== 'object') return null;
  const namespace = ALIASES[value.namespace] || value.namespace;
  const tag = typeof value.tag === 'string' ? value.tag.trim().replace(/\s+/g, ' ').toLowerCase() : '';
  if (!Object.hasOwn(NAMESPACES, namespace) || !tag || tag.length > 150 || /["$:\\\x00-\x1f]/.test(tag)) return null;
  const name = typeof value.name === 'string' ? value.name.slice(0, 160) : tag;
  return { namespace, tag, name, aliases: Array.isArray(value.aliases) ? value.aliases.filter(x => typeof x === 'string').slice(0, 20).map(x => x.slice(0, 160)) : [] };
}
function tagKey(tag) { return `${tag.namespace}:${tag.tag}`; }
function mergeTags(...lists) {
  const result = new Map();
  for (const list of lists) for (const item of list) {
    const tag = normalizeTag(item);
    if (tag) result.set(tagKey(tag), tag);
  }
  return [...result.values()];
}
function parseDictionary(value) {
  let items;
  if (Array.isArray(value)) items = value;
  else if (value && Array.isArray(value.data)) {
    items = value.data.flatMap(row => {
      if (!row || !Object.hasOwn(NAMESPACES, row.namespace) || !row.data || typeof row.data !== 'object') return [];
      return Object.entries(row.data).map(([tag, entry]) => ({ namespace: row.namespace, tag, name: entry?.name }));
    });
  } else throw new Error('词库格式不正确：需要标签数组或 EhTagTranslation JSON。');
  if (items.length > 100000) throw new Error('词库过大，最多支持 100000 个标签。');
  const tags = mergeTags(items);
  if (!tags.length) throw new Error('词库中没有有效标签。');
  return tags;
}
function serializeTag(item) {
  const tag = normalizeTag(item);
  if (!tag) throw new Error('无效标签。');
  const mode = item.mode === 'exclude' ? '-' : item.mode === 'or' ? '~' : '';
  const exactTag = `${tag.tag}${item.exact === false ? '' : '$'}`;
  const term = /\s/.test(tag.tag) ? `"${exactTag}"` : exactTag;
  return `${mode}${tag.namespace}:${term}`;
}
function parseQuery(query) {
  const selected = new Map();
  const rest = [];
  const tokens = String(query).match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  // Keep incomplete quoted input intact instead of silently rewriting it.
  if ((String(query).match(/"/g) || []).length % 2) return { selected: [], base: String(query) };
  for (const token of tokens) {
    const match = token.match(/^([-~]?)([a-z]+):("[^"]+"|[^"$]+)(\$?)$/i);
    if (!match) { rest.push(token); continue; }
    const rawTag = match[3].replace(/^"|"$/g, '');
    const exact = !!match[4] || rawTag.endsWith('$');
    const tag = normalizeTag({ namespace: match[2].toLowerCase(), tag: rawTag.replace(/\$$/, '').replace(/_/g, ' ') });
    if (!tag) { rest.push(token); continue; }
    const item = { ...tag, mode: match[1] === '-' ? 'exclude' : match[1] === '~' ? 'or' : 'include', exact };
    const previous = selected.get(tagKey(tag));
    // Conflicting or repeated terms stay as raw text to preserve their meaning.
    if (previous) rest.push(token); else selected.set(tagKey(tag), item);
  }
  return { selected: [...selected.values()], base: rest.join(' ') };
}
function buildQuery(base, selected) {
  return [String(base).trim(), ...selected.map(serializeTag)].filter(Boolean).join(' ');
}
function searchTags(tags, query, namespace = '', favorites = [], view = 'all', recent = []) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const favoriteSet = new Set(favorites);
  const recentRanks = new Map(recent.map((key, index) => [key, index]));
  return tags.filter(tag => {
    const key = tagKey(tag);
    if (namespace && tag.namespace !== namespace) return false;
    if (view === 'favorites' && !favoriteSet.has(key)) return false;
    if (view === 'recent' && !recentRanks.has(key)) return false;
    const text = `${key} ${tag.name} ${(tag.aliases || []).join(' ')} ${NAMESPACES[tag.namespace]}`.toLowerCase();
    return words.every(word => text.includes(word));
  }).sort((a, b) => {
    if (view === 'recent') return recentRanks.get(tagKey(a)) - recentRanks.get(tagKey(b));
    return Number(favoriteSet.has(tagKey(b))) - Number(favoriteSet.has(tagKey(a)));
  });
}

const STORE = 'eh-search-tool:v1';
const UI_STORE = 'eh-search-tool:ui:v1';
const READER_DEFAULTS = Object.freeze({ enabled: true, ahead: 5, behind: 3, concurrency: 2, imageRetries: 1, retryInterval: 3, timeout: 15000, maxWidth: 1100, scale: 100, gap: 8, autoMode: 'page', autoInterval: 5, autoSpeed: 40, autoSpeedUnit: 'pixels', autoPageSeconds: 20, autoLoop: false });
const HOVER_THUMBNAIL_FIELDS = Object.freeze({
  thumbnailRows: { id: 'hover-thumbnail-rows', label: '行数', defaultValue: 3, min: 1, max: 6 },
  thumbnailColumns: { id: 'hover-thumbnail-columns', label: '列数', defaultValue: 3, min: 1, max: 6 },
  thumbnailWidth: { id: 'hover-thumbnail-width', label: '单张最大宽度（px）', defaultValue: 60, min: 32, max: 160 },
});

function readStore(key, fallback) {
  try {
    return typeof GM_getValue === 'function' ? GM_getValue(key, fallback) : JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
  } catch { return fallback; }
}
function writeStore(key, value) {
  if (typeof GM_setValue === 'function') GM_setValue(key, value);
  else localStorage.setItem(key, JSON.stringify(value));
}
function boundedNumber(value, fallback, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
function readUI() {
  const raw = readStore(UI_STORE, {});
  const reader = raw?.reader;
  const hover = raw?.hover;
  const thumbnails = {};
  for (const [key, { defaultValue, min, max }] of Object.entries(HOVER_THUMBNAIL_FIELDS)) {
    thumbnails[key] = boundedNumber(hover?.[key], defaultValue, min, max);
  }
  return {
    theme: ['light', 'dark'].includes(raw?.theme) ? raw.theme : 'dark',
    sections: raw?.sections && typeof raw.sections === 'object' ? raw.sections : {},
    comments: { enabled: raw?.comments?.enabled !== false, collapsed: raw?.comments?.collapsed === true },
    hover: {
      ...thumbnails,
      enabled: hover?.enabled !== false,
      delay: typeof hover?.delay === 'number' && Number.isFinite(hover.delay) && hover.delay >= 0 && hover.delay <= 10 ? hover.delay : 1,
      groups: Array.isArray(hover?.groups) ? [...new Set(hover.groups.filter(key => Object.hasOwn(NAMESPACES, key)))] : Object.keys(NAMESPACES),
    },
    reader: {
      ...READER_DEFAULTS,
      enabled: reader?.enabled !== false,
      ahead: boundedNumber(reader?.ahead, READER_DEFAULTS.ahead, 0, 20),
      behind: boundedNumber(reader?.behind, READER_DEFAULTS.behind, 0, 20),
      concurrency: boundedNumber(reader?.concurrency, READER_DEFAULTS.concurrency, 1, 4),
      imageRetries: boundedNumber(reader?.imageRetries, READER_DEFAULTS.imageRetries, 0, 20),
      retryInterval: boundedNumber(reader?.retryInterval, READER_DEFAULTS.retryInterval, 0, 300),
      maxWidth: boundedNumber(reader?.maxWidth, READER_DEFAULTS.maxWidth, 320, 2400),
      scale: boundedNumber(reader?.scale, READER_DEFAULTS.scale, 25, 200),
      gap: boundedNumber(reader?.gap, READER_DEFAULTS.gap, 0, 40),
      autoMode: ['page', 'smooth'].includes(reader?.autoMode) ? reader.autoMode : READER_DEFAULTS.autoMode,
      autoInterval: boundedNumber(reader?.autoInterval, READER_DEFAULTS.autoInterval, 1, 300),
      autoSpeed: boundedNumber(reader?.autoSpeed, READER_DEFAULTS.autoSpeed, 10, 1000),
      autoSpeedUnit: ['pixels', 'seconds'].includes(reader?.autoSpeedUnit) ? reader.autoSpeedUnit : READER_DEFAULTS.autoSpeedUnit,
      autoPageSeconds: boundedNumber(reader?.autoPageSeconds, READER_DEFAULTS.autoPageSeconds, 1, 300),
      autoLoop: reader?.autoLoop === true,
    },
  };
}
function updateUI(patch) {
  const previous = readStore(UI_STORE, {});
  writeStore(UI_STORE, { ...previous, ...patch,
    sections: { ...previous?.sections, ...patch.sections },
    reader: { ...previous?.reader, ...patch.reader },
    comments: { ...previous?.comments, ...patch.comments },
    hover: { ...previous?.hover, ...patch.hover },
  });
}
function setupSections(root, onError) {
  const saved = readUI().sections;
  root.querySelectorAll('details[data-section]').forEach(section => {
    const key = section.dataset.section;
    if (typeof saved[key] === 'boolean') section.open = saved[key];
    section.addEventListener('toggle', () => {
      if (!section.isConnected) return;
      if (readUI().sections[key] === section.open) return;
      try { updateUI({ sections: { [key]: section.open } }); }
      catch { onError?.('无法保存展开状态。'); }
    });
  });
}
function setupTheme(root, button, onError) {
  function apply(theme) {
    root.host.dataset.theme = theme;
    button.textContent = theme === 'dark' ? '浅色' : '深色';
    button.setAttribute('aria-label', theme === 'dark' ? '切换为浅色配色' : '切换为深色配色');
  }
  apply(readUI().theme);
  button.addEventListener('click', () => {
    const theme = root.host.dataset.theme === 'dark' ? 'light' : 'dark';
    try { updateUI({ theme }); apply(theme); }
    catch { onError?.('无法保存配色设置。'); }
  });
}

function setupGalleryLinks() {
  const settings = readStore(STORE, {});
  let enabled = settings?.galleryNewTabs !== false;
  let focus = settings?.galleryFocus !== false;
  const originals = new Map();
  function shouldOpenInNewTab(link) {
    try {
      const url = new URL(link.href);
      if (url.protocol !== 'https:' || !['e-hentai.org', 'exhentai.org'].includes(url.hostname)) return false;
      const path = url.pathname.replace(/\/$/, '');
      if (!/^\/g\/\d+\/[a-z0-9]+$/i.test(path)) return false;
      // Keep navigation within this gallery native, including page one without ?p=.
      return url.origin !== location.origin || path !== location.pathname.replace(/\/$/, '');
    } catch { return false; }
  }
  function restore(link, original) {
    if (original.target === null) link.removeAttribute('target'); else link.setAttribute('target', original.target);
    if (original.rel === null) link.removeAttribute('rel'); else link.setAttribute('rel', original.rel);
  }
  function update(link) {
    if (!enabled || !shouldOpenInNewTab(link)) {
      if (originals.has(link)) { restore(link, originals.get(link)); originals.delete(link); }
      return;
    }
    if (!originals.has(link)) originals.set(link, { target: link.getAttribute('target'), rel: link.getAttribute('rel') });
    link.target = '_blank'; link.relList.add('noopener');
  }
  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches('a[href]')) update(node);
    node.querySelectorAll('a[href]').forEach(update);
  }
  scan(document.documentElement);
  document.addEventListener('click', event => {
    if (!enabled || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || typeof GM_openInTab !== 'function') return;
    const link = event.target?.closest?.('a[href]');
    if (!link || link.hasAttribute('download') || !shouldOpenInNewTab(link)) return;
    try { GM_openInTab(link.href, { active: focus, insert: true, setParent: true }); }
    catch { return; }
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') update(record.target);
      else record.addedNodes.forEach(scan);
    }
    for (const link of originals.keys()) if (!link.isConnected) originals.delete(link);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  return { setFocus(value) { focus = value; }, setEnabled(value) {
    enabled = value;
    if (enabled) scan(document.documentElement);
    else { for (const [link, original] of originals) restore(link, original); originals.clear(); }
  } };
}

function collectGalleryTags(list) {
  const tags = new Map();
  for (const node of list.querySelectorAll('[id^="td_"], [id^="ta_"], .gt, .gtl, .gtw')) {
    const anchor = node.matches('a') ? node : node.querySelector('a');
    let key = (node.id || anchor?.id || '').replace(/^(?:td|ta)_/, '');
    if (!key.includes(':') && anchor?.getAttribute('href')) {
      try { key = decodeURIComponent(new URL(anchor.getAttribute('href'), location.origin).pathname.match(/^\/tag\/(.+)$/)?.[1] || ''); } catch { /* Fall back to the title or row namespace. */ }
    }
    if (!key.includes(':') && node.title?.includes(':')) key = node.title;
    if (!key.includes(':')) {
      const namespace = node.closest('tr')?.querySelector('.tc, td')?.textContent.trim().replace(/:$/, '').toLowerCase();
      key = `${namespace}:${node.textContent.trim()}`;
    }
    const split = key.indexOf(':');
    const tag = normalizeTag({ namespace: key.slice(0, split), tag: key.slice(split + 1).replace(/_/g, ' ') });
    if (tag) tags.set(tagKey(tag), tag);
  }
  return [...tags.values()];
}

function galleryDocument(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

async function readGalleryDocument(response, signal, onTags) {
  if (!response.body?.getReader || typeof TextDecoder === 'undefined') {
    return galleryDocument(await response.text());
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = '', doc = null, tagsReady = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      const chunk = decoder.decode(value, { stream: !done });
      if (chunk) { html += chunk; doc = null; }
      if (done) return doc || galleryDocument(html);
      if (tagsReady || !chunk.includes('>') || !html.includes('taglist')) continue;

      // 在最后一个完整的结束标签后插入标记，避开分块末尾尚未闭合的脚本。
      // 解析器会自动补齐未闭合的元素，标记在标签区外才说明标签区已读完。
      const closing = html.lastIndexOf('</', html.lastIndexOf('>'));
      const end = html.indexOf('>', closing) + 1;
      if (closing < 0 || end <= html.length - chunk.length) continue;
      const prefix = galleryDocument(html.slice(0, end) + '<template id="eh-hover-end"></template>');
      const list = prefix.getElementById('taglist');
      const marker = prefix.getElementById('eh-hover-end');
      if (list && marker && !list.contains(marker)) {
        tagsReady = true;
        onTags(prefix);
        if (end === html.length) doc = prefix;
      }
    }
  } finally {
    reader.releaseLock();
  }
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
    <div id="hover-content">
      <div id="hover-tags" role="status" aria-live="polite">
        <div id="hover-groups"></div>
        <div id="hover-status"></div>
      </div>
    </div>`;
  root.append(panel);
  const title = root.getElementById('hover-title');
  const content = root.getElementById('hover-content');
  const tagList = root.getElementById('hover-groups');
  const status = root.getElementById('hover-status');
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
    else if (!config.groups.length) tagList.textContent = '未选择标签组，请在“设置 → 悬停预览”中勾选。';
    else tagList.textContent = info.partial ? '' : '该画廊没有所选组的标签。';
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
    host.hidden = true; current = null;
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
    place(); host.hidden = false;
    content.scrollTop = 0;
    status.textContent = '';
    if (cache.has(gallery.url)) {
      current = cache.get(gallery.url); cache.delete(gallery.url); cache.set(gallery.url, current); render(current); return;
    }
    current = { title: gallery.title, tags: collectGalleryTags(gallery.element), thumbnails: [], partial: true };
    render(current);
    status.textContent = tagList.childElementCount ? '正在补全标签和缩略图…' : '正在读取画廊详情…';
    const task = { gallery, controller: new AbortController(), timeout: null, timedOut: false };
    request = task;
    task.timeout = setTimeout(() => { task.timedOut = true; task.controller.abort(); }, 15000);
    const { signal } = task.controller;
    function showTags(doc) {
      const list = doc.getElementById('taglist');
      if (!list) throw new Error('未找到画廊标签，请检查登录状态或访问权限。');
      const title = (doc.getElementById('gn') || doc.getElementById('gj'))?.textContent.trim() || gallery.title;
      current = { title, tags: collectGalleryTags(list), thumbnails: [] };
      render(current);
      status.textContent = '正在读取缩略图…';
    }
    try {
      const response = await fetch(gallery.url, { credentials: 'same-origin', signal });
      signal.throwIfAborted();
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const finalUrl = new URL(response.url || gallery.url);
      if (finalUrl.origin !== location.origin || finalUrl.pathname.replace(/\/?$/, '/') !== new URL(gallery.url).pathname) throw new Error('画廊发生跳转，请打开详情页检查。');
      const doc = await readGalleryDocument(response, signal, showTags);
      signal.throwIfAborted();
      clearTimeout(task.timeout);
      if (current.partial) showTags(doc);
      // 即使整页一次返回，也先给浏览器机会绘制标签，再解析缩略图。
      if (typeof requestAnimationFrame === 'function' && !document.hidden) {
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        if (ticket !== revision) return;
      }
      current.thumbnails = parseGalleryThumbnails(doc, finalUrl);
      status.textContent = '';
      renderThumbnails(current.thumbnails);
      cache.set(gallery.url, current);
      if (cache.size > 50) cache.delete(cache.keys().next().value);
    } catch (error) {
      if (ticket === revision) status.textContent = task.timedOut ? '读取超时，移开后重新悬停可重试。' : '预览读取失败：' + error.message + ' 移开后重新悬停可重试。';
    } finally {
      clearTimeout(task.timeout);
      if (request === task) request = null;
    }
  }
  function enter(event) {
    if (!config.enabled) return;
    const next = galleryAt(event.target);
    if (next?.element === hovered?.element && next?.url === hovered?.url) return;
    if (next && request?.gallery.url === next.url) { hovered = next; return; }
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
    if (!current || (current.partial && !tagList.childElementCount)) cancel();
    hovered = null;
  }
  root.getElementById('hover-close').addEventListener('click', () => { cancel(); hide(); });
  document.addEventListener('mouseover', enter);
  document.addEventListener('mouseout', leave);
  window.addEventListener('resize', place);
  const listObserver = new MutationObserver(() => {
    const gallery = hovered || request?.gallery;
    if (gallery && !gallery.element.isConnected) { cancel(); hovered = null; hide(); }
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

// 阅读图已经压缩，使用 ZIP 的 STORE 模式，逐张交给 Blob，避免在 JS 堆中拼接整本字节。
function createReaderZip() {
  const files = [], directory = [], encoder = new TextEncoder();
  let offset = 0, directorySize = 0;
  const now = new Date();
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const table = new Uint32Array(256);
  for (let i = 0; i < table.length; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    table[i] = value;
  }

  function add(name, bytes) {
    if (!ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1) throw new TypeError('图片数据应为 Uint8Array。');
    const filename = encoder.encode(name);
    if (!filename.length || filename.length > 0xffff) throw new Error('ZIP 文件名长度无效。');
    const size = bytes.byteLength;
    const nextOffset = offset + 30 + filename.length + size;
    const nextDirectorySize = directorySize + 46 + filename.length;
    if (files.length + 1 >= 0xffff || nextOffset + nextDirectorySize + 22 >= 0xffffffff) {
      throw new Error('画廊大小或图片数量超出 ZIP32 限制。');
    }

    let crc = 0xffffffff;
    for (let i = 0; i < size; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 0xff];
    const header = new DataView(new ArrayBuffer(30 + filename.length));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true); // UTF-8
    header.setUint16(10, time, true);
    header.setUint16(12, date, true);
    header.setUint32(14, ~crc, true);
    header.setUint32(18, size, true);
    header.setUint32(22, size, true);
    header.setUint16(26, filename.length, true);
    new Uint8Array(header.buffer, 30).set(filename);

    const entry = new DataView(new ArrayBuffer(46 + filename.length));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    // 从解压所需版本到额外字段长度，中央目录与本地文件头的 26 字节完全相同。
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(header.buffer, 4, 26));
    entry.setUint32(42, offset, true);
    new Uint8Array(entry.buffer, 46).set(filename);
    files.push(new Blob([header.buffer, bytes]));
    directory.push(entry.buffer);
    offset = nextOffset;
    directorySize = nextDirectorySize;
  }

  function finish() {
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...files, ...directory, end.buffer], { type: 'application/zip' });
  }
  return { add, finish };
}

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

function setupGalleryComments() {
  if (!/^\/g\/\d+\/[a-z\d]+\/?$/i.test(location.pathname) || !readUI().comments.enabled) return;
  const ownerDocument = document;
  function mountComments() {
    const comments = ownerDocument.getElementById('cdiv');
    if (!comments || ownerDocument.getElementById('eh-gallery-comments')) return !!comments;
    const host = ownerDocument.createElement('div');
    host.id = 'eh-gallery-comments';
    host.dataset.theme = readUI().theme;
    const root = host.attachShadow({ mode: 'open' });
    const style = ownerDocument.createElement('style');
    style.textContent = COMMENTS_STYLE;
    const bar = ownerDocument.createElement('div');
    bar.className = 'comments-bar';
    const label = ownerDocument.createElement('h2');
    label.textContent = '评论';
    const toggle = ownerDocument.createElement('button');
    toggle.type = 'button';
    toggle.id = 'comments-toggle';
    bar.append(label, toggle);
    root.append(style, bar);
    comments.before(host);
    const original = { hidden: comments.hidden, display: comments.style.getPropertyValue('display'), priority: comments.style.getPropertyPriority('display') };
    let collapsed = readUI().comments.collapsed;
    function render() {
      if (collapsed) {
        comments.hidden = true;
        comments.style.setProperty('display', 'none', 'important');
      } else {
        comments.hidden = original.hidden;
        if (original.display) comments.style.setProperty('display', original.display, original.priority);
        else comments.style.removeProperty('display');
      }
      toggle.textContent = collapsed ? '展开评论' : '收起评论';
      toggle.setAttribute('aria-expanded', String(!collapsed));
    }
    toggle.addEventListener('click', () => { collapsed = !collapsed; render(); });
    render();
    return true;
  }
  if (mountComments()) return;
  const observer = new MutationObserver(() => { if (mountComments()) observer.disconnect(); });
  observer.observe(ownerDocument.documentElement, { childList: true, subtree: true });
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  setTimeout(() => observer.disconnect(), 10000);
}

const STYLE = ":host {\n  --text:#e9edf5; --muted:#b4bfd1; --surface:#232833; --stage:#171b24;\n  --subtle:#2b3242; --border:#414c60; --hover:#30394a;\n  --accent:#4866a4; --accent-hover:#516fae; --on-accent:#fff; --focus:#b8ccfa; --shadow:#0007;\n  --selection:#303e58; --selection-border:#687eab;\n  --include:#bcd0f5; --include-bg:#2d3a52; --include-border:#687eab; --include-solid:#4866a4;\n  --exclude:#f2b3c3; --exclude-bg:#452e3a; --exclude-border:#925a6a; --exclude-solid:#874653;\n  --or:#dbc4f2; --or-bg:#3e314c; --or-border:#88709d; --or-solid:#684e83;\n  color-scheme:dark;\n}\n:host([data-theme=light]) {\n  --text:#263249; --muted:#55637a; --surface:#fff; --stage:#edf1f7;\n  --subtle:#f2f5fa; --border:#d5dceb; --hover:#e7eefc;\n  --accent:#405d96; --accent-hover:#314b80; --on-accent:#fff; --focus:#3c5487; --shadow:#24334f20;\n  --selection:#e7eefc; --selection-border:#b4c3e0;\n  --include:#3c5487; --include-bg:#e7eefc; --include-border:#b4c3e0; --include-solid:#405d96;\n  --exclude:#8e3e54; --exclude-bg:#faebef; --exclude-border:#d9a5b3; --exclude-solid:#96485b;\n  --or:#6d4d88; --or-bg:#f0eaf7; --or-border:#c8b2de; --or-solid:#6d4d88;\n  color-scheme:light;\n}\n\n:host {\n  position: fixed;\n  left: 12px;\n  top: 72px;\n  width: 540px;\n  max-width: calc(100vw - 24px);\n  z-index: 2147482000;\n  color: var(--text);\n  font: 13px/1.55 system-ui, \"Microsoft YaHei\", \"PingFang SC\", sans-serif;\n  text-align: left;\n  pointer-events: none;\n}\n*, *::before, *::after { box-sizing: border-box; }\n[hidden] { display: none !important; }\n.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }\n#tool-panel {\n  display: flex;\n  flex-direction: column;\n  max-height: calc(100vh - 88px);\n  max-height: calc(100dvh - 88px);\n  background: var(--surface);\n  border: 1px solid var(--border);\n  border-radius: 12px;\n  box-shadow: 0 6px 16px var(--shadow);\n  overflow: hidden;\n  pointer-events: auto;\n}\nheader, .brand, .header-actions { display: flex; align-items: center; gap: 7px; }\nheader { justify-content: space-between; gap: 10px; padding: 11px 15px 8px; flex-shrink: 0; }\n.brand-icon { display: grid; place-items: center; width: 40px; height: 40px; flex: none; }\n.brand-icon svg { display: block; width: 100%; height: 100%; }\nh2, h3, p { margin: 0; }\nh2 { font-size: 20px; font-weight: 720; letter-spacing: -.035em; }\nh3 { font-size: 14px; font-weight: 700; }\n.header-actions { flex-shrink: 0; }\n#body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }\n.tool-body { display: grid; gap: 10px; padding: 14px 15px; }\n.tool-nav { display: flex; flex: none; gap: 16px; padding: 0 15px; border-bottom: 1px solid var(--border); }\n\nbutton, input, select, textarea { color: inherit; font: inherit; min-width: 0; }\nbutton, .file-button {\n  color: var(--text);\n  background: var(--surface);\n  border: 1px solid var(--border);\n  border-radius: 8px;\n  min-height: 34px;\n  padding: 6px 11px;\n  cursor: pointer;\n  line-height: 1.35;\n}\nbutton:hover, .file-button:hover { border-color: var(--focus); background: var(--subtle); }\nbutton:disabled { opacity: .5; cursor: default; }\nbutton:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible, .file-button:focus-within {\n  outline: 2px solid var(--focus);\n  outline-offset: 2px;\n}\nbutton[aria-pressed=true] { background: var(--selection); border-color: var(--selection-border); color: var(--focus); font-weight: 680; }\nbutton.quiet { background: transparent; border-color: transparent; color: var(--muted); }\nbutton.quiet:hover { background: var(--subtle); color: var(--text); }\nbutton.primary, #launcher { background: var(--accent); color: var(--on-accent); border-color: var(--accent); font-weight: 650; }\nbutton.primary:hover, #launcher:hover { background: var(--accent-hover); border-color: var(--accent-hover); }\n#launcher { pointer-events: auto; padding: 10px 12px; box-shadow: 0 4px 16px var(--shadow); }\n.tool-nav button, .tool-nav button[aria-pressed=true] {\n  border: 0;\n  border-bottom: 2px solid transparent;\n  border-radius: 0;\n  background: transparent;\n  padding: 7px 2px 9px;\n}\n.tool-nav button[aria-pressed=true] { border-bottom-color: var(--focus); }\n\nlabel { display: grid; gap: 4px; min-width: 0; color: var(--muted); font-size: 12px; }\ninput:not([type=checkbox]):not([type=file]), select, textarea {\n  width: 100%;\n  min-height: 37px;\n  border: 1px solid var(--border);\n  border-radius: 8px;\n  padding: 7px 9px;\n  color: var(--text);\n  background: var(--surface);\n}\ninput::placeholder { color: var(--muted); opacity: 1; }\ninput:disabled { opacity: .55; }\ninput[type=checkbox] { flex: none; margin: 0; accent-color: var(--accent); }\nfieldset { border: 0; margin: 0; padding: 0; min-width: 0; }\n.grow { flex: 1; min-width: 0; }\n.hint, .empty { color: var(--muted); font-size: 12px; }\n.hint { margin-top: 6px; }\n.empty { margin: 2px 0; }\na { color: var(--focus); font-size: 12px; overflow-wrap: anywhere; }\n.error, #status.error { color: var(--exclude); }\n\nsummary { cursor: pointer; width: fit-content; max-width: 100%; min-height: 28px; padding: 3px 0; color: var(--muted); font-weight: 600; }\n.tag-choice, .picked { position: relative; min-width: 0; }\n.tag-choice > summary, .picked > summary { min-height: 32px; color: var(--text); font-weight: 700; font-size: 14px; }\n.tabs { position: absolute; right: 0; top: 0; display: flex; gap: 4px; }\n.tabs button { min-height: 30px; padding: 4px 9px; }\n.tag-inputs, .manual, .preset-row { display: flex; gap: 8px; align-items: end; min-width: 0; }\n.tag-inputs { margin-top: 5px; }\n.tag-inputs > label:not(.grow) { width: min(32%, 134px); }\n.tag-purpose, #results, .small-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }\n.tag-purpose { margin: 8px 0; }\n.tag-purpose > span { color: var(--muted); font-size: 12px; }\n.tag-purpose button, .tag-row { min-height: 29px; padding: 4px 8px; }\n[data-add-mode=include][aria-pressed=true], .tag-row.include { color: var(--include); background: var(--include-bg); border-color: var(--include-border); }\n[data-add-mode=exclude][aria-pressed=true], .tag-row.exclude { color: var(--exclude); background: var(--exclude-bg); border-color: var(--exclude-border); }\n[data-add-mode=or][aria-pressed=true], .tag-row.or { color: var(--or); background: var(--or-bg); border-color: var(--or-border); }\n#results { align-content: flex-start; max-height: 172px; overflow-y: auto; scrollbar-width: thin; padding: 3px; margin-inline: -3px; }\n.tag-row { max-width: 100%; overflow-wrap: anywhere; font-size: 12px; }\n#more { min-height: 29px; padding: 4px 8px; margin-top: 6px; font-size: 12px; }\n.disclosure { border-bottom: 1px solid var(--border); padding-bottom: 5px; }\n.disclosure[open] > .form-grid, .disclosure[open] > .manual { margin: 5px 0 8px; }\n.tag-choice .disclosure { margin-top: 8px; border-bottom: 0; padding-bottom: 0; }\n.manual { flex-wrap: wrap; }\n.manual .grow { flex-basis: 160px; }\n\n.picked { border-block: 1px solid var(--border); padding: 6px 0 8px; }\n#selected-count { margin-left: 4px; color: var(--focus); font: 600 12px/1.35 ui-monospace, monospace; }\n#clear { position: absolute; top: 6px; right: 0; min-height: 30px; padding: 4px 9px; }\n#selected { display: grid; gap: 6px; margin-top: 2px; }\n.selected-group { border-left: 3px solid var(--include-border); background: var(--include-bg); border-radius: 6px; padding: 5px 7px; }\n.selected-group > strong { color: var(--include); font-size: 12px; }\n.selected-group.exclude { border-color: var(--exclude-border); background: var(--exclude-bg); }\n.selected-group.exclude > strong { color: var(--exclude); }\n.selected-group.or { border-color: var(--or-border); background: var(--or-bg); }\n.selected-group.or > strong { color: var(--or); }\n.chip { display: flex; align-items: center; gap: 4px; margin-top: 4px; min-width: 0; background: var(--surface); border-radius: 5px; padding: 3px 5px; }\n.selected-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 12px; }\n.chip button { min-height: 26px; padding: 3px 5px; font-size: 11px; border-color: transparent; background: transparent; flex-shrink: 0; }\n.chip .to-include { color: var(--include); }\n.chip .to-exclude { color: var(--exclude); }\n.chip .to-or { color: var(--or); }\n.query-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; color: var(--muted); font-size: 12px; margin: 6px 0 4px; }\n#query { font: 12px/1.55 ui-monospace, Consolas, monospace; background: var(--subtle); resize: vertical; min-height: 52px; }\n.small-actions, .preset-row { margin-top: 7px; }\n.small-actions button, .file-button, .preset-row button { font-size: 12px; }\n.preset { display: inline-flex; max-width: 100%; margin: 7px 5px 0 0; }\n.preset button { min-height: 29px; padding: 4px 7px; font-size: 12px; overflow-wrap: anywhere; }\n\n.settings-nav { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 4px; }\n.settings-nav button { min-height: 32px; padding: 5px 8px; }\n.setting-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 45px; padding: 5px 0; }\n.setting-row label { display: block; }\n.setting-row .hint { margin-top: 0; }\n.switch { display: block; position: relative; width: 42px; height: 24px; flex: none; border-radius: 16px; }\n.switch input { position: absolute; inset: 0; margin: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }\n.switch > span { display: block; width: 100%; height: 100%; background: var(--border); border-radius: inherit; pointer-events: none; }\n.switch > span::before { content: \"\"; display: block; width: 18px; height: 18px; background: var(--surface); border-radius: 50%; transform: translate(3px, 3px); }\n.switch input:checked + span { background: var(--accent); }\n.switch input:checked + span::before { background: var(--on-accent); transform: translate(21px, 3px); }\n.switch input:focus-visible + span { outline: 2px solid var(--focus); outline-offset: 2px; }\n.with-unit { display: flex; align-items: center; gap: 5px; max-width: 110px; color: var(--muted); }\n.setting-group { border-top: 1px solid var(--border); padding: 7px 0 8px; margin-top: 8px; }\n.setting-group legend { padding-right: 7px; font-weight: 700; }\n.setting-group:disabled { opacity: .55; }\n.form-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; align-items: end; }\n.form-grid.two, .check-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n.check-grid { display: grid; gap: 7px; }\n.check-grid label { display: flex; align-items: center; gap: 7px; min-height: 31px; padding: 5px 7px; color: var(--text); background: var(--subtle); border-radius: 6px; overflow-wrap: anywhere; }\n.file-button { position: relative; display: inline-grid; place-items: center; overflow: hidden; }\n.file-button input { position: absolute; opacity: 0; inset: 0; width: 100%; height: 100%; cursor: pointer; }\n\nfooter { flex-shrink: 0; background: var(--subtle); }\n#status, #limits { overflow-wrap: anywhere; font-size: 12px; padding: 7px 15px; }\n#status { color: var(--focus); }\n#status:empty, #limits:empty { padding: 0; }\n.search-actions {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) minmax(0, 1.24fr);\n  gap: 8px;\n  padding: 11px 15px;\n  border-top: 1px solid var(--border);\n}\n.search-actions button { min-height: 39px; }\n@media (max-width: 600px) {\n  :host { top: 12px; }\n  #tool-panel { max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); }\n}\n@media (max-width: 420px) {\n  header, .tool-body, .search-actions { padding-inline: 10px; }\n  .tool-nav { padding-inline: 10px; }\n  .tag-inputs > label:not(.grow) { width: 100px; }\n  .brand-icon { width: 36px; height: 36px; }\n  .form-grid { gap: 6px; }\n}\n";
const READER_STYLE = ":host {\n  --text:#e9edf5; --muted:#b4bfd1; --surface:#232833; --stage:#171b24;\n  --subtle:#2b3242; --border:#414c60; --hover:#30394a;\n  --accent:#4866a4; --accent-hover:#516fae; --on-accent:#fff; --focus:#b8ccfa; --shadow:#0007;\n  --selection:#303e58; --selection-border:#687eab;\n  --include:#bcd0f5; --include-bg:#2d3a52; --include-border:#687eab; --include-solid:#4866a4;\n  --exclude:#f2b3c3; --exclude-bg:#452e3a; --exclude-border:#925a6a; --exclude-solid:#874653;\n  --or:#dbc4f2; --or-bg:#3e314c; --or-border:#88709d; --or-solid:#684e83;\n  color-scheme:dark;\n}\n:host([data-theme=light]) {\n  --text:#263249; --muted:#55637a; --surface:#fff; --stage:#edf1f7;\n  --subtle:#f2f5fa; --border:#d5dceb; --hover:#e7eefc;\n  --accent:#405d96; --accent-hover:#314b80; --on-accent:#fff; --focus:#3c5487; --shadow:#24334f20;\n  --selection:#e7eefc; --selection-border:#b4c3e0;\n  --include:#3c5487; --include-bg:#e7eefc; --include-border:#b4c3e0; --include-solid:#405d96;\n  --exclude:#8e3e54; --exclude-bg:#faebef; --exclude-border:#d9a5b3; --exclude-solid:#96485b;\n  --or:#6d4d88; --or-bg:#f0eaf7; --or-border:#c8b2de; --or-solid:#6d4d88;\n  color-scheme:light;\n}\n\n:host {\n  --reader-gutter:12px;\n  --reader-side:296px;\n  position:fixed;\n  inset:0;\n  z-index:2147481000;\n  display:flex;\n  flex-direction:column;\n  background:var(--stage, var(--subtle));\n  color:var(--text);\n  font:13px/1.5 system-ui,\"Microsoft YaHei\",sans-serif;\n  text-align:left;\n}\n:host(.inactive) { inset:auto auto var(--reader-gutter) var(--reader-gutter); background:transparent; }\n* { box-sizing:border-box; } [hidden] { display:none !important; }\n.reader-bar {\n  position:relative;\n  z-index:2;\n  flex:none;\n  display:flex;\n  flex-wrap:wrap;\n  justify-content:space-between;\n  align-items:center;\n  gap:8px 16px;\n  margin:var(--reader-gutter) var(--reader-gutter) 0;\n  padding:8px 10px;\n  background:var(--surface);\n  border:1px solid var(--border);\n  border-radius:11px;\n}\n.reader-heading, .reader-actions, .reader-pagination { display:flex; align-items:center; gap:6px; }\n.reader-heading, .reader-actions { flex-wrap:wrap; min-width:0; }\n.reader-heading h1 { margin:0; font-size:16px; font-weight:650; }\n#reader-progress { color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; white-space:nowrap; }\n.reader-jump { display:flex; align-items:center; gap:4px; margin:0; }\n#reader-jump-page {\n  width:62px; height:32px; padding:4px 6px; text-align:center; font-variant-numeric:tabular-nums;\n  background:var(--subtle); color:var(--text); border:1px solid var(--border); border-radius:7px;\n}\n#reader-jump-page::placeholder { color:var(--muted); }\n#reader-jump-status:not(:empty) {\n  position:absolute; top:calc(100% + 6px); left:0; max-width:100%; padding:6px 10px;\n  border:1px solid var(--border); border-radius:7px; background:var(--surface); box-shadow:0 3px 9px var(--shadow);\n}\n#reader-download { display:inline-flex; align-items:center; gap:5px; margin-inline-start:6px; color:var(--include); white-space:nowrap; }\n.reader-transfer { flex:1 0 100%; min-width:0; display:flex; align-items:center; gap:10px; padding-top:7px; border-top:1px solid var(--border); }\n#reader-download-status { color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }\n.reader-transfer[data-error] #reader-download-status { color:var(--exclude); }\n#reader-download-progress { appearance:none; flex:1; min-width:32px; height:6px; border:0; border-radius:3px; overflow:hidden; background:var(--border); }\n#reader-download-progress::-webkit-progress-bar { background:var(--border); }\n#reader-download-progress::-webkit-progress-value { background:var(--focus); }\n#reader-download-progress::-moz-progress-bar { background:var(--focus); }\n#reader-download-cancel { flex:none; margin-inline-start:auto; min-height:28px; padding:3px 8px; font-size:12px; }\nbutton, summary, input, select { font:inherit; }\nbutton, summary, #reader-gallery {\n  border:1px solid var(--border);\n  border-radius:7px;\n  background:var(--subtle);\n  color:var(--text);\n  min-height:32px;\n  padding:5px 9px;\n  cursor:pointer;\n}\nbutton:hover:not(:disabled), summary:hover, #reader-gallery:hover { background:var(--hover); }\nbutton:disabled { opacity:.48; cursor:default; }\nbutton:focus-visible, summary:focus-visible, input:focus-visible, select:focus-visible, a:focus-visible { outline:2px solid var(--focus, var(--accent)); outline-offset:2px; }\n#reader-auto-toggle[aria-pressed=\"true\"], details[open] > summary {\n  background:var(--selection, var(--hover));\n  border-color:var(--selection-border, var(--accent));\n}\n.reader-pagination button { min-width:32px; padding:0 7px; font-size:19px; line-height:1; }\n#reader-gallery { display:inline-flex; align-items:center; background:transparent; text-decoration:none; }\n#reader-start { background:var(--accent); border-color:var(--accent); color:var(--on-accent); box-shadow:0 4px 14px var(--shadow); }\n#reader-start:hover { background:var(--accent-hover); }\ndetails > summary { list-style:none; }\n.reader-settings {\n  position:absolute;\n  inset-block-start:calc(100% + var(--reader-gutter));\n  inset-inline-end:-1px;\n  width:var(--reader-side);\n  max-width:100%;\n  max-height:var(--reader-panel-height, 65dvh);\n  overflow-y:auto;\n  overscroll-behavior:contain;\n  scrollbar-width:thin;\n  padding:12px;\n  background:var(--surface);\n  border:1px solid var(--border);\n  border-radius:11px;\n  box-shadow:0 6px 18px var(--shadow);\n}\n.reader-settings h2 { margin:0; font-size:15px; }\n.reader-settings section { border-top:1px solid var(--border); margin-top:10px; padding-top:9px; }\n.reader-settings h3 { margin:0 0 6px; font-size:13px; }\n.reader-settings label { display:flex; justify-content:space-between; align-items:center; min-height:32px; margin:3px 0; gap:8px; }\n.reader-settings input, .reader-settings select { width:108px; min-width:0; background:var(--subtle); color:var(--text); border:1px solid var(--border); padding:5px 6px; border-radius:6px; }\n.reader-settings input[type=\"checkbox\"], .reader-settings input[type=\"range\"] { accent-color:var(--accent); }\n.reader-settings input[type=\"checkbox\"] { width:16px; height:16px; }\n.reader-settings input[type=\"range\"] { width:100%; padding:0; margin:4px 0 8px; }\n.reader-hint, #reader-status { color:var(--muted); margin:6px 0 0; font-size:12px; }\n#reader-status:not(:empty) { color:var(--text); padding:7px 8px; border-radius:6px; background:var(--subtle); }\n#reader-scroll { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; outline:none; overflow-anchor:none; }\n#reader-pages { display:flex; flex-direction:column; align-items:center; width:max-content; min-width:100%; padding:8px 0; min-height:100%; overflow-anchor:none; }\nfigure { position:relative; flex-shrink:0; max-width:100%; margin:0; background:var(--surface); border-radius:3px; box-shadow:0 0 0 1px var(--border); overflow:hidden; overflow-anchor:none; }\nfigure > img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }\n/* 保留缓存图片和占位尺寸，避免离屏动图参与绘制。 */\nfigure[data-offscreen] > img { display:none; }\nfigcaption { position:absolute; left:6px; top:6px; padding:2px 6px; border-radius:4px; color:var(--muted); background:var(--surface); font-size:11px; opacity:.8; z-index:1; pointer-events:none; }\n.placeholder { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px; padding:20px; color:var(--muted); text-align:center; }\n@media(min-width:960px) {\n  .reader-bar:has(details[open]) + #reader-scroll { margin-inline-end:calc(var(--reader-side) + 2 * var(--reader-gutter)); }\n}\n@media(max-width:520px) {\n  :host { --reader-gutter:8px; }\n  .reader-bar { gap:6px; padding:7px; }\n  .reader-heading { width:100%; }\n  .reader-heading { gap:4px; }\n  .reader-heading h1 { display:none; }\n  #reader-jump-page { width:54px; font-size:12px; }\n  #reader-download { margin-inline-start:auto; }\n  .reader-transfer { gap:6px; }\n  button, summary, #reader-gallery { min-height:32px; padding:4px 7px; font-size:12px; }\n  .reader-actions, .reader-pagination { gap:4px; }\n  .reader-settings { inset-inline:-1px; width:auto; max-width:none; }\n}\n";
const COMMENTS_STYLE = ":host {\n  --text:#e9edf5; --muted:#b4bfd1; --surface:#232833; --stage:#171b24;\n  --subtle:#2b3242; --border:#414c60; --hover:#30394a;\n  --accent:#4866a4; --accent-hover:#516fae; --on-accent:#fff; --focus:#b8ccfa; --shadow:#0007;\n  --selection:#303e58; --selection-border:#687eab;\n  --include:#bcd0f5; --include-bg:#2d3a52; --include-border:#687eab; --include-solid:#4866a4;\n  --exclude:#f2b3c3; --exclude-bg:#452e3a; --exclude-border:#925a6a; --exclude-solid:#874653;\n  --or:#dbc4f2; --or-bg:#3e314c; --or-border:#88709d; --or-solid:#684e83;\n  color-scheme:dark;\n}\n:host([data-theme=light]) {\n  --text:#263249; --muted:#55637a; --surface:#fff; --stage:#edf1f7;\n  --subtle:#f2f5fa; --border:#d5dceb; --hover:#e7eefc;\n  --accent:#405d96; --accent-hover:#314b80; --on-accent:#fff; --focus:#3c5487; --shadow:#24334f20;\n  --selection:#e7eefc; --selection-border:#b4c3e0;\n  --include:#3c5487; --include-bg:#e7eefc; --include-border:#b4c3e0; --include-solid:#405d96;\n  --exclude:#8e3e54; --exclude-bg:#faebef; --exclude-border:#d9a5b3; --exclude-solid:#96485b;\n  --or:#6d4d88; --or-bg:#f0eaf7; --or-border:#c8b2de; --or-solid:#6d4d88;\n  color-scheme:light;\n}\n\n:host { display:block; margin:12px auto; max-width:100%; font:13px/1.5 system-ui,-apple-system,\"Segoe UI\",\"Microsoft YaHei\",sans-serif; text-align:left; }\n.comments-bar { box-sizing:border-box; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:11px 13px; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:12px; }\nh2 { margin:0; font-size:14px; }\nbutton { min-height:34px; padding:6px 11px; font:inherit; line-height:1.35; color:var(--text); background:var(--surface); border:1px solid var(--border); border-radius:8px; cursor:pointer; }\nbutton:hover { background:var(--hover); border-color:var(--focus); }\nbutton:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }\n";
const HOVER_STYLE = ":host {\n  --text:#e9edf5; --muted:#b4bfd1; --surface:#232833; --stage:#171b24;\n  --subtle:#2b3242; --border:#414c60; --hover:#30394a;\n  --accent:#4866a4; --accent-hover:#516fae; --on-accent:#fff; --focus:#b8ccfa; --shadow:#0007;\n  --selection:#303e58; --selection-border:#687eab;\n  --include:#bcd0f5; --include-bg:#2d3a52; --include-border:#687eab; --include-solid:#4866a4;\n  --exclude:#f2b3c3; --exclude-bg:#452e3a; --exclude-border:#925a6a; --exclude-solid:#874653;\n  --or:#dbc4f2; --or-bg:#3e314c; --or-border:#88709d; --or-solid:#684e83;\n  color-scheme:dark;\n}\n:host([data-theme=light]) {\n  --text:#263249; --muted:#55637a; --surface:#fff; --stage:#edf1f7;\n  --subtle:#f2f5fa; --border:#d5dceb; --hover:#e7eefc;\n  --accent:#405d96; --accent-hover:#314b80; --on-accent:#fff; --focus:#3c5487; --shadow:#24334f20;\n  --selection:#e7eefc; --selection-border:#b4c3e0;\n  --include:#3c5487; --include-bg:#e7eefc; --include-border:#b4c3e0; --include-solid:#405d96;\n  --exclude:#8e3e54; --exclude-bg:#faebef; --exclude-border:#d9a5b3; --exclude-solid:#96485b;\n  --or:#6d4d88; --or-bg:#f0eaf7; --or-border:#c8b2de; --or-solid:#6d4d88;\n  color-scheme:light;\n}\n\n:host {\n  --hover-top:min(72px, 12vh);\n  position:fixed; right:12px; top:var(--hover-top); width:320px; max-width:calc(100vw - 24px); z-index:2147482001;\n  color:var(--text); font:13px/1.55 system-ui,\"Microsoft YaHei\",sans-serif; text-align:left;\n}\n:host([data-placement=\"bottom\"]) { top:auto; bottom:12px; }\n:host([hidden]) { display:none; }\n* { box-sizing:border-box; }\nsection {\n  display:flex; flex-direction:column; overflow:hidden; background:var(--surface);\n  border:1px solid var(--border); border-radius:12px; box-shadow:0 6px 16px var(--shadow);\n  max-height:calc(100vh - var(--hover-top) - 12px); max-height:calc(100dvh - var(--hover-top) - 12px);\n}\n:host([data-placement=\"bottom\"]) section { max-height:min(420px, 45vh); max-height:min(420px, 45dvh); }\nheader { display:flex; flex:none; align-items:start; gap:8px; padding:10px 12px; background:var(--subtle); border-bottom:1px solid var(--border); }\n.gallery-heading { flex:1; min-width:0; }\n.eyebrow { color:var(--muted); font-size:11px; font-weight:590; }\nh2 { margin:0; font-size:16px; line-height:1.35; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }\nbutton { flex:none; width:29px; min-height:29px; padding:0; font:18px/1 system-ui,sans-serif; color:var(--text); border:1px solid var(--border); border-radius:8px; background:var(--surface); cursor:pointer; }\nbutton:hover { background:var(--hover); border-color:var(--focus); }\nbutton:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }\n#hover-content { min-height:0; padding:10px 12px 12px; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; }\n#hover-tags { color:var(--muted); }\n#hover-groups:not(:empty) + #hover-status:not(:empty) { margin-top:8px; }\n.gallery-tags { display:grid; grid-template-columns:max-content minmax(0, 1fr); gap:5px 9px; align-items:baseline; margin:0; }\n.gallery-tags dt { font-size:12px; }\n.tags { display:flex; flex-wrap:wrap; gap:4px; min-width:0; margin:0; }\n.tag { max-width:100%; padding:1px 6px; border:1px solid var(--border); border-radius:5px; background:var(--subtle); color:var(--text); font-size:12px; overflow-wrap:anywhere; }\n#hover-thumbnails { margin-top:10px; padding-top:8px; border-top:1px solid var(--border); }\n.thumbnail-heading { display:flex; align-items:baseline; justify-content:space-between; gap:8px; }\nh3 { margin:0; font-size:14px; }\n#hover-thumbnail-count { color:var(--muted); white-space:nowrap; }\n.thumbnails { display:grid; grid-template-columns:repeat(var(--thumbnail-columns), minmax(0, 1fr)); gap:5px; margin-top:7px; max-width:calc(var(--thumbnail-columns) * (var(--thumbnail-width) + 5px) - 5px); }\n.thumbnails > * { display:block; width:100%; height:auto; aspect-ratio:3/4; object-fit:contain; background:var(--subtle); border-radius:5px; }\n";
const BRAND_ICON = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\">\n  <rect x=\"4\" y=\"4\" width=\"56\" height=\"56\" rx=\"16\" fill=\"#EEE5F6\"/>\n  <path d=\"M11 19c8-3 15-2 21 3 6-5 13-6 21-3v28c-8-3-15-2-21 3-6-5-13-6-21-3Z\" fill=\"#FFFCFF\" stroke=\"#65477E\" stroke-width=\"3\" stroke-linejoin=\"round\"/>\n  <path d=\"M32 23v26\" fill=\"none\" stroke=\"#65477E\" stroke-width=\"3\"/>\n  <rect x=\"16\" y=\"25\" width=\"11\" height=\"13\" rx=\"3\" fill=\"#C9B2DD\"/>\n  <path d=\"M17 43h9\" fill=\"none\" stroke=\"#AD91C5\" stroke-width=\"3\" stroke-linecap=\"round\"/>\n  <path d=\"M39 18h10v20l-5-4-5 4Z\" fill=\"#D66998\"/>\n  <path d=\"M39 43h8\" fill=\"none\" stroke=\"#AD91C5\" stroke-width=\"3\" stroke-linecap=\"round\"/>\n</svg>";
const DICTIONARY = 'eh-search-tool:dictionary:v1';
const DICTIONARY_URL = 'https://raw.githubusercontent.com/EhTagTranslation/DatabaseReleases/master/db.text.json';
const galleryLinks = setupGalleryLinks();
const MODE_LABELS = { include: '必须包含', exclude: '排除此标签', or: '任一包含（OR）' };
const MODE_HINTS = { include: '结果必须包含所有此类标签。', exclude: '含有任一此类标签的结果会被排除。', or: '结果至少满足一个 OR 标签，同时满足其他条件。' };
const MODE_SWITCHES = { include: '改为包含', exclude: '改为排除', or: '改为 OR' };

function mount(input) {
  const form = input.form;
  if (!form || document.getElementById('eh-search-tool')) return;
  const host = document.createElement('div');
  host.id = 'eh-search-tool';
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  root.append(style);
  const panel = document.createElement('section');
  panel.id = 'tool-panel';
  panel.setAttribute('aria-label', 'eh工具');
  const launcher = document.createElement('button');
  launcher.type = 'button'; launcher.id = 'launcher'; launcher.textContent = 'eh工具';
  launcher.setAttribute('aria-label', '展开eh工具'); launcher.setAttribute('aria-expanded', 'false');
  launcher.setAttribute('aria-controls', panel.id);
  root.append(launcher);
  panel.innerHTML = `
    <header><div class="brand"><span class="brand-icon" aria-hidden="true">${BRAND_ICON}</span><h2>eh工具</h2></div>
      <div class="header-actions"><button class="quiet" id="theme" type="button">浅色</button><button class="quiet" id="toggle" type="button" aria-expanded="true" aria-controls="tool-panel">收起</button></div></header>
    <div class="tool-nav" role="group" aria-label="工具面板">
      <button id="show-builder" type="button" aria-pressed="true" aria-controls="builder-pane">搜索组合</button>
      <button id="show-settings" type="button" aria-pressed="false" aria-controls="settings-pane">设置</button>
    </div>
    <div id="body">
      <div class="tool-body" id="builder-pane" data-pane-view="builder">
        <details class="tag-choice" data-section="tags" open>
          <summary>标签</summary>
          <div class="tabs" role="group" aria-label="标签来源"><button type="button" data-view="all" aria-pressed="true">查找</button><button type="button" data-view="recent" aria-pressed="false">历史</button></div>
          <div class="tag-inputs">
            <label class="grow">查找标签<input id="lookup" type="search" placeholder="中文、英文或 namespace:tag" autocomplete="off"></label>
            <label>分类<select id="namespace"><option value="">全部分类</option></select></label>
          </div>
          <div class="tag-purpose" role="group" aria-label="添加标签的用途" aria-describedby="mode-hint">
            <span>添加为</span><button type="button" data-add-mode="include" aria-pressed="true">包含</button><button type="button" data-add-mode="exclude" aria-pressed="false">排除</button><button type="button" data-add-mode="or" aria-pressed="false">任一（OR）</button>
          </div>
          <p id="mode-hint" class="sr-only">${MODE_HINTS.include}</p>
          <p id="count" class="sr-only"></p>
          <div id="results" aria-label="可选标签"></div>
          <button id="more" type="button" hidden>显示更多</button>
          <details class="disclosure" data-section="manual"><summary>手动添加标签</summary>
            <div class="manual">
              <label class="grow">命名空间和标签<input id="manual" placeholder="artist:example artist"></label>
              <label>用途<select id="manual-mode"><option value="include">必须包含</option><option value="exclude">排除此标签</option><option value="or">任一包含（OR）</option></select></label>
              <button type="button" id="add-manual">添加</button>
            </div><p class="hint">只填写标签名称时，先选择分类。</p>
          </details>
        </details>
        <details class="picked" data-section="selected" open>
          <summary>已选条件 <span id="selected-count" aria-hidden="true">0</span><span id="selection-summary" class="sr-only">0 个标签</span></summary>
          <button class="quiet" id="clear" type="button" aria-label="清空已选条件">清空</button><div id="selected"></div>
        </details>
        <label>关键词<input id="keywords" placeholder="添加关键词或其他搜索语法"></label>
        <details class="disclosure" data-section="filters"><summary>页数与评分</summary>
          <div class="form-grid">
            <label>最少页数<input id="page-min" type="text" inputmode="numeric" placeholder="不限" autocomplete="off"></label>
            <label>最多页数<input id="page-max" type="text" inputmode="numeric" placeholder="不限" autocomplete="off"></label>
            <label>最低评分<select id="rating"><option value="0">不限</option><option value="2">2 星</option><option value="3">3 星</option><option value="4">4 星</option><option value="5">5 星</option></select></label>
          </div>
        </details>
        <details class="disclosure" data-section="presets"><summary>搜索语句与常用组合</summary>
          <div class="query-head"><label for="query">待填入的搜索语句</label><span id="length"></span></div>
          <textarea id="query" readonly rows="2" spellcheck="false"></textarea>
          <div class="small-actions"><button type="button" id="read-native">读取原搜索栏</button><button type="button" id="restore-last" hidden>恢复上次组合</button></div>
          <div class="preset-row"><label class="grow">组合名称<input id="preset-name" maxlength="40"></label><button type="button" id="save-preset">保存组合</button></div>
          <div id="presets"></div>
        </details>
      </div>
      <div class="tool-body" id="settings-pane" data-pane-view="settings" hidden>
        <div class="settings-nav" role="group" aria-label="设置分类">
          <button type="button" data-preference="hover" aria-pressed="true" aria-controls="preferences-hover">悬停预览</button>
          <button type="button" data-preference="site" aria-pressed="false" aria-controls="preferences-site">站点</button>
          <button type="button" data-preference="dictionary" aria-pressed="false" aria-controls="preferences-dictionary">词库</button>
          <button type="button" data-preference="reading" aria-pressed="false" aria-controls="preferences-reading">阅读</button>
          <button type="button" data-preference="comments" aria-pressed="false" aria-controls="preferences-comments">评论</button>
        </div>
        <div id="preferences-hover" data-preference-view="hover">
          <div class="setting-row">
            <div><h3>画廊悬停预览</h3><p class="hint">在搜索页显示标签和缩略图</p></div>
            <label class="switch"><input id="hover-enabled" type="checkbox" role="switch" aria-label="画廊悬停预览"><span aria-hidden="true"></span></label>
          </div>
          <div class="setting-row">
            <label for="hover-delay">悬停等待<span class="sr-only">（秒）</span></label>
            <div class="with-unit"><input id="hover-delay" type="number" min="0" max="10" step="0.1"><span aria-hidden="true">秒</span></div>
          </div>
          <fieldset class="setting-group" id="hover-thumbnail-settings"><legend>缩略图布局</legend>
            <div class="form-grid">${Object.values(HOVER_THUMBNAIL_FIELDS).map(({ id, label, min, max }) => {
              const input = `<input id="${id}" type="number" min="${min}" max="${max}" step="1">`;
              return id === 'hover-thumbnail-width'
                ? `<label>单张最大宽度<span class="sr-only">（px）</span><span class="with-unit">${input}<span aria-hidden="true">px</span></span></label>`
                : `<label>${label}${input}</label>`;
            }).join('')}</div>
          </fieldset>
          <fieldset class="setting-group" id="hover-groups"><legend>显示的标签组</legend><div class="check-grid" id="hover-group-checks"></div></fieldset>
          <p class="hint">布局修改后即时生效。移开后保留预览，可点击 × 关闭。</p>
        </div>
        <div id="preferences-site" data-preference-view="site" hidden>
          <h3>画廊打开方式</h3>
          <label class="setting-row">在新标签页打开画廊<input id="gallery-new-tab" type="checkbox" checked></label>
          <label class="setting-row">打开后切换到新标签页<input id="gallery-focus" type="checkbox" checked></label>
          <p id="gallery-focus-hint" class="hint"></p>
        </div>
        <div id="preferences-dictionary" data-preference-view="dictionary" hidden>
          <h3>中英文标签词库</h3>
          <label class="setting-row">新标签使用完整名称匹配<input id="exact" type="checkbox" checked></label>
          <p id="dictionary-info" class="hint"></p>
          <div class="small-actions"><button type="button" id="update">加载 / 更新完整词库</button><label class="file-button">导入 JSON<input id="import" type="file" accept=".json,application/json"></label></div>
          <p class="hint">完整词库来自 EhTagTranslation，按需下载，仅保存标签名称。可与 EhSyringe 一起使用。</p>
          <a href="https://github.com/EhTagTranslation/Database" target="_blank" rel="noopener noreferrer">词库来源及许可：EhTagTranslation · CC BY-NC-SA 3.0</a>
        </div>
        <div id="preferences-reading" data-preference-view="reading" hidden>
          <h3>连续阅读</h3>
          <label class="setting-row">在图片页启用<input id="reader-enabled" type="checkbox"></label>
          <div class="form-grid two">
            <label>沿方向预加载<input id="reader-ahead" type="number" min="0" max="20"></label>
            <label>反方向保留<input id="reader-behind" type="number" min="0" max="20"></label>
            <label>自动重试次数<input id="reader-retries" type="number" min="0" max="20"></label>
            <label>重试间隔（秒）<input id="reader-retry-interval" type="number" min="0" max="300"></label>
          </div>
          <p class="hint">0 次关闭自动重试。修改后在下次打开图片页时生效。</p>
        </div>
        <div id="preferences-comments" data-preference-view="comments" hidden>
          <h3>评论区</h3>
          <label class="setting-row">显示评论区收起按钮<input id="comments-enabled" type="checkbox"></label>
          <label class="setting-row">打开画廊时默认收起<input id="comments-collapsed" type="checkbox"></label>
          <p class="hint">修改后在下次打开画廊时生效。</p>
        </div>
      </div>
    </div>
    <footer>
      <p id="limits" class="error"></p><p id="status" role="status" aria-live="polite"></p>
      <div class="search-actions" id="search-actions"><button id="fill" type="button">填入搜索栏</button><button class="primary" id="fill-search" type="button">填入并搜索</button></div>
    </footer>`;
  root.append(panel);
  setupSections(root, message => status(message, true));
  setupTheme(root, root.getElementById('theme'), message => status(message, true));
  const $ = id => root.getElementById(id);
  const raw = readStore(STORE, {});
  const prefs = {
    favorites: Array.isArray(raw?.favorites) ? raw.favorites.filter(x => typeof x === 'string').slice(0, 10000) : [],
    history: Array.isArray(raw?.history) ? raw.history.filter(x => normalizeTag(x)).slice(0, 500).map(x => ({ ...normalizeTag(x), mode: ['include', 'exclude', 'or'].includes(x.mode) ? x.mode : 'include', exact: x.exact !== false, lastUsed: Number(x.lastUsed) || 0 })) : [],
    presets: Array.isArray(raw?.presets) ? raw.presets.filter(x => x && typeof x.name === 'string' && typeof x.query === 'string').slice(0, 30) : [],
    collapsed: raw?.collapsed === true,
    custom: Array.isArray(raw?.custom) ? mergeTags(raw.custom).slice(0, 1000) : [],
    lastQuery: typeof raw?.lastQuery === 'string' ? raw.lastQuery.slice(0, 10000) : '',
    lastFilters: raw?.lastFilters && typeof raw.lastFilters === 'object' ? raw.lastFilters : null,
    lastRating: ['0', '2', '3', '4', '5'].includes(raw?.lastRating) ? raw.lastRating : null,
    galleryNewTabs: raw?.galleryNewTabs !== false,
    galleryFocus: raw?.galleryFocus !== false,
  };
  let cached = readStore(DICTIONARY, {});
  let tags = mergeTags(prefs.history, SEED_TAGS, Array.isArray(cached?.tags) ? cached.tags : [], prefs.custom);
  let state = parseQuery('');
  let view = prefs.history.length ? 'recent' : 'all';
  let pageSize = 60;
  let addMode = 'include';
  let busy = false;
  let initialized = false;
  function nativeField(name) { return form.querySelector(`[name="${name}"]`); }
  function openNativeAdvanced() {
    const marker = nativeField('advsearch');
    const pane = form.querySelector('#advdiv');
    const collapsed = pane && (pane.hidden || getComputedStyle(pane).display === 'none');
    if (marker?.value === '1' && !marker.disabled && !collapsed) return;
    // Use the native handler so it can create controls and update its own state.
    const toggle = form.querySelector('#adv_toggle, a#advsearch, button#advsearch, [onclick*="advsearch"], a[href*="advsearch"]')
      || [...form.querySelectorAll('a, button')].find(element => /show advanced options|显示高级|展开高级/i.test(element.textContent));
    toggle?.click();
  }
  function readNativeFilters() {
    const enabled = nativeField('f_sr');
    return { min: nativeField('f_spf')?.value || '', max: nativeField('f_spt')?.value || '', rating: enabled?.type === 'checkbox' && !enabled.checked ? '0' : nativeField('f_srdd')?.value || '0' };
  }
  function currentFilters() { return { min: $('page-min').value.trim(), max: $('page-max').value.trim(), rating: $('rating').value }; }
  function setFilters(filters) {
    $('page-min').value = typeof filters?.min === 'string' ? filters.min : '';
    $('page-max').value = typeof filters?.max === 'string' ? filters.max : '';
    $('rating').value = ['0', '2', '3', '4', '5'].includes(filters?.rating) ? filters.rating : '0';
  }
  function filterError() {
    const { min, max } = currentFilters();
    for (const [value, name] of [[min, '最少页数'], [max, '最多页数']]) {
      if (value && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 9999)) return `${name}请填写 1–9999 的整数，留空表示不限。`;
    }
    return min && max && Number(min) > Number(max) ? '最少页数不能大于最多页数。' : '';
  }
  function saveDraft() {
    prefs.lastQuery = buildQuery(state.base, state.selected);
    prefs.lastFilters = currentFilters();
    return persist();
  }

  function status(message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }
  function showPane(pane) {
    const editingSearch = pane === 'builder';
    if ($('builder-pane').hidden === !editingSearch) return;
    $('builder-pane').hidden = !editingSearch;
    $('settings-pane').hidden = editingSearch;
    $('search-actions').hidden = !editingSearch;
    $('limits').hidden = !editingSearch;
    $('show-builder').setAttribute('aria-pressed', String(editingSearch));
    $('show-settings').setAttribute('aria-pressed', String(!editingSearch));
    $('body').scrollTop = 0;
    status('');
  }
  $('show-builder').addEventListener('click', () => showPane('builder'));
  $('show-settings').addEventListener('click', () => showPane('settings'));
  const preferenceButtons = root.querySelectorAll('[data-preference]');
  for (const button of preferenceButtons) {
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      for (const option of preferenceButtons) {
        const selected = option === button;
        option.setAttribute('aria-pressed', String(selected));
        $(option.getAttribute('aria-controls')).hidden = !selected;
      }
      status('');
      $('body').scrollTop = 0;
    });
  }
  function persist() {
    try { writeStore(STORE, prefs); return true; }
    catch { status('无法保存设置，请检查脚本管理器的存储权限。', true); return false; }
  }
  function button(text, label, action, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.setAttribute('aria-label', label);
    element.className = className;
    element.addEventListener('click', action);
    return element;
  }
  function displayName(tag) { return tags.find(item => tagKey(item) === tagKey(tag))?.name || tag.name || tag.tag; }
  function renderQuery() {
    const query = buildQuery(state.base, state.selected);
    $('query').value = query;
    $('length').textContent = `${query.length} / 200 字符`;
    $('length').classList.toggle('error', query.length > 200);
    $('fill').disabled = query.length > 200 || !!filterError();
    $('fill-search').disabled = $('fill').disabled;
    if (initialized) saveDraft();
    $('restore-last').hidden = !prefs.lastQuery && !prefs.lastFilters;
    const includes = state.selected.filter(tag => tag.mode !== 'exclude').length;
    const excludes = state.selected.length - includes;
    $('limits').textContent = filterError() || (query.length > 200 ? '搜索语句超过 200 字符，请减少条件。' : includes > 5 || excludes > 10 ? '原站最多支持 5 个包含 / 10 个排除条件，请减少标签。' : '');
  }
  function remember(item) {
    const key = tagKey(item);
    const known = tags.find(tag => tagKey(tag) === key);
    prefs.history = [{ ...normalizeTag(known || item), mode: item.mode, exact: item.exact, lastUsed: Date.now() }, ...prefs.history.filter(tag => tagKey(tag) !== key)].slice(0, 500);
  }
  function renderSelected() {
    $('selected').replaceChildren();
    $('selected-count').textContent = state.selected.length;
    $('selection-summary').textContent = state.selected.length + ' 个标签';
    if (!state.selected.length) {
      const empty = document.createElement('p');
      empty.className = 'empty'; empty.textContent = '还没有选择标签。从上方列表开始。';
      $('selected').append(empty);
    }
    const groups = new Map();
    for (const [mode, title] of [['include', '必须包含'], ['exclude', '排除标签'], ['or', MODE_LABELS.or]]) {
      if (!state.selected.some(item => item.mode === mode)) continue;
      const group = document.createElement('div'); group.className = `selected-group ${mode}`; group.dataset.mode = mode;
      const heading = document.createElement('strong'); heading.textContent = title;
      group.append(heading); $('selected').append(group); groups.set(mode, group);
    }
    for (const item of state.selected) {
      const key = tagKey(item);
      const chip = document.createElement('div');
      chip.className = `chip ${item.mode}`;
      const name = document.createElement('span'); name.className = 'selected-name'; name.textContent = displayName(item);
      chip.append(name);
      for (const mode of Object.keys(MODE_LABELS)) {
        if (mode === item.mode) continue;
        chip.append(button(MODE_SWITCHES[mode], `将 ${key} ${MODE_SWITCHES[mode]}`, () => {
          item.mode = mode;
          remember(item); persist(); renderSelected(); renderResults();
        }, `switch-mode to-${mode}`));
      }
      chip.append(button('×', `移除 ${key}`, () => {
        state.selected = state.selected.filter(tag => tagKey(tag) !== key);
        renderSelected(); renderResults();
      }));
      chip.title = serializeTag(item);
      groups.get(item.mode).append(chip);
    }
    renderQuery();
  }
  function add(tag, mode = 'include') {
    const key = tagKey(tag);
    const previous = state.selected.find(selected => tagKey(selected) === key);
    const item = { ...tag, mode, exact: previous?.exact ?? $('exact').checked };
    const existing = state.selected.findIndex(selected => tagKey(selected) === key);
    if (existing >= 0) state.selected[existing] = item; else state.selected.push(item);
    remember(item);
    const saved = persist();
    renderSelected(); renderResults();
    if (saved) status(`${MODE_LABELS[mode]}：${tag.name || tag.tag}`);
  }
  function renderResults() {
    const results = searchTags(tags, $('lookup').value, $('namespace').value, [], view, prefs.history.map(tagKey));
    $('count').textContent = `${results.length} 个标签`;
    $('results').replaceChildren();
    $('more').hidden = results.length <= pageSize;
    if (!results.length) {
      const empty = document.createElement('p'); empty.className = 'empty';
      empty.textContent = view === 'recent' ? '暂无历史标签。通过“查找”添加的标签会保存在这里。' : '没有匹配项。可在设置中加载完整词库，或手动添加标签。';
      $('results').append(empty);
    }
    const selected = new Map(state.selected.map(item => [tagKey(item), item.mode]));
    for (const tag of results.slice(0, pageSize)) {
      const key = tagKey(tag);
      const row = button(tag.name, `${MODE_LABELS[addMode]} ${key}`, () => {
        if (selected.get(key) === addMode) { state.selected = state.selected.filter(item => tagKey(item) !== key); renderSelected(); renderResults(); }
        else add(tag, addMode);
      }, `tag-row ${selected.get(key) || ''}`);
      row.title = `${NAMESPACES[tag.namespace]}：${tag.name}`;
      row.setAttribute('aria-pressed', String(selected.has(key)));
      $('results').append(row);
    }
  }
  function renderPresets() {
    $('presets').replaceChildren();
    for (const preset of prefs.presets) {
      const row = document.createElement('div'); row.className = 'preset';
      row.append(button(preset.name, `载入组合 ${preset.name}`, () => {
        state = parseQuery(preset.query); $('keywords').value = state.base;
        if (preset.filters) setFilters(preset.filters);
        renderSelected(); renderResults(); status(`已载入：${preset.name}`);
      }), button('×', `删除组合 ${preset.name}`, () => {
        prefs.presets = prefs.presets.filter(item => item !== preset); persist(); renderPresets();
      }));
      $('presets').append(row);
    }
  }
  function renderDictionary() {
    const date = cached?.updatedAt ? new Date(cached.updatedAt).toLocaleDateString('zh-CN') : '';
    $('dictionary-info').textContent = cached?.tags?.length ? `${tags.length} 个标签 · ${cached.source === 'import' ? '本地导入' : 'EhTagTranslation'} · ${date}` : '内置基础标签。加载完整词库后可搜索更多分类。';
  }
  function installDictionary(data, source) {
    const next = { tags: parseDictionary(data), updatedAt: Date.now(), source };
    writeStore(DICTIONARY, next); // Keep the previous dictionary if validation or storage fails.
    cached = next; tags = mergeTags(prefs.history, SEED_TAGS, next.tags, prefs.custom);
    renderDictionary(); renderSelected(); renderResults();
    status(`词库已更新：${tags.length} 个标签。`);
  }
  function setBusy(value) { busy = value; $('update').disabled = value; $('import').disabled = value; }
  $('update').addEventListener('click', () => {
    if (busy) return;
    if (typeof GM_xmlhttpRequest !== 'function') { status('本地演示不联网。安装到 Tampermonkey 后可加载词库，也可导入 JSON。', true); return; }
    setBusy(true); status('正在下载词库…');
    const fail = message => { setBusy(false); status(`${message} 现有词库仍可使用，也可导入 JSON。`, true); };
    try {
      GM_xmlhttpRequest({
        method: 'GET', url: DICTIONARY_URL, anonymous: true, timeout: 30000,
        onload(response) {
          if (response.status !== 200) { fail(`下载失败（HTTP ${response.status}）。`); return; }
          try { installDictionary(JSON.parse(response.responseText), 'remote'); }
          catch { fail('词库格式不正确或无法保存。'); }
          finally { setBusy(false); }
        },
        onerror: () => fail('网络连接失败。'), ontimeout: () => fail('下载超时。'), onabort: () => fail('下载已取消。'),
      });
    } catch { fail('无法发起下载，请检查脚本权限。'); }
  });
  $('import').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file || busy) return;
    setBusy(true);
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error('文件过大，最多支持 12 MB。');
      installDictionary(JSON.parse(await file.text()), 'import');
    } catch (error) { status(`导入失败：${error.message}`, true); }
    finally { event.target.value = ''; setBusy(false); }
  });
  $('add-manual').addEventListener('click', () => {
    const value = $('manual').value.trim();
    const colon = value.indexOf(':');
    const tag = normalizeTag({ namespace: colon >= 0 ? value.slice(0, colon).toLowerCase() : $('namespace').value, tag: colon >= 0 ? value.slice(colon + 1) : value });
    if (!tag) { status('请填写有效的 namespace:tag，标签中不能含双引号、$ 或额外的冒号。', true); return; }
    if (prefs.custom.length >= 1000 && !prefs.custom.some(item => tagKey(item) === tagKey(tag))) { status('手动标签最多保存 1000 个。', true); return; }
    const known = tags.find(item => tagKey(item) === tagKey(tag)) || tag;
    prefs.custom = mergeTags(prefs.custom, [known]);
    tags = mergeTags(tags, [known]); add(known, $('manual-mode').value); $('manual').value = '';
  });
  $('manual').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); $('add-manual').click(); } });
  $('lookup').addEventListener('input', () => { pageSize = 60; renderResults(); });
  $('lookup').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault(); root.querySelector('.tag-row')?.click();
    }
    if (event.key === 'Escape') { $('lookup').value = ''; renderResults(); }
  });
  $('namespace').addEventListener('change', () => { pageSize = 60; renderResults(); });
  $('more').addEventListener('click', () => { pageSize += 60; renderResults(); });
  root.querySelectorAll('[data-add-mode]').forEach(button => button.addEventListener('click', () => {
    addMode = button.dataset.addMode;
    root.querySelectorAll('[data-add-mode]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
    $('mode-hint').textContent = MODE_HINTS[addMode];
    renderResults();
  }));
  $('gallery-new-tab').checked = prefs.galleryNewTabs;
  $('gallery-focus').checked = prefs.galleryFocus;
  function renderGalleryFocus() {
    const supported = typeof GM_openInTab === 'function';
    $('gallery-focus').disabled = !prefs.galleryNewTabs || !supported;
    $('gallery-focus-hint').textContent = supported ? '取消勾选后在后台打开画廊，继续浏览当前页面。' : '控制标签页切换需要 Tampermonkey 的 GM_openInTab 权限；本地演示沿用浏览器行为。';
  }
  renderGalleryFocus();
  const galleryHover = setupGalleryHover(root, displayName);
  for (const [key, name] of Object.entries(NAMESPACES)) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.value = key;
    checkbox.dataset.hoverGroup = key;
    label.append(checkbox, document.createTextNode(name)); $('hover-group-checks').append(label);
  }
  function renderHoverSettings() {
    const settings = readUI().hover;
    $('hover-enabled').checked = settings.enabled;
    $('hover-delay').value = settings.delay; $('hover-delay').disabled = !settings.enabled;
    $('hover-groups').disabled = !settings.enabled;
    $('hover-thumbnail-settings').disabled = !settings.enabled;
    for (const [key, { id }] of Object.entries(HOVER_THUMBNAIL_FIELDS)) $(id).value = settings[key];
    root.querySelectorAll('[data-hover-group]').forEach(control => { control.checked = settings.groups.includes(control.value); });
  }
  function saveHover(patch) {
    try { updateUI({ hover: patch }); galleryHover?.refresh(); status('悬停预览设置已保存。'); }
    catch { status('无法保存悬停预览设置。', true); }
    renderHoverSettings();
  }
  renderHoverSettings();
  $('hover-enabled').addEventListener('change', () => saveHover({ enabled: $('hover-enabled').checked }));
  $('hover-delay').addEventListener('change', () => {
    const control = $('hover-delay'), delay = Number(control.value);
    if (control.value === '' || !Number.isFinite(delay) || delay < 0 || delay > 10) { renderHoverSettings(); status('悬停等待请填写 0–10 秒。', true); return; }
    saveHover({ delay });
  });
  $('hover-groups').addEventListener('change', () => saveHover({ groups: [...root.querySelectorAll('[data-hover-group]:checked')].map(control => control.value) }));
  for (const [key, { id, label, min, max }] of Object.entries(HOVER_THUMBNAIL_FIELDS)) {
    const control = $(id);
    control.addEventListener('change', () => {
      const value = boundedNumber(control.valueAsNumber, null, min, max);
      if (value === null) {
        renderHoverSettings();
        status(`${label}请填写 ${min}–${max} 之间的整数。`, true);
        return;
      }
      saveHover({ [key]: value });
    });
  }
  const commentsPrefs = readUI().comments;
  $('comments-enabled').checked = commentsPrefs.enabled;
  $('comments-collapsed').checked = commentsPrefs.collapsed;
  $('comments-collapsed').disabled = !commentsPrefs.enabled;
  for (const [id, key] of [['comments-enabled', 'enabled'], ['comments-collapsed', 'collapsed']]) {
    $(id).addEventListener('change', () => {
      try {
        updateUI({ comments: { [key]: $(id).checked } });
        $('comments-collapsed').disabled = !$('comments-enabled').checked;
        status('评论区设置已保存，下次打开画廊时生效。');
      } catch {
        $(id).checked = readUI().comments[key];
        status('无法保存评论区设置。', true);
      }
    });
  }
  const readerPrefs = readUI().reader;
  $('reader-enabled').checked = readerPrefs.enabled;
  $('reader-enabled').addEventListener('change', () => {
    try { updateUI({ reader: { enabled: $('reader-enabled').checked } }); }
    catch { status('无法保存阅读设置。', true); }
  });
  for (const [id, key, max] of [['reader-ahead', 'ahead', 20], ['reader-behind', 'behind', 20], ['reader-retries', 'imageRetries', 20], ['reader-retry-interval', 'retryInterval', 300]]) {
    const control = $(id); control.value = readerPrefs[key];
    control.addEventListener('change', () => {
      const value = Number(control.value);
      if (control.value === '' || !Number.isInteger(value) || value < 0 || value > max) { control.value = readUI().reader[key]; status('请填写 0–' + max + ' 的整数。', true); return; }
      try { updateUI({ reader: { [key]: value } }); status('阅读设置已保存。'); }
      catch { status('无法保存阅读设置。', true); }
    });
  }
  $('gallery-new-tab').addEventListener('change', () => {
    prefs.galleryNewTabs = $('gallery-new-tab').checked;
    if (persist()) status(prefs.galleryNewTabs ? '画廊链接将默认在新标签页打开。' : '已恢复画廊链接原来的打开方式。');
    galleryLinks.setEnabled(prefs.galleryNewTabs);
    renderGalleryFocus();
  });
  $('gallery-focus').addEventListener('change', () => {
    prefs.galleryFocus = $('gallery-focus').checked;
    if (persist()) status(prefs.galleryFocus ? '打开画廊后将切换到新标签页。' : '画廊将在后台打开，保留当前页面。');
    galleryLinks.setFocus(prefs.galleryFocus);
  });
  root.querySelectorAll('[data-view]').forEach(tab => tab.addEventListener('click', () => {
    view = tab.dataset.view; pageSize = 60;
    root.querySelectorAll('[data-view]').forEach(other => other.setAttribute('aria-pressed', String(other === tab)));
    renderResults();
  }));
  $('clear').addEventListener('click', () => { state.selected = []; renderSelected(); renderResults(); });
  $('restore-last').addEventListener('click', () => {
    state = parseQuery(prefs.lastQuery); $('keywords').value = state.base;
    if (prefs.lastFilters) setFilters(prefs.lastFilters);
    renderSelected(); renderResults(); status('已恢复上次组合，可继续选择标签。');
  });
  $('read-native').addEventListener('click', () => {
    state = parseQuery(input.value); $('keywords').value = state.base;
    setFilters(readNativeFilters());
    for (const tag of state.selected) remember(tag);
    tags = mergeTags(prefs.history, tags);
    renderSelected(); renderResults(); status('已读取当前搜索条件，可在工具内修改。');
  });
  for (const id of ['page-min', 'page-max']) $(id).addEventListener('input', renderQuery);
  $('rating').addEventListener('change', () => {
    prefs.lastRating = $('rating').value;
    renderQuery();
  });
  $('keywords').addEventListener('input', () => { state.base = $('keywords').value; renderQuery(); });
  $('save-preset').addEventListener('click', () => {
    const name = $('preset-name').value.trim();
    if (!name) { status('请先填写组合名称。', true); $('preset-name').focus(); return; }
    if (!prefs.presets.some(item => item.name === name) && prefs.presets.length >= 30) { status('最多保存 30 个组合，请先删除一个。', true); return; }
    if (filterError()) { status(filterError(), true); return; }
    prefs.presets = [...prefs.presets.filter(item => item.name !== name), { name, query: buildQuery(state.base, state.selected), filters: currentFilters() }];
    if (persist()) status(`已保存：${name}`);
    renderPresets();
  });
  form.addEventListener('submit', () => {
      const submitted = parseQuery(input.value);
      for (const tag of submitted.selected) remember(tag);
      tags = mergeTags(prefs.history, tags);
      persist(); renderResults();
  });
  function fillNative(submit = false) {
    const query = buildQuery(state.base, state.selected);
    if (query.length > 200 || filterError()) { status(filterError() || '搜索语句超过 200 字符。', true); return; }
    // Only this explicit action writes to native controls; composing never does.
    const writeField = (name, value) => {
      let field = nativeField(name);
      if (!field) { field = document.createElement('input'); field.type = 'hidden'; field.name = name; form.append(field); }
      field.disabled = false;
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const filters = currentFilters();
    if (filters.min || filters.max || filters.rating !== '0') {
      openNativeAdvanced();
      writeField('advsearch', '1');
    }
    writeField('f_spf', filters.min); writeField('f_spt', filters.max);
    const ratingEnabled = nativeField('f_sr');
    if (ratingEnabled?.type === 'checkbox') {
      ratingEnabled.checked = filters.rating !== '0';
      ratingEnabled.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const rating = nativeField('f_srdd');
    const supportsNone = rating?.tagName !== 'SELECT' || [...rating.options].some(option => option.value === '0');
    if (filters.rating !== '0' || supportsNone) writeField('f_srdd', filters.rating);
    writeField('f_search', query);
    saveDraft();
    if (submit) {
      status('已填入，正在搜索…');
      const submitters = [...form.elements].filter(field => !field.disabled && ['submit', 'image'].includes(field.type));
      const submitter = submitters.find(field => field.name === 'f_apply') || submitters[0];
      if (submitter) form.requestSubmit(submitter);
      else form.requestSubmit();
      return;
    }
    status('已填入。点击原站搜索按钮执行搜索。');
    if (matchMedia('(max-width: 600px)').matches) { prefs.collapsed = true; collapse(); persist(); }
    input.focus({ preventScroll: true });
  }
  $('fill').addEventListener('click', () => fillNative());
  $('fill-search').addEventListener('click', () => fillNative(true));
  function collapse() {
    panel.hidden = prefs.collapsed;
    launcher.hidden = !prefs.collapsed;
    launcher.setAttribute('aria-expanded', String(!prefs.collapsed));
    $('toggle').setAttribute('aria-expanded', String(!prefs.collapsed));
  }
  $('toggle').addEventListener('click', () => {
    prefs.collapsed = true;
    collapse();
    launcher.focus({ preventScroll: true });
    persist();
  });
  launcher.addEventListener('click', () => {
    prefs.collapsed = false;
    collapse();
    $('toggle').focus({ preventScroll: true });
    persist();
  });
  for (const [key, name] of Object.entries(NAMESPACES)) {
    const option = document.createElement('option'); option.value = key; option.textContent = `${name} · ${key}`; $('namespace').append(option);
  }
  $('keywords').value = state.base;
  setFilters(readNativeFilters());
  if (prefs.lastRating !== null) $('rating').value = prefs.lastRating;
  root.querySelectorAll('[data-view]').forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.view === view)));
  collapse(); renderDictionary(); renderPresets(); renderSelected(); renderResults();
  initialized = true;
}

setupContinuousReader();
setupGalleryComments();

const searchInput = document.querySelector('input[name="f_search"]');
if (searchInput) mount(searchInput);
else {
  // Accommodate another script adding the search form after document-idle.
  const ownerDocument = document;
  const observer = new MutationObserver(() => {
    const input = ownerDocument.querySelector('input[name="f_search"]');
    if (input?.form) { mount(input); observer.disconnect(); }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  setTimeout(() => observer.disconnect(), 10000);
}

})();
