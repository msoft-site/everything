/**
 * First-run onboarding: one decision (set up / sample data / skip) and one
 * step (company name + first job). Gated on an empty dataset; closing at
 * any point marks onboarding done so it never nags again. Sample data can
 * be wiped later from the banner the shell shows while it is installed.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { brandMark, field } from './components.js';
import { buildSeedData } from '../core/seed.js';

export function shouldOnboard(store) {
  const { settings, jobs, candidates } = store.state;
  return !settings.onboarded && !settings.sampleData && jobs.length === 0 && candidates.length === 0;
}

export function openOnboarding(store, ctx = null) {
  const body = el('div', { style: { display: 'contents' } });

  const markDone = () => {
    if (!store.state.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };
  const modal = openModal({ title: '欢迎使用', content: body, onClose: markDone });

  const skipButton = () =>
    el('button', { class: 'btn btn-ghost btn-block', onClick: () => modal.close() }, '暂时跳过');

  /* Step 0: welcome */
  function renderWelcome() {
    body.replaceChildren(
      el(
        'div',
        { class: 'onboard-hero' },
        el('div', { class: 'onboard-hero-icon' }, brandMark(58)),
        el('h3', {}, '一站式招聘管理'),
        el(
          'p',
          {},
          '职位发布页、候选人流程看板、面试安排、评分卡、录用 Offer 与入职管理。所有数据均保存在本地，绝不出售或共享。'
        )
      ),
      el('button', { class: 'btn btn-primary btn-block', onClick: renderSetup }, '开始配置我的招聘'),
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
    toast('示例数据已加载，您可随时从顶部横幅一键清除。');
  }

  /* Step 1: company + first job, then the app takes over */
  function renderSetup() {
    const company = el('input', { class: 'input', type: 'text', placeholder: '将显示在录用 Offer 函上' });
    const title = el('input', { class: 'input', type: 'text', placeholder: '例如：高级前端工程师' });
    const department = el('input', { class: 'input', type: 'text', placeholder: '例如：研发部（选填）' });
    const errorBox = el('div', { style: { display: 'contents' } });

    body.replaceChildren(
      el(
        'div',
        { class: 'onboard-hero' },
        el('h3', {}, '创建您的第一个职位'),
        el('p', {}, '职位是管理候选人、面试与 Offer 的核心载体。您随时可以添加更多职位。')
      ),
      field('公司名称', company, 'ob-company'),
      field('职位名称', title, 'ob-title'),
      field('所属部门', department, 'ob-department'),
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
              if (company.value.trim()) {
                await store.updateSettings({ companyName: company.value.trim() });
              }
              const job = await store.addJob({ title: title.value, department: department.value });
              modal.close();
              toast(`“${job.title}”已开放招聘，快去添加第一位候选人吧`);
              ctx?.navigate(`jobs/${job.id}`);
            } catch (err) {
              button.disabled = false;
              errorBox.appendChild(el('div', { class: 'form-error' }, icon('circle-alert', 15), err.message));
            }
          },
        },
        '开始招聘'
      ),
      skipButton()
    );
    company.focus();
  }

  renderWelcome();
}
