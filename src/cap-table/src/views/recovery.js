/**
 * The screen shown when the company could not be loaded: a record came back
 * unreadable, or one this version's sanitizers refuse. The boot stops there
 * rather than start on an empty cap table and save over the damaged record,
 * and this is where it stops.
 *
 * Before this it offered "Try again" and told the user to restore from a
 * backup export - in an app whose Settings screen, where restoring lives,
 * never mounts while the load fails. The ways back that need nothing of the
 * damaged record are offered here instead: the company's own restore
 * points, which stand under a key of their own; a backup file; and the
 * account's other companies. Each ends in a reload, so the company comes
 * back through the ordinary load. Nothing is written until one is confirmed.
 */
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store, Store, isRefusal } from '../lib/store.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { pickBackupFile } from '../ui/backupfile.js';
import { timeAgo } from '../lib/format.js';

const counts = (data) => `${data.stakeholders.length} 位股东 · ${data.securities.length} 项证券`;

export function recoveryView({ title, message, onRetry, onRecovered }) {
  const company = store.companies.find((c) => c.id === store.activeCompanyId) || null;
  const name = company?.label || '该公司';
  const others = store.companies.filter((c) => c.id !== store.activeCompanyId);

  const root = el('div.auth-view.recovery-view', {},
    el('div.empty-icon', { html: icon('alert', 30) }),
    el('h1.auth-title', { style: { fontSize: '22px' } }, title),
    el('p.auth-sub', {}, `${message}${company ? ' 请点击重试，或使用下方任一恢复方式。' : ' 请点击重试。'}`),
    el('button.btn.btn-primary.auth-cta', { onclick: onRetry }, '重试'));
  if (!company) return root;

  const row = (heading, sub, control) => el('div.settings-row', {},
    el('div.grow', {},
      el('div.t', {}, heading),
      sub ? el('div.s', {}, sub) : null),
    control);

  let busy = false;
  async function attempt(run, failure) {
    if (busy) return;
    busy = true;
    const controls = [...root.querySelectorAll('button')];
    controls.forEach((button) => { button.disabled = true; });
    try {
      await run();
      onRecovered();
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : failure, { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      busy = false;
      controls.forEach((button) => { button.disabled = false; });
    }
  }

  const pointsStatus = el('div.s', { role: 'status' }, '正在查找可用快照…');
  const points = el('div.settings-card', {},
    el('div.settings-row', {}, el('div.grow', {}, el('div.t', {}, '恢复历史快照'), pointsStatus)));
  store.loadRestorePoints().then((list) => {
    if (!list.length) {
      pointsStatus.textContent = '该公司暂无已保存的快照。系统会在融资交割、拆股、导入备份/CSV 或删除数据前自动创建快照。';
      return;
    }
    points.replaceChildren(...list.map((point) => row(
      point.label,
      `${timeAgo(point.at)} · ${counts(point.data)}`,
      el('button.btn.btn-ghost', {
        'aria-label': `恢复快照：${point.label}`,
        onclick: () => restore(point),
      }, '恢复'))));
  }, (err) => {
    console.error(err);
    pointsStatus.textContent = err?.name === 'CorruptDataError'
      ? '该公司的历史快照同样无法读取。'
      : isRefusal(err) ? err.message : '无法加载历史快照，请检查网络连接后重试。';
  });

  async function restore(point) {
    if (busy) return;
    const ok = await confirmDialog({
      title: `恢复快照「${point.label}」？`,
      message: `${name} 的全部数据都将回退至该快照状态（包括公司资料、股份类别、股东、证券、方案及历史记录），损坏的记录也会一并替换。`,
      confirmLabel: '确认恢复',
      danger: false,
    });
    if (!ok) return;
    await attempt(() => store.restoreFromPoint(point.id), '恢复失败，请检查网络连接');
  }

  function chooseBackup() {
    if (busy) return;
    pickBackupFile(async (data) => {
      let prepared;
      try {
        prepared = Store.prepareImport(data);
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '无法读取该备份文件', { icon: 'alert' });
        return;
      }
      const exported = Date.parse(data?.exportedAt);
      const ok = await confirmDialog({
        title: '从此备份文件恢复？',
        message: `该文件包含“${prepared.company.name || '未命名公司'}”的数据：${counts(prepared)}`
          + `${Number.isNaN(exported) ? '' : `（导出于 ${timeAgo(exported)}）`}。${name} 中的全部现有数据将被替换。`,
        confirmLabel: '确认恢复',
        danger: false,
      });
      if (!ok) return;
      await attempt(() => store.importAll(data, {
        label: '恢复备份文件前',
        operation: 'importBackup',
        source: 'backup',
        settings: { onboarded: true, sampleData: false },
      }), '恢复失败，请检查网络连接');
    });
  }

  const companies = others.length ? el('div.settings-card', {}, ...others.map((c) => row(
    c.label || '未命名公司',
    `创建于 ${timeAgo(c.createdAt)}`,
    el('button.btn.btn-ghost', {
      'aria-label': `打开 ${c.label || '未命名公司'}（创建于 ${timeAgo(c.createdAt)}）`,
      onclick: () => attempt(() => store.switchCompany(c.id), '切换公司失败，请检查网络连接'),
    }, '打开')))) : null;

  root.append(el('div.recovery-ways', {},
    el('h2', {}, '恢复途径'),
    el('p.auth-sub', {}, `以下任一方式都将用可读副本替换受损记录，然后重新加载 ${name}。在您确认之前不会修改任何数据。`),
    el('h3.recovery-sub', {}, '该公司历史快照'),
    points,
    el('h3.recovery-sub', {}, 'JSON 备份文件'),
    el('div.settings-card', {}, row('从备份文件恢复', '使用此前导出的股权架构表 JSON 备份替换该公司全部数据',
      el('button.btn.btn-ghost', { onclick: chooseBackup }, '选择文件'))),
    companies ? el('h3.recovery-sub', {}, '切换到其他公司') : null,
    companies,
    companies ? el('p.field-hint', {}, `${name} 将保持现状，直至您稍后修复或恢复。`) : null));
  return root;
}
