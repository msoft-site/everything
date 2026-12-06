/**
 * Interview guides: the settings editor, and the read-during-the-call view.
 *
 * A guide is a named list of questions, each optionally feeding one of the
 * scorecard's rating dimensions, plus the interview formats and pipeline
 * stages it should be offered for by default.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { uid } from '../lib/id.js';
import { field, focusAfterRemoval } from './components.js';
import { ignoreChanges, notifyChanged, openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { guideAppliesText, guidesFrom, MAX_GUIDES, MAX_GUIDE_NAME, MAX_GUIDE_QUESTIONS, MAX_QUESTION_TEXT } from '../core/guides.js';
import { INTERVIEW_TYPES } from '../core/interviews.js';
import { stagesFrom } from '../core/pipeline.js';
import { RATING_FIELDS, ratingFieldsForJob } from '../core/scorecards.js';
import { plural } from '../lib/format.js';

/**
 * Every rating dimension a question could feed: the default rubric plus
 * whatever custom dimensions the jobs use, since a guide is shared across
 * jobs but a rubric is not.
 */
export function dimensionOptions(state) {
  const seen = new Map();
  for (const f of RATING_FIELDS) seen.set(f.key, f.label);
  for (const job of state.jobs) {
    for (const f of ratingFieldsForJob(job)) if (!seen.has(f.key)) seen.set(f.key, f.label);
  }
  return [...seen.entries()].map(([key, label]) => ({ value: key, label }));
}

