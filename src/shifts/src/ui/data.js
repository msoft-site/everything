/**
 * Backup dialog: download the full dataset as a JSON file, restore from
 * one, or bring a team and a schedule in from a spreadsheet.
 *
 * The two imports are deliberately kept apart and labelled for what they
 * do: a JSON restore replaces everything, a CSV import only adds.
 */
import { el, mount } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { downloadTextFile } from '../lib/download.js';
import { isoDate, isoToday, relativeDayLabel } from '../lib/time.js';
import { buildBackup, describeBackup, describeCounts, validateBackup } from '../core/backup.js';
import { describeReason } from '../core/snapshots.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { showFormError } from './components.js';
import { openCSVImportDialog, openNameListDialog } from './csv-import.js';

export function openDataDialog(ctx) {
  const { store } = ctx;
  const errorBox = el('div', { style: { display: 'contents' } });

  function showError(message) {
    showFormError(errorBox, message);
  }

  function exportBackup() {
    errorBox.replaceChildren();
    const backup = buildBackup(store.state);
    downloadTextFile(
      `shifts-backup-${isoToday()}.json`,
      JSON.stringify(backup, null, 2),
      'application/json'
    );
    toast('备份文件已下载');
  }

  async function importBackup(file) {
    errorBox.replaceChildren();
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      showError('该文件不是有效的 JSON 格式。');
      return;
    }
    const errors = validateBackup(data);
    if (errors.length > 0) {
      showError(errors[0]);
      return;
    }
    const ok = await confirmDialog({
      title: '替换所有数据？',
      message: `该文件包含 ${describeBackup(data)}。导入将使用文件内容完全替换当前排班管理中的所有数据。`,
      confirmLabel: '替换我的数据',
      danger: true,
    });
    if (!ok) return;
    try {
      await store.importData(data);
      toast('备份已恢复');
      modal.close();
    } catch (err) {
      showError(err.message);
    }
  }

  const fileInput = el('input', {
    type: 'file',
    accept: 'application/json,.json',
    style: { display: 'none' },
    onChange: (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) importBackup(file);
    },
  });

  /**
   * One hidden file input per CSV shape, so the button that was pressed
   * decides how the file is read rather than the app guessing.
   */
  function csvInput(kind) {
    return el('input', {
      type: 'file',
      accept: 'text/csv,text/plain,.csv,.txt',
      style: { display: 'none' },
      onChange: async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        errorBox.replaceChildren();
        let text;
        try {
          text = await file.text();
        } catch {
          showError('无法读取该文件。');
          return;
        }
        openCSVImportDialog(ctx, { kind, text, fileName: file.name });
      },
    });
  }
  const employeesCSV = csvInput('employees');
  const shiftsCSV = csvInput('shifts');

  /* ---- Restore points ------------------------------------------------
     Automatic snapshots of the whole dataset, kept in the user's own
     storage (see core/snapshots.js). Quiet by design: no badges, and
     the list only appears once there is something in it. */

  const snapshotBox = el('div', { style: { display: 'contents' } });

  /**
   * "Today at 2:32 PM". Snapshots are stamped in UTC, so the day has to
   * be read back in local time or a late-evening restore point reads as
   * tomorrow's.
   */
  function snapshotWhen(at) {
    let stamped;
    try {
      stamped = new Date(at);
    } catch {
      return String(at);
    }
    if (Number.isNaN(stamped.getTime())) return String(at);
    const day = relativeDayLabel(isoDate(stamped));
    const time = stamped.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return `${day} ${time}`;
  }

  async function restoreSnapshot(entry, button) {
    errorBox.replaceChildren();
    let data;
    try {
      data = await ctx.snapshots.read(entry.name);
    } catch (err) {
      showError(err.message);
      return;
    }
    const ok = await confirmDialog({
      title: '恢复此还原点？',
      message: `该还原点保存于 ${snapshotWhen(entry.at)}，包含 ${describeBackup(data)}。恢复后将替换当前所有数据；系统会先为当前状态创建一个还原点，因此此操作本身也可撤销。`,
      confirmLabel: '恢复此还原点',
      danger: true,
    });
    if (!ok) return;
    button.disabled = true;
    try {
      await store.importData(data, { reason: 'restore' });
      ctx.snapshots.invalidate();
      toast('已恢复至所选还原点');
      modal.close();
    } catch (err) {
      button.disabled = false;
      showError(err.message);
    }
  }

  async function renderSnapshots() {
    const offline = !navigator.onLine;
    let entries = [];
    try {
      entries = await ctx.snapshots.list();
    } catch (err) {
      console.error(err);
    }

    // mount rather than replaceChildren: the conditional pieces below are
    // null when they do not apply, and replaceChildren would render that
    // as the word "null".
    mount(
      snapshotBox,
      el('h3', { class: 'coverage-add-title' }, '还原点'),
      el(
        'p',
        { class: 'share-copy' },
        '排班管理会在您的存储中保留最近 10 个自动快照：每日首次修改时自动保存一个，并在执行批量覆盖操作前自动保存一个。恢复还原点前也会先为当前状态创建快照。'
      ),
      offline
        ? el(
            'div',
            { class: 'form-note' },
            icon('wifi-off', 15),
            '离线状态下暂停创建快照，以免占用同步队列。'
          )
        : null,
      entries.length === 0
        ? el('p', { class: 'coverage-empty' }, '暂无还原点。每日首次修改数据时将自动创建一个还原点。')
        : el(
            'div',
            { class: 'card row-list' },
            entries.map((entry) =>
              el(
                'div',
                { class: 'item-row' },
                el(
                  'div',
                  { class: 'item-main' },
                  el('div', { class: 'item-title' }, snapshotWhen(entry.at)),
                  el(
                    'div',
                    { class: 'item-sub' },
                    [
                      describeReason(entry.reason),
                      entry.counts ? describeCounts(entry.counts) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  )
                ),
                el(
                  'button',
                  {
                    class: 'btn btn-sm',
                    onClick: (e) => restoreSnapshot(entry, e.currentTarget),
                  },
                  icon('history', 15),
                  '恢复'
                )
              )
            )
          ),
      el(
        'button',
        {
          class: 'btn btn-block',
          disabled: offline,
          title: offline ? '离线状态下暂停创建快照' : '立即为当前所有数据创建快照',
          onClick: async (e) => {
            const button = e.currentTarget;
            button.disabled = true;
            const entry = await ctx.snapshots.save(store.state, 'manual');
            if (entry) toast('已创建还原点');
            else toast('暂时无法创建还原点。', 'error');
            renderSnapshots();
          },
        },
        icon('camera', 15),
        '立即创建快照'
      )
    );
  }

  renderSnapshots();

  const modal = openModal({
    title: '备份与恢复',
    content: [
      el(
        'p',
        { class: 'share-copy' },
        '您的数据保存在本地账号空间中。备份文件包含完整数据副本：可用于妥善保管、迁移至其他账号，或在误操作后恢复。'
      ),
      el('p', { class: 'export-preview' }, `当前数据：${describeBackup(store.state)}。`),
      el(
        'button',
        { class: 'btn btn-primary btn-block', onClick: exportBackup },
        icon('download', 15),
        '下载备份文件'
      ),
      el('h3', { class: 'coverage-add-title' }, '从表格导入'),
      el(
        'p',
        { class: 'share-copy' },
        'CSV 导入仅用于追加数据，不会替换或删除现有记录。在正式写入前，您可以先预览列映射和每行将创建的内容。'
      ),
      el(
        'div',
        { class: 'preset-row' },
        el(
          'button',
          { class: 'btn', onClick: () => employeesCSV.click() },
          icon('users', 15),
          '员工 CSV'
        ),
        el(
          'button',
          { class: 'btn', onClick: () => shiftsCSV.click() },
          icon('calendar', 15),
          '班次 CSV'
        ),
        el(
          'button',
          { class: 'btn', onClick: () => openNameListDialog(ctx) },
          icon('user-plus', 15),
          '批量粘贴姓名'
        )
      ),
      employeesCSV,
      shiftsCSV,
      el('h3', { class: 'coverage-add-title' }, '从备份恢复'),
      el(
        'div',
        { class: 'form-note' },
        icon('warning', 15),
        '从备份恢复将使用文件内容完全替换当前应用中的所有数据（不同于上方的 CSV 追加导入）。修改前您可先确认文件内容。'
      ),
      el(
        'button',
        { class: 'btn btn-block', onClick: () => fileInput.click() },
        icon('upload', 15),
        '选择备份文件'
      ),
      fileInput,
      snapshotBox,
      errorBox,
    ],
  });
}
