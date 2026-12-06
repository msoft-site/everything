/** Offer editor, letter preview, and the e-signature recording dialog. */
import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { copyText, downloadFile, field } from '../components.js';
import { openModal } from '../modal.js';
import { toast } from '../toast.js';
import { isActive } from '../../core/pipeline.js';
import { isOpenOffer, offerLetterText, offerTemplate } from '../../core/offers.js';
import { addDays, todayISO } from '../../lib/dates.js';
import { fileSlug } from '../../lib/format.js';
import { CURRENCIES, errorRegion, optionSelect, parsedValue, runSave } from './form.js';

export function openOfferEditor(ctx, offer = null, { candidateId = null } = {}) {
  const isNew = !offer;
  const { store } = ctx;
  const errors = errorRegion();

  const fixedId = candidateId ?? offer?.candidateId ?? null;
  const fixedCandidate = fixedId ? store.state.candidates.find((c) => c.id === fixedId) : null;
  const eligible = fixedCandidate
    ? [fixedCandidate]
    : store.state.candidates.filter(
        (c) => isActive(c) && !store.state.offers.some((o) => o.candidateId === c.id && isOpenOffer(o))
      );
  if (eligible.length === 0) {
    // Three different dead ends, and only the first is "there is nobody
    // here": an account whose candidates are all archived was told to add
    // one while looking at a full archive tab, with no hint that Restore
    // is what unblocks it.
    toast(
      store.state.candidates.some(isActive)
        ? '所有在招候选人均已有进行中的 Offer。'
        : store.state.candidates.length > 0
          ? '所有候选人均已归档。请先恢复一名候选人或从人才库重新激活后再起草 Offer。'
          : '请先添加候选人，再为其起草 Offer。',
      'error'
    );
    return;
  }

  const candidateSelect = el(
    'select',
    { class: 'select', disabled: Boolean(fixedCandidate) },
    eligible.map((c) => {
      const job = store.state.jobs.find((j) => j.id === c.jobId);
      return el(
        'option',
        { value: c.id, selected: c.id === fixedId },
        `${c.name}${job ? ` · ${job.title}` : ''}`
      );
    })
  );

  // Salary and currency share one visual label; name each control for AT.
  const salary = el('input', { class: 'input', type: 'number', min: '0', step: '1000', value: offer?.salary ?? '', placeholder: '基本年薪', 'aria-label': '基本年薪' });
  const currency = optionSelect(CURRENCIES, offer?.currency ?? 'CNY');
  currency.setAttribute('aria-label', '币种');
  const bonus = el('input', { class: 'input', type: 'number', min: '0', step: '500', value: offer?.bonus ?? '', placeholder: '选填' });
  const equity = el('input', { class: 'input', type: 'text', value: offer?.equity ?? '', placeholder: '例如：0.05%（4 年归属）' });
  const startDate = el('input', { class: 'input', type: 'date', value: offer?.startDate ?? addDays(todayISO(), 30) });
  const expires = el('input', { class: 'input', type: 'date', value: offer?.expires ?? '' });
  const notes = el('textarea', { class: 'textarea', rows: 3, placeholder: '需要写入录用函的补充条款：搬迁补贴、学习基金、签证支持等…' });
  notes.value = offer?.notes ?? '';

  const save = el('button', { class: 'btn btn-primary' }, isNew ? '创建草稿' : '保存更改');
  save.addEventListener('click', async () => {
    const ok = await runSave(save, errors, async () => {
      // Inside runSave so an unparseable optional field (a pasted
      // "$5,000" bonus, a half-picked expiry) lands in the error region
      // instead of silently saving as "no bonus" / "never expires" and
      // deleting its line from the offer letter.
      const bonusValue = parsedValue(bonus, '签约奖金');
      const expiresValue = parsedValue(expires, '有效期') || null;
      // A deadline that has already gone by is a mistyped year or a
      // forgotten draft, never a term: the generated letter would tell
      // the candidate the offer "remains open until" a date in the past,
      // and sending it puts the offer straight into "Expired. Follow up
      // or withdraw". Today itself is still open, as it is everywhere
      // else the expiry is read.
      if (expiresValue && expiresValue < todayISO()) {
        throw new Error('该有效期已过期，请选择未来的日期或清空该字段。');
      }
      const data = {
        salary: parsedValue(salary, '基本年薪'),
        currency: currency.value,
        bonus: bonusValue === '' ? null : Number(bonusValue),
        equity: equity.value,
        startDate: parsedValue(startDate, '入职日期'),
        expires: expiresValue,
        notes: notes.value,
      };
      if (isNew) await store.createOffer({ candidateId: candidateSelect.value, ...data });
      else await store.updateOffer(offer.id, data);
    });
    if (ok) {
      modal.close();
      toast(isNew ? 'Offer 草稿已创建' : 'Offer 已更新');
    }
  });

  const modal = openModal({
    title: isNew ? '新建 Offer' : '编辑 Offer',
    content: el(
      'div',
      { class: 'form-grid' },
      el('div', { class: 'span-2' }, field('候选人', candidateSelect, 'off-candidate')),
      el(
        'div',
        { class: 'span-2' },
        field('基本薪资（年薪）', el('div', { class: 'input-row' }, salary, currency))
      ),
      field('签约奖金', bonus, 'off-bonus'),
      field('股权激励', equity, 'off-equity'),
      field('入职日期', startDate, 'off-start'),
      field('Offer 有效期', expires, 'off-expires'),
      el('div', { class: 'span-2' }, field('录用函备注', notes, 'off-notes')),
      el('div', { class: 'span-2' }, errors.node)
    ),
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), save],
  });
}

