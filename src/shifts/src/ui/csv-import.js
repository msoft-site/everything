/**
 * Importing a team and a schedule from a spreadsheet: pick the file,
 * confirm which column is which, look at what it would create, then add
 * it. Additive throughout, and never confusable with the JSON restore,
 * which replaces everything.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { formatDate, formatTimeRange } from '../lib/time.js';
import { parseCSVTable } from '../core/csv.js';
import {
  EMPLOYEE_FIELDS,
  SHIFT_FIELDS,
  describeImport,
  detectMapping,
  parseNameList,
  planEmployeeImport,
  planShiftImport,
} from '../core/import.js';
import { openModal } from './modal.js';
import { field, segmented, showFormError, switchControl } from './components.js';
import { undoToast } from './toast.js';

const KINDS = {
  employees: {
    title: '导入员工',
    fields: EMPLOYEE_FIELDS,
    noun: '名员工',
    blurb:
      '每行对应一位员工。除姓名外其余均为选填，不会影响或覆盖现有数据。',
  },
  shifts: {
    title: '导入班次',
    fields: SHIFT_FIELDS,
    noun: '个班次',
    blurb:
      '每行对应一个班次。无法解析的行将被列出并跳过，其余有效行仍会正常导入。',
  },
};

/** "第 4 行：缺少日期。" */
function problemRow(entry) {
  return el(
    'div',
    { class: 'import-problem' },
    el('span', { class: 'import-line' }, `第 ${entry.line} 行`),
    el('span', {}, entry.problems.join(' '))
  );
}

function previewRow(kind, entry) {
  if (kind === 'employees') {
    const bits = [
      entry.data.role || '无岗位',
      entry.data.email || null,
      entry.data.phone || null,
      entry.data.hourlyRate != null ? `${entry.data.hourlyRate}/小时` : null,
    ].filter(Boolean);
    return el(
      'div',
      { class: 'import-row' },
      el('span', { class: 'import-row-main' }, entry.data.name),
      el('span', { class: 'import-row-sub' }, bits.join(' · '))
    );
  }
  const who =
    entry.assignee === null
      ? '空缺班次'
      : entry.assignee.kind === 'existing'
        ? entry.assignee.name
        : entry.assignee.kind === 'new'
          ? `${entry.assignee.name}（新增）`
          : entry.assignee.kind === 'archived'
            ? `空缺班次（${entry.assignee.name} 已归档）`
            : `空缺班次（${entry.assignee.name} 不在团队中）`;
  return el(
    'div',
    { class: 'import-row' },
    el(
      'span',
      { class: 'import-row-main tnum' },
      `${formatDate(entry.data.date)} · ${formatTimeRange(entry.data.start, entry.data.end)}`
    ),
    el(
      'span',
      { class: 'import-row-sub' },
      [entry.data.role || '无岗位', who, entry.data.breakMinutes ? `休息 ${entry.data.breakMinutes} 分钟` : null]
        .filter(Boolean)
        .join(' · ')
    )
  );
}

