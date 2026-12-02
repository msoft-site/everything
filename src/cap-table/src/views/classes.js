import { preferredTermsEditor } from '../ui/financingterms.js';
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, emptyState, field, flagInvalid } from '../ui/bits.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openSplitForm } from '../ui/split.js';
import { hiringPlanCard } from '../ui/hiringplan.js';
import {
  openPlanForm, openReserveForm, openTransferReserveForm, openRetirePlanForm, openPlanLedger, reopenPlan, removePlan,
} from '../ui/planform.js';
import { store, isRefusal } from '../lib/store.js';
import {
  issuedInClass, sharesOutstanding, planBalances, planIsOpen, plansOf, securityDate,
  ANTI_DILUTION_TERMS, hasAntiDilution, conversionPriceOf,
} from '../lib/captable.js';
import { shares, sharesLabel, sharePrice, dateLong, currencySymbol, amountValue, decimalValue, countLabel } from '../lib/format.js';
import { parseNum, parseMultiple, todayISO } from '../lib/util.js';

export function classesView({ navigate } = {}) {
  const listWrap = el('div');

  function render() {
    const db = store.db;
    listWrap.replaceChildren();

    if (!db.classes.length) {
      listWrap.append(el('div.card', {}, emptyState({
        icon: 'layers',
        title: '暂无股份类别',
        text: '大多数公司从“普通股”起步，在完成定价融资轮后再逐步新增优先股类别。',
        cta: '新增股份类别',
        onCta: () => openClassForm(),
      })));
    } else {
      const table = el('table.data', {},
        el('caption.visually-hidden', {}, '股份类别'),
        el('thead', {}, el('tr', {},
          el('th.col-class', { scope: 'col' }, '股份类别'),
          el('th', { scope: 'col' }, '性质'),
          el('th.num', { scope: 'col' }, '授权股数'),
          el('th.num', { scope: 'col' }, '已发行股数'),
          el('th.num', { scope: 'col' }, '原发行价'),
          el('th', { scope: 'col' }, '优先条款'),
          el('th', { scope: 'col' }, el('span.visually-hidden', {}, '操作'))
        )),
        el('tbody', {}, db.classes.map((c) => {
          const issued = issuedInClass(db.securities, c.id);
          const certified = db.securities.some((s) => s.kind === 'shares' && s.classId === c.id);
          const warranted = db.securities.some((s) => s.kind === 'warrant' && s.classId === c.id);
          const awarded = db.securities.some((s) => s.kind === 'rsu' && s.classId === c.id);
          const planned = plansOf(db.company).some((p) => p.classId === c.id);
          return el('tr', {},
            el('td.col-class', { style: { fontWeight: '570' } }, c.name),
            el('td', {}, el('span.badge', {}, c.kind === 'preferred' ? '优先股' : '普通股')),
            el('td.num', {}, c.authorized > 0 ? shares(c.authorized) : '-'),
            el('td.num', {}, c.authorized > 0 && issued > c.authorized
              ? el('div', {},
                el('div', {}, shares(issued)),
                el('div.small.warn', {}, `超出授权 ${shares(issued - c.authorized)} 股`))
              : shares(issued)),
            el('td.num', {}, c.pricePerShare > 0 ? sharePrice(c.pricePerShare) : '-'),
            el('td', {}, c.kind === 'preferred'
              ? el('div', {},
                el('div', {}, `${c.liquidationMultiple}x${c.participating ? ' 参与分配' : ''}`),
                hasAntiDilution(c)
                  ? el('div.small.muted', {},
                    c.antiDilution === 'ratchet' ? '完全棘轮反稀释' : '广义加权平均反稀释')
                  : null,
                conversionPriceOf(c) < c.pricePerShare
                  ? el('div.small', {}, `当前转股价 ${sharePrice(conversionPriceOf(c))}`)
                  : null)
              : '-'),
            el('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
              el('button.icon-btn', {
                html: icon('pencil', 16, 2), 'aria-label': `编辑 ${c.name}`,
                onclick: () => openClassForm(c),
              }),
              el('button.icon-btn', {
                html: icon('trash', 16, 2), 'aria-label': `删除 ${c.name}`,
                disabled: certified || warranted || awarded || planned,
                title: issued > 0 ? '已发行股份的类别不可删除'
                  : certified ? '历史已关闭凭证仍关联此类别'
                    : warranted ? '存在以该类别为标的的认股权证'
                      : awarded ? '存在以该类别结算的 RSU 授予'
                        : planned ? '存在以此为标的类别的股权激励计划' : undefined,
                onclick: () => removeClass(c),
              }))
          );
        }))
      );
      listWrap.append(el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '股份类别表' }, table));
      const today = todayISO();
      const ahead = db.securities.filter((s) => securityDate(s) > today).length;
      if (ahead) {
        listWrap.append(el('p.small.muted', { style: { margin: '8px 2px 0' } },
          `另有 ${shares(ahead)} 项证券日期晚于今日，本页已按台账全额计入已发行与已占用；总览与股权架构表将自其生效日起计入。`));
      }
    }

    listWrap.append(plansCard(db));
    listWrap.append(hiringPlanCard({
      onCover: () => navigate('#/rounds?cover=pool'),
    }));
    listWrap.append(splitCard(db));
  }

  function splitCard(db) {
    const splits = db.company.splits || [];
    const canSplit = sharesOutstanding(db.securities) > 0;
    return el('div.card', { style: { marginTop: '16px' } },
      el('div.card-head', {},
        el('div', {},
          el('h2.card-title', {}, '拆股与合股'),
          el('p.card-sub', {}, splits.length
            ? '已登记的拆股记录会自生效日起重述全部历史每股数据'
            : '支持在融资前进行正向拆股，或通过反向合股整理股本结构')),
        el('button.btn.btn-ghost', {
          disabled: !canSplit,
          title: canSplit ? undefined : '请先签发股份',
          onclick: () => openSplitForm(),
        }, '记录拆股')),
      splits.length
        ? el('div', {}, [...splits].reverse().map((sp) => el('div.round-metric', {},
          el('span', {}, `${sp.num}:${sp.den} ${sp.num >= sp.den ? '正向拆股' : '反向合股'}`),
          el('span.v', {}, dateLong(sp.date)))))
        : null);
  }

  function plansCard(db) {
    const balances = planBalances(db);
    const plans = plansOf(db.company);
    const today = todayISO();
    const total = balances.total;
    const sub = plans.length
      ? `总预留 ${shares(total.authorized)} 股 · 已占用 ${shares(total.committed)} 股 · 未分配 ${shares(total.unallocated)} 股`
      : balances.outside.outstanding > 0
        ? `已有 ${shares(balances.outside.outstanding)} 股授予，但尚未设立激励计划`
        : '为期权授予与 RSU 预留专门的激励份额';
    const head = el('div.card-head', {},
      el('div', {},
        el('h2.card-title', {}, '股权激励计划'),
        el('p.card-sub', {}, sub)),
      el('div.row', {},
        plans.length > 1 && plans.some((p) => planIsOpen(p))
          ? el('button.btn.btn-ghost', { onclick: () => openTransferReserveForm() }, '计划间划转')
          : null,
        el('button.btn.btn-ghost', {
          html: plans.length ? icon('plus', 15, 2.2) : null,
          onclick: () => openPlanForm(),
        }, plans.length ? ' 新增计划' : '设立激励计划')));
    if (!plans.length) {
      return el('div.card', { style: { marginTop: '16px' } }, head,
        el('p.small.muted', { style: { marginTop: '4px' } },
          balances.outside.outstanding > 0
            ? '设立股权激励计划后，可将现有授予纳入计划预留池统一管理，或保持为计划外授予。'
            : '股权激励计划用于明确预留股数、设立日期及失效份额的回流规则。支持同时管理多期新旧激励计划。'));
    }
    const table = el('table.data', {},
      el('caption.visually-hidden', {}, '股权激励计划表'),
      el('thead', {}, el('tr', {},
        el('th.col-class', { scope: 'col' }, '计划名称'),
        el('th', { scope: 'col' }, '状态'),
        el('th.num', { scope: 'col' }, '总授权额'),
        el('th.num', { scope: 'col' }, '已占用'),
        el('th.num', { scope: 'col' }, '可用余额'),
        el('th', { scope: 'col' }, el('span.visually-hidden', {}, '操作')))),
      el('tbody', {}, balances.plans.map((row) => {
        const plan = row.plan;
        const expired = planIsOpen(plan) && plan.expires && plan.expires < today;
        const written = plan.awardTypes.length === 2 ? '期权与 RSU' : plan.awardTypes[0] === 'rsu' ? '仅限 RSU' : '仅限期权';
        return el('tr', {},
          el('td.col-class', {},
            el('div', { style: { fontWeight: '570' } }, plan.name),
            el('div.small.muted', {}, [
              plan.adopted ? `设立于 ${dateLong(plan.adopted)}` : '未记录设立日期',
              written,
              plan.classId ? store.shareClass(plan.classId)?.name : null,
            ].filter(Boolean).join(' · '))),
          el('td', {},
            el('span.badge', {}, planIsOpen(plan) ? (expired ? '已到期' : '有效') : '已停用'),
            !planIsOpen(plan) ? el('div.small.muted', {}, dateLong(plan.retiredAt))
              : plan.expires ? el(`div.small.${expired ? 'warn' : 'muted'}`, {}, `${expired ? '已到期' : '到期日'} ${dateLong(plan.expires)}`) : null),
          el('td.num', {},
            el('div', {}, shares(row.authorized)),
            row.pouredIn > 0 || row.pouredOut > 0
              ? el('div.small.muted', {}, `自身预留 ${shares(row.reserve)}${row.pouredIn > 0 ? `，转入 +${shares(row.pouredIn)}` : ''}${row.pouredOut > 0 ? `，转出 -${shares(row.pouredOut)}` : ''}`)
              : null),
          el('td.num', {},
            el('div', {}, shares(row.committed)),
            row.awards ? el('div.small.muted', {}, countLabel(row.awards, '笔授予')) : null),
          el('td.num', {}, row.available < 0
            ? el('div', {},
              el('div', {}, shares(0)),
              el('div.small.warn', {}, `超出预留 ${shares(-row.available)} 股`))
            : el('div', {},
              el('div', {}, shares(row.available)),
              !planIsOpen(plan) && row.available > 0 ? el('div.small.muted', {}, '已停用，不计入稀释') : null)),
          el('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
            el('button.icon-btn', {
              html: icon('activity', 16, 2), 'aria-label': `${plan.name} 变动台账`, title: '查看变动台账与余额明细',
              'aria-haspopup': 'dialog', onclick: () => openPlanLedger(plan),
            }),
            el('button.icon-btn', {
              html: icon('wallet', 16, 2), 'aria-label': `调整 ${plan.name} 预留规模`, title: '调整预留规模',
              'aria-haspopup': 'dialog', onclick: () => openReserveForm(plan),
            }),
            planIsOpen(plan)
              ? el('button.icon-btn', {
                html: icon('logout', 16, 2), 'aria-label': `停用 ${plan.name}`, title: '停用计划',
                'aria-haspopup': 'dialog', onclick: () => openRetirePlanForm(plan),
              })
              : el('button.icon-btn', {
                html: icon('refresh', 16, 2), 'aria-label': `重新启用 ${plan.name}`, title: '重新启用计划',
                onclick: () => reopenPlan(plan),
              }),
            el('button.icon-btn', {
              html: icon('pencil', 16, 2), 'aria-label': `编辑 ${plan.name}`,
              onclick: () => openPlanForm(plan),
            }),
            el('button.icon-btn', {
              html: icon('trash', 16, 2), 'aria-label': `删除 ${plan.name}`,
              disabled: row.awards > 0,
              title: row.awards > 0 ? '名下已有授予的计划不可删除，请改用“停用”' : undefined,
              onclick: () => removePlan(plan),
            })));
      })),
      plans.length > 1 ? el('tfoot', {}, el('tr', {},
        el('td', { colSpan: 2 }, '全部计划合计'),
        el('td.num', {}, shares(total.authorized)),
        el('td.num', {}, shares(total.committed)),
        el('td.num', {}, shares(total.unallocated)),
        el('td', {}))) : null);
    return el('div.card', { style: { marginTop: '16px' } }, head,
      el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '股权激励计划表' }, table),
      total.available !== total.unallocated && plans.some((p) => !planIsOpen(p) && (balances.plans.find((r) => r.planId === p.id)?.available || 0) > 0)
        ? el('p.small.muted', { style: { marginTop: '8px' } },
          '已停用计划的剩余份额不再计入完全稀释总股本。如需继续使用，可划转至其他有效计划或重新启用。')
        : null,
      balances.outside.count > 0
        ? el('p.small.muted', { style: { marginTop: '8px' } },
          `另有 ${countLabel(balances.outside.count, '笔计划外授予')}（合计 ${sharesLabel(balances.outside.outstanding)}），计入完全稀释股本但不占用计划预留池。`)
        : null);
  }

  async function removeClass(c) {
    const ok = await confirmDialog({
      title: `删除 ${c.name}？`,
      message: '该股份类别下无已发行股份，删除不会影响其他记录。',
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      await store.deleteClass(c.id);
      store.logActivity(`已删除股份类别：${c.name}`, 'layers');
      toast('股份类别已删除', { icon: 'trash' });
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '删除失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    }
  }

  const root = el('div', {},
    viewHead('股份类别', '管理普通股、优先股、股权激励计划与拆股记录',
      el('button.btn.btn-primary', {
        html: icon('plus', 15, 2.2),
        onclick: () => openClassForm(),
      }, ' 新增股份类别')),
    listWrap
  );
  render();
  return root;
}

export function openClassForm(existing = null) {
  const nameInput = el('input.input', {
    type: 'text', value: existing?.name || '', maxlength: 80, required: true,
    placeholder: existing ? '' : '例如：A 轮优先股', 'aria-label': '股份类别名称',
  });
  const kindSelect = el('select.select', { 'aria-label': '类别性质' },
    el('option', { value: 'common', selected: (existing?.kind || 'common') === 'common' }, '普通股'),
    el('option', { value: 'preferred', selected: existing?.kind === 'preferred' }, '优先股'));
  const authInput = el('input.input', {
    type: 'text', inputmode: 'numeric',
    value: existing?.authorized > 0 ? amountValue(existing.authorized) : '',
    placeholder: '10,000,000', 'aria-label': '授权股数',
  });
  const issuedNow = existing ? issuedInClass(store.securities, existing.id) : 0;
  const overNote = el('p.field-hint.warn', { role: 'status', style: { display: 'none', margin: '-4px 0 12px' } });
  const syncOver = () => {
    const n = parseNum(authInput.value);
    const over = existing && n !== null && n > 0 && issuedNow > n ? issuedNow - n : 0;
    overNote.style.display = over ? '' : 'none';
    const next = over
      ? `${existing.name} 当前已发行 ${shares(issuedNow)} 股，超出该授权上限 ${shares(over)} 股，保存后将显示为超额发行。`
      : '';
    if (overNote.textContent !== next) overNote.textContent = next;
  };
  authInput.addEventListener('input', syncOver);
  syncOver();
  const priceInput = el('input.input', {
    type: 'text', inputmode: 'decimal', value: existing?.pricePerShare ? decimalValue(existing.pricePerShare) : '',
    placeholder: '0.0001', 'aria-label': '原始发行价',
  });
  const prefInput = el('input.input', {
    type: 'text', inputmode: 'decimal', value: existing?.liquidationMultiple ?? 1,
    placeholder: '1', 'aria-label': '清算优先倍数',
  });
  const nextSeniority = store.classes.reduce((a, c) => Math.max(a, c.seniority || 0), 0) + 1;
  const seniorityInput = el('input.input', {
    type: 'text', inputmode: 'numeric',
    value: existing ? (existing.seniority ?? 0) : nextSeniority,
    placeholder: '1', 'aria-label': '清算顺位',
  });
  const partCheck = el('input', { type: 'checkbox', checked: !!existing?.participating });
  const antiSelect = el('select.select', { 'aria-label': '反稀释保护条款' },
    ANTI_DILUTION_TERMS.map((t) => el('option', {
      value: t.value, selected: (existing?.antiDilution || 'none') === t.value,
    }, t.label)));
  const ANTI_HINT = {
    none: '无论后续轮次发行价高低，均按 1:1 比例转换。',
    broad: '后续折价融资时，按完全稀释股本加权平均法下调转股价（行业最常用条款）。',
    ratchet: '后续折价融资时，无论新发股数多少，转股价直接下调至最新低价。',
  };
  const antiHint = el('p.field-hint', {}, ANTI_HINT[existing?.antiDilution || 'none']);
  antiSelect.addEventListener('change', () => { antiHint.textContent = ANTI_HINT[antiSelect.value]; });
  const adjusted = existing && hasAntiDilution(existing)
    && conversionPriceOf(existing) < existing.pricePerShare
    ? el('p.field-hint', {},
      `此前一次折价融资已将该类别转股价由原发行价 ${sharePrice(existing.pricePerShare)} 下调至 `
      + `${sharePrice(conversionPriceOf(existing))}，后续反稀释调整将以此为基准计算。`)
    : null;

  const negotiated = preferredTermsEditor(existing);
  const frozen = !!existing?.preferredTerms?.length;
  const FROZEN_HINT = '该类别已关联附生效日的参与上限或股息条款，因此性质、清算倍数、顺位与参与权已锁定。如需变更，请在下方追加修正条款。';
  if (frozen) {
    for (const control of [kindSelect, prefInput, seniorityInput, partCheck]) {
      control.disabled = true;
      control.title = FROZEN_HINT;
    }
  }
  const prefRow = el('div', {},
    frozen ? el('p.field-hint', {}, FROZEN_HINT) : null,
    el('div.form-grid', {},
      field('清算优先倍数（x）', prefInput),
      field('清算顺位', seniorityInput,
        '数值越大清算顺位越优先；顺位相同则按比例同步受偿')),
    field('参与分配权',
      el('label.check-row', {}, partCheck, el('span', {}, '参与分配型优先股'))),
    field('反稀释保护', el('div.select-wrap', {}, antiSelect)),
    antiHint,
    adjusted,
    negotiated.node);
  const syncPref = () => { prefRow.style.display = kindSelect.value === 'preferred' ? '' : 'none'; };
  kindSelect.addEventListener('change', () => {
    if (kindSelect.value === 'preferred' && existing?.kind !== 'preferred') {
      if ((parseMultiple(prefInput.value) ?? 0) === 0) prefInput.value = 1;
      if ((parseNum(seniorityInput.value) ?? 0) === 0) seniorityInput.value = nextSeniority;
    }
    syncPref();
  });
  syncPref();

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    existing ? '保存修改' : '新增股份类别');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        flagInvalid(nameInput);
        nameInput.focus();
        toast('请输入股份类别名称', { icon: 'alert' });
        return;
      }

      const invalid = (control, message) => {
        flagInvalid(control, message);
        control.focus();
        toast(message, { icon: 'alert' });
      };
      const numField = (control, fallback, parse = parseNum) => {
        const raw = control.value.trim();
        if (!raw) return fallback;
        const n = parse(raw);
        return n === null || n < 0 ? null : n;
      };
      const isPreferred = kindSelect.value === 'preferred';
      const authorized = numField(authInput, 0);
      if (authorized === null || !Number.isInteger(authorized)) {
        return invalid(authInput, '授权股数必须为整数，例如 10,000,000');
      }
      const pricePerShare = numField(priceInput, 0);
      if (pricePerShare === null) {
        return invalid(priceInput, '原始发行价必须为数字，例如 0.0001');
      }
      const liquidationMultiple = isPreferred ? numField(prefInput, 1, parseMultiple) : 0;
      if (liquidationMultiple === null) {
        return invalid(prefInput, '清算优先倍数必须为数字，例如 1 或 1.5');
      }
      const seniority = isPreferred ? numField(seniorityInput, 0) : (existing?.seniority ?? 0);
      if (seniority === null || !Number.isInteger(seniority)) {
        return invalid(seniorityInput, '清算顺位必须为整数，例如 1');
      }

      saveBtn.disabled = true;
      const input = {
        name,
        kind: kindSelect.value,
        authorized,
        pricePerShare,
        liquidationMultiple,
        participating: partCheck.checked,
        seniority,
        antiDilution: isPreferred ? antiSelect.value : 'none',
      };
      try {
        const terms = negotiated.read({ participating: partCheck.checked });
        if (terms !== undefined) input.preferredTerms = terms;
        if (existing) {
          await store.updateClass(existing.id, input);
          toast('股份类别已更新');
        } else {
          await store.addClass(input);
          store.logActivity(`已新增股份类别：${name}`, 'layers');
          toast('股份类别已新增');
        }
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        if (isRefusal(err)) negotiated.node.querySelector('[aria-invalid="true"]')?.focus();
        saveBtn.disabled = false;
      }
    },
  },
    field('类别名称', nameInput),
    el('div.form-grid', {},
      field('性质', el('div.select-wrap', {}, kindSelect)),
      field('法定授权股数', authInput)),
    overNote,
    field(`原始发行价（${currencySymbol()}）`, priceInput,
      '该类别的每股原发行价（如普通股可填票面价值）'),
    prefRow,
    saveBtn
  );

  const modal = openModal({ title: existing ? `编辑 ${existing.name}` : '新增股份类别', content: form });
  if (existing) {
    form.append(el('a.btn.btn-ghost.btn-block', {
      href: `#/history?record=${encodeURIComponent(existing.id)}`, html: icon('clock', 15, 2),
      style: { marginTop: '8px' }, onclick: () => modal.close(),
    }, ' 查看变更历史'));
  }
}
