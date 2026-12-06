/** Practice areas with their stages, activity categories, and simple lists. */
import '../styles/settings.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { card, toggle } from '../ui/components.js';
import { listEditor, stringListEditor } from './settings-lists.js';

const store = () => app.store;
const settings = () => app.settings();
const mattersWhere = (fn) => store().all('matters').filter(fn);

function clearOnMatters(list, patch) {
  for (const m of list) store().patch('matters', m.id, patch);
}

/** Dialog to give one practice area its own stage list. */
function openAreaStages(area, onDone) {
  const current = () => settings().practiceAreas.find((p) => p.id === area.id) || area;
  const saveArea = (patch) => store().saveSettings({ practiceAreas: settings().practiceAreas.map((p) => (p.id === area.id ? { ...p, ...patch } : p)) });
  const editorWrap = h('div');
  const usesOwn = () => !!current().stages?.length;
  const drawEditor = () => {
    editorWrap.replaceChildren(
      usesOwn()
        ? listEditor({
            label: `${area.name} 阶段`,
            items: current().stages,
            idPrefix: 'st',
            addLabel: '添加阶段',
            placeholder: '新阶段名称',
            minItems: 1,
            usage: (it) => mattersWhere((m) => m.practiceAreaId === area.id && m.stageId === it.id).length,
            usageText: (n, it) => `有 ${n} 个案件处于“${it.name}”阶段。移除后这些案件将变为未设置阶段，直到您重新移动它们。`,
            onRemoveUsed: (it) =>
              clearOnMatters(
                mattersWhere((m) => m.practiceAreaId === area.id && m.stageId === it.id),
                { stageId: '' },
              ),
            onChange: (items) => saveArea({ stages: items }),
          })
        : h('p.subtle', `${area.name} 当前使用律所默认阶段。`),
    );
  };
  const sw = toggle({
    label: '为此业务领域使用专属阶段',
    checked: usesOwn(),
    onChange: async (on) => {
      if (!on) {
        // Matters in a stage the default list lacks would be left in a stage that no longer exists.
        const defaults = new Set(settings().stages.map((s) => s.id));
        const stranded = mattersWhere((m) => m.practiceAreaId === area.id && m.stageId && !defaults.has(m.stageId));
        if (stranded.length) {
          const ok = await confirmDialog({
            title: '改用默认阶段？',
            message: `有 ${stranded.length} 个案件处于默认列表所不包含的阶段中。改用默认阶段后，这些案件将变为未设置阶段，直到您重新移动它们。`,
            confirmLabel: '使用默认阶段',
            danger: true,
          });
          if (!ok) {
            sw.querySelector('input').checked = true;
            return;
          }
          clearOnMatters(stranded, { stageId: '' });
        }
      }
      // Start from the default list so matters already in a stage keep it.
      saveArea({ stages: on ? settings().stages.map((s) => ({ ...s })) : [] });
      drawEditor();
    },
  });
  drawEditor();
  openDialog({
    title: `${area.name} 阶段`,
    subtitle: '阶段是案件在阶段看板中流转的步骤。',
    body: h('div.stack', sw, editorWrap),
    footer: ({ close }) => [h('div.spacer'), h('button.btn.primary', { type: 'button', onClick: () => close() }, '完成')],
    onClose: () => onDone?.(),
  });
}

