/**
 * Pure helpers behind the rule editors in Admin: which condition fields and
 * actions each kind of rule offers, sensible defaults for a new row, plain
 * language descriptions of conditions and actions, and client-side checks
 * that match what the server accepts. No DOM and no app state, so they are
 * easy to test.
 */
import {
  STATUSES, STATUS_LABEL, SUBMIT_STATUSES, PRIORITIES, PRIORITY_LABEL, TYPES, TYPE_LABEL, CHANNELS, CHANNEL_LABEL,
  normTag, normTags, isEmail,
} from '../shared/model.js';
import { CONDITION_FIELDS, OP_LABEL } from '../shared/rules.js';
import { randomId } from '../shared/ids.js';

export const newId = () => randomId(8);

/** Fields and operators only meaningful while an update is happening. */
const TRIGGER_ONLY_FIELDS = new Set(['actor', 'comment']);
const TRIGGER_ONLY_OPS = new Set(['changed_to', 'changed']);

export const FIELD_OPS = ['is', 'is_not', 'present', 'absent'];
const EXTRA_OP_LABEL = { present: '已填写', absent: '为空' };

export function opLabel(op) {
  return OP_LABEL[op] || EXTRA_OP_LABEL[op] || op;
}

/** Condition fields offered by a rule kind ('view' or 'trigger'). */
export function conditionFields(kind, customFields = []) {
  const out = [];
  for (const [value, def] of Object.entries(CONDITION_FIELDS)) {
    if (kind !== 'trigger' && TRIGGER_ONLY_FIELDS.has(value)) continue;
    out.push({ value, label: def.label });
  }
  for (const f of customFields) out.push({ value: `field:${f.id}`, label: f.title, custom: true });
  return out;
}

export function opsFor(field, kind = 'view') {
  const ops = field.startsWith('field:') ? FIELD_OPS : CONDITION_FIELDS[field]?.ops || ['is'];
  return ops.filter((op) => kind === 'trigger' || !TRIGGER_ONLY_OPS.has(op));
}

/** What kind of value control a condition needs. */
export function valueKind(field, op, customFields = []) {
  if (op === 'changed' || op === 'includes_me' || op === 'present' || op === 'absent') return 'none';
  if (field.startsWith('field:')) {
    const def = customFields.find((f) => f.id === field.slice(6));
    if (!def) return 'text';
    if (def.type === 'dropdown') return 'field-option';
    if (def.type === 'checkbox') return 'checkbox';
    if (def.type === 'number') return 'number';
    if (def.type === 'date') return 'date';
    return 'text';
  }
  switch (field) {
    case 'status': return 'status';
    case 'priority': return 'priority';
    case 'type': return 'type';
    case 'assignee': return 'assignee';
    case 'group': return 'group';
    case 'requester': return 'requester';
    case 'organization': return 'organization';
    case 'channel': return 'channel';
    case 'tags': return 'tags';
    case 'subject': return 'text';
    case 'created':
    case 'updated':
    case 'solved': return 'hours';
    case 'satisfaction': return 'satisfaction';
    case 'actor': return 'actor';
    case 'comment': return 'comment';
    default: return 'text';
  }
}

/** Static option lists for the value controls that need no app data. */
export const VALUE_OPTIONS = {
  status: STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
  priority: [{ value: '', label: '无优先级' }, ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))],
  type: [{ value: '', label: '无类型' }, ...TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))],
  channel: CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] })),
  satisfaction: [{ value: 'good', label: '满意' }, { value: 'bad', label: '不满意' }, { value: 'unrated', label: '未评价' }],
  actor: [{ value: 'agent', label: '客服' }, { value: 'customer', label: '客户' }],
  comment: [{ value: 'public', label: '为公开回复' }, { value: 'private', label: '为内部备注' }, { value: 'present', label: '已添加回复' }, { value: 'absent', label: '未添加回复' }],
};

/** A value that is valid for the field and operator. */
export function defaultValue(field, op, customFields = []) {
  const kind = valueKind(field, op, customFields);
  switch (kind) {
    case 'none': return '';
    case 'status': return op === 'less_than' ? 'solved' : op === 'greater_than' ? 'open' : 'open';
    case 'priority': return op === 'less_than' || op === 'greater_than' ? 'normal' : 'urgent';
    case 'type': return 'incident';
    case 'assignee': return field === 'assignee' ? 'me' : '';
    case 'channel': return 'portal';
    case 'hours': return 24;
    case 'satisfaction': return 'bad';
    case 'actor': return 'customer';
    case 'comment': return 'public';
    case 'checkbox': return 'true';
    case 'field-option': {
      const def = customFields.find((f) => f.id === field.slice(6));
      return def?.options?.[0]?.value || '';
    }
    default: return '';
  }
}

