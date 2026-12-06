/**
 * Surveys home: every survey with its status and response count, folders,
 * search, filters, bulk actions, and the ways to start a new survey.
 */
import { h, replace, debounce, announce, isEditable } from '../lib/dom.js';
import { icon, githubMark, REPO_URL } from '../lib/icons.js';
import { showMenu, toast, toastError, confirmDialog, promptDialog } from '../lib/ui.js';
import { fmtDate, fmtRelative, plural, fmtNum, downloadText, slugify } from '../lib/format.js';
import { makeSurvey } from '../model/survey.js';
import { surveyStatus } from '../data/publish.js';
import { chooseTemplate, generateWithAI, importSurvey } from './create.js';
import { singleKeysOn } from './shortcuts.js';

const STATUS_LABEL = { draft: '草稿', open: '收集中', closed: '已关闭' };
const SORTS = {
  updated: { label: '最近更新', fn: (a, b) => (b.meta.updatedAt || 0) - (a.meta.updatedAt || 0) },
  created: { label: '创建时间', fn: (a, b) => (b.meta.createdAt || 0) - (a.meta.createdAt || 0) },
  title: { label: '标题', fn: (a, b) => (a.meta.title || '').localeCompare(b.meta.title || '') },
  responses: { label: '答卷数最多', fn: (a, b) => (b.meta.responses || 0) - (a.meta.responses || 0) },
};