export function openCSVImportDialog(ctx, { kind, text, fileName = null }) {
  const { store } = ctx;
  const spec = KINDS[kind];
  const table = parseCSVTable(text);

  if (table.headers.length === 0 || table.rows.length === 0) {
    const empty = openModal({
      title: spec.title,
      content: el(
        'div',
        { class: 'form-error' },
        icon('circle-alert', 15),
        '该文件没有数据行。CSV 文件需要包含表头行和至少一行数据。'
      ),
      footer: [
        el('span', { class: 'grow' }),
        el('button', { class: 'btn btn-primary', onClick: () => empty.close() }, '关闭'),
      ],
    });
    return empty;
  }

  const mapping = detectMapping(table.headers, spec.fields);
  let dateOrder = 'mdy';
  let createMissing = false;

  const previewBox = el('div', { style: { display: 'contents' } });
  const summaryLine = el('p', { class: 'export-preview' });
  const errorBox = el('div', { style: { display: 'contents' } });
  const submit = el('button', { class: 'btn btn-primary' }, icon('upload', 15), '导入');
  let plan = null;

  const columnSelect = (fieldSpec) => {
    const select = el(
      'select',
      {
        class: 'select',
        onChange: (e) => {
          mapping[fieldSpec.key] = e.target.value === '' ? null : Number(e.target.value);
          refresh();
        },
      },
      el('option', { value: '', selected: mapping[fieldSpec.key] === null }, '文件中无此列'),
      table.headers.map((header, index) =>
        el(
          'option',
          { value: String(index), selected: mapping[fieldSpec.key] === index },
          header || `第 ${index + 1} 列`
        )
      )
    );
    return field(`${fieldSpec.label}${fieldSpec.required ? ' *' : ''}`, select);
  };

  function refresh() {
    errorBox.replaceChildren();
    plan =
      kind === 'employees'
        ? planEmployeeImport(table, mapping, store.state)
        : planShiftImport(table, mapping, store.state, { dateOrder, createMissing });

    const good = plan.usable;
    const problems = plan.entries.filter((e) => e.problems.length > 0);
    const duplicates = plan.entries.filter((e) => e.duplicate && e.problems.length === 0);

    previewBox.replaceChildren(
      el(
        'div',
        { class: 'import-preview' },
        good.length === 0
          ? el('p', { class: 'coverage-empty' }, '按当前列映射，文件中没有可读取的数据行。')
          : el(
              'div',
              {},
              el('h4', {}, `将新增（${good.length}）`),
              el('div', { class: 'import-list' }, good.slice(0, 8).map((entry) => previewRow(kind, entry))),
              good.length > 8
                ? el('p', { class: 'coverage-empty' }, `…以及另外 ${good.length - 8} 条。`)
                : null
            ),
        duplicates.length > 0
          ? el(
              'div',
              {},
              el('h4', {}, `团队中已存在（${duplicates.length}）`),
              el(
                'p',
                { class: 'coverage-empty' },
                `已自动跳过以避免重复：${duplicates
                  .slice(0, 6)
                  .map((e) => e.data.name)
                  .join('、')}${duplicates.length > 6 ? '、…' : ''}`
              )
            )
          : null,
        problems.length > 0
          ? el(
              'div',
              {},
              el('h4', {}, `已跳过（${problems.length}）`),
              el('div', { class: 'import-list' }, problems.slice(0, 8).map(problemRow)),
              problems.length > 8
                ? el('p', { class: 'coverage-empty' }, `…以及另外 ${problems.length - 8} 条。`)
                : null
            )
          : null,
        plan.roles.length > 0
          ? el(
              'p',
              { class: 'coverage-empty' },
              `将自动新增以下岗位：${plan.roles.join('、')}。`
            )
          : null
      )
    );

    const parts = [describeImport(plan, spec.noun)];
    if (kind === 'shifts' && plan.unknownNames.length > 0) {
      parts.push(
        createMissing
          ? `将新增 ${plan.unknownNames.length} 名员工`
          : `${plan.unknownNames.length} 个未知姓名将保持空缺`
      );
    }
    const archived = kind === 'shifts' ? good.filter((e) => e.assignee?.kind === 'archived').length : 0;
    if (archived > 0) {
      parts.push(`${archived} 个已归档员工的班次将保持空缺`);
    }
    summaryLine.textContent = `${parts.join(' · ')}。点击下方“导入”按钮后才会保存数据。`;
    submit.disabled = good.length === 0;
    submit.replaceChildren(
      icon('upload', 15),
      good.length === 0 ? '无可导入数据' : `导入 ${good.length} ${spec.noun}`
    );
  }

  submit.addEventListener('click', async () => {
    const controls = [...modal.body.querySelectorAll('button, select, input'), submit];
    for (const c of controls) c.disabled = true;
    try {
      const result =
        kind === 'employees'
          ? await store.importRecords({
              employees: plan.usable.map((e) => e.data),
              roles: plan.roles,
            })
          : await store.importRecords({
              employees: createMissing
                ? plan.unknownNames.map((name) => ({ name }))
                : [],
              // Every name the file gave, matched or not: importRecords
              // resolves it against the team plus whoever it just created
              // and leaves the shift open when nobody answers to it,
              // which is how it can report how many ended up that way.
              // Blanking the unmatched ones here instead meant the
              // preview promised "3 unknown names left open" and the
              // outcome said only how many shifts arrived.
              // An archived name is passed blank: the preview already
              // said that shift stays open, and counting it among the
              // names nobody recognised would report it twice.
              shifts: plan.usable.map((e) => ({
                ...e.data,
                assigneeName: e.assignee && e.assignee.kind !== 'archived' ? e.assignee.name : '',
              })),
              roles: plan.roles,
            });
      modal.close();
      undoToast(describeResult(result), result.undo);
    } catch (err) {
      for (const c of controls) c.disabled = false;
      showFormError(errorBox, err.message);
      refresh();
    }
  });

  refresh();

  const modal = openModal({
    title: `${spec.title}${fileName ? `：${fileName}` : ''}`,
    content: [
      el('p', { class: 'share-copy' }, spec.blurb),
      el('h3', { class: 'coverage-add-title' }, '列映射设置'),
      el('div', { class: 'form-grid' }, spec.fields.map(columnSelect)),
      kind === 'shifts'
        ? el(
            'div',
            { class: 'repeat-section' },
            el(
              'div',
              { class: 'repeat-head' },
              el('label', {}, '类似 03/04 的日期格式表示'),
              segmented(
                [
                  { value: 'mdy', label: '3月4日 (月/日)' },
                  { value: 'dmy', label: '4月3日 (日/月)' },
                ],
                dateOrder,
                (value) => {
                  dateOrder = value;
                  refresh();
                }
              )
            ),
            el(
              'div',
              { class: 'repeat-head' },
              el('label', {}, '自动创建文件中出现但团队尚无的员工'),
              switchControl(
                false,
                (checked) => {
                  createMissing = checked;
                  refresh();
                },
                '为未知姓名创建员工档案'
              )
            )
          )
        : null,
      previewBox,
      summaryLine,
      errorBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      submit,
    ],
  });

  return modal;
}

