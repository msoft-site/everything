/**
 * First-run onboarding: one decision (set up the company / sample data /
 * skip) and one short company form. Gated on an empty dataset; closing at
 * any point marks onboarding done so it never nags.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { field, flagInvalid } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { LOGO_HTML } from '../views/auth.js';
import { sampleDataset } from '../lib/sample.js';
import { parseNum, todayISO } from '../lib/util.js';

export function shouldOnboard(store) {
  return !store.settings.onboarded && !store.settings.sampleData
    && !store.company.name && store.securities.length === 0;
}

export function openOnboarding() {
  const body = el('div');

  const markDone = () => {
    if (!store.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };
  /* Held open while the sample import is in flight. Closed meanwhile (the X,
     the scrim, Escape), the app came back into service with the import
     still queued: whatever the user then saved landed on top of the sample
     dataset, under the sample banner, a moment later. */
  let importing = false;
  const modal = openModal({ title: '欢迎使用', content: body, onClose: markDone, canClose: () => !importing });

  const skipBtn = (label = '暂时跳过') => el('button.btn.btn-ghost.btn-block', {
    type: 'button', style: { marginTop: '10px' },
    onclick: () => { markDone(); modal.close(); },
  }, label);

  /* Step 0 - welcome */
  function renderWelcome() {
    clear(body);
    append(body, [
      el('div.onboard-hero', {},
        el('div.onboard-logo', { html: LOGO_HTML.replace('width="72" height="72"', 'width="60" height="60"') }),
        el('h3', {}, '让每一股都清晰有序'),
        el('p', {}, '全面管理股份、期权与 SAFE，在签署融资协议前精准模拟稀释与退出收益。所有数据安全存储在您的本地空间。')
      ),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '13px' },
        onclick: renderCompany,
      }, '创建我的公司'),
      el('button.btn.btn-ghost.btn-block', {
        type: 'button', style: { marginTop: '10px', border: '1px dashed var(--hairline-strong)' },
        html: icon('sparkle', 15, 2),
        onclick: useSampleData,
      }, ' 加载示例数据体验'),
      skipBtn()
    ]);
  }

  /* currentTarget, and held in a local: e.target is the icon when the click
     lands on it, and currentTarget is already null by the time the awaits
     below resolve - either way the button would never actually be disabled,
     and a second click would start a second import over the first. */
  async function useSampleData(e) {
    const btn = e.currentTarget;
    /* The whole step goes quiet, not only the button pressed. The import is
       two round trips, and "Set up my company" beside it stayed live for
       their length: pressed meanwhile, it swapped in the company form, which
       the import's own close then took away mid-typing - or, submitted
       first, wrote the typed name over the sample company's and left the
       sample banner over a dataset now carrying the user's own company name. */
    const step = [...body.querySelectorAll('button')];
    const closeBtn = modal.panel.querySelector('.modal-head .icon-btn');
    for (const b of step) b.disabled = true;
    importing = true;
    if (closeBtn) closeBtn.disabled = true;
    try {
      await store.importAll(sampleDataset(), {
        label: '加载示例数据前快照',
        operation: 'loadSampleData',
        settings: { sampleData: true, onboarded: true },
      });
    } catch (err) {
      console.error(err);
      toast('加载示例数据失败，请检查网络连接', { icon: 'wifiOff' });
      for (const b of step) b.disabled = false;
      importing = false;
      if (closeBtn) closeBtn.disabled = false;
      return;
    }
    importing = false;
    modal.close();
    toast('已加载示例数据，可随时通过顶部横幅一键清除', { icon: 'sparkle' });
  }

  /* Step 1 - the company. Everything else lives in the dashboard checklist. */
  function renderCompany() {
    clear(body);
    const nameInput = el('input.input', {
      type: 'text', placeholder: '星河智造科技有限公司', required: true,
      autocomplete: 'organization', maxlength: 120, 'aria-label': '公司名称',
    });
    const dateInput = el('input.input', { type: 'date', value: todayISO(), 'aria-label': '设立日期' });
    const authInput = el('input.input', {
      type: 'text', inputmode: 'numeric', placeholder: '10,000,000',
      'aria-label': '授权普通股股数',
    });
    const saveBtn = el('button.btn.btn-primary.btn-block', {
      type: 'submit', style: { padding: '13px' },
    }, '创建公司');

    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const name = nameInput.value.trim();
        if (!name) {
          flagInvalid(nameInput);
          nameInput.focus();
          toast('请输入公司名称', { icon: 'alert' });
          return;
        }
        const raw = authInput.value.trim();
        const authorized = raw ? parseNum(raw) : 0;
        if (authorized === null || authorized < 0 || !Number.isInteger(authorized)) {
          flagInvalid(authInput);
          authInput.focus();
          toast('授权股数必须为整数，例如 10,000,000', { icon: 'alert' });
          return;
        }
        saveBtn.disabled = true;
        try {
          await store.updateCompany({ name, incorporated: dateInput.value });
          if (authorized > 0 && !store.classes.length) {
            await store.addClass({ name: '普通股', kind: 'common', authorized, pricePerShare: 0 });
          }
          await store.updateSettings({ onboarded: true });
          store.logActivity(`已创建公司档案：${name}`, 'building');
        } catch (err) {
          console.error(err);
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          saveBtn.disabled = false;
          return;
        }
        modal.close();
        toast('公司已创建，后续步骤可在首页清单中完成');
      },
    },
      field('公司名称', nameInput),
      el('div.form-grid', {},
        field('设立日期', dateInput),
        field('授权普通股股数', authInput)
      ),
      saveBtn);

    append(body, [
      el('h3', { style: { fontSize: '18px', marginBottom: '4px' } }, '填写公司基本信息'),
      el('p', { style: { color: 'var(--ink-2)', fontSize: '13.5px', marginBottom: '16px' } },
        '先从基本信息开始，稍后您可随时完善股份类别、股东名单及股权激励计划。'),
      form,
      skipBtn()
    ]);

    /* The step swap replaces the button that asked for it, so keyboard focus
       lands on the document body and a screen reader is left with nothing to
       read on the step it just moved to - the same trap the other wizards
       (close a round, import a CSV, mark a holder departed) sidestep.

       This step leads with the one field it is asking for, so it takes the
       rule openModal applies on first paint rather than their fall back to
       the dialog box: the field on a pointer-width screen, the dialog itself
       on a phone, where focusing a text box throws the keyboard over the
       sheet the moment it opens. */
    if (matchMedia('(min-width: 640px)').matches) nameInput.focus();
    else modal.panel.focus({ preventScroll: true });
  }

  renderWelcome();
}
