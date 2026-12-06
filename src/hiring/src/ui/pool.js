/** Talent pool dialogs: join / edit tags, and re-engage on a job. */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { field, jobSelect, tagChip, tagInput } from './components.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { candidateTags, parseTags } from '../core/tags.js';
import { plural } from '../lib/format.js';

/**
 * Add an archived candidate to the talent pool, or let a member go.
 * Labels are the candidate's own tags now — editable on the profile in any
 * stage — so this dialog is about one thing: are they worth keeping?
 */
export function openPoolDialog(ctx, candidate) {
  const { store } = ctx;
  const isMember = Boolean(candidate.pool);
  const currentTags = candidateTags(candidate);
  /* The shared tag box, like the profile's and the bulk bar's. Hand-rolled
     here, this was the one tag field in the app with no typeahead over the
     vocabulary already in use — in the very dialog whose purpose is
     labelling someone so they can be found again years later, which is
     exactly where a near-duplicate ("bad timing" beside "Bad timing on
     comp") costs the most. It also had no length cap, so a long label was
     trimmed to thirty characters on save without a word. */
  const { input: tags, datalist: tagList } = tagInput(store.state.candidates, {
    label: null,
    placeholder: '例如：技术扎实、薪资待沟通、资深',
  });
  tags.addEventListener('keydown', (e) => e.key === 'Enter' && save.click());

  const save = el('button', { class: 'btn btn-primary' }, icon('bookmark', 15), isMember ? '添加标签' : '加入人才库');
  save.addEventListener('click', async () => {
    const cleaned = parseTags(tags.value);
    save.disabled = true;
    try {
      await store.addToPool(candidate.id, cleaned);
      modal.close();
      toast(
        isMember
          ? cleaned.length > 0
            ? `已添加 ${cleaned.length} 个标签`
            : '未做更改'
          : `已将 ${candidate.name} 加入人才库`
      );
    } catch (err) {
      save.disabled = false;
      toast(err.message, 'error');
    }
  });

  const remove = isMember
    ? el(
        'button',
        {
          class: 'btn',
          // Same guard as Save above: disabled across the await so a
          // double-click cannot fire twice, and a failed write says so
          // instead of leaving the dialog sitting there silently.
          onClick: async (e) => {
            const button = e.currentTarget;
            button.disabled = true;
            try {
              await store.removeFromPool(candidate.id);
              modal.close();
              toast(`已将 ${candidate.name} 移出人才库`);
            } catch (err) {
              button.disabled = false;
              toast(err.message, 'error');
            }
          },
        },
        '移出人才库'
      )
    : null;

  const modal = openModal({
    title: isMember ? '人才库' : `将 ${candidate.name} 加入人才库`,
    content: [
      el(
        'p',
        { class: 'confirm-message' },
        '人才库成员会保留完整档案与历史记录，日后有相似职位开放时可随时重新激活。'
      ),
      currentTags.length > 0
        ? el('div', { class: 'field' }, el('label', {}, '已有标签'), el('div', { class: 'tag-row' }, currentTags.map((t) => tagChip(t))))
        : null,
      field('添加标签（用逗号分隔）', tags, 'pool-tags'),
      tagList,
      el('p', { class: 'muted small' }, '标签归属于候选人本人，而非仅限人才库：若该候选人重新进入招聘流程，标签仍可搜索和筛选。'),
    ],
    footer: [remove, el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), save],
  });
}

/** Start a fresh candidacy on a chosen job for an archived candidate. */
export function openConsiderDialog(ctx, candidate) {
  const { store } = ctx;
  const jobs = store.state.jobs.filter((j) => j.status !== 'closed');
  if (jobs.length === 0) {
    toast('暂无开放中的职位可供推荐。请先新建或重新开放一个职位。', 'error');
    return;
  }
  const job = jobSelect(jobs, jobs[0]?.id);

  const start = el('button', { class: 'btn btn-primary' }, icon('user-plus', 15), '发起应聘流程');
  start.addEventListener('click', async () => {
    start.disabled = true;
    try {
      await store.reengageCandidate(candidate.id, job.value);
      modal.close();
      ctx.navigate(`candidates/${candidate.id}`);
      toast(`${candidate.name} 已重新进入“已投递”阶段`);
    } catch (err) {
      start.disabled = false;
      toast(err.message, 'error');
    }
  });

  const modal = openModal({
    title: `为 ${candidate.name} 匹配职位…`,
    content: [
      el(
        'p',
        { class: 'confirm-message' },
        '候选人将带着完整历史记录回到“已投递”阶段，过往面试、评分卡与备注均会保留在档案中。'
      ),
      field('目标职位', job, 'consider-job'),
    ],
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), start],
  });
}
