/** Create or edit a property. New properties set up their units in the same form. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, field, textInput, textarea, select, moneyInput, emptyState } from '../../ui/components.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { PROPERTY_TYPES } from '../../core/settings.js';
import { displayName } from '../../core/format.js';
import { newId } from '../../core/ids.js';
import { addressFields, bankSelect, memberSelect } from '../common.js';
import { chipsEditor, generateUnitNames } from './shared.js';

const SINGLE = new Set(['single-family']);

function typeSelect(value) {
  const s = h(
    'select.select',
    { name: 'type' },
    ['Residential', 'Commercial'].map((g) => h('optgroup', { label: g === 'Residential' ? '住宅类' : '商业类' }, PROPERTY_TYPES.filter((t) => t.group === g).map((t) => h('option', { value: t.id }, t.label)))),
  );
  s.value = value || 'multi-family';
  return s;
}

const blankUnit = () => ({ key: newId(), name: '', beds: '', baths: '', sqft: '', marketRent: 0 });

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('properties', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'building', title: '未找到该房产', text: '该房产可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/properties' }, '返回房产列表')] }));
  }
  const settings = store.state.settings;
  const draft = existing
    ? structuredClone(existing)
    : { name: '', type: 'multi-family', address: {}, owners: [], managerId: '', bankAccountId: settings.accounting?.defaultBankId || '', reserve: 0, active: true, yearBuilt: '', description: '', amenities: [] };
  draft.owners ??= [];
  draft.amenities ??= [];
  const units = existing ? null : [blankUnit(), blankUnit()];
  let saved = false;

  const form = h('form.rn-form', { novalidate: true });
  const name = textInput({ name: 'name', value: draft.name, autofocus: !existing || null, placeholder: '例如：枫庭花园公寓' });
  const type = typeSelect(draft.type);
  const year = textInput({ name: 'yearBuilt', type: 'number', min: 1700, max: 2100, value: draft.yearBuilt ?? '' });
  const description = textarea({ name: 'description', rows: 3, value: draft.description || '', placeholder: '用于招租展示和团队内部查看的简短描述' });
  const addr = addressFields(draft.address || {}, { required: true });
  const amenities = chipsEditor(draft.amenities, { label: '添加配套设施', placeholder: '例如：公共洗衣房，按回车添加' });
  const nameError = h('span.error-text', { role: 'alert', hidden: true }, '请输入房产名称。');

  const details = h(
    'section.card',
    h('div.card-head', h('h2.grow', '房产详情')),
    h(
      'div.card-body.stack',
      h('div.form-grid', field('房产名称', name, { span2: true, required: true }), field('物业类型', type), field('建成年份', year)),
      nameError,
      h('div.form-grid', ...addr.node),
      field('房产简介', description),
      field('配套设施', amenities, { hint: '将显示在招租信息中' }),
    ),
  );

  // ---- Owners -----------------------------------------------------------------------
  const ownersBody = h('div.stack');
  const ownerTotal = h('span.rn-owner-total', { 'aria-live': 'polite' });
  function drawOwners() {
    const owners = store.all('owners').slice().sort((a, b) => displayName(a).localeCompare(displayName(b)));
    const used = new Set(draft.owners.map((o) => o.ownerId));
    ownersBody.replaceChildren(
      ...draft.owners.map((o, i) => {
        const sel = h(
          'select.select',
          { 'aria-label': `业主 ${i + 1}` },
          owners.filter((x) => x.id === o.ownerId || !used.has(x.id)).map((x) => h('option', { value: x.id }, displayName(x))),
        );
        sel.value = o.ownerId;
        sel.addEventListener('change', () => {
          o.ownerId = sel.value;
          drawOwners();
        });
        const pct = textInput({ type: 'number', min: 0, max: 100, step: 'any', value: o.pct, 'aria-label': `业主 ${i + 1} 产权比例`, cls: 'num' });
        pct.addEventListener('input', () => {
          o.pct = Number(pct.value) || 0;
          paintTotal();
        });
        return h(
          'div.rn-owner-row',
          sel,
          h('div.input-affix.rn-suffix.rn-pct', pct, h('span.affix-end', '%')),
          h('button.icon-btn', { type: 'button', 'aria-label': `移除业主 ${i + 1}`, onClick: () => (draft.owners.splice(i, 1), rebalance(), drawOwners()) }, icon('x', 16)),
        );
      }),
      h(
        'div.row',
        owners.length > used.size
          ? h(
              'button.btn.sm.ghost',
              {
                type: 'button',
                onClick: () => {
                  const next = owners.find((x) => !used.has(x.id));
                  draft.owners.push({ ownerId: next.id, pct: 0 });
                  rebalance();
                  drawOwners();
                },
              },
              icon('plus', 14),
              '添加业主',
            )
          : null,
        h(
          'button.btn.sm.ghost',
          {
            type: 'button',
            onClick: async () => {
              const { quickOwnerDialog } = await import('../people/owner-form.js');
              const o = await quickOwnerDialog();
              if (!o) return;
              draft.owners.push({ ownerId: o.id, pct: 0 });
              rebalance();
              drawOwners();
            },
          },
          icon('user-plus', 14),
          '新建房产业主',
        ),
        h('div.spacer'),
        ownerTotal,
      ),
    );
    paintTotal();
  }
  function rebalance() {
    const n = draft.owners.length;
    if (!n) return;
    const share = Math.floor((100 / n) * 100) / 100;
    draft.owners.forEach((o, i) => (o.pct = i === n - 1 ? Math.round((100 - share * (n - 1)) * 100) / 100 : share));
  }
  function totalPct() {
    return Math.round(draft.owners.reduce((s, o) => s + (Number(o.pct) || 0), 0) * 100) / 100;
  }
  function paintTotal() {
    const t = totalPct();
    ownerTotal.textContent = draft.owners.length ? `合计 ${t}%` : '暂未关联业主';
    ownerTotal.classList.toggle('bad', !!draft.owners.length && t !== 100);
  }
  drawOwners();

  // ---- Management and banking ---------------------------------------------------------
  const manager = memberSelect({ name: 'managerId', value: draft.managerId || '', empty: '未指派管理员' });
  const bank = bankSelect({ name: 'bankAccountId', value: draft.bankAccountId });
  const reserve = moneyInput({ name: 'reserve', cents: draft.reserve || 0 });
  const management = h(
    'section.card',
    h('div.card-head', h('h2.grow', '业主与管理设置')),
    h(
      'div.card-body.stack',
      h('div', h('div.field-label', '房产业主'), ownersBody),
      h('div.form-grid', field('物业管理员', manager), field('运营银行账户', bank, { hint: '该房产的租金收入将存入此账户' }), field('房产备用金', reserve, { hint: '在向业主分配收益时预留的资金' })),
    ),
  );

  // ---- Units (new properties only) ---------------------------------------------------
  let unitsCard = null;
  const unitsBody = h('div');
  function drawUnits() {
    const single = SINGLE.has(type.value);
    if (single) {
      unitsBody.replaceChildren(h('p.subtle', '独栋住宅仅包含一个整栋单元，系统将自动为您创建，保存后可随时完善详情。'));
      return;
    }
    const rows = units.map((u, i) => {
      const inp = (key, attrs) => {
        const el = textInput({ value: u[key], 'aria-label': `单元 ${i + 1} ${attrs.label}`, ...attrs.input });
        el.addEventListener('input', () => (u[key] = el.value));
        return el;
      };
      const rent = moneyInput({ cents: u.marketRent, 'aria-label': `单元 ${i + 1} 市场租金` });
      rent.addEventListener('input', () => (u.marketRent = rent.cents));
      return h(
        'div.rn-unit-row',
        inp('name', { label: '名称', input: { placeholder: '单元号' } }),
        inp('beds', { label: '卧室', input: { type: 'number', min: 0, placeholder: '室' } }),
        inp('baths', { label: '卫浴', input: { type: 'number', min: 0, step: 0.5, placeholder: '卫' } }),
        inp('sqft', { label: '面积', input: { type: 'number', min: 0, placeholder: '平方英尺' } }),
        rent,
        h('button.icon-btn', { type: 'button', 'aria-label': `移除单元 ${i + 1}`, onClick: () => (units.splice(i, 1), drawUnits()) }, icon('x', 16)),
      );
    });
    const start = textInput({ value: '101', 'aria-label': '起始单元号', cls: 'rn-gen-start' });
    const count = textInput({ type: 'number', min: 1, max: 200, value: 4, 'aria-label': '单元数量', cls: 'rn-gen-count' });
    unitsBody.replaceChildren(
      ...[
        units.length ? h('div.rn-unit-head', { 'aria-hidden': 'true' }, h('span', '单元'), h('span', '卧室'), h('span', '卫浴'), h('span', '面积'), h('span', '市场租金'), h('span')) : null,
        h('div.stack.rn-unit-rows', rows),
        h(
          'div.rn-unit-actions',
          h('button.btn.sm.ghost', { type: 'button', onClick: () => (units.push(blankUnit()), drawUnits(), [...unitsBody.querySelectorAll('.rn-unit-row')].at(-1)?.querySelector('input')?.focus()) }, icon('plus', 14), '添加单元'),
          h(
            'div.rn-gen',
            h('span.subtle', '或批量添加'),
            count,
            h('span.subtle', '个单元，起始编号'),
            start,
            h(
              'button.btn.sm',
              {
                type: 'button',
                onClick: () => {
                  const have = new Set(units.map((u) => u.name.trim().toLowerCase()).filter(Boolean));
                  const named = units.filter((u) => u.name.trim() || u.beds || u.sqft || u.marketRent);
                  const fresh = generateUnitNames(start.value, count.value)
                    .filter((n) => !have.has(n.toLowerCase()))
                    .map((n) => ({ ...blankUnit(), name: n }));
                  units.splice(0, units.length, ...named, ...fresh);
                  drawUnits();
                },
              },
              '生成',
            ),
          ),
        ),
      ].filter(Boolean),
    );
  }
  if (units) {
    unitsCard = h('section.card', h('div.card-head', h('h2.grow', '房源单元'), h('span.subtle', '之后可随时调整单元')), h('div.card-body', unitsBody));
    type.addEventListener('change', drawUnits);
    drawUnits();
  }

  const actions = h(
    'div.rn-form-actions',
    h('div.spacer'),
    h('a.btn', { href: existing ? `#/properties/${existing.id}` : '#/properties' }, '取消'),
    h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '创建房产'),
  );

  form.append(h('div.rn-form-cols', h('div.stack', details), h('div.stack', management, unitsCard)), actions);

  const snapshot = () =>
    JSON.stringify({ n: name.value, t: type.value, y: year.value, d: description.value, a: addr.value(), am: draft.amenities, o: draft.owners, m: manager.value, b: bank.value, r: reserve.value, u: units });
  const initial = snapshot();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!name.value.trim()) {
      nameError.hidden = false;
      name.setAttribute('aria-invalid', 'true');
      name.focus();
      return;
    }
    const address = addr.value();
    if (!address.street) {
      const street = form.querySelector('[name=street]');
      street.setAttribute('aria-invalid', 'true');
      street.focus();
      toast('请输入街道地址。', { type: 'error' });
      return;
    }
    const owners = draft.owners.filter((o) => o.ownerId);
    if (owners.length && totalPct() !== 100) {
      toast('业主产权比例合计必须等于 100%。', { type: 'error' });
      ownersBody.querySelector('input')?.focus();
      return;
    }
    const single = SINGLE.has(type.value);
    if (!existing && !single) {
      // Two units with one name would be indistinguishable everywhere.
      const seen = new Set();
      const dup = units.map((u) => u.name.trim()).find((n) => n && (seen.has(n.toLowerCase()) || !seen.add(n.toLowerCase())));
      if (dup) {
        toast(`存在两个名为“${dup}”的单元，请为每个单元设置唯一名称。`, { type: 'error' });
        return;
      }
    }
    const rec = {
      ...draft,
      name: name.value.trim(),
      type: type.value,
      yearBuilt: year.value ? Number(year.value) : null,
      description: description.value.trim(),
      address,
      owners: owners.map((o) => ({ ownerId: o.ownerId, pct: Number(o.pct) || 0 })),
      managerId: manager.value || null,
      bankAccountId: bank.value || null,
      reserve: reserve.cents,
      singleUnit: existing ? (single && lookup.unitsOf(existing.id).length <= 1) || false : single,
    };
    const savedRec = store.put('properties', rec);
    if (!existing) {
      if (single) store.put('units', { propertyId: savedRec.id, name: '整栋', beds: null, baths: null, sqft: null, marketRent: 0 });
      else {
        const list = units.filter((u) => u.name.trim());
        if (list.length)
          store.bulkPut(
            'units',
            list.map((u) => ({
              propertyId: savedRec.id,
              name: u.name.trim(),
              beds: u.beds === '' ? null : Number(u.beds),
              baths: u.baths === '' ? null : Number(u.baths),
              sqft: u.sqft === '' ? null : Number(u.sqft),
              marketRent: u.marketRent || 0,
            })),
          );
      }
    }
    saved = true;
    toast(existing ? '房产已保存' : `已创建 ${savedRec.name}`);
    navigate(`/properties/${savedRec.id}${existing ? '' : single ? '' : '?tab=units'}`);
  });

  const title = existing ? `编辑 ${existing.name}` : '新建房产';
  return {
    node: h(
      'div.page',
      pageHeader({ title, crumbs: [{ label: '房产项目', href: '#/properties' }, ...(existing ? [{ label: existing.name, href: `#/properties/${existing.id}` }] : [])] }),
      form,
    ),
    title,
    dirty: () => !saved && snapshot() !== initial,
  };
}
