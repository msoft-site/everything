/** Create / edit a job posting. */
import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { uid } from '../../lib/id.js';
import { field, focusAfterRemoval } from '../components.js';
import { notifyChanged, openModal } from '../modal.js';
import { toast } from '../toast.js';
import { JOB_TYPES, WORK_MODES } from '../../core/store.js';
import { ratingFieldsForJob } from '../../core/scorecards.js';
import {
  MAX_QUESTION_LENGTH,
  MAX_SCREENING_OPTIONS,
  MAX_SCREENING_QUESTIONS,
  SCREENING_KINDS,
  screeningQuestionsForJob,
} from '../../core/screening.js';
import { CURRENCIES, errorRegion, optionSelect, parsedValue, runSave } from './form.js';
import { syncPublishedJob } from '../publish.js';

/** A labelled checkbox, sized for an editor's inline control row. */
function checkboxRow(id, labelText, checked, onChange) {
  const box = el('input', { type: 'checkbox', class: 'task-check', id, checked });
  box.addEventListener('change', () => onChange(box.checked));
  return el('label', { class: 'task-label q-check', for: id }, box, el('span', {}, labelText));
}

const STATUS_OPTIONS = [
  { value: 'open', label: '招聘中 · 接收候选人投递' },
  { value: 'draft', label: '草稿 · 尚未发布' },
  { value: 'closed', label: '已关闭 · 停止招聘' },
];