/** Settings editor for the account's guides. */
export function openGuidesEditor(ctx) {
  const { store } = ctx;
  const settings = store.state.settings;
  const stages = stagesFrom(settings);
  const stageKeys = new Set(stages.map((s) => s.key));
  const dimensions = dimensionOptions(store.state);
  const dimensionKeys = new Set(dimensions.map((d) => d.value));
  const draft = guidesFrom(settings).map((g) => ({
    ...g,
    // The same story as the stages below: a rating dimension removed from
    // the job whose rubric minted it leaves its key on every question
    // that fed it, and the picker — which lists the dimensions that
    // actually exist — then showed "No dimension" for a question that
    // still carried one. The attachment is dead either way, since a new
    // dimension is minted with a new key and the default rubric's keys
    // are always listed, so nothing can match it again. Drop it, and let
    // the next save forget it.
    questions: g.questions.map((q) => ({ ...q, field: dimensionKeys.has(q.field) ? q.field : '' })),
    types: [...g.types],
    // A stage removed in Settings leaves its key behind on every guide
    // that named it, with no checkbox left to clear it — and the coverage
    // line below printed the bare id ("Currently: Onsite · stg_takehome").
    // The attachment is dead either way: a candidate's stage is always one
    // of the configured ones, so nothing can match it again. Drop it, and
    // let the next save forget it.
    stages: g.stages.filter((key) => stageKeys.has(key)),
  }));
  let current = draft[0]?.id ?? null;

  const body = el('div', { style: { display: 'contents' } });

  const save = el('button', { class: 'btn btn-primary' }, '保存指南');
  save.addEventListener('click', async () => {
    const unnamed = draft.find((g) => !g.name.trim());
    if (unnamed) {
      toast('每份面试指南都需要填写名称。', 'error');
      return;
    }
    const empty = draft.find((g) => g.questions.every((q) => !q.text.trim()));
    if (empty) {
      toast(`「${empty.name}」尚未添加任何问题，请添加问题或移除该指南。`, 'error');
      return;
    }
    save.disabled = true;
    try {
      await store.updateSettings({
        guides: draft.map((g) => ({
          id: g.id,
          name: g.name.trim(),
          types: g.types,
          stages: g.stages,
          questions: g.questions.filter((q) => q.text.trim()).map((q) => ({ id: q.id, text: q.text.trim(), field: q.field || '' })),
        })),
      });
      modal.close();
      toast('面试指南已保存');
    } catch (err) {
      save.disabled = false;
      toast(err.message, 'error');
    }
  });

  const modal = openModal({
    title: '面试指南',
    wide: true,
    content: body,
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), save],
  });

  function addGuide() {
    if (draft.length >= MAX_GUIDES) {
      toast(`最多可保存 ${MAX_GUIDES} 份面试指南。`, 'error');
      return;
    }
    const guide = { id: uid('gd'), name: '', questions: [{ id: uid('q'), text: '', field: '' }], types: [], stages: [] };
    draft.push(guide);
    current = guide.id;
    render();
    notifyChanged(body);
    body.querySelector('.guide-name')?.focus();
  }

  function render() {
    const guide = draft.find((g) => g.id === current) ?? null;

    const picker = el(
      'select',
      {
        class: 'select',
        'aria-label': '面试指南',
        onChange: (e) => {
          current = e.target.value;
          render();
        },
      },
      draft.map((g) => el('option', { value: g.id, selected: g.id === current }, g.name || '未命名指南'))
    );
    // Choosing which guide is on screen is navigation, not an edit — the
    // same reason the Settings template picker keeps out of the tracker.
    ignoreChanges(picker);

    const header = el(
      'div',
      { class: 'input-row wrap' },
      draft.length > 0 ? picker : el('span', { class: 'muted small' }, '暂无面试指南。'),
      el('button', { class: 'btn btn-sm', onClick: addGuide }, icon('plus', 14), '新建指南')
    );

    if (!guide) {
      body.replaceChildren(
        header,
        el(
          'p',
          { class: 'muted small' },
          '面试指南用于规范每轮面试的考察问题：为电话初筛或技术面编写一份指南并关联到对应形式，确保每位候选人都接受统一维度的评估。'
        )
      );
      return;
    }

    const name = el('input', {
      class: 'input guide-name',
      type: 'text',
      value: guide.name,
      // Storage trims to this; without the cap here a longer name was
      // silently shortened on save, under a toast saying it had saved.
      maxlength: String(MAX_GUIDE_NAME),
      placeholder: '例如：电话初筛',
      onInput: (e) => {
        guide.name = e.target.value;
        // Keep the picker honest as the name is typed; re-rendering the
        // whole body would take the focus out of this field.
        const option = [...picker.options].find((o) => o.value === guide.id);
        if (option) option.textContent = guide.name || '未命名指南';
      },
    });

    const rows = el('div', { class: 'guide-editor' });
    const questionsLabel = el('label', {}, `考察问题（${guide.questions.length} 题）`);
    const appliesHint = el('p', { class: 'muted small' });
    const paintApplies = () => {
      appliesHint.textContent = `安排面试时系统会自动匹配最合适的指南（面试形式优先于阶段）。当前适用：${guideAppliesText(
        { types: guide.types, stages: guide.stages },
        (key) => stages.find((s) => s.key === key)?.label ?? key
      )}。`;
    };
    paintApplies();
    function renderRows() {
      questionsLabel.textContent = `考察问题（${guide.questions.length} 题）`;
      rows.replaceChildren(
        ...guide.questions.map((q, i) => {
          const text = el('input', {
            class: 'input',
            type: 'text',
            value: q.text,
            maxlength: String(MAX_QUESTION_TEXT),
            placeholder: '例如：请介绍一个你从零到一设计并落地的系统',
            'aria-label': `第 ${i + 1} 题`,
            onInput: (e) => {
              q.text = e.target.value;
            },
          });
          const dimension = el(
            'select',
            {
              class: 'select guide-dimension',
              'aria-label': `第 ${i + 1} 题关联的评分维度`,
              onChange: (e) => {
                q.field = e.target.value;
              },
            },
            el('option', { value: '', selected: !q.field }, '不关联维度'),
            dimensions.map((d) => el('option', { value: d.value, selected: d.value === q.field }, d.label))
          );
          return el(
            'div',
            { class: 'guide-editor-row' },
            el('span', { class: 'slot-editor-index tnum' }, `${i + 1}.`),
            text,
            dimension,
            el(
              'button',
              {
                class: 'btn btn-ghost btn-icon btn-sm btn-icon-danger',
                'aria-label': `移除第 ${i + 1} 题`,
                title: '移除问题',
                onClick: () => {
                  guide.questions.splice(i, 1);
                  renderRows();
                  notifyChanged(rows);
                  focusAfterRemoval(rows, '.btn', i, addQuestion);
                },
              },
              icon('x', 14)
            )
          );
        })
      );
    }
    renderRows();

    const addQuestion = el(
      'button',
      {
        class: 'btn btn-sm',
        onClick: () => {
          if (guide.questions.length >= MAX_GUIDE_QUESTIONS) {
            toast(`每份指南最多包含 ${MAX_GUIDE_QUESTIONS} 个问题。`, 'error');
            return;
          }
          guide.questions.push({ id: uid('q'), text: '', field: '' });
          renderRows();
          notifyChanged(rows);
          rows.querySelectorAll('.guide-editor-row .input').item(guide.questions.length - 1)?.focus();
        },
      },
      icon('plus', 14),
      '添加问题'
    );

    const check = (id, label, checked, onChange) => {
      const box = el('input', { type: 'checkbox', class: 'task-check', id, checked });
      box.addEventListener('change', () => {
        onChange(box.checked);
        paintApplies();
      });
      return el('label', { class: 'task-label day-check', for: id }, box, el('span', {}, label));
    };

    const remove = el(
      'button',
      {
        class: 'btn btn-danger btn-sm',
        onClick: async () => {
          const ok = await confirmDialog({
            title: `移除「${guide.name || '此指南'}」？`,
            message: '已填写的评分卡仍会保留原有问题记录，仅删除该指南模板本身。',
            confirmLabel: '移除指南',
            danger: true,
          });
          if (!ok) return;
          draft.splice(draft.indexOf(guide), 1);
          current = draft[0]?.id ?? null;
          render();
          notifyChanged(body);
        },
      },
      icon('trash', 14),
      '移除指南'
    );

    body.replaceChildren(
      header,
      field('指南名称', name, 'guide-name'),
      el(
        'div',
        { class: 'field' },
        questionsLabel,
        rows,
        el('div', { class: 'input-row' }, addQuestion),
        el(
          'p',
          { class: 'muted small' },
          '将问题关联到评分维度后，评分卡中会将其并排展示，方便依据同一回答记录评语和打分。'
        )
      ),
      el(
        'div',
        { class: 'field' },
        el('label', {}, '默认适用的面试形式与阶段'),
        el('div', { class: 'day-checks' }, INTERVIEW_TYPES.map((t) => check(`guide-type-${t.value}`, t.label, guide.types.includes(t.value), (on) => {
          guide.types = on ? [...new Set([...guide.types, t.value])] : guide.types.filter((v) => v !== t.value);
        }))),
        el('div', { class: 'day-checks' }, stages.map((s) => check(`guide-stage-${s.key}`, s.label, guide.stages.includes(s.key), (on) => {
          guide.stages = on ? [...new Set([...guide.stages, s.key])] : guide.stages.filter((v) => v !== s.key);
        }))),
        appliesHint
      ),
      el('div', { class: 'input-row' }, remove)
    );
  }

  render();
}

/**
 * The guide behind one interview, laid out to be read while the call is
 * happening — and printable, because that is how half of us read it.
 */
export function openGuideView(ctx, guide, { candidate = null, interview = null } = {}) {
  const dimensions = new Map(dimensionOptions(ctx.store.state).map((d) => [d.value, d.label]));
  const modal = openModal({
    title: guide.name,
    wide: true,
    content: el(
      'div',
      { class: 'guide-view' },
      candidate
        ? el(
            'p',
            { class: 'muted small' },
            [candidate.name, interview ? `${guide.questions.length} 道问题` : null].filter(Boolean).join(' · ')
          )
        : null,
      el(
        'ol',
        { class: 'guide-list' },
        guide.questions.map((q) =>
          el(
            'li',
            {},
            el('span', { class: 'guide-question' }, q.text),
            q.field && dimensions.has(q.field)
              ? el('span', { class: 'guide-dimension-tag' }, dimensions.get(q.field))
              : null
          )
        )
      )
    ),
    footer: [
      el('button', { class: 'btn', onClick: () => window.print() }, icon('printer', 15), '打印'),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn btn-primary', onClick: () => modal.close() }, '完成'),
    ],
  });
}
