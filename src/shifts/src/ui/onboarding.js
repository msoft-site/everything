/**
 * First-run onboarding: one decision (set up / sample data / skip) and one
 * step (your first employee). Gated on an empty dataset; closing at any
 * point marks onboarding done so it never nags again. Sample data can be
 * wiped later from the banner the shell shows while it is installed.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, showFormError } from './components.js';
import { buildSeedData } from '../core/seed.js';

export function shouldOnboard(store) {
  const { settings, employees, shifts } = store.state;
  return !settings.onboarded && !settings.sampleData && employees.length === 0 && shifts.length === 0;
}

export function openOnboarding(store) {
  const body = el('div', { style: { display: 'contents' } });

  const markDone = () => {
    if (!store.state.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };

  // Assigned once the dialog is opened, below. Every reference here runs
  // from an event handler, long after that.
  let modal;

  const skipButton = () =>
    el(
      'button',
      { class: 'btn btn-ghost btn-block', onClick: () => modal.close() },
      '暂不设置'
    );

  /* Step 0: welcome */
  function renderWelcome() {
    body.replaceChildren(
      el(
        'div',
        { class: 'onboard-hero' },
        el('img', { class: 'onboard-hero-icon', src: './icons/icon-192.png', width: 58, height: 58, alt: '' }),
        el('h3', {}, '您的团队，专属云端空间'),
        el(
          'p',
          {},
          '轻松安排排班、审批换班并记录考勤。所有数据均存储在您的本地空间，安全私密。'
        )
      ),
      el('button', { class: 'btn btn-primary btn-block', onClick: renderFirstEmployee }, '开始组建团队'),
      el(
        'button',
        { class: 'btn btn-block btn-dashed', onClick: useSampleData },
        icon('sparkles', 15),
        '加载示例数据体验'
      ),
      skipButton()
    );
  }

  async function useSampleData(e) {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      await store.loadSampleData(buildSeedData());
    } catch (err) {
      console.error(err);
      toast('无法加载示例数据，请检查网络连接。', 'error');
      button.disabled = false;
      return;
    }
    modal.close();
    toast('示例数据已加载，您可随时从顶部横幅清空。');
  }

  /* Step 1: first employee, then the app takes over */
  function renderFirstEmployee() {
    const nameInput = el('input', { class: 'input', type: 'text', placeholder: '员工姓名' });
    const roleInput = el('input', { class: 'input', type: 'text', placeholder: '例如：咖啡师、前厅服务员（选填）' });
    const errorBox = el('div', { style: { display: 'contents' } });

    body.replaceChildren(
      el(
        'div',
        { class: 'onboard-hero' },
        el('h3', {}, '添加第一位员工'),
        el('p', {}, '先从一位员工开始，其余团队成员、可用时间和班次可随时添加。')
      ),
      field('姓名', nameInput),
      field('岗位', roleInput),
      errorBox,
      el(
        'button',
        {
          class: 'btn btn-primary btn-block',
          onClick: async (e) => {
            errorBox.replaceChildren();
            const button = e.currentTarget;
            button.disabled = true;
            try {
              const employee = await store.addEmployee({ name: nameInput.value, role: roleInput.value });
              modal.close();
              toast(`已将 ${employee.name} 添加到团队`);
            } catch (err) {
              button.disabled = false;
              showFormError(errorBox, err.message);
            }
          },
        },
        '开始排班'
      ),
      skipButton()
    );
    nameInput.focus();
  }

  // Fill the body before opening: openModal() moves focus to the first
  // control it finds inside the dialog, and an empty one leaves focus on
  // <body>, outside the dialog a keyboard user was just handed.
  renderWelcome();
  modal = openModal({ title: '欢迎使用', content: body, onClose: markDone });
}