export function defaultCondition(field = 'status', kind = 'view', customFields = []) {
  const op = opsFor(field, kind)[0];
  return { field, op, value: defaultValue(field, op, customFields) };
}

/** Keep a condition consistent after its field or operator changed. */
export function reconcileCondition(c, kind, customFields = []) {
  const ops = opsFor(c.field, kind);
  const op = ops.includes(c.op) ? c.op : ops[0];
  const before = valueKind(c.field, c.op, customFields);
  const after = valueKind(c.field, op, customFields);
  let value = c.value;
  if (before !== after || value === undefined || !fits(after, value)) value = defaultValue(c.field, op, customFields);
  return { field: c.field, op, value };
}

/** Whether a stored value makes sense for a kind of value control. */
function fits(kind, value) {
  if (kind === 'hours') return value !== '' && Number.isFinite(Number(value));
  const list = VALUE_OPTIONS[kind];
  if (list) return list.some((o) => o.value === value);
  return true;
}

/** Actions a rule kind offers ('macro' or 'trigger'). */
export function actionFields(kind, customFields = []) {
  const out = [
    { value: 'status', label: '设置状态' },
    { value: 'priority', label: '设置优先级' },
    { value: 'type', label: '设置类型' },
    { value: 'assignee', label: '分配给' },
    { value: 'group', label: '设置客服组' },
    { value: 'add_tags', label: '添加标签' },
    { value: 'remove_tags', label: '移除标签' },
    { value: 'set_tags', label: '替换标签为' },
    { value: 'add_follower', label: '添加关注者' },
  ];
  for (const f of customFields) out.push({ value: `field:${f.id}`, label: `设置${f.title}`, custom: true });
  if (kind === 'trigger') {
    out.push({ value: 'notify_requester', label: '邮件通知请求人' });
    out.push({ value: 'notify_email', label: '邮件通知指定邮箱' });
  }
  return out;
}

export function actionValueKind(field, customFields = []) {
  if (field === 'notify_requester' || field === 'notify_email') return 'email';
  if (field.startsWith('field:')) return valueKind(field, 'is', customFields);
  switch (field) {
    case 'status': return 'status';
    case 'priority': return 'priority';
    case 'type': return 'type';
    case 'assignee': return 'assignee';
    case 'add_follower': return 'agent';
    case 'group': return 'group';
    case 'add_tags':
    case 'remove_tags':
    case 'set_tags': return 'tags';
    default: return 'text';
  }
}

export const ACTION_OPTIONS = {
  status: SUBMIT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
  priority: [{ value: '', label: '无优先级' }, ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))],
  type: [{ value: '', label: '无类型' }, ...TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))],
};

export function defaultAction(field, customFields = []) {
  switch (field) {
    case 'status': return { field, value: 'solved' };
    case 'priority': return { field, value: 'high' };
    case 'type': return { field, value: 'question' };
    case 'assignee': return { field, value: 'me' };
    case 'add_follower': return { field, value: 'me' };
    case 'group': return { field, value: '' };
    case 'notify_requester': return { field, subject: '回复：{{ticket.subject}}', body: '{{requester.first_name}}，您好：\n\n{{comment.text}}' };
    case 'notify_email': return { field, to: '', subject: '[{{desk.name}}] {{ticket.subject}}', body: '来自 {{requester.name}} 的请求 #{{ticket.id}} 需要关注。\n\n{{comment.text}}' };
    default:
      if (field.startsWith('field:')) return { field, value: defaultValue(field, 'is', customFields) };
      return { field, value: '' };
  }
}

/* --------------------------------------------------------------- text */

/**
 * `names` resolves ids for descriptions:
 *   { agent(uuid), group(id), user(id), org(id), field(id) -> definition }
 */
function valueText(kind, v, names = {}, field = '') {
  const pick = (list) => list.find((o) => String(o.value) === String(v ?? ''))?.label ?? String(v ?? '');
  switch (kind) {
    case 'status': return pick(VALUE_OPTIONS.status);
    case 'priority': return pick(VALUE_OPTIONS.priority);
    case 'type': return pick(VALUE_OPTIONS.type);
    case 'channel': return pick(VALUE_OPTIONS.channel);
    case 'satisfaction': return pick(VALUE_OPTIONS.satisfaction);
    case 'actor': return pick(VALUE_OPTIONS.actor);
    case 'comment': return pick(VALUE_OPTIONS.comment);
    case 'assignee':
    case 'agent':
      if (v === 'me') return '当前客服';
      if (!v) return '未分配';
      return names.agent?.(v) || '已离职客服';
    case 'group': return v ? names.group?.(v) || '已删除客服组' : '无客服组';
    case 'requester': return v ? names.user?.(v) || `客户 ${v}` : '任何人';
    case 'organization': return v ? names.org?.(v) || `组织 ${v}` : '无组织';
    case 'hours': return `${Number(v) || 0} 小时`;
    case 'tags': return normTags(v).join('、') || '无标签';
    case 'checkbox': return v === true || v === 'true' ? '已勾选' : '未勾选';
    case 'field-option': {
      const def = names.field?.(field.slice(6));
      return def?.options?.find((o) => o.value === v)?.label || String(v ?? '');
    }
    default: return v === '' || v === undefined || v === null ? '空' : `“${v}”`;
  }
}

