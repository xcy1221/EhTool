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