export function practiceSection() {
  const s = settings();
  const areas = listEditor({
    label: '业务领域',
    items: s.practiceAreas,
    idPrefix: 'pa',
    addLabel: '添加业务领域',
    placeholder: '新业务领域',
    usage: (it) => mattersWhere((m) => m.practiceAreaId === it.id).length,
    usageText: (n, it) => `有 ${n} 个案件使用“${it.name}”。移除后这些案件将变为未设置业务领域。`,
    onRemoveUsed: (it) =>
      clearOnMatters(
        mattersWhere((m) => m.practiceAreaId === it.id),
        { practiceAreaId: '' },
      ),
    onChange: (items) => store().saveSettings({ practiceAreas: items }),
    extra: (it) =>
      h(
        'button.btn.sm.ghost.le-extra',
        {
          type: 'button',
          onClick: () => openAreaStages(settings().practiceAreas.find((p) => p.id === it.id) || it, () => areas.setItems(settings().practiceAreas)),
          'aria-label': `${it.name} 的阶段`,
        },
        icon('kanban', 15),
        h('span.hide-sm', it.stages?.length ? `${it.stages.length} 个专属阶段` : '默认阶段'),
      ),
  });
  const stages = listEditor({
    label: '默认阶段',
    items: s.stages,
    idPrefix: 'st',
    addLabel: '添加阶段',
    placeholder: '新阶段名称',
    minItems: 1,
    usage: (it) => mattersWhere((m) => m.stageId === it.id && !settings().practiceAreas.find((p) => p.id === m.practiceAreaId)?.stages?.length).length,
    usageText: (n, it) => `有 ${n} 个案件处于“${it.name}”阶段。移除后这些案件将变为未设置阶段，直到您重新移动它们。`,
    onRemoveUsed: (it) =>
      clearOnMatters(
        mattersWhere((m) => m.stageId === it.id && !settings().practiceAreas.find((p) => p.id === m.practiceAreaId)?.stages?.length),
        { stageId: '' },
      ),
    onChange: (items) => store().saveSettings({ stages: items }),
  });
  return {
    node: h(
      'div.stack',
      card({ title: '业务领域', body: h('div.stack', h('p.subtle', '每个案件都归属于一个业务领域。各领域可配置专属阶段，或使用下方的默认阶段。'), areas) }),
      card({ title: '默认阶段', body: h('div.stack', h('p.subtle', '案件流转的步骤，将作为列显示在阶段看板中。'), stages) }),
    ),
  };
}

export function categoriesSection() {
  const s = settings();
  const used = (id) =>
    store()
      .all('activities')
      .filter((a) => a.categoryId === id).length;
  const editor = (kind, label) =>
    listEditor({
      label,
      items: s.activityCategories.filter((c) => c.kind === kind),
      idPrefix: 'ac',
      addLabel: kind === 'time' ? '添加工时类别' : '添加费用类别',
      placeholder: kind === 'time' ? '例如：庭前取证' : '例如：邮寄费',
      usage: (it) => used(it.id),
      usageText: (n, it) => `有 ${n} 条记录使用“${it.name}”。移除后这些记录将显示为未分类。`,
      onChange: (items) => {
        const others = settings().activityCategories.filter((c) => c.kind !== kind);
        store().saveSettings({ activityCategories: [...(kind === 'time' ? items : others), ...(kind === 'time' ? others : items)].map((c) => ({ ...c, kind: c.kind || kind })) });
      },
    });
  return h(
    'div.stack',
    card({ title: '工时类别', body: h('div.stack', h('p.subtle', '用于描述工时记录的工作性质，并在报表中按类别汇总工时。'), editor('time', '工时类别')) }),
    card({ title: '费用类别', body: editor('expense', '费用类别') }),
  );
}

export function listsSection() {
  const s = settings();
  return h(
    'div.stack',
    card({
      title: '文档分类',
      body: h(
        'div.stack',
        h('p.subtle', '用于对文档进行归档和筛选。'),
        stringListEditor({
          label: '文档分类',
          values: s.documentCategories,
          addLabel: '添加分类',
          placeholder: '新分类',
          usage: (name) =>
            store()
              .all('documents')
              .filter((d) => d.category === name).length,
          usageText: (n, it) => `有 ${n} 个文档归类在“${it.name}”下。它们仍会保留该标签，但下拉选项中将不再提供此分类。`,
          onChange: (values) => store().saveSettings({ documentCategories: values }),
          // Categories are stored by name, so a rename moves documents and templates with it.
          onRename: (from, to) => {
            for (const c of ['documents', 'templates']) for (const r of store().all(c)) if (r.category === from) store().patch(c, r.id, { category: to });
          },
        }),
      ),
    }),
    card({
      title: '关联关系类型',
      body: h(
        'div.stack',
        h('p.subtle', '定义关联联系人与案件之间的关系，例如对方律师或证人。'),
        stringListEditor({
          label: '关联关系类型',
          values: s.relationships,
          addLabel: '添加关系类型',
          placeholder: '新关系类型',
          onChange: (values) => store().saveSettings({ relationships: values }),
          onRename: (from, to) => {
            for (const m of mattersWhere((x) => (x.related || []).some((r) => r.relationship === from))) {
              store().patch('matters', m.id, { related: m.related.map((r) => (r.relationship === from ? { ...r, relationship: to } : r)) });
            }
          },
        }),
      ),
    }),
  );
}
