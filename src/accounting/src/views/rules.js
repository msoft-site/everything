/** Bank rules: categorize statement lines automatically. */
import { el, clear, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { field, textInput, selectInput, moneyInput, checkbox } from '../ui/fields.js';
import { dataTable } from '../ui/table.js';
import { toast } from '../ui/toast.js';
import { pageHead, emptyState } from './page.js';
import { accountPicker, contactPicker } from '../forms/common.js';
import { store } from '../lib/store.js';
import { RULE_OPS, ruleMatches } from '../lib/banking.js';
import { formatMoney } from '../lib/money.js';

function describe(rule) {
  const parts = (rule.conditions || []).map((c) => {
    const op = (RULE_OPS[c.field] || []).find((o) => o[0] === c.op)?.[1] || c.op;
    return `${c.field === 'amount' ? '金额' : '交易摘要'} ${op} ${c.field === 'amount' ? formatMoney(c.value || 0) : `“${c.value}”`}`;
  });
  return parts.join(rule.match === 'any' ? ' 或 ' : ' 且 ');
}

export function renderRules(main) {
  const rows = [...store.rules.values()].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0) || a.name.localeCompare(b.name));
  const reviewLines = [...store.bankLines.values()].filter((l) => l.status === 'review');
  const columns = [
    { key: 'priority', label: '优先级', render: (r) => String(rows.indexOf(r) + 1), sortable: false },
    { key: 'name', label: '规则名称', primary: true, render: (r) => el('span.cell-main', {}, r.name), sortable: false },
    { key: 'applies', label: '适用方向', hideMobile: true, render: (r) => (r.direction === 'out' ? '资金流出' : r.direction === 'in' ? '资金流入' : '流入或流出'), sortable: false },
    { key: 'cond', label: '匹配条件', render: (r) => describe(r), sortable: false },
    { key: 'set', label: '自动处理动作', hideMobile: true, render: (r) => [r.set?.transferAccountId ? `转账：${store.accountName(r.set.transferAccountId)}` : r.set?.categoryId ? `分类：${store.accountName(r.set.categoryId)}` : '', r.set?.contactId ? ` · 往来单位：${store.contactName(r.set.contactId)}` : ''].join(''), sortable: false },
    { key: 'hits', label: '当前匹配数', align: 'right', render: (r) => String(reviewLines.filter((l) => ruleMatches(r, l)).length), sortable: false },
    { key: 'status', label: '状态', render: (r) => el(`span.badge${r.active === false ? '' : '.badge-positive'}`, {}, r.active === false ? '已停用' : r.autoAdd ? '自动入账' : '已启用'), sortable: false },
    {
      key: 'action', label: '操作', srLabel: '操作', className: 'actions-cell', sortable: false,
      render: (r) => el('div.row', { style: { justifyContent: 'flex-end' } },
        el('button.icon-btn', { type: 'button', 'aria-label': `上移规则 ${r.name}`, html: icon('up', 16), disabled: rows.indexOf(r) === 0, onclick: () => move(r, -1) }),
        el('button.icon-btn', { type: 'button', 'aria-label': `下移规则 ${r.name}`, html: icon('down', 16), disabled: rows.indexOf(r) === rows.length - 1, onclick: () => move(r, 1) }),
        el('button.icon-btn', { type: 'button', 'aria-label': `删除规则 ${r.name}`, html: icon('trash', 16), onclick: async () => { if (await confirmDialog({ title: `确定要删除规则“${r.name}”吗？`, message: '已按此规则分类入账的交易不会受到影响。', confirmLabel: '删除', danger: true })) { store.remove('rules', r.id); toast('规则已删除'); } } })),
    },
  ];
  function move(r, dir) {
    const i = rows.indexOf(r);
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const order = rows.slice();
    [order[i], order[j]] = [order[j], order[i]];
    store.batch(({ put }) => order.forEach((x, k) => put('rules', { ...x, priority: k })));
  }
  const table = dataTable({
    columns, rows, ariaLabel: '对账规则', onRowClick: (r) => openRuleForm({ rule: r }),
    empty: emptyState({ iconName: 'rules', title: '暂无对账规则', text: '创建规则后，系统会在导入银行流水时自动进行分类。例如：摘要包含“像素云”的支出自动归入“办公用品与软件费”。', action: el('button.btn.btn-primary', { type: 'button', onclick: () => openRuleForm() }, '创建规则') }),
  });
  swap(main, el('div.page', {},
    pageHead({ title: '对账规则', crumbs: [['财务会计', 'banking'], ['对账规则']], actions: [el('button.btn.btn-primary', { type: 'button', onclick: () => openRuleForm() }, '新建规则')] }),
    el('p.field-hint', { style: { marginBottom: '12px' } }, '规则按从上到下的优先级顺序执行，命中第一条匹配的规则后即停止继续匹配。'),
    table.root));
}