function fieldLabel(field, names = {}) {
  if (field.startsWith('field:')) return names.field?.(field.slice(6))?.title || '已删除字段';
  return CONDITION_FIELDS[field]?.label || field;
}

export function describeCondition(c, names = {}, customFields = []) {
  const label = fieldLabel(c.field, names);
  const kind = valueKind(c.field, c.op, customFields);
  const v = valueText(kind, c.value, names, c.field);
  switch (c.op) {
    case 'is':
      if (c.field === 'actor') return `更新人为${v}`;
      if (c.field === 'comment') return { public: '更新包含公开回复', private: '更新包含内部备注', present: '更新包含回复', absent: '更新不含回复' }[c.value] || '添加了回复';
      return `${label}为${v}`;
    case 'is_not': return `${label}不为${v}`;
    case 'less_than': return kind === 'hours' ? `${label.replace(/后经过小时数$/, '')}于 ${v}以内` : `${label}低于${v}`;
    case 'greater_than': return kind === 'hours' ? `${label.replace(/后经过小时数$/, '')}超过 ${v}` : `${label}高于${v}`;
    case 'changed_to': return `${label}变更为${v}`;
    case 'changed': return `${label}发生变更`;
    case 'includes': return `标签包含${v}`;
    case 'excludes': return `标签不含${v}`;
    case 'contains': return `${label}包含${v}`;
    case 'not_contains': return `${label}不包含${v}`;
    case 'includes_me': return '我已关注';
    case 'present': return `${label}已填写`;
    case 'absent': return `${label}为空`;
    default: return `${label}${opLabel(c.op)}${v}`;
  }
}

export function describeConditions(conditions, names = {}, customFields = []) {
  const all = (conditions?.all || []).map((c) => describeCondition(c, names, customFields));
  const any = (conditions?.any || []).map((c) => describeCondition(c, names, customFields));
  const parts = [];
  if (all.length) parts.push(all.join('且'));
  if (any.length) parts.push(any.length === 1 ? any[0] : `满足以下任一项：${any.join('或')}`);
  if (!parts.length) return '所有工单';
  return parts.join('，并且');
}

export function describeAction(a, names = {}, customFields = []) {
  const kind = actionValueKind(a.field, customFields);
  switch (a.field) {
    case 'status': return `将状态设为${valueText('status', a.value)}`;
    case 'priority': return a.value ? `将优先级设为${valueText('priority', a.value)}` : '清空优先级';
    case 'type': return a.value ? `将类型设为${valueText('type', a.value)}` : '清空类型';
    case 'assignee': return a.value ? `分配给${valueText('assignee', a.value, names)}` : '取消分配';
    case 'group': return a.value ? `移至${valueText('group', a.value, names)}` : '清空客服组';
    case 'add_tags': return `添加标签 ${valueText('tags', a.value)}`;
    case 'remove_tags': return `移除标签 ${valueText('tags', a.value)}`;
    case 'set_tags': return `将标签替换为 ${valueText('tags', a.value)}`;
    case 'add_follower': return `添加${valueText('agent', a.value, names)}为关注者`;
    case 'notify_requester': return '邮件通知请求人';
    case 'notify_email': return `发送邮件至 ${a.to || '指定邮箱'}`;
    default:
      if (a.field.startsWith('field:')) return `将${fieldLabel(a.field, names)}设为${valueText(kind, a.value, names, a.field)}`;
      return a.field;
  }
}

export function describeActions(actions, names = {}, customFields = []) {
  return (actions || []).map((a) => describeAction(a, names, customFields));
}

/** Summary used in trigger lists: "When ... then ...". */
export function describeTrigger(t, names = {}, customFields = []) {
  const when = { created: '当工单创建时', updated: '当工单更新时', any: '当工单创建或更新时' }[t.event] || '当工单变更时';
  const cond = describeConditions(t.conditions, names, customFields);
  const acts = describeActions(t.actions, names, customFields);
  const then = acts.length ? acts.join('、') : '不执行任何动作';
  return `${when}${cond === '所有工单' ? '' : `，若${cond}`}，则${then}。`;
}