/** "已添加 8 名员工和 34 个班次" */
export function describeResult(result) {
  const parts = [];
  if (result.employeesAdded > 0) {
    parts.push(`${result.employeesAdded} 名员工`);
  }
  if (result.shiftsAdded > 0) {
    parts.push(`${result.shiftsAdded} 个班次`);
  }
  const lead = parts.length > 0 ? `已添加 ${parts.join('和 ')}` : '未添加任何数据';
  const extra = [];
  if (result.rolesAdded > 0) {
    extra.push(`新增 ${result.rolesAdded} 个岗位`);
  }
  if (result.openedShifts > 0) {
    extra.push(
      `${result.openedShifts} 个班次保持空缺（未匹配到姓名）`
    );
  }
  return extra.length > 0 ? `${lead} · ${extra.join(' · ')}` : lead;
}

export function openNameListDialog(ctx) {
  const { store } = ctx;
  const input = el('textarea', {
    class: 'textarea',
    rows: '8',
    'aria-label': '要添加的员工姓名，每行一个',
    placeholder: '陈雅晴\n林子轩\n许诺',
  });
  const preview = el('p', { class: 'export-preview' });
  const errorBox = el('div', { style: { display: 'contents' } });
  const submit = el('button', { class: 'btn btn-primary' }, icon('user-plus', 15), '添加员工');

  function refresh() {
    const names = parseNameList(input.value);
    const existing = new Set(store.state.employees.map((e) => e.name.trim().toLowerCase()));
    const fresh = names.filter((n) => !existing.has(n.toLowerCase()));
    const skipped = names.length - fresh.length;
    preview.textContent =
      names.length === 0
        ? '每行输入一个姓名。'
        : `将添加 ${fresh.length} 人${skipped > 0 ? `，${skipped} 人已在团队中` : ''}。`;
    submit.disabled = fresh.length === 0;
    return fresh;
  }

  input.addEventListener('input', refresh);
  refresh();

  submit.addEventListener('click', async () => {
    const fresh = refresh();
    if (fresh.length === 0) return;
    submit.disabled = true;
    try {
      const result = await store.importRecords({ employees: fresh.map((name) => ({ name })) });
      modal.close();
      undoToast(describeResult(result), result.undo);
    } catch (err) {
      submit.disabled = false;
      showFormError(errorBox, err.message);
    }
  });

  const modal = openModal({
    title: '批量粘贴姓名',
    content: [
      el(
        'p',
        { class: 'share-copy' },
        '每行一个姓名。岗位、工时、时薪、联系方式等信息可在添加后补充；每行逗号或制表符后的内容将被忽略。'
      ),
      input,
      preview,
      errorBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      submit,
    ],
  });

  return modal;
}