export function openJobEditor(ctx, job = null) {
  const isNew = !job;
  const errors = errorRegion();

  const title = el('input', { class: 'input', type: 'text', value: job?.title ?? '', placeholder: '例如：高级前端工程师' });
  const department = el('input', { class: 'input', type: 'text', value: job?.department ?? '', placeholder: '例如：研发部' });
  const location = el('input', { class: 'input', type: 'text', value: job?.location ?? '', placeholder: '例如：上海 / 远程' });
  const type = optionSelect(JOB_TYPES, job?.type ?? '全职');
  const workMode = optionSelect(WORK_MODES, job?.workMode ?? '线下办公');
  const status = optionSelect(STATUS_OPTIONS, job?.status ?? 'open');
  // Published as the posting's validThrough, so aggregators stop serving
  // the role once it has passed. Blank means "no deadline".
  const closesOn = el('input', { class: 'input', type: 'date', value: job?.closesOn ?? '' });
  // These share one visual "Salary range" label, so each needs its own name.
  const salaryMin = el('input', { class: 'input', type: 'number', min: '0', step: '1000', value: job?.salaryMin ?? '', placeholder: '最低', 'aria-label': '最低年薪' });
  const salaryMax = el('input', { class: 'input', type: 'number', min: '0', step: '1000', value: job?.salaryMax ?? '', placeholder: '最高', 'aria-label': '最高年薪' });
  const currency = optionSelect(CURRENCIES, job?.currency ?? 'CNY');
  currency.setAttribute('aria-label', '币种');
  const description = el('textarea', {
    class: 'textarea',
    rows: 7,
    placeholder: '职位简介、工作职责与任职要求。\n\n以“- ”开头的行将在公开职位页中渲染为项目符号列表。',
  });
  description.value = job?.description ?? '';

  /* Scorecard rubric: the dimensions interviewers rate for this job.
     Untouched, the job keeps following the app default rubric. */
  const rubricAtOpen = ratingFieldsForJob(job).map((f) => ({ ...f }));
  const rubricDraft = rubricAtOpen.map((f) => ({ ...f }));
  const rubricRows = el('div', { class: 'stage-editor' });

  function renderRubricRows() {
    rubricRows.replaceChildren(
      ...rubricDraft.map((f, i) =>
        el(
          'div',
          { class: 'stage-editor-row' },
          el('span', { class: 'stage-editor-icon' }, icon('star', 14)),
          el('input', {
            class: 'input',
            type: 'text',
            value: f.label,
            placeholder: '例如：产品洞察力',
            'aria-label': `评分维度 ${i + 1}`,
            onInput: (e) => {
              f.label = e.target.value;
            },
          }),
          el(
            'button',
            {
              class: 'btn btn-ghost btn-icon btn-sm btn-icon-danger',
              'aria-label': `移除 ${f.label || '评分维度'}`,
              title: '移除评分维度',
              onClick: () => {
                rubricDraft.splice(i, 1);
                renderRubricRows();
                notifyChanged(rubricRows);
                focusAfterRemoval(rubricRows, '.btn', i, addDimension);
              },
            },
            icon('x', 14)
          )
        )
      )
    );
  }
  renderRubricRows();

  /* Screening questions: what the public apply form asks beyond the
     standard fields. Answers already received are snapshotted onto the
     candidate, so editing these never rewrites an application. */
  const questionsAtOpen = screeningQuestionsForJob(job).map((q) => ({ ...q }));
  const questionDraft = questionsAtOpen.map((q) => ({
    ...q,
    required: Boolean(q.required),
    mustHave: Boolean(q.mustHave),
    options: (q.options ?? []).join(', '),
  }));
  const questionRows = el('div', { class: 'q-editor' });

  function renderQuestionRows() {
    questionRows.replaceChildren(
      ...questionDraft.map((q, i) => {
        const kind = optionSelect(SCREENING_KINDS, q.kind);
        kind.classList.add('q-kind');
        kind.setAttribute('aria-label', `第 ${i + 1} 题的回答类型`);
        const options = el('input', {
          class: 'input',
          type: 'text',
          value: q.options,
          placeholder: '选项，用逗号分隔 — 例如：0-2 年, 3-5 年, 5 年以上',
          'aria-label': `第 ${i + 1} 题的选项`,
          onInput: (e) => {
            q.options = e.target.value;
          },
        });
        const mustHave = checkboxRow(`q-must-${i}`, '必须为“是”', q.mustHave, (checked) => {
          q.mustHave = checked;
        });
        const syncKind = () => {
          options.parentElement.hidden = q.kind !== 'choice';
          mustHave.hidden = q.kind !== 'yesno';
        };
        kind.addEventListener('change', () => {
          q.kind = kind.value;
          syncKind();
        });
        const row = el(
          'div',
          { class: 'q-editor-row' },
          el('input', {
            class: 'input',
            type: 'text',
            value: q.label,
            maxlength: String(MAX_QUESTION_LENGTH),
            placeholder: '例如：您目前是否可以全职在本地办公？',
            'aria-label': `筛选问题 ${i + 1}`,
            onInput: (e) => {
              q.label = e.target.value;
            },
          }),
          el(
            'div',
            { class: 'q-editor-controls' },
            kind,
            checkboxRow(`q-req-${i}`, '必填', q.required, (checked) => {
              q.required = checked;
            }),
            mustHave,
            el('span', { class: 'grow' }),
            el(
              'button',
              {
                class: 'btn btn-ghost btn-icon btn-sm btn-icon-danger',
                'aria-label': `移除 ${q.label || `问题 ${i + 1}`}`,
                title: '移除问题',
                onClick: () => {
                  questionDraft.splice(i, 1);
                  renderQuestionRows();
                  notifyChanged(questionRows);
                  focusAfterRemoval(questionRows, '.btn', i, addQuestion);
                },
              },
              icon('x', 14)
            )
          ),
          el('div', { class: 'q-editor-options' }, options)
        );
        syncKind();
        return row;
      })
    );
  }
  renderQuestionRows();

  const addQuestion = el(
    'button',
    {
      class: 'btn btn-sm',
      onClick: () => {
        if (questionDraft.length >= MAX_SCREENING_QUESTIONS) {
          errors.show(`申请表单最多可设置 ${MAX_SCREENING_QUESTIONS} 个筛选问题。`);
          return;
        }
        questionDraft.push({ id: uid('q'), label: '', kind: 'short', required: false, mustHave: false, options: '' });
        renderQuestionRows();
        notifyChanged(questionRows);
        questionRows.querySelectorAll('.q-editor-row > .input')[questionDraft.length - 1]?.focus();
      },
    },
    icon('plus', 14),
    '添加筛选问题'
  );

  const addDimension = el(
    'button',
    {
      class: 'btn btn-sm',
      onClick: () => {
        rubricDraft.push({ key: uid('dim'), label: '' });
        renderRubricRows();
        notifyChanged(rubricRows);
        rubricRows.querySelectorAll('input')[rubricDraft.length - 1]?.focus();
      },
    },
    icon('plus', 14),
    '添加评分维度'
  );

  const save = el('button', { class: 'btn btn-primary' }, isNew ? '创建职位' : '保存更改');
  save.addEventListener('click', async () => {
    if (rubricDraft.some((f) => !f.label.trim())) {
      errors.show('每个评分维度都需要填写名称（或移除空白行）。');
      return;
    }
    if (questionDraft.some((q) => !q.label.trim())) {
      errors.show('每个筛选问题都需要填写题干（或移除空白行）。');
      return;
    }
    const cleanQuestions = questionDraft.map((q) => ({
      id: q.id,
      label: q.label.trim(),
      kind: q.kind,
      required: q.required,
      ...(q.kind === 'yesno' && q.mustHave ? { mustHave: true } : {}),
      // Not sliced to the cap: an option typed past it was dropped in
      // silence, under a toast saying the job had saved — and the ones
      // that vanished were choices the public apply form would never
      // offer again. Refuse below instead, the way too few does.
      ...(q.kind === 'choice'
        ? { options: [...new Set(q.options.split(/[,，]/).map((o) => o.trim()).filter(Boolean))] }
        : {}),
    }));
    const thin = cleanQuestions.find((q) => q.kind === 'choice' && q.options.length < 2);
    if (thin) {
      errors.show(`“${thin.label}”为单选题，请至少提供两个用逗号分隔的选项。`);
      return;
    }
    const crowded = cleanQuestions.find((q) => q.kind === 'choice' && q.options.length > MAX_SCREENING_OPTIONS);
    if (crowded) {
      errors.show(
        `“${crowded.label}”列出了 ${crowded.options.length} 个选项，表单最多支持 ${MAX_SCREENING_OPTIONS} 个，请移除 ${crowded.options.length - MAX_SCREENING_OPTIONS} 个。`
      );
      return;
    }
    // Only a real edit makes the rubric job-specific; untouched, the job
    // keeps following the app default (rubricAtOpen shows it resolved).
    const cleanRubric = rubricDraft.map((f) => ({ key: f.key, label: f.label.trim() }));
    const rubricChanged = JSON.stringify(cleanRubric) !== JSON.stringify(rubricAtOpen);
    const ok = await runSave(save, errors, async () => {
      // Inside runSave so an unparseable salary bound (a pasted
      // "$120,000") lands in the error region instead of silently saving
      // as "not stated" — and, on a published job, stripping the pay
      // range from the live public page.
      const minValue = parsedValue(salaryMin, '最低薪资');
      const maxValue = parsedValue(salaryMax, '最高薪资');
      const data = {
        title: title.value,
        department: department.value,
        location: location.value,
        type: type.value,
        workMode: workMode.value,
        status: status.value,
        salaryMin: minValue === '' ? null : Number(minValue),
        salaryMax: maxValue === '' ? null : Number(maxValue),
        currency: currency.value,
        description: description.value,
        closesOn: parsedValue(closesOn, '截止日期') || null,
        screeningQuestions: cleanQuestions,
        ...(rubricChanged || job?.ratingFields ? { ratingFields: cleanRubric } : {}),
      };
      if (isNew) {
        const created = await ctx.store.addJob(data);
        ctx.navigate(`jobs/${created.id}`);
      } else {
        await ctx.store.updateJob(job.id, data);
      }
    });
    if (ok) {
      modal.close();
      toast(isNew ? '职位已创建' : '职位已更新');
      // The public page syncs after the save is reported: a network
      // failure here is a publish problem, not a rejected edit — the
      // record is already persisted, and re-clicking Save (which the
      // error region invites) would only repeat the same write.
      if (!isNew) {
        try {
          await syncPublishedJob(ctx, job.id);
        } catch (err) {
          console.error(err);
          toast('已保存，但公开职位页同步更新失败，请从职位详情页重新发布。', 'error');
        }
      }
    }
  });

  const modal = openModal({
    title: isNew ? '新建职位' : '编辑职位',
    wide: true,
    content: el(
      'div',
      { class: 'form-grid' },
      el('div', { class: 'span-2' }, field('职位名称', title, 'job-title')),
      field('所属部门', department, 'job-dept'),
      field('工作地点', location, 'job-loc'),
      field('雇佣类型', type, 'job-type'),
      field('办公模式', workMode, 'job-mode'),
      el(
        'div',
        { class: 'span-2' },
        field(
          '年薪范围',
          el('div', { class: 'input-row' }, salaryMin, el('span', { class: 'input-sep', 'aria-hidden': 'true' }, '–'), salaryMax, currency)
        )
      ),
      el('div', { class: 'span-2' }, field('职位描述', description, 'job-desc')),
      el(
        'div',
        { class: 'span-2 field' },
        el('label', {}, '评分卡维度'),
        rubricRows,
        el('div', { class: 'input-row' }, addDimension),
        el(
          'p',
          { class: 'muted small' },
          '面试官在该职位评分卡中需要打分的维度。已提交的评分卡会保留当时的维度；删除所有行可恢复默认评分标准。'
        )
      ),
      el(
        'div',
        { class: 'span-2 field' },
        el('label', {}, '筛选问题'),
        questionRows,
        el('div', { class: 'input-row' }, addQuestion),
        el(
          'p',
          { class: 'muted small' },
          '展示在公开职位页的姓名与邮箱下方，并自动记录至候选人档案。将“是/否”题勾选“必须为‘是’”可标记不符合条件的申请（不会自动拒绝）。'
        )
      ),
      field('职位状态', status, 'job-status'),
      field('申请截止日期', closesOn, 'job-closes'),
      el('div', { class: 'span-2' }, errors.node)
    ),
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), save],
  });
}