/* ---------------------------------------------------------- validation */

function checkActions(actions, kind) {
  for (const a of actions || []) {
    if (a.field === 'notify_email' && !isEmail(String(a.to || '').trim().toLowerCase())) return '请为每个“邮件通知指定邮箱”动作输入有效的电子邮箱地址';
    if ((a.field === 'notify_requester' || a.field === 'notify_email') && !String(a.body || '').trim()) return '请为每个邮件通知动作填写邮件正文';
    if (['add_tags', 'remove_tags'].includes(a.field) && !normTags(a.value).length) return '请为每个标签动作输入至少一个标签';
    if (kind === 'macro' && (a.field === 'notify_requester' || a.field === 'notify_email')) return '宏不能直接发送邮件';
  }
  return null;
}

function checkConditions(conditions) {
  for (const c of [...(conditions?.all || []), ...(conditions?.any || [])]) {
    if (['tags', 'subject'].includes(c.field) && !String(c.value || '').trim()) return '请为每项条件填写匹配值';
    if (c.field === 'requester' && (c.value === '' || c.value == null)) return '请为每项请求人条件选择一位客户';
    // An empty box is not 0 hours: it would match every ticket, or none.
    if (['created', 'updated', 'solved'].includes(c.field) && (String(c.value ?? '').trim() === '' || !(Number(c.value) >= 0))) return '请为每项时间条件输入小时数';
  }
  return null;
}

/** Returns an error message, or null when the macro can be saved. */
export function validateMacro(m) {
  if (!String(m.title || '').trim()) return '请输入宏名称';
  if (!(m.actions || []).length && !m.comment?.html) return '请至少添加一个动作或一条回复内容';
  return checkActions(m.actions, 'macro');
}

export function validateView(v) {
  if (!String(v.title || '').trim()) return '请输入视图名称';
  if (!(v.conditions?.all || []).length && !(v.conditions?.any || []).length) return '请至少添加一项条件';
  if (!(v.columns || []).length) return '请至少显示一列';
  return checkConditions(v.conditions);
}

export function validateTrigger(t) {
  if (!String(t.title || '').trim()) return '请输入触发器名称';
  if (!(t.conditions?.all || []).length && !(t.conditions?.any || []).length) return '请至少添加一项条件，以免触发器对所有工单生效';
  if (!(t.actions || []).length) return '请至少添加一个动作';
  return checkConditions(t.conditions) || checkActions(t.actions, 'trigger');
}

export function validateField(f, others = []) {
  if (!String(f.title || '').trim()) return '请输入字段名称';
  if (others.some((o) => o.id !== f.id && o.title.trim().toLowerCase() === f.title.trim().toLowerCase())) return '已存在同名的字段';
  if (f.type === 'dropdown') {
    const opts = (f.options || []).filter((o) => String(o.label || '').trim());
    if (!opts.length) return '请至少添加一个选项';
    const values = opts.map((o) => o.value || optionValue(o.label));
    // The stored value is made of the name's letters and numbers; a name of
    // only emoji or symbols would have none, and be dropped on save.
    if (values.some((v) => !v)) return '请确保每个选项名称至少包含一个汉字、字母或数字';
    if (new Set(values).size !== values.length) return '存在两个名称相同的选项';
  }
  return null;
}

/** The stored value for a dropdown option, derived from its label. */
export function optionValue(label) {
  return normTag(label);
}

/* ------------------------------------------------------------- utils */

export function move(list, index, delta) {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(index, 1);
  out.splice(to, 0, item);
  return out;
}

export function duplicateTitle(title, existing) {
  const base = `${title}（副本）`;
  let name = base;
  let n = 2;
  const taken = new Set(existing.map((x) => x.title));
  while (taken.has(name)) name = `${title}（副本 ${n++}）`;
  return name;
}

/** Minutes to { h, m } and back, for service level inputs. */
export function splitMinutes(total) {
  if (total === null || total === undefined || total === '') return { h: '', m: '' };
  const n = Math.max(0, Math.round(Number(total)));
  return { h: Math.floor(n / 60), m: n % 60 };
}

export function joinMinutes(h, m) {
  const hh = h === '' || h === null || h === undefined ? 0 : Number(h);
  const mm = m === '' || m === null || m === undefined ? 0 : Number(m);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || mm < 0) return null;
  const total = Math.round(hh * 60 + mm);
  return total > 0 ? total : null;
}

export function formatMinutes(total) {
  if (!total) return '无目标';
  const { h, m } = splitMinutes(total);
  if (h >= 48 && !m && h % 24 === 0) return `${h / 24} 天`;
  return [h ? `${h} 小时` : '', m ? `${m} 分钟` : ''].filter(Boolean).join(' ');
}
