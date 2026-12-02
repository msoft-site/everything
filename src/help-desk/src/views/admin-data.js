/** Admin section: export the help desk's data, or delete the help desk. */
import { openDialog } from '../ui/dialog.js';
import { toast, toastError } from '../ui/toast.js';
import { plural, localDay } from '../ui/format.js';
import { STATUS_LABEL, PRIORITY_LABEL, TYPE_LABEL, CHANNEL_LABEL } from '../shared/model.js';
import { app } from '../app.js';
import { forgetDesk } from '../client/userdoc.js';
import { clearDesk } from '../client/cache.js';
import { h, uid, icon, sectionHead, panel, download, callout } from './admin-common.js';

/** One CSV cell, quoted when needed. Leading formula characters are neutralized. */
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : Array.isArray(value) ? value.join(' ') : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function ticketsCsv(tickets, { userName, memberName, groupName, orgName }) {
  const iso = (ts) => (ts ? new Date(ts).toISOString() : '');
  const csatText = (score) => (score === 'good' ? '满意' : score === 'bad' ? '不满意' : score || '');
  const header = ['编号', '主题', '状态', '优先级', '类型', '渠道', '请求人', '组织', '负责人', '客服组', '标签', '创建时间', '更新时间', '解决时间', '首次回复时间', '满意度'];
  const rows = tickets
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((t) => [
      t.id, t.subject, STATUS_LABEL[t.status] || t.status, PRIORITY_LABEL[t.priority] || '', TYPE_LABEL[t.type] || '', CHANNEL_LABEL[t.via] || t.via,
      userName(t.requester), t.org ? orgName(t.org) : '', t.assignee ? memberName(t.assignee) : '', t.group ? groupName(t.group) : '',
      t.tags || [], iso(t.createdAt), iso(t.updatedAt), iso(t.solvedAt), iso(t.firstReplyAt), csatText(t.csat?.score),
    ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

function slug(name) {
  return String(name || 'help-desk').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'help-desk';
}

const stamp = () => localDay();

export function renderData(container) {
  const isOwner = app.me?.role === 'owner';
  const r = app.replica;
  const jsonBtn = h('button.btn', { type: 'button', onclick: () => exportJson() }, icon('download', { size: 15 }), '导出全部数据（JSON）');
  const csvBtn = h('button.btn', { type: 'button', onclick: () => exportCsv() }, icon('download', { size: 15 }), '导出工单（CSV）');
  const progress = h('p.muted.export-progress', { role: 'status', 'aria-live': 'polite' });

  container.append(
    sectionHead('数据管理', '您的服务台数据完全归您所有，随时可以导出完整备份。'),
    panel('数据导出', `${plural(r.tickets.size, '个工单')}、${plural(r.users.size, '位客户')}、${plural(r.orgs.size, '个组织')}及 ${plural(r.articles.size, '篇文章')}。`,
      h('div.export-grid',
        h('div.export-card', h('div.export-icon', icon('file-text', { size: 18 })), h('div.grow', h('h3', '全部数据'), h('p.muted', '包含系统设置、客服人员、工单及完整对话记录、客户、组织与文章摘要，打包为单个 JSON 文件。')), jsonBtn),
        h('div.export-card', h('div.export-icon', icon('columns-3', { size: 18 })), h('div.grow', h('h3', '工单电子表格'), h('p.muted', '每行对应一个工单，便于在表格软件中打开与分析。')), csvBtn)),
      progress),
    ...(isOwner
      ? [panel('删除服务台', null,
          h('div.danger-zone',
            h('div.grow', h('h3', '永久删除此服务台'), h('p.muted', '将清除所有工单、对话记录、客户、文章和配置，并终止所有客服的访问权限。本地存储 help-desk/ 目录中的附件将保留，直至您手动删除。')),
            h('button.btn.btn-danger', { type: 'button', onclick: () => deleteDialog() }, icon('trash', { size: 15 }), '删除服务台')))]
      : []),
  );

  async function exportJson() {
    jsonBtn.disabled = true;
    try {
      const events = [];
      let cursor = null;
      do {
        const page = await app.api.get(`/export/events${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
        events.push(...(page.items || []));
        cursor = page.cursor;
        progress.textContent = `已收集 ${plural(events.length, '条对话事件')}`;
      } while (cursor);
      const byTicket = new Map();
      for (const e of events) {
        if (!byTicket.has(e.ticket)) byTicket.set(e.ticket, []);
        byTicket.get(e.ticket).push(e);
      }
      for (const list of byTicket.values()) list.sort((a, b) => (a.id < b.id ? -1 : 1));
      const data = {
        format: 'help-desk-export',
        version: 1,
        exportedAt: new Date().toISOString(),
        desk: r.meta,
        members: Object.values(r.members),
        config: r.cfg,
        tickets: [...r.tickets.values()].sort((a, b) => a.id - b.id).map((t) => ({ ...t, events: byTicket.get(t.id) || [] })),
        customers: [...r.users.values()],
        organizations: [...r.orgs.values()],
        articles: [...r.articles.values()],
      };
      download(`${slug(r.meta?.name)}-${stamp()}.json`, JSON.stringify(data, null, 2));
      progress.textContent = '';
      toast('导出文件已开始下载。', { kind: 'success' });
    } catch (e) {
      progress.textContent = '';
      toastError(e);
    } finally {
      jsonBtn.disabled = false;
    }
  }

  function exportCsv() {
    const csv = ticketsCsv([...r.tickets.values()].filter((t) => !t.deleted), {
      userName: (id) => app.userName(id),
      memberName: (id) => app.memberName(id),
      groupName: (id) => (r.cfg.groups || []).find((g) => g.id === id)?.name || '',
      orgName: (id) => r.orgs.get(id)?.name || '',
    });
    download(`${slug(r.meta?.name)}-tickets-${stamp()}.csv`, `﻿${csv}`, 'text/csv;charset=utf-8');
    toast('工单表格已开始下载。', { kind: 'success' });
  }

  function deleteDialog() {
    const name = r.meta?.name || '';
    const inputId = uid('confirm');
    const input = h(`input#${inputId}.input`, { autocomplete: 'off', spellcheck: false });
    const status = h('p.muted', { role: 'status', 'aria-live': 'polite' });
    let busy = false;
    const dlg = openDialog({
      title: '确定要删除此服务台吗？',
      size: 'sm',
      body: h('div.stack',
        callout('error', 'triangle-alert', '此操作无法撤销。如果日后可能需要，请先导出备份数据。'),
        h('div.field', h('label.field-label', { for: inputId }, '请输入 ', h('strong', name), ' 以确认删除'), input),
        status),
      actions: [
        { label: '取消' },
        {
          label: '永久删除', danger: true,
          run: async () => {
            if (busy) return false;
            if (input.value.trim() !== name) {
              input.setAttribute('aria-invalid', 'true');
              status.textContent = '输入的名称不匹配。';
              input.focus();
              return false;
            }
            busy = true;
            try {
              let rounds = 0;
              for (;;) {
                const res = await app.api.del('');
                rounds++;
                status.textContent = `正在删除${'.'.repeat(rounds % 4)}`;
                if (!res?.remaining || rounds > 200) break;
              }
              const ref = app.ref;
              app.replica.close();
              await forgetDesk(ref).catch(() => {});
              await clearDesk(ref).catch(() => {});
              delete app.doc.desks[ref];
              toast(`已删除“${name}”。`);
              const next = app.desks()[0];
              if (next) app.emit('switch', { server: next.server, desk: next.desk });
              else app.emit('create');
              return true;
            } catch (e) {
              busy = false;
              toastError(e);
              return false;
            }
          },
        },
      ],
    });
    void dlg;
  }
}
