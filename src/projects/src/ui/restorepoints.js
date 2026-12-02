import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { KEEP_DAILY, KEEP_WEEKLY } from '../lib/snapshots.js';
import { fmtLong, todayISO } from '../lib/dates.js';
import { formatBytes, relativeTime } from '../lib/util.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { clearHistory } from './history.js';
import { projectHash } from '../lib/routes.js';
import { emptyState } from './bits.js';

/**
 * Restore points: the day-granularity answer to "give me yesterday's
 * project" after a bad bulk edit or a botched column delete.
 *
 * Scoped to one project from its menu, or across every project (including
 * ones no longer in the sidebar) from Settings.
 */
export function openRestorePoints({ projectId = null } = {}) {
  const list = el('div.restore-list');
  const hint = el('p.form-hint');

  const content = el('div', {},
    el('p.form-hint', {}, projectId
      ? '每天首次修改此项目时会自动保留一份快照。'
        + `系统约保留 ${KEEP_DAILY} 份每日快照与 ${KEEP_WEEKLY} 份每周快照。`
      : '每天首次修改各项目时会自动保留一份快照。'
        + '即使项目已被删除，其还原点仍会保留以便随时恢复。'),
    hint,
    list
  );

  const modal = openModal({ title: '还原点', content, dismissOnBack: true });

  function snapshotRow(row, snap) {
    const today = todayISO();
    const name = row.entry?.name ?? '此项目';
    return el('div.restore-row', {},
      el('span.restore-ic', { html: icon('history', 16, 2), 'aria-hidden': 'true' }),
      el('div.grow', {},
        el('div.restore-date', {}, snap.date === today ? '今天' : fmtLong(snap.date)),
        el('div.restore-meta', {},
          snap.seq > 0 ? '当日额外副本 · ' : '',
          formatBytes(snap.size),
          snap.modified ? ` · ${relativeTime(snap.modified * 1000)}` : ''
        )
      ),
      el('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        // Every row's button says "Restore"; only the date beside it says
        // which copy, so the label has to carry it.
        'aria-label': `将「${name}」还原到 ${fmtLong(snap.date)}`,
        onclick: () => restore(row, snap),
      }, '还原')
    );
  }

  async function restore(row, snap) {
    const name = row.entry?.name ?? '此项目';
    const ok = await confirmDialog({
      title: `将「${name}」还原到 ${fmtLong(snap.date)}？`,
      message: '项目中的所有内容都将恢复到该副本的状态。当前状态会先自动保存为一个还原点，因此此操作可逆。',
      confirmLabel: '确认还原',
      danger: false,
    });
    if (!ok) return;
    try {
      await store.restoreSnapshot(row.id, snap.name);
      // Every step on that project's undo stack was aimed at a document this
      // just replaced.
      clearHistory(row.id);
      modal.close();
      toast(`已将「${name}」还原到 ${fmtLong(snap.date)}`, {
        icon: 'history',
        duration: 7000,
      });
      location.hash = projectHash(row.id);
    } catch (err) {
      console.error(err);
      toast('无法还原该副本，请检查网络连接', { icon: 'cloudOff' });
    }
  }

  function projectBlock(row, only) {
    const name = row.entry?.name ?? '未命名项目';
    // Open when there is nothing to choose between, and for a project that
    // is no longer in the sidebar — that is the one people came looking for.
    return el('details.restore-project', { open: only || !!projectId || !row.listed },
      el('summary.restore-summary', {},
        el('span.archived-chevron', { html: icon('chevDown', 15, 2), 'aria-hidden': 'true' }),
        el('span.dot', { style: { background: row.entry?.color || 'var(--ink-3)' }, 'aria-hidden': 'true' }),
        el('span.grow', {}, name),
        !row.listed && el('span.nav-tag.muted', {}, '已删除'),
        el('span.restore-count', {}, `${row.snapshots.length}`)
      ),
      el('div.restore-rows', {}, row.snapshots.map((s) => snapshotRow(row, s)))
    );
  }

  async function render() {
    clear(list);
    list.append(el('div.view-loading', { role: 'status' }, el('span.spinner')));
    let rows = [];
    try {
      rows = projectId
        ? [{
          id: projectId,
          entry: store.projectEntry(projectId),
          listed: true,
          snapshots: await store.listSnapshots(projectId),
        }].filter((r) => r.snapshots.length)
        : await store.listSnapshotProjects();
    } catch (err) {
      console.error(err);
    }
    clear(list);
    if (!rows.length) {
      hint.textContent = '';
      list.append(emptyState({
        icon: 'history',
        title: '暂无还原点',
        sub: '每天首次修改项目时会自动创建一个还原点。',
      }));
      return;
    }
    const total = rows.reduce((n, r) => n + r.snapshots.length, 0);
    hint.textContent = `共 ${rows.length} 个项目，${total} 个还原点。`;
    for (const row of rows) list.append(projectBlock(row, rows.length === 1));
  }

  render();
  return modal;
}
