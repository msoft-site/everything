import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, canManageSettings } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { buildForm } from '../ui/form.js';
import { segmented } from '../ui/components.js';
import { getThemeMode, setThemeMode } from '../ui/theme.js';
import { CURRENCIES, STATUS_COLORS, defaultSettings } from '../core/settings.js';
import { COLLECTIONS } from '../core/schema.js';
import { newId } from '../core/ids.js';
import { downloadText } from '../core/csv.js';
import { teamAccessCard } from './team-access.js';
import { loadSampleData, removeSampleData, sampleCount } from './sample-data.js';
import { REPO_URL } from '../ui/shell.js';

const SECTIONS = [
  { id: 'general', label: '常规设置', icon: 'settings' },
  { id: 'vehicles', label: '车辆配置', icon: 'truck' },
  { id: 'lists', label: '列表选项', icon: 'list' },
  { id: 'team', label: '团队协作', icon: 'users' },
  { id: 'appearance', label: '外观', icon: 'sun' },
  { id: 'data', label: '数据管理', icon: 'database' },
];

export function render(ctx) {
  const section = SECTIONS.some((s) => s.id === ctx.params.section) ? ctx.params.section : 'general';
  const nav = h(
    'nav.settings-nav',
    { 'aria-label': '设置分区' },
    h('ul', SECTIONS.map((s) => h('li', h('a', { href: `#/settings/${s.id}`, 'aria-current': s.id === section ? 'page' : null }, icon(s.icon, 16), s.label)))),
  );
  const readOnly = !canManageSettings() && section !== 'appearance' && section !== 'team';
  dirtyCheck = null;
  const body = { general, vehicles, lists, team, appearance, data }[section](readOnly);
  return {
    node: h('div.page.settings-page', h('header.page-header', h('div.titles', h('h1', '系统设置'))), h('div.settings-layout', nav, h('div.settings-body', readOnly ? h('div.notice.warning', icon('lock'), h('span', '仅车队所有者和管理员可更改这些设置。')) : null, body))),
    title: '系统设置',
    dirty: () => dirtyCheck?.() || false,
  };
}

let dirtyCheck = null;

function saveBar(form, onSave) {
  dirtyCheck = () => form.dirty();
  return h('div.settings-save', h('button.btn.primary', { type: 'button', onClick: () => form.validate() && (onSave(form.values()), form.markClean(), toast('设置已保存')) }, '保存更改'));
}

function general(readOnly) {
  const s = app.settings();
  const form = buildForm({
    record: { name: s.company.name, distance: s.units.distance, volume: s.units.volume, currency: s.currency, weekStart: String(s.weekStart), laborRate: s.laborRate, dueDays: s.dueSoon.days, dueMeter: s.dueSoon.meter, fromInspections: s.issues?.fromInspections !== false },
    sections: [
      { id: 'fleet', title: '车队信息', fields: [{ id: 'name', label: '车队或公司名称', span: 2 }] },
      {
        id: 'units',
        title: '单位与货币',
        columns: 3,
        intro: '更改单位仅改变显示标签，不会自动换算已录入的数值。',
        fields: [
          { id: 'distance', label: '里程单位', type: 'select', required: true, options: () => [{ value: 'mi', label: '英里 (mi)' }, { value: 'km', label: '公里 (km)' }] },
          { id: 'volume', label: '油量单位', type: 'select', required: true, options: () => [{ value: 'gal', label: '加仑 (美制)' }, { value: 'L', label: '升 (L)' }] },
          { id: 'currency', label: '货币单位', type: 'select', required: true, options: () => CURRENCIES },
          { id: 'weekStart', label: '每周起始日', type: 'select', required: true, options: () => [{ value: '0', label: '周日' }, { value: '1', label: '周一' }] },
        ],
      },
      {
        id: 'maintenance',
        title: '维保默认设置',
        fields: [
          { id: 'laborRate', label: '维修车间默认工时费（每小时）', type: 'money', hint: '新建工单和维保明细时将自动预填。' },
          { id: 'dueDays', label: '即将到期提前天数', type: 'number', min: 0, required: true },
          { id: 'dueMeter', label: '即将到期提前里程', type: 'number', min: 0, required: true },
          { id: 'fromInspections', label: '点检联动', type: 'switch', checkLabel: '点检不合格项自动生成故障单', span: 2 },
        ],
      },
    ],
  });
  if (readOnly) form.node.querySelectorAll('input,select,textarea,button').forEach((el) => (el.disabled = true));
  return h(
    'div',
    form.node,
    readOnly
      ? null
      : saveBar(form, (v) =>
          app.store.saveSettings({ company: { name: v.name }, units: { distance: v.distance, volume: v.volume }, currency: v.currency, weekStart: Number(v.weekStart), laborRate: v.laborRate, dueSoon: { days: v.dueDays, meter: v.dueMeter }, issues: { fromInspections: v.fromInspections } }),
        ),
  );
}