export function openRuleForm({ rule = null, fromLine = null, draft = null } = {}) {
  const r = rule ? structuredClone(rule) : {
    name: fromLine ? fromLine.desc.split(/\s+/).slice(0, 3).join(' ') : '',
    direction: fromLine ? (fromLine.amount < 0 ? 'out' : 'in') : 'out',
    accountIds: fromLine ? [fromLine.accountId] : [],
    match: 'all',
    conditions: [{ field: 'desc', op: 'contains', value: fromLine ? fromLine.desc.split(/\s+/).slice(0, 2).join(' ') : '' }],
    set: { categoryId: draft?.categoryId || null, contactId: draft?.contactId || null, memo: '', transferAccountId: null },
    autoAdd: false, active: true, priority: store.rules.size,
  };
  const name = textInput({ value: r.name });
  name.addEventListener('input', () => { r.name = name.value; });
  const dir = selectInput({ options: [['out', '资金流出'], ['in', '资金流入'], ['both', '资金流入或流出']], value: r.direction, ariaLabel: '适用交易方向', onChange: (v) => { r.direction = v; } });
  const accts = selectInput({ options: [['', '所有银行账户'], ...store.accountsOfType('bank', 'creditCard').map((a) => [a.id, a.name])], value: r.accountIds?.[0] || '', ariaLabel: '适用账户', onChange: (v) => { r.accountIds = v ? [v] : []; } });
  const match = selectInput({ options: [['all', '全部'], ['any', '任一']], value: r.match, ariaLabel: '匹配方式', onChange: (v) => { r.match = v; } });
  const condBox = el('div.stack');
  function paintConds() {
    clear(condBox);
    r.conditions.forEach((c, i) => {
      const fieldSel = selectInput({ options: [['desc', '交易摘要'], ['amount', '金额']], value: c.field, ariaLabel: `第 ${i + 1} 个条件字段`, onChange: (v) => { c.field = v; c.op = RULE_OPS[v][0][0]; c.value = ''; paintConds(); } });
      const opSel = selectInput({ options: RULE_OPS[c.field], value: c.op, ariaLabel: `第 ${i + 1} 个条件操作符`, onChange: (v) => { c.op = v; } });
      let val;
      if (c.field === 'amount') val = moneyInput({ value: c.value || null, ariaLabel: `第 ${i + 1} 个条件金额`, onChange: (v) => { c.value = v || 0; } }).root;
      else { val = textInput({ value: c.value || '', ariaLabel: `第 ${i + 1} 个条件文本` }); val.addEventListener('input', () => { c.value = val.value; }); }
      condBox.append(el('div.rule-cond', {}, fieldSel, opSel, val, r.conditions.length > 1 ? el('button.icon-btn', { type: 'button', 'aria-label': `移除第 ${i + 1} 个条件`, html: icon('x', 16), onclick: () => { r.conditions.splice(i, 1); paintConds(); } }) : null));
    });
    condBox.append(el('button.btn.btn-sm', { type: 'button', style: { alignSelf: 'flex-start' }, onclick: () => { r.conditions.push({ field: 'desc', op: 'contains', value: '' }); paintConds(); } }, '添加条件'));
  }
  paintConds();
  const cat = accountPicker({ value: r.set.categoryId, ariaLabel: '科目分类', onChange: (v) => { r.set.categoryId = v; } });
  const payee = contactPicker({ kind: 'any', value: r.set.contactId, ariaLabel: '往来单位', onChange: (v) => { r.set.contactId = v; } });
  const transfer = accountPicker({ value: r.set.transferAccountId, types: ['bank', 'creditCard', 'otherCurrentAsset', 'otherCurrentLiability', 'longTermLiability', 'equity'], ariaLabel: '转账账户', onChange: (v) => { r.set.transferAccountId = v; } });
  const memo = textInput({ value: r.set.memo || '' });
  memo.addEventListener('input', () => { r.set.memo = memo.value; });
  const kindSel = selectInput({ options: [['cat', '分类入账'], ['transfer', '记为账户转账']], value: r.set.transferAccountId ? 'transfer' : 'cat', ariaLabel: '处理动作', onChange: (v) => { catWrap.hidden = v !== 'cat'; tWrap.hidden = v !== 'transfer'; if (v === 'cat') r.set.transferAccountId = null; else r.set.categoryId = null; } });
  const catWrap = el('div.form-grid', { hidden: !!r.set.transferAccountId }, field('科目分类', cat), field('往来单位', payee));
  const tWrap = el('div.form-grid', { hidden: !r.set.transferAccountId }, field('转账账户', transfer));
  const auto = checkbox({ checked: !!r.autoAdd, label: '导入流水时自动将匹配的交易入账', onChange: (v) => { r.autoAdd = v; } });
  const active = checkbox({ checked: r.active !== false, label: '启用此规则', onChange: (v) => { r.active = v; } });
  const err = el('p.field-error', { role: 'alert', hidden: true });
  const save = () => {
    if (!r.name.trim()) { err.hidden = false; err.textContent = '请输入规则名称。'; return; }
    if (!r.conditions.some((c) => c.value)) { err.hidden = false; err.textContent = '请至少添加一个包含值的条件。'; return; }
    if (!r.set.categoryId && !r.set.transferAccountId && !r.set.contactId) { err.hidden = false; err.textContent = '请选择规则触发后的分类或往来单位。'; return; }
    store.put('rules', r);
    toast('规则已保存');
    dlg.close();
  };
  const dlg = openDialog({
    title: rule ? '编辑规则' : '创建规则',
    drawer: true,
    body: el('div.stack', {}, err,
      field('规则名称', name, { required: true }),
      el('div.form-grid', {}, field('适用交易方向', dir), field('适用账户', accts)),
      el('div.row', {}, el('span', {}, '且满足以下'), match, el('span', {}, '条件：')),
      condBox,
      el('fieldset.fieldset', {}, el('legend', {}, '则执行以下操作'), field('交易类型', kindSel), catWrap, tWrap, field('摘要备注', memo)),
      auto, active),
    footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', { type: 'button', onclick: save }, '保存')),
    initialFocus: name,
  });
  return dlg;
}
