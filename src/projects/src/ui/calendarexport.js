import { el } from '../lib/dom.js';
import { fieldId, formatBytes } from '../lib/util.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { toast } from './toast.js';
import { openModal } from './modal.js';
import { radioGroupKeys } from './bits.js';
import { downloadBlob } from './backupactions.js';
import { canSaveFiles, saveToPuter } from '../lib/puterui.js';
import { calendarEvents, buildCalendar, countEvents } from '../lib/ics.js';
import { todayISO } from '../lib/dates.js';

/**
 * Write a calendar file for dated work, for the calendar the user already
 * carries — the honest answer to reminders that only fire while a tab is open.
 *
 * It is a snapshot, not a subscription, and the dialog says so: a
 * subscribable URL needs hosting, and an unguessable URL is not a permission.
 */

/* The day the file was made, in the user's own timezone: toISOString() is UTC,
   which names a backup taken on Friday evening in the Americas after Saturday.
   Every other date in the app is local (see lib/dates.js). */
const stamp = () => todayISO();

const safeSlug = (name) => String(name || 'projects')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'projects';

/** The app's own address, so an event can lead back to the task it came from. */
function appBaseUrl() {
  const { origin, pathname, search } = window.location;
  return `${origin}${pathname}${search}`;
}

export function openCalendarExport({ projectId = null } = {}) {
  let scope = projectId ? 'project' : 'all';
  let includeTasks = true;
  let includeMilestones = true;

  const entry = projectId ? store.projectEntry(projectId) : null;
  const scopes = [
    projectId && { value: 'project', label: entry?.name ?? '当前项目', sub: '此项目中带日期的任务与里程碑' },
    { value: 'all', label: '所有项目', sub: '「今天」视图涵盖的全部未归档项目' },
  ].filter(Boolean);

  const scopeGroup = el('div.template-list', { role: 'radiogroup', 'aria-label': '导出范围' });
  function renderScopes() {
    scopeGroup.replaceChildren(...scopes.map((s) => {
      const selected = s.value === scope;
      return el('div.template-row', { className: `template-row${selected ? ' selected' : ''}` },
        el('button.template-pick', {
          type: 'button',
          role: 'radio',
          'aria-checked': selected ? 'true' : 'false',
          tabindex: selected ? 0 : -1,
          onclick: () => {
          scope = s.value;
          renderScopes();
          syncCount();
          // Widening the scope brings in projects nobody has read yet.
          loadMissing();
        },
        },
          el('span.template-name', {}, s.label),
          el('span.template-sub', {}, s.sub)
        )
      );
    }));
  }
  renderScopes();
  radioGroupKeys(scopeGroup, '.template-pick');

  const check = (label, checked, onchange) => {
    const id = fieldId('ics');
    const box = el('input', { id, type: 'checkbox', checked, onchange: () => onchange(box.checked) });
    return el('label.row.export-check', { htmlFor: id }, box, el('span', {}, label));
  };

  const countNote = el('p.form-hint', { role: 'status', 'aria-live': 'polite' });
  const loadNote = el('p.form-hint');

  /* Only what is already in memory can be counted; the rest arrives as the
     reads land, exactly as Today and home do it. */
  function inScope() {
    return scope === 'project'
      ? store.projects.filter((p) => p.id === projectId)
      : store.projects.filter((p) => !p.archived);
  }

  function sources() {
    return inScope()
      .map((e) => ({ entry: e, doc: store.getDoc(e.id) }))
      .filter((s) => s.doc);
  }

  function events() {
    return calendarEvents(sources(), {
      includeTasks,
      includeMilestones,
      baseUrl: appBaseUrl(),
    });
  }

  function syncCount() {
    const { total, tasks, milestones } = countEvents(events());
    const parts = [
      includeTasks ? `${tasks} 个任务` : null,
      includeMilestones ? `${milestones} 个里程碑` : null,
    ].filter(Boolean);
    countNote.textContent = total
      ? `共 ${total} 个全天日程：${parts.join('，')}。`
      : '暂无可导出的带日期事项。请先为任务设置截止日期或添加里程碑。';
    downloadBtn.disabled = !total;
    if (puterBtn) puterBtn.disabled = !total;
  }

  /* Reads for whatever the current scope needs and nobody has in memory yet:
     the count fills in as they land, and says so meanwhile rather than
     under-reporting in silence. Run again whenever the scope widens —
     switching from one project to every project used to leave the unread ones
     out of the file without a word. */
  const reading = new Set();

  function syncLoadNote() {
    loadNote.textContent = reading.size
      ? `正在读取 ${reading.size} 个项目…`
      : '';
  }

  function loadMissing() {
    const wanted = inScope()
      .filter((p) => !store.getDoc(p.id) && !reading.has(p.id));
    if (!wanted.length) { syncLoadNote(); return; }
    for (const p of wanted) reading.add(p.id);
    syncLoadNote();
    for (const p of wanted) {
      store.loadProject(p.id).catch((err) => console.error(err)).finally(() => {
        reading.delete(p.id);
        if (!countNote.isConnected) return;
        syncLoadNote();
        syncCount();
      });
    }
  }

  async function run(toPuter, button) {
    button.disabled = true;
    try {
      const list = events();
      const name = scope === 'project' ? (entry?.name ?? '项目') : '全部项目';
      const text = buildCalendar(list, { name });
      const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
      const filename = `${safeSlug(name)}-${stamp()}.ics`;
      if (toPuter) {
        const saved = await saveToPuter(blob, filename);
        if (!saved) return;
        toast(`已保存至 ${saved.path}`, { icon: 'cloud' });
      } else {
        downloadBlob(blob, filename);
        toast(`已下载 ${filename}（${formatBytes(blob.size)}）`, { icon: 'download' });
      }
      modal.close();
    } catch (err) {
      console.error(err);
      toast('无法生成日历文件', { icon: 'cloudOff' });
    } finally {
      button.disabled = false;
    }
  }

  const downloadBtn = el('button.btn.btn-primary', {
    type: 'button',
    html: icon('download', 15, 2),
    onclick: () => run(false, downloadBtn),
  }, ' 下载 .ics 文件');

  const puterBtn = canSaveFiles() && el('button.btn.btn-ghost', {
    type: 'button',
    html: icon('cloud', 15, 2),
    onclick: () => run(true, puterBtn),
  }, ' 保存到本地空间…');

  const modal = openModal({
    title: '导出日历文件',
    dismissOnBack: true,
    content: el('div', {},
      el('div.field', {}, el('span.label', {}, '导出范围'), scopeGroup),
      el('div.field', {},
        el('span.label', {}, '包含内容'),
        check('带日期的未完成任务', includeTasks, (on) => {
          includeTasks = on; syncCount();
        }),
        check('里程碑', includeMilestones, (on) => { includeMilestones = on; syncCount(); }),
        countNote,
        loadNote
      ),
      el('p.form-hint', {}, '由于任务日期不包含具体时刻，导出的日程均为全天事件。每次导出都会保留相同的日程标识，重新导入日历时将自动更新而非重复创建。此文件为静态快照而非订阅源，不会向外部公开任何数据。'),
      el('div.row.row-end', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        puterBtn || null,
        downloadBtn
      )
    ),
  });

  syncCount();
  loadMissing();

  return modal;
}