/** Read-only letter preview with copy / download — the "document" output. */
export function openOfferLetter(ctx, offer) {
  const { store } = ctx;
  const candidate = store.state.candidates.find((c) => c.id === offer.candidateId);
  const job = store.state.jobs.find((j) => j.id === offer.jobId);
  if (!candidate || !job) {
    toast('该 Offer 关联的候选人或职位已不存在。', 'error');
    return;
  }
  const text = offerLetterText(offer, candidate, job, {
    companyName: store.state.settings.companyName || '我们公司',
    template: offerTemplate(store.state.settings),
  });

  const modal = openModal({
    title: '录用 Offer 函',
    wide: true,
    content: el('pre', { class: 'letter' }, text),
    footer: [
      el(
        'button',
        { class: 'btn', onClick: () => copyText(text, '录用函已复制，可直接粘贴到文档或邮件中') },
        icon('copy', 15),
        '复制'
      ),
      el(
        'button',
        {
          class: 'btn',
          onClick: () => downloadFile(`offer-${fileSlug(candidate.name)}.txt`, text),
        },
        icon('download', 15),
        '下载'
      ),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn btn-primary', onClick: () => modal.close() }, '完成'),
    ],
  });
}

/** Records the electronic signature: type the full name, exactly. */
export function openSignOffer(ctx, offer) {
  const candidate = ctx.store.state.candidates.find((c) => c.id === offer.candidateId);
  const errors = errorRegion();
  const name = el('input', { class: 'input', type: 'text', placeholder: candidate?.name ?? '签署人全名' });
  name.addEventListener('keydown', (e) => e.key === 'Enter' && sign.click());

  const sign = el('button', { class: 'btn btn-primary' }, icon('signature', 15), '记录签名');
  sign.addEventListener('click', async () => {
    const ok = await runSave(sign, errors, () => ctx.store.signOffer(offer.id, name.value));
    if (ok) {
      modal.close();
      toast(`Offer 已签署，${candidate?.name ?? '该候选人'} 已转为“已录用”`);
    }
  });

  const modal = openModal({
    title: '记录电子签名',
    content: [
      el(
        'p',
        { class: 'confirm-message' },
        '请输入签署人全名，该名称将记录在 Offer 档案中。提交后将把 Offer 标记为已签署、将候选人移至“已录用”阶段，并自动开启入职计划。'
      ),
      field('签署人', name, 'sign-name'),
      errors.node,
    ],
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), sign],
  });
}
