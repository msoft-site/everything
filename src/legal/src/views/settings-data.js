/** Data: backup, restore, sample data, and deleting everything. */
import '../styles/settings.css';
import { h, downloadBlob } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { card, field, textInput } from '../ui/components.js';
import { COLLECTIONS } from '../core/store.js';
import { defaultSettings } from '../core/settings.js';
import { buildBackup, parseBackup, isFirmEmpty } from '../core/settings-backup.js';

const store = () => app.store;

function exportBackup() {
  const snap = store().snapshot();
  const data = buildBackup({ collections: snap.collections, settings: store().state.settings });
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `legal-backup-${app.today()}.json`);
  toast('已下载备份文件');
}

function restoreBackup() {
  const input = h('input', { type: 'file', accept: 'application/json,.json' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    let parsed;
    try {
      parsed = parseBackup(await file.text());
    } catch (err) {
      toast(err.message, { type: 'error' });
      return;
    }
    const total = Object.values(parsed.counts).reduce((s, n) => s + n, 0);
    const ok = await confirmDialog({
      title: '确定恢复此备份？',
      message: `此备份包含 ${total} 条记录。相同 ID 的记录将被备份中的版本替换，其余记录将保留。备份中的律所设置将替换当前设置，未包含的设置保持不变。备份不包含文档文件本身。`,
      confirmLabel: '恢复备份',
      danger: true,
    });
    if (!ok) return;
    for (const c of COLLECTIONS) if (parsed.collections[c].length) store().bulkPut(c, parsed.collections[c]);
    if (parsed.settings) store().saveSettings(parsed.settings);
    toast(`已恢复 ${total} 条记录`);
  });
  input.click();
}

async function loadSample() {
  if (!isFirmEmpty((c) => store().all(c))) {
    toast('仅可将示例数据加载到空律所中。', { type: 'info' });
    return;
  }
  const ok = await confirmDialog({
    title: '加载示例律所数据？',
    message: '这将在您的律所中填充虚构的案件、联系人、工时、账单和托管资金供您体验。您随时可以在此页面将它们全部删除。',
    confirmLabel: '加载示例数据',
  });
  if (!ok) return;
  const { buildSampleData } = await import('../core/sample.js');
  const sample = buildSampleData(app.today());
  for (const [c, recs] of Object.entries(sample.collections)) store().bulkPut(c, recs);
  store().saveSettings({ ...sample.settings, onboarded: true });
  toast('已加载示例律所数据');
}

function deleteAll() {
  const confirmWord = 'DELETE';
  const input = textInput({ name: 'confirm', autocomplete: 'off', spellcheck: 'false' });
  openDialog({
    title: '删除全部律所数据？',
    size: 'narrow',
    body: h(
      'div.stack',
      h('p', '此操作将永久删除本律所中的所有案件、联系人、工时记录、账单、收款、托管交易、任务、日程、备注、文档和设置，且无法撤销。'),
      h('p', '如果您日后可能需要这些数据，请先下载备份。'),
      field(`请输入 ${confirmWord} 以确认`, input),
    ),
    footer: ({ close }) => [
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.danger',
        {
          type: 'button',
          onClick: async () => {
            if (input.value.trim() !== confirmWord) {
              input.setAttribute('aria-invalid', 'true');
              input.focus();
              return;
            }
            close();
            const docs = store().all('documents');
            for (const c of COLLECTIONS) {
              const ids = store()
                .all(c)
                .map((r) => r.id);
              if (ids.length) store().bulkRemove(c, ids);
            }
            store().saveSettings({ ...defaultSettings(), onboarded: false });
            // Files go last and best effort; the records are already gone.
            const { deleteFile } = await import('../files.js');
            let failed = 0;
            for (const d of docs) if (d.file) await deleteFile(d.file).catch(() => failed++);
            toast(failed ? `律所数据已删除，但有 ${failed} 个文件未能从存储中移除。` : '已删除全部律所数据', { type: failed ? 'error' : 'success' });
          },
        },
        '删除全部数据',
      ),
    ],
  });
}

export function dataSection() {
  const empty = isFirmEmpty((c) => store().all(c));
  // In a shared firm, only the owner and admins may wipe or restore data.
  const canManage = !app.team || app.team.role !== 'member';
  return h(
    'div.stack',
    card({
      title: '备份',
      body: h(
        'div.stack',
        h('p.subtle', '将所有记录与设置下载为 JSON 文件。文档文件本身不包含在内，如需导出请前往“文档”页面下载。'),
        h(
          'div.row',
          h('button.btn', { type: 'button', onClick: exportBackup }, icon('download', 16), '下载备份'),
          canManage ? h('button.btn', { type: 'button', onClick: restoreBackup }, icon('upload', 16), '从备份恢复') : null,
        ),
      ),
    }),
    app.demo || !canManage
      ? null
      : card({
          title: '示例数据',
          body: h(
            'div.stack',
            h('p.subtle', empty ? '向您的空律所填充一套逼真的虚构律所数据，以便体验所有功能。' : '仅可将示例数据加载到空律所中。'),
            h('div', h('button.btn', { type: 'button', disabled: !empty || null, onClick: loadSample }, icon('database', 16), '加载示例律所')),
          ),
        }),
    !canManage
      ? null
      : card({
          title: '危险操作区',
          cls: 'danger-card',
          body: h(
            'div.stack',
            h('p.subtle', '清空此律所中的所有数据并重新开始。'),
            h('div', h('button.btn.danger', { type: 'button', onClick: deleteAll }, icon('trash', 16), '删除全部律所数据')),
          ),
        }),
  );
}