/** Editable list of strings (types, categories). */
function stringList(title, key, intro, readOnly) {
  let list = [...(app.settings()[key] || [])];
  const ul = h('ul.edit-list');
  const draw = () =>
    ul.replaceChildren(
      ...list.map((v, i) => {
        const inp = h('input.input.sm', { type: 'text', value: v, 'aria-label': `${title} ${i + 1}`, disabled: readOnly || null });
        inp.addEventListener('change', () => {
          const next = inp.value.trim();
          // An emptied name is not saved, so show the saved one again.
          if (!next) return (inp.value = list[i]);
          if (list.some((x, j) => j !== i && x === next)) {
            toast(`“${next}”已在列表中。`, { type: 'error' });
            return (inp.value = list[i]);
          }
          list[i] = next;
          save();
        });
        return h('li', inp, readOnly ? null : h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除 ${v}`, onClick: () => (list.splice(i, 1), save(), draw()) }, icon('x', 15)));
      }),
    );
  const add = h('input.input.sm', { type: 'text', placeholder: `添加${title}`, 'aria-label': `添加到${title}`, disabled: readOnly || null });
  add.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = add.value.trim();
    if (!v || list.includes(v)) return;
    list.push(v);
    add.value = '';
    save();
    draw();
  });
  function save() {
    app.store.saveSettings({ [key]: list });
  }
  draw();
  return h('section.card.panel', h('div.card-head', h('h2.grow', title)), h('div.card-body', intro ? h('p.muted.form-intro', intro) : null, ul, readOnly ? null : h('div.edit-add', add, h('span.subtle.small', '按回车键添加'))));
}

function vehicles(readOnly) {
  const s = app.settings();
  // Statuses: label and color editable; ids stay stable so records keep them.
  let statuses = structuredClone(s.vehicleStatuses);
  const sl = h('ul.edit-list');
  const colorNames = { green: '绿色', orange: '橙色', red: '红色', blue: '蓝色', gray: '灰色', purple: '紫色', teal: '青色' };
  const drawStatuses = () =>
    sl.replaceChildren(
      ...statuses.map((st, i) => {
        const inp = h('input.input.sm', { type: 'text', value: st.label, 'aria-label': `状态 ${i + 1} 名称`, disabled: readOnly || null });
        inp.addEventListener('change', () => (inp.value.trim() ? ((st.label = inp.value.trim()), saveStatuses()) : (inp.value = st.label)));
        const color = h('select.select.sm', { 'aria-label': `状态 ${i + 1} 颜色`, disabled: readOnly || null }, STATUS_COLORS.map((c) => h('option', { value: c }, colorNames[c] || c)));
        color.value = st.color;
        color.addEventListener('change', () => ((st.color = color.value), saveStatuses(), drawStatuses()));
        const used = app.store.all('vehicles').filter((v) => v.status === st.id).length;
        return h(
          'li',
          h(`span.dot-status.${st.color}`, { 'aria-hidden': 'true' }),
          inp,
          color,
          h('span.subtle.small.nowrap', `${used} 辆车`),
          readOnly || used || statuses.length <= 1 ? h('span.icon-spacer') : h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除 ${st.label}`, onClick: () => (statuses.splice(i, 1), saveStatuses(), drawStatuses()) }, icon('x', 15)),
        );
      }),
    );
  const saveStatuses = () => app.store.saveSettings({ vehicleStatuses: statuses });
  drawStatuses();
  const addStatus = h('button.btn.sm', { type: 'button', disabled: readOnly || null, onClick: () => (statuses.push({ id: newId(), label: '新状态', color: 'gray' }), saveStatuses(), drawStatuses()) }, icon('plus', 15), '添加状态');

  // Groups: renaming keeps the id; a group in use cannot be removed.
  let groups = structuredClone(s.groups || []);
  const gl = h('ul.edit-list');
  const drawGroups = () =>
    gl.replaceChildren(
      ...groups.map((g, i) => {
        const inp = h('input.input.sm', { type: 'text', value: g.name, 'aria-label': `分组 ${i + 1}`, disabled: readOnly || null });
        inp.addEventListener('change', () => (inp.value.trim() ? ((g.name = inp.value.trim()), app.store.saveSettings({ groups })) : (inp.value = g.name)));
        const used = app.store.all('vehicles').filter((v) => v.groupId === g.id).length + app.store.all('contacts').filter((c) => c.groupId === g.id).length;
        return h('li', inp, h('span.subtle.small.nowrap', `${used} 项使用中`), readOnly ? null : h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除 ${g.name}`, onClick: async () => {
          if (used && !(await confirmDialog({ title: `移除“${g.name}”？`, message: `该分组下共有 ${used} 辆车或联系人，移除后这些记录将变为未分组。`, confirmLabel: '移除', danger: true }))) return;
          for (const v of app.store.all('vehicles').filter((x) => x.groupId === g.id)) app.store.patch('vehicles', v.id, { groupId: null });
          for (const c of app.store.all('contacts').filter((x) => x.groupId === g.id)) app.store.patch('contacts', c.id, { groupId: null });
          groups.splice(i, 1);
          app.store.saveSettings({ groups });
          drawGroups();
        } }, icon('x', 15)));
      }),
    );
  drawGroups();
  const addGroup = h('input.input.sm', { type: 'text', placeholder: '添加分组，如站点、区域或部门', 'aria-label': '添加分组', disabled: readOnly || null });
  addGroup.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !addGroup.value.trim()) return;
    e.preventDefault();
    groups.push({ id: newId(), name: addGroup.value.trim() });
    addGroup.value = '';
    app.store.saveSettings({ groups });
    drawGroups();
  });
  return h(
    'div.stack',
    h('section.card.panel', h('div.card-head', h('h2.grow', '车辆状态'), readOnly ? null : addStatus), h('div.card-body', h('p.muted.form-intro', '使用中的状态不可移除，您可自由重命名，车辆仍保留原状态。'), sl)),
    h('section.card.panel', h('div.card-head', h('h2.grow', '分组管理')), h('div.card-body', h('p.muted.form-intro', '按场站、区域或部门对车辆和人员分组，便于在列表与报表中筛选。'), gl, readOnly ? null : h('div.edit-add', addGroup, h('span.subtle.small', '按回车键添加')))),
    stringList('车辆类型', 'vehicleTypes', null, readOnly),
    stringList('燃料类型', 'fuelTypes', null, readOnly),
  );
}

function lists(readOnly) {
  return h(
    'div.stack',
    stringList('费用类型', 'expenseTypes', '用于车辆其他费用记录。', readOnly),
    stringList('车辆续期类型', 'vehicleRenewalTypes', '行驶证年审、保险及其他周期性到期事项。', readOnly),
    stringList('人员续期类型', 'contactRenewalTypes', '驾驶证、体检证明及人员需保持有效的资质证件。', readOnly),
    stringList('维保项目分类', 'serviceCategories', null, readOnly),
    stringList('配件分类', 'partCategories', null, readOnly),
    stringList('库存库位', 'partLocations', '存放配件的维修车间或库房位置。', readOnly),
  );
}

function team() {
  return teamAccessCard();
}

function appearance() {
  return h(
    'section.card.panel',
    h('div.card-head', h('h2.grow', '外观')),
    h(
      'div.card-body.stack',
      h('p.muted', '选择此设备上的界面主题。“跟随系统”将自动匹配您的操作系统设置。'),
      segmented({
        label: '主题',
        value: getThemeMode(),
        items: [
          { value: 'system', label: '跟随系统', icon: 'monitor' },
          { value: 'light', label: '浅色', icon: 'sun' },
          { value: 'dark', label: '深色', icon: 'moon' },
        ],
        onChange: (v) => setThemeMode(v),
      }),
    ),
  );
}

function data(readOnly) {
  const store = app.store;
  const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    try {
      const backup = JSON.parse(await f.text());
      if (backup?.app !== 'fleet' || !backup.collections) throw new Error('这不是有效的车队管理备份文件。');
      const counts = Object.values(backup.collections).reduce((a, l) => a + (Array.isArray(l) ? l.length : 0), 0);
      if (!(await confirmDialog({ title: '恢复此备份？', message: `将添加 ${counts} 条记录，或覆盖相同 ID 的现有记录；备份中未包含的记录将保留。`, confirmLabel: '恢复' }))) return;
      for (const c of COLLECTIONS) if (Array.isArray(backup.collections[c]) && backup.collections[c].length) store.bulkPut(c, backup.collections[c]);
      if (backup.settings) store.saveSettings(backup.settings);
      toast(`已恢复 ${counts} 条记录`);
    } catch (err) {
      toast(err.message || '无法读取该备份文件。', { type: 'error' });
    }
  });
  const backup = () => {
    const out = { app: 'fleet', version: 1, exportedAt: new Date().toISOString(), settings: store.state.settings, collections: Object.fromEntries(COLLECTIONS.map((c) => [c, store.all(c)])) };
    downloadText(`fleet-backup-${app.today()}.json`, JSON.stringify(out, null, 1), 'application/json');
  };
  const nSample = sampleCount();
  const deleteAll = async () => {
    const ok = await confirmDialog({ title: '删除所有车队数据？', message: '此车队中的所有车辆、记录和设置将被永久删除。如需保留请先下载备份。您上传的附件文件仍保留在本地存储中。', confirmLabel: '全部删除', danger: true });
    if (!ok) return;
    for (const c of COLLECTIONS) store.bulkRemove(c, store.all(c).map((r) => r.id));
    store.saveSettings({ ...defaultSettings(), onboarded: true });
    toast('已删除所有车队数据');
    navigate('/');
  };
  return h(
    'div.stack',
    input,
    h('section.card.panel', h('div.card-head', h('h2.grow', '数据备份')), h('div.card-body.stack', h('p.muted', '将所有数据导出为 JSON 文件以便存档或日后恢复。各列表页也可通过“更多操作”菜单导出 CSV。'), h('div.row.wrap', h('button.btn', { type: 'button', onClick: backup }, icon('download', 15), '下载备份'), readOnly ? null : h('button.btn', { type: 'button', onClick: () => input.click() }, icon('upload', 15), '从备份恢复')))),
    readOnly
      ? null
      : h(
          'section.card.panel',
          h('div.card-head', h('h2.grow', '示例数据')),
          h(
            'div.card-body.stack',
            h('p.muted', nSample ? `当前车队中包含 ${nSample} 条示例记录，正式使用前建议先清除。` : '加载包含车辆、油耗、维保和点检记录的示例车队，以便体验全部功能。'),
            h('div.row', nSample ? h('button.btn', { type: 'button', onClick: async () => (await confirmDialog({ title: '清除示例数据？', message: '仅会删除标记为示例的数据记录。', confirmLabel: '清除', danger: true })) && (removeSampleData(), toast('示例数据已清除'), navigate('/settings/data')) }, icon('trash', 15), '清除示例数据') : h('button.btn', { type: 'button', onClick: () => (loadSampleData(), toast('示例车队已加载'), navigate('/')) }, icon('sparkles', 15), '加载示例数据')),
          ),
        ),
    h(
      'section.card.panel',
      h('div.card-head', h('h2.grow', '数据存储位置')),
      h(
        'div.card-body.stack',
        h('p.muted', app.demo ? '您当前处于演示模式，数据不会被保存。' : app.team ? '此车队通过团队所有者的账户服务器共享，记录和文件均存储在所有者账户中。' : '数据记录存储在本地；照片与文档保存在此应用的本地文件夹中，并在本设备保留副本以支持离线使用。'),
        h('p', h('a', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, '车队管理在 GitHub 上开源'), '。'),
      ),
    ),
    readOnly || app.team?.role && app.team.role !== 'owner'
      ? null
      : h('section.card.panel.danger-zone', h('div.card-head', h('h2.grow', '删除所有数据')), h('div.card-body.stack', h('p.muted', '永久删除此车队中的所有记录。'), h('div.row', h('button.btn.danger', { type: 'button', onClick: deleteAll }, icon('trash', 15), '删除所有数据')))),
  );
}

export { openDialog };