export async function mount(container, route, app) {
  const { repo } = app;
  const state = {
    folder: route.folder || '',
    query: '',
    status: 'all',
    sort: (app.settings && app.settings.sort) || 'updated',
    selected: new Set(),
  };
  let index = {};
  let folders = {};

  const side = h('nav', { class: 'side scroll', 'aria-label': '文件夹' });
  const mainCol = h('div', { class: 'home-main' });
  const scrim = h('div', { class: 'side-scrim', hidden: true, onclick: () => toggleSide(false) });
  const layout = h('div', { class: 'home' }, side, scrim, mainCol);
  container.append(layout);

  function toggleSide(open) {
    layout.classList.toggle('side-open', open);
    scrim.hidden = !open;
    sideBtn.setAttribute('aria-expanded', String(open));
    if (open) side.querySelector('.side-item')?.focus();
  }

  const sideBtn = h(
    'button',
    { type: 'button', class: 'btn btn-ghost btn-icon side-toggle', 'aria-label': '显示文件夹', 'aria-expanded': 'false', onclick: () => toggleSide(!layout.classList.contains('side-open')) },
    icon('menu'),
  );
  app.setAppbar({ left: [sideBtn, app.homeBrand()] });
  // The folders drawer (narrow screens) closes on Escape, back to its
  // button, and when focus leaves it.
  side.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && layout.classList.contains('side-open')) {
      e.preventDefault();
      toggleSide(false);
      sideBtn.focus();
    }
  });
  side.addEventListener('focusout', (e) => {
    if (!layout.classList.contains('side-open') || !e.relatedTarget) return;
    if (!side.contains(e.relatedTarget) && e.relatedTarget !== sideBtn && !e.relatedTarget.closest('.menu, dialog')) toggleSide(false);
  });

  /* ---- Data ---- */

  async function load() {
    [index, folders] = await Promise.all([repo.loadIndex(), repo.loadFolders()]);
    render();
    refreshCounts();
  }

  /** Response counts come from the collector in one call; only changed
   *  counts are written back to the index. */
  async function refreshCounts() {
    const cfg = await app.client.peek();
    if (!cfg) return;
    try {
      const stats = await app.client.stats();
      const counts = {};
      for (const [sid, meta] of Object.entries(index)) {
        const n = stats.surveys[sid] || 0;
        if ((meta.responses || 0) !== n) counts[sid] = { responses: n };
      }
      if (Object.keys(counts).length) {
        await repo.patchMany(counts);
        index = repo.index;
        render();
      }
    } catch {
      /* counts stay as last known */
    }
  }

  /* ---- Actions ---- */

  // One creation at a time: a double click must not make two surveys.
  let creating = false;
  async function createFrom(survey) {
    if (!survey || creating) return;
    creating = true;
    try {
      const doc = await repo.createSurvey(survey, { folder: state.folder });
      app.go(`/s/${doc.id}/design`);
    } catch (err) {
      console.error(err);
      toastError('无法创建问卷，请检查网络连接后重试。');
    } finally {
      creating = false;
    }
  }

  function createMenu(anchor) {
    showMenu(
      anchor,
      [
        { label: '从空白开始', icon: 'file', run: () => createFrom(makeSurvey()) },
        { label: '使用模板', icon: 'template', run: async () => createFrom(await chooseTemplate(app)) },
        app.backend.ai ? { label: 'AI 智能生成', icon: 'sparkles', run: async () => createFrom(await generateWithAI(app, '')) } : null,
        { label: '导入题目', icon: 'upload', run: async () => createFrom(await importSurvey(app)) },
      ],
      { align: 'end', label: '创建问卷' },
    );
  }

  async function rename(sid) {
    const meta = index[sid];
    const title = await promptDialog({ title: '重命名问卷', label: '问卷标题', value: meta.title, maxLength: 300 });
    if (!title || title === meta.title) return;
    try {
      const s = await app.session(sid, { refresh: true });
      s.apply((doc) => ({ ...doc, title }));
      await s.flush();
      index = repo.index;
      render();
    } catch {
      toastError('无法重命名问卷。');
    }
  }

  async function duplicate(sid) {
    try {
      const copy = await repo.duplicateSurvey(sid);
      index = repo.index;
      render();
      toast(`已创建“${copy.title}”`);
    } catch {
      toastError('无法复制问卷。');
    }
  }

  async function remove(sids) {
    const list = [...sids];
    const one = list.length === 1;
    const withResponses = list.filter((sid) => (index[sid] && index[sid].responses) > 0).length;
    const ok = await confirmDialog({
      title: one ? '删除问卷？' : `删除 ${list.length} 份问卷？`,
      message: `${one ? `“${index[list[0]].title}”` : '这些问卷'}及其${withResponses ? '所有答卷数据' : '分享链接'}将被永久删除，此操作无法撤销。`,
      confirm: '删除',
      danger: true,
    });
    if (!ok) return;
    let failed = 0;
    for (const sid of list) {
      try {
        const collectors = await repo.loadCollectors(sid);
        const cfg = await app.client.peek();
        if (cfg && (Object.keys(collectors).length || index[sid].publishedAt)) {
          await app.client.deleteSurvey(sid, Object.keys(collectors));
        }
        await app.responses.forget(sid);
        await repo.deleteSurvey(sid);
        app.sessions.delete(sid);
        app.surveyDeleted?.(sid);
        state.selected.delete(sid);
      } catch (err) {
        console.error(err);
        failed++;
      }
    }
    index = repo.index;
    render();
    if (failed) toastError(`有 ${failed} 份问卷删除失败。`);
    else announce(one ? '已删除问卷' : `已删除 ${list.length} 份问卷`);
  }

  async function moveTo(sids, folder) {
    let failed = false;
    try {
      // One index write for all of them: all move, or none.
      await repo.patchMany(Object.fromEntries(sids.map((sid) => [sid, { folder }])));
    } catch {
      failed = true;
    }
    index = repo.index;
    state.selected.clear();
    render();
    if (failed) toastError('无法移动问卷，请检查网络连接后重试。');
    else toast(folder ? `已移至${folders[folder] ? `“${folders[folder].name}”` : '文件夹'}` : '已移出文件夹');
  }

  function folderPicker(anchor, sids) {
    const items = Object.entries(folders)
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([fid, f]) => ({ label: f.name, icon: 'folder', run: () => moveTo(sids, fid) }));
    showMenu(
      anchor,
      [
        ...(items.length ? items : [{ heading: '暂无文件夹' }]),
        'sep',
        { label: '新建文件夹…', icon: 'folderPlus', run: async () => {
          const id = await newFolder();
          if (id) moveTo(sids, id);
        } },
        sids.some((sid) => index[sid] && index[sid].folder) ? { label: '移出文件夹', icon: 'x', run: () => moveTo(sids, '') } : null,
      ],
      { label: '移动到文件夹' },
    );
  }

  async function newFolder() {
    const name = await promptDialog({ title: '新建文件夹', label: '文件夹名称', confirm: '创建', maxLength: 100 });
    if (!name) return null;
    try {
      const id = await repo.createFolder(name);
      folders = await repo.loadFolders();
      render();
      return id;
    } catch {
      toastError('无法创建文件夹。');
      return null;
    }
  }

  async function exportSurvey(sid) {
    try {
      const doc = await repo.loadSurvey(sid);
      downloadText(`${slugify(doc.title)}.survey.json`, JSON.stringify({ format: 'puter-survey', version: 1, survey: doc }, null, 2), 'application/json');
    } catch {
      toastError('无法导出问卷。');
    }
  }

  function rowMenu(anchor, sid) {
    const meta = index[sid];
    showMenu(
      anchor,
      [
        { label: '编辑', icon: 'edit', run: () => app.go(`/s/${sid}/design`) },
        { label: '分享与收集', icon: 'link', run: () => app.go(`/s/${sid}/collect`) },
        { label: '统计分析', icon: 'chartBar', run: () => app.go(`/s/${sid}/analyze`) },
        'sep',
        { label: '重命名', icon: 'edit', run: () => rename(sid) },
        { label: '创建副本', icon: 'duplicate', run: () => duplicate(sid) },
        { label: '移动到文件夹', icon: 'folder', run: () => folderPicker(anchor, [sid]) },
        { label: '导出问卷文件', icon: 'download', run: () => exportSurvey(sid) },
        'sep',
        { label: '删除', icon: 'trash', danger: true, run: () => remove([sid]) },
      ],
      { align: 'end', label: `${meta.title} 的操作` },
    );
  }

  /* ---- Rendering ---- */

  function entries() {
    return Object.entries(index).map(([sid, meta]) => ({ sid, meta }));
  }

  function filtered() {
    const q = state.query.trim().toLowerCase();
    return entries()
      .filter((e) => !state.folder || e.meta.folder === state.folder)
      .filter((e) => state.status === 'all' || surveyStatus(e.meta) === state.status)
      .filter((e) => !q || (e.meta.title || '').toLowerCase().includes(q))
      .sort(SORTS[state.sort] ? SORTS[state.sort].fn : SORTS.updated.fn);
  }

  function renderSide() {
    const all = entries();
    const counts = {};
    for (const e of all) if (e.meta.folder) counts[e.meta.folder] = (counts[e.meta.folder] || 0) + 1;
    const item = (label, iconName, href, current, count) =>
      h('a', { class: 'side-item', href, 'aria-current': current ? 'page' : undefined, onclick: () => toggleSide(false) },
        icon(iconName), h('span', { class: 'label' }, label), count != null ? h('span', { class: 'count' }, fmtNum(count)) : null);
    const folderRows = Object.entries(folders)
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([fid, f]) => {
        const menuBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm row-menu', 'aria-label': `文件夹“${f.name}”的操作`, 'aria-haspopup': 'menu' }, icon('more'));
        menuBtn.addEventListener('click', () =>
          showMenu(menuBtn, [
            { label: '重命名', icon: 'edit', run: async () => {
              const name = await promptDialog({ title: '重命名文件夹', label: '文件夹名称', value: f.name, maxLength: 100 });
              if (!name) return;
              try {
                await repo.renameFolder(fid, name);
                folders = await repo.loadFolders();
                render();
              } catch {
                toastError('无法重命名文件夹。');
              }
            } },
            { label: '删除文件夹', icon: 'trash', danger: true, run: async () => {
              const ok = await confirmDialog({ title: '删除文件夹？', message: `“${f.name}”中的问卷将被保留，并移回“全部问卷”。`, confirm: '删除文件夹', danger: true });
              if (!ok) return;
              try {
                await repo.deleteFolder(fid);
                [index, folders] = [repo.index, await repo.loadFolders()];
              } catch {
                toastError('无法删除文件夹。');
                return;
              }
              if (state.folder === fid) app.go('/');
              else render();
            } },
          ], { label: '文件夹操作' }),
        );
        const row = h('div', { class: 'side-row' }, item(f.name, state.folder === fid ? 'folderOpen' : 'folder', `#/?folder=${fid}`, state.folder === fid, counts[fid] || 0), menuBtn);
        // Drop surveys on a folder to file them.
        row.addEventListener('dragover', (e) => {
          if (e.dataTransfer.types.includes('application/x-survey-ids')) {
            e.preventDefault();
            row.classList.add('drop-target');
          }
        });
        row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
        row.addEventListener('drop', (e) => {
          row.classList.remove('drop-target');
          const ids = e.dataTransfer.getData('application/x-survey-ids');
          if (ids) {
            e.preventDefault();
            moveTo(ids.split(','), fid);
          }
        });
        return row;
      });
    replace(
      side,
      item('全部问卷', 'clipboard', '#/', !state.folder, all.length),
      h('div', { class: 'side-head' }, h('span', { id: 'folders-head' }, '文件夹'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': '新建文件夹', onclick: () => newFolder() }, icon('plus'))),
      folderRows.length ? folderRows : h('p', { class: 'side-hint' }, '将相关问卷归类到文件夹中。'),
      h('div', { class: 'side-foot' },
        h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, githubMark(13), 'GitHub 开源项目'),
        h('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener' }, '')),
    );
  }

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: '搜索问卷',
    'aria-label': '搜索问卷',
    oninput: debounce(() => {
      state.query = searchInput.value;
      renderList();
    }, 120),
  });
  const statusSelect = h(
    'select',
    { class: 'select', 'aria-label': '按状态筛选', onchange: () => ((state.status = statusSelect.value), renderList()) },
    h('option', { value: 'all' }, '全部状态'),
    h('option', { value: 'draft' }, '草稿'),
    h('option', { value: 'open' }, '收集中'),
    h('option', { value: 'closed' }, '已关闭'),
  );
  const sortSelect = h(
    'select',
    {
      class: 'select',
      'aria-label': '排序方式',
      onchange: () => {
        state.sort = sortSelect.value;
        app.setSetting({ sort: state.sort });
        renderList();
      },
    },
    Object.entries(SORTS).map(([k, s]) => h('option', { value: k, selected: k === state.sort }, `排序：${s.label}`)),
  );
  const listBody = h('div');
  const listHost = h(
    'section',
    { class: 'list-panel', 'aria-labelledby': 'list-title' },
    h('h2', { class: 'sr-only', id: 'list-title' }, '我的问卷'),
    h('div', { class: 'list-tools' }, h('div', { class: 'search' }, icon('search'), searchInput), statusSelect, sortSelect),
    listBody,
  );

  // Each redraw replaces the rows. Where focus was: which control, on which
  // survey (for the selection bar, the first survey selected), and where
  // that survey was in the list.
  function focusSpot() {
    const a = document.activeElement;
    if (!a || !listBody.contains(a) || !a.dataset.fk) return null;
    const row = a.closest('.survey-row') || listBody.querySelector('.survey-row.selected');
    const at = row ? [...listBody.querySelectorAll('.survey-row')].indexOf(row) : 0;
    return { fk: a.dataset.fk, sid: row && row.dataset.sid, at, bar: !a.closest('.survey-row') };
  }

  // Back to the same control, or, with the survey or the selection bar gone
  // (deleted, moved out of this folder, selection cleared), the same place
  // in the survey now nearest.
  function restoreFocus(spot) {
    if (!spot || (document.activeElement && document.activeElement !== document.body)) return;
    const rows = [...listBody.querySelectorAll('.survey-row')];
    const same = rows.find((r) => r.dataset.sid === spot.sid);
    const row = same || rows[Math.min(spot.at, rows.length - 1)];
    const bar = spot.bar && listBody.querySelector(`[data-fk="${spot.fk}"]`);
    const target =
      bar ||
      (row && row.querySelector(`[data-fk="${spot.bar ? 'select' : spot.fk}"]`)) ||
      listBody.querySelector('a[href], button') ||
      searchInput;
    // A background refresh must not scroll back to a control left in place.
    target.focus({ preventScroll: !!(bar || same) });
  }

  function renderList(spot = focusSpot()) {
    const rows = filtered();
    const total = entries().filter((e) => !state.folder || e.meta.folder === state.folder).length;
    // Bulk actions apply to what is on screen: a search or filter that hides
    // a selected survey drops it from the selection.
    const shown = new Set(rows.map((e) => e.sid));
    for (const sid of [...state.selected]) if (!index[sid] || !shown.has(sid)) state.selected.delete(sid);
    const sel = state.selected;
    const bulk = sel.size
      ? h(
          'div',
          { class: 'bulk-bar', role: 'region', 'aria-label': '已选问卷' },
          h('span', { class: 'grow' }, `已选 ${sel.size} 项`),
          h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'bulk-move', onclick: (e) => folderPicker(e.currentTarget, [...sel]) }, icon('folder'), '移动'),
          h('button', { type: 'button', class: 'btn btn-sm btn-danger', 'data-fk': 'bulk-delete', onclick: () => remove(sel) }, icon('trash'), '删除'),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'data-fk': 'bulk-clear', onclick: () => (sel.clear(), renderList()) }, '清除选择'),
        )
      : null;

    let body;
    if (!total) {
      body = h(
        'div',
        { class: 'empty' },
        h('div', { class: 'empty-icon' }, icon('clipboard', { size: 22 })),
        h('h3', null, state.folder ? '此文件夹为空' : '还没有问卷'),
        h('p', null, state.folder ? '可通过问卷菜单将其移至此文件夹，或直接拖拽到文件夹上。' : '从空白创建、挑选模板，或描述你想了解的内容由 AI 生成。'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: () => createFrom(makeSurvey()) }, icon('plus'), '创建问卷'),
      );
    } else if (!rows.length) {
      body = h('div', { class: 'empty' }, h('h3', null, '没有匹配的问卷'), h('p', null, '请尝试更换搜索关键词或筛选条件。'));
    } else {
      body = h(
        'ul',
        { class: 'survey-list', 'aria-label': '问卷列表' },
        rows.map(({ sid, meta }) => {
          const status = surveyStatus(meta);
          const box = h('input', {
            type: 'checkbox',
            checked: sel.has(sid),
            'aria-label': `选择 ${meta.title}`,
            'data-fk': 'select',
            onchange: () => {
              if (box.checked) sel.add(sid);
              else sel.delete(sid);
              renderList();
            },
          });
          const more = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': `${meta.title} 的更多操作`, 'aria-haspopup': 'menu', 'data-fk': 'more' }, icon('more'));
          more.addEventListener('click', () => rowMenu(more, sid));
          const primaryHref = status === 'draft' ? `#/s/${sid}/design` : `#/s/${sid}/analyze`;
          const li = h(
            'li',
            // Selection is the row's checkbox: aria-selected is not for list items.
            { class: `survey-row${sel.has(sid) ? ' selected' : ''}`, 'data-sid': sid, draggable: 'true' },
            box,
            h('span', { class: 'chip-cell' }, h('span', { class: `chip chip-${status}` }, STATUS_LABEL[status])),
            h(
              'div',
              { class: 'survey-info' },
              h('a', { class: 'survey-title', href: `#/s/${sid}/design`, 'data-fk': 'title' }, meta.title || '未命名问卷'),
              h(
                'div',
                { class: 'survey-sub' },
                h('span', { title: fmtDate(meta.updatedAt) }, icon('clock', { size: 12 }), `编辑于 ${fmtRelative(meta.updatedAt)}`),
                h('span', null, plural(meta.questions || 0, '道题')),
                meta.folder && folders[meta.folder] && !state.folder ? h('span', null, icon('folder', { size: 12 }), folders[meta.folder].name) : null,
              ),
            ),
            h('div', { class: 'survey-count' }, h('strong', null, fmtNum(meta.responses || 0)), h('span', null, '份答卷')),
            h('a', { class: 'btn btn-sm action-cell', href: primaryHref, 'data-fk': 'open' }, status === 'draft' ? '编辑问卷' : '查看结果'),
            more,
          );
          li.addEventListener('dragstart', (e) => {
            const ids = sel.has(sid) ? [...sel] : [sid];
            e.dataTransfer.setData('application/x-survey-ids', ids.join(','));
            e.dataTransfer.effectAllowed = 'move';
          });
          return li;
        }),
      );
    }
    // The toolbar is built once and never redrawn, so the search box keeps
    // focus (and the selects keep keyboard focus) while the list updates.
    replace(
      listBody,
      bulk,
      body,
      rows.length ? h('div', { class: 'list-foot', role: 'status' }, rows.length === total ? `共 ${plural(total, '份问卷')}` : `显示 ${fmtNum(rows.length)} / ${plural(total, '份问卷')}`) : null,
    );
    restoreFocus(spot);
  }

  // Built once, so redraws (a new folder, a rename, a background count
  // refresh) keep what is being typed.
  const aiInput = h('input', { type: 'text', placeholder: '描述你想了解的内容，AI 将为你起草问卷题目', 'aria-label': '向 AI 描述你的问卷需求', maxlength: '2000' });
  const aiForm = app.backend.ai
    ? h(
        'form',
        {
          class: 'ai-prompt',
          onsubmit: async (e) => {
            e.preventDefault();
            createFrom(await generateWithAI(app, aiInput.value.trim()));
          },
        },
        icon('sparkles'),
        aiInput,
        h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, '生成'),
      )
    : null;

  function render() {
    // A link to a folder that no longer exists shows all surveys, so new
    // ones are not filed into a folder nobody can see.
    if (state.folder && !folders[state.folder]) {
      state.folder = '';
      if (/[?&]folder=/.test(location.hash)) history.replaceState(history.state, '', '#/');
    }
    renderSide();
    const folderName = state.folder && folders[state.folder] ? folders[state.folder].name : '';
    // Moving these into the new page blurs them: noted to give focus back
    // to someone typing or choosing.
    const kept = [aiInput, searchInput, statusSelect, sortSelect].find((n) => n && n === document.activeElement);
    const typing = kept && kept.tagName === 'INPUT' ? [kept.selectionStart, kept.selectionEnd] : null;
    // Noted before the list moves into the new page, which blurs it.
    const spot = focusSpot();
    const starters = folderName
      ? null
      : h(
          'div',
          { class: 'starters' },
          starter('file', '从空白开始', '创建一份全新空白问卷', () => createFrom(makeSurvey())),
          starter('template', '使用模板', '精选现成模板，支持自由编辑', async () => createFrom(await chooseTemplate(app))),
          starter('upload', '导入题目', '粘贴题目列表或打开问卷文件', async () => createFrom(await importSurvey(app))),
        );
    replace(
      mainCol,
      h(
        'div',
        { class: 'home-inner' },
        h('div', { class: 'home-head' }, h('h1', null, folderName || '问卷调查'),
          h('button', { type: 'button', class: 'btn btn-primary', 'aria-haspopup': 'menu', onclick: (e) => createMenu(e.currentTarget) }, icon('plus'), '创建问卷')),
        starters,
        folderName ? null : aiForm,
        listHost,
      ),
    );
    if (kept && kept.isConnected) {
      kept.focus({ preventScroll: true });
      if (typing) kept.setSelectionRange(typing[0], typing[1]);
    }
    renderList(spot);
  }

  function starter(iconName, title, sub, run) {
    return h('button', { type: 'button', class: 'starter', onclick: run }, h('span', { class: 'starter-icon' }, icon(iconName, { size: 18 })), h('span', null, h('strong', null, title), h('span', null, sub)));
  }

  function onKey(e) {
    if (!singleKeysOn() || document.querySelector('dialog[open], .menu') || isEditable(document.activeElement) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '/') {
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === 'n' || e.key === 'N') {
      // Not on the error screen, which has no Create button to open from.
      const createBtn = mainCol.querySelector('.home-head .btn-primary');
      if (!createBtn) return;
      e.preventDefault();
      createMenu(createBtn);
    }
  }
  document.addEventListener('keydown', onKey);

  replace(mainCol, h('div', { class: 'view-loading' }, h('div', { class: 'spinner' })));
  await load().catch((err) => {
    console.error(err);
    replace(mainCol, h('div', { class: 'empty' }, h('h3', null, '无法加载你的问卷'), h('p', null, '请检查网络连接并重新加载。'),
      h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, '重新加载')));
  });
  document.title = '问卷调查';

  return {
    update(r) {
      state.folder = r.folder || '';
      state.selected.clear();
      render();
    },
    unmount() {
      document.removeEventListener('keydown', onKey);
    },
  };
}

