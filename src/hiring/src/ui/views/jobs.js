/** Jobs: the list of postings and each job's page with its own pipeline. */
import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { avatar, badge, copyText, emptyState, field, segmented, stageBadge, stageDots } from '../components.js';
import { confirmDialog, openModal } from '../modal.js';
import { toast } from '../toast.js';
import { openJobEditor } from '../editors/job.js';
import { jobPageUrl, previewJobPage, publishJob, syncPublishedJob, unpublishJob } from '../publish.js';
import { openCandidateEditor } from '../editors/candidate.js';
import { openBulkArchive } from '../bulk.js';
import { openCompareDialog } from './compare.js';
import { activeCandidates, daysInStage, funnelCounts, isActive } from '../../core/pipeline.js';
import { formatSalaryRange, plural } from '../../lib/format.js';
import { formatDate, relativeDays, todayISO } from '../../lib/dates.js';

const JOB_BADGES = {
  open: ['招聘中', 'success'],
  draft: ['草稿', ''],
  closed: ['已关闭', 'danger'],
};

function jobStatusBadge(status) {
  const [label, variant] = JOB_BADGES[status] ?? [status, ''];
  return badge(label, variant);
}

export function renderJobs(ctx, param) {
  if (param) return renderJobDetail(ctx, param);
  return renderJobList(ctx);
}

function renderJobList(ctx) {
  const { store, ui } = ctx;
  const { jobs, candidates } = store.state;
  const filter = ui.jobFilter ?? 'all';
  const shown = jobs
    .filter((j) => filter === 'all' || j.status === filter)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const header = el(
    'div',
    { class: 'view-header' },
    el(
      'div',
      {},
      el('h1', {}, '职位管理'),
      el('p', { class: 'subtitle' }, `${jobs.filter((j) => j.status === 'open').length} 个在招职位`)
    ),
    el(
      'div',
      { class: 'view-actions' },
      segmented(
        [
          { value: 'all', label: '全部' },
          { value: 'open', label: '招聘中' },
          { value: 'draft', label: '草稿' },
          { value: 'closed', label: '已关闭' },
        ],
        filter,
        (v) => {
          ui.jobFilter = v;
          ctx.refresh();
        },
        '职位状态'
      ),
      el('button', { class: 'btn btn-primary', onClick: () => openJobEditor(ctx) }, icon('plus', 15), '新建职位')
    )
  );

  if (shown.length === 0) {
    // Filtered-out is not first-run: with jobs on other segments, the
    // from-scratch pitch (and a CTA that creates an open job under a
    // Closed filter) reads as the wrong screen.
    return [
      header,
      jobs.length === 0
        ? emptyState({
            iconName: 'briefcase',
            title: '暂无职位',
            message: '职位是招聘流程的起点：候选人、面试安排和录用 Offer 都关联在职位下。',
            actions: [el('button', { class: 'btn btn-primary', onClick: () => openJobEditor(ctx) }, icon('plus', 15), '创建职位')],
          })
        : emptyState({
            iconName: 'briefcase',
            title: `暂无${JOB_BADGES[filter]?.[0] ?? ''}职位`,
            message: '当前状态下没有职位，请切换筛选条件查看其他职位。',
          }),
    ];
  }

  // Group once: a per-card filter plus funnelCounts scan is jobs ×
  // candidates on a list that re-renders with every store change (the
  // pipeline board indexes scorecards for the same reason).
  const candidatesByJob = new Map();
  for (const c of candidates) {
    const list = candidatesByJob.get(c.jobId);
    if (list) list.push(c);
    else candidatesByJob.set(c.jobId, [c]);
  }

  const cards = shown.map((job) => {
    const jobCandidates = candidatesByJob.get(job.id) ?? [];
    const activeCount = jobCandidates.filter(isActive).length;
    const salary = formatSalaryRange(job.salaryMin, job.salaryMax, job.currency);
    const meta = [job.department, job.location, job.workMode, job.type].filter(Boolean).join(' · ');
    return el(
      'div',
      {
        class: 'card job-card is-clickable',
        role: 'link',
        tabindex: 0,
        onClick: () => ctx.navigate(`jobs/${job.id}`),
        onKeydown: (e) => e.key === 'Enter' && ctx.navigate(`jobs/${job.id}`),
      },
      el(
        'div',
        { class: 'job-card-top' },
        el('h3', { class: 'job-card-title' }, job.title),
        jobStatusBadge(job.status)
      ),
      meta ? el('p', { class: 'job-card-meta' }, meta) : null,
      salary ? el('p', { class: 'job-card-salary tnum' }, salary) : null,
      el(
        'div',
        { class: 'job-card-foot' },
        el('span', { class: 'job-card-count' }, icon('users', 14), `${activeCount} 位在招候选人`),
        stageDots(funnelCounts(jobCandidates, null, store.state.settings), store.state.settings)
      )
    );
  });

  return [header, el('div', { class: 'job-grid' }, cards)];
}

/**
 * Description text -> paragraphs and lists. Consecutive "- " (or "* ")
 * lines become a real list even when the same block opens with a heading
 * line, so "What you will do:\n- Ship\n- Review" keeps its bullets.
 */
function renderDescription(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim());
  if (!lines.some(Boolean)) return el('p', { class: 'muted' }, '暂无职位描述。');

  const out = [];
  let paragraph = [];
  let bullets = [];
  const flushParagraph = () => {
    if (paragraph.length) out.push(el('p', { class: 'job-desc-p' }, paragraph.join(' ')));
    paragraph = [];
  };
  const flushBullets = () => {
    if (bullets.length) out.push(el('ul', { class: 'job-desc-list' }, bullets.map((b) => el('li', {}, b))));
    bullets = [];
  };

  for (const line of lines) {
    if (!line) {
      flushParagraph();
      flushBullets();
    } else if (/^[-*]\s+/.test(line)) {
      flushParagraph();
      bullets.push(line.replace(/^[-*]\s+/, ''));
    } else {
      flushBullets();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushBullets();
  return out;
}

function renderJobDetail(ctx, jobId) {
  const { store } = ctx;
  const job = store.state.jobs.find((j) => j.id === jobId);
  if (!job) {
    return emptyState({
      iconName: 'briefcase',
      title: '未找到该职位',
      message: '该职位可能已被删除。',
      actions: [el('button', { class: 'btn', onClick: () => ctx.navigate('jobs') }, '返回职位列表')],
    });
  }

  const jobCandidates = store.state.candidates
    .filter((c) => c.jobId === job.id)
    .sort((a, b) => b.stageChangedAt.localeCompare(a.stageChangedAt));
  const active = jobCandidates.filter(isActive);
  const salary = formatSalaryRange(job.salaryMin, job.salaryMax, job.currency);

  const back = el(
    'button',
    { class: 'btn btn-ghost back-link', onClick: () => ctx.navigate('jobs') },
    icon('arrow-left', 15),
    '职位列表'
  );

  const header = el(
    'div',
    { class: 'view-header' },
    el(
      'div',
      {},
      el('div', { class: 'title-row' }, el('h1', {}, job.title), jobStatusBadge(job.status), job.published ? badge('已发布', 'accent') : null),
      el(
        'p',
        { class: 'subtitle' },
        [job.department, job.location, job.workMode, job.type].filter(Boolean).join(' · ') || '暂无详细信息'
      )
    ),
    el(
      'div',
      { class: 'view-actions' },
      el(
        'button',
        {
          class: 'btn',
          // Not "Copy link": the Public page card below carries a button
          // by that name for the live posting, and both are on screen at
          // once on a published job. This one is the private in-app
          // route — only someone signed in to this account can open it.
          title: '复制在应用内打开此职位的链接',
          onClick: () => {
            const url = new URL(location.href);
            url.hash = `#/jobs/${job.id}`;
            copyText(url.href, '应用内职位链接已复制');
          },
        },
        icon('link', 15),
        '复制内部链接'
      ),
      el('button', { class: 'btn', onClick: () => openJobEditor(ctx, job) }, icon('pencil', 15), '编辑'),
      el(
        'button',
        {
          class: 'btn btn-primary',
          onClick: () => openCandidateEditor(ctx, null, { jobId: job.id }),
        },
        icon('user-plus', 15),
        '添加候选人'
      )
    )
  );

  const closed = Boolean(job.closesOn) && job.closesOn < todayISO();
  const about = el(
    'div',
    { class: 'card card-pad' },
    el('h2', { class: 'card-title' }, '职位详情'),
    salary
      ? el('p', { class: 'job-detail-salary' }, icon('file-text', 15), el('span', { class: 'tnum' }, `${salary} / 年`))
      : null,
    // The deadline the public page states and the posting's validThrough
    // carries; past it, aggregators stop serving the role and the public
    // page stops taking applications. Said in the present tense either
    // way, a date three weeks gone read as one still to come — the one
    // reading that matters here, since it means the posting is no longer
    // collecting anything.
    job.closesOn
      ? el(
          'p',
          { class: 'job-detail-salary' },
          icon(closed ? 'circle-alert' : 'hourglass', 15),
          el(
            'span',
            {},
            closed
              ? `申请已于 ${formatDate(job.closesOn)} 截止${job.published ? '（公开职位页已自动停止接收申请）' : ''}`
              : `申请截止日期：${formatDate(job.closesOn)}`
          )
        )
      : null,
    el('div', { class: 'job-desc' }, renderDescription(job.description))
  );

  const pipelineCard = el(
    'div',
    { class: 'card' },
    el(
      'div',
      { class: 'card-title-row' },
      el('h2', { class: 'card-title' }, '候选人'),
      el('span', { class: 'muted small' }, `流程中 ${active.length} / 共 ${jobCandidates.length} 位`),
      active.length >= 2
        ? el('button', { class: 'btn btn-sm', onClick: () => openCompareDialog(ctx, job.id) }, icon('users', 14), '对比')
        : null
    ),
    jobCandidates.length === 0
      ? emptyState({
          iconName: 'users',
          title: '暂无候选人',
          message: '添加第一位候选人以启动该职位的招聘流程。',
          actions: [
            el(
              'button',
              { class: 'btn btn-primary', onClick: () => openCandidateEditor(ctx, null, { jobId: job.id }) },
              icon('user-plus', 15),
              '添加候选人'
            ),
          ],
        })
      : el(
          'div',
          { class: 'row-list' },
          jobCandidates.map((c) =>
            el(
              'div',
              {
                class: 'item-row is-clickable',
                role: 'link',
                tabindex: 0,
                onClick: () => ctx.navigate(`candidates/${c.id}`),
                onKeydown: (e) => e.key === 'Enter' && ctx.navigate(`candidates/${c.id}`),
              },
              avatar(c.name),
              el(
                'div',
                { class: 'item-main' },
                el('div', { class: 'item-title' }, c.name),
                el('div', { class: 'item-sub' }, isActive(c) ? `在当前阶段停留 ${daysInStage(c)} 天` : `添加于 ${relativeDays(c.createdAt)}`)
              ),
              isActive(c) ? stageBadge(c.stage, store.state.settings) : badge(c.status === 'rejected' ? '已拒绝' : '已撤回', c.status === 'rejected' ? 'danger' : '')
            )
          )
        )
  );

  const publicUrl = jobPageUrl(store.state.settings, job);
  const publishCard = el(
    'div',
    { class: 'card card-pad job-admin' },
    el('h2', { class: 'card-title' }, '公开招聘页'),
    publicUrl
      ? el(
          'div',
          { class: 'publish-state' },
          el('span', { class: 'publish-live' }, icon('globe', 14), '已上线'),
          el('a', { class: 'publish-url', href: publicUrl, target: '_blank', rel: 'noreferrer' }, publicUrl)
        )
      : el(
          'p',
          { class: 'muted small publish-note' },
          job.status === 'open'
            ? '将该职位发布为公开网页，求职者可直接通过邮件投递简历。'
            : '仅「招聘中」状态的职位可以发布，请先重新开放该职位。'
        ),
    el(
      'div',
      { class: 'job-admin-actions' },
      el(
        'button',
        {
          class: 'btn',
          onClick: () => {
            if (!previewJobPage(store, job)) {
              toast('浏览器拦截了预览弹窗，请允许本页弹出窗口后重试。', 'error');
            }
          },
        },
        icon('eye', 15),
        '预览'
      ),
      publicUrl
        ? [
            el(
              'button',
              { class: 'btn', title: '复制任何人均可访问的公开职位页链接', onClick: () => copyText(publicUrl, '公开链接已复制') },
              icon('link', 15),
              '复制公开链接'
            ),
            el(
              'button',
              {
                class: 'btn',
                onClick: async () => {
                  try {
                    await unpublishJob(ctx, job.id);
                    toast('公开职位页已下线');
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              },
              icon('ban', 15),
              '取消发布'
            ),
          ]
        : job.status === 'open'
          ? el('button', { class: 'btn btn-primary', onClick: () => openPublishDialog(ctx, job) }, icon('globe', 15), '发布职位页')
          : null
    )
  );

  const statusActions = el(
    'div',
    { class: 'card card-pad job-admin' },
    el('h2', { class: 'card-title' }, '职位管理'),
    el(
      'div',
      { class: 'job-admin-actions' },
      job.status !== 'open'
        ? el(
            'button',
            {
              class: 'btn',
              // Every other mutation in this view reports its failure;
              // without a catch a failed save left the badge on "Closed"
              // and the click looking like it did nothing.
              onClick: async () => {
                try {
                  await store.updateJob(job.id, { status: 'open' });
                  toast('职位已重新开放');
                } catch (err) {
                  toast(err.message, 'error');
                }
              },
            },
            icon('check', 15),
            '开放招聘'
          )
        : el('button', { class: 'btn', onClick: () => closeJob(ctx, job) }, icon('ban', 15), '关闭职位'),
      el(
        'button',
        {
          class: 'btn btn-danger',
          onClick: async () => {
            // Talent-pool members on this job go with it. Everywhere else
            // they are the protected class — the retention purge always
            // keeps them, and the pool tab exists to bring them back —
            // so a count that hides them inside "its 12 candidates" is
            // the one thing this dialog has to say out loud.
            const pooled = jobCandidates.filter((c) => c.pool).length;
            // And their uploaded files, which are not in the app's storage
            // at all: they sit in the user's own local drive, and the
            // directory goes with the candidate.
            const files = jobCandidates.reduce((n, c) => n + (c.attachments?.length ?? 0), 0);
            const ok = await confirmDialog({
              title: '删除此职位？',
              message: [
                `「${job.title}」及其下的 ${jobCandidates.length} 位候选人将被永久删除，包括所有面试、评分卡、Offer 和入职清单。`,
                pooled > 0 ? `其中包含 ${pooled} 位人才库成员。` : null,
                files > 0 ? `另外还有 ${files} 个本地上传附件也会一并删除。` : null,
              ]
                .filter(Boolean)
                .join(' '),
              confirmLabel: '删除职位',
              danger: true,
            });
            if (!ok) return;
            if (job.published) await unpublishJob(ctx, job.id).catch(() => {});
            await store.deleteJob(job.id);
            ctx.navigate('jobs');
            toast('职位已删除');
          },
        },
        icon('trash', 15),
        '删除职位'
      )
    )
  );

  return [back, header, el('div', { class: 'detail-grid' }, el('div', { class: 'detail-col' }, about, publishCard, statusActions), pipelineCard)];
}

/**
 * Close a job — and when candidates are still active on it, offer to
 * disposition them in the same step so the board never strands people
 * on a closed role. Hired candidates are left alone.
 */
async function closeJob(ctx, job) {
  const { store } = ctx;
  const finish = async () => {
    await store.updateJob(job.id, { status: 'closed' });
    await syncPublishedJob(ctx, job.id);
    toast('职位已关闭');
  };
  const active = store.state.candidates.filter((c) => c.jobId === job.id && isActive(c) && c.stage !== 'hired');
  if (active.length === 0) {
    try {
      await finish();
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  const run = async (thenArchive) => {
    try {
      await finish();
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    modal.close();
    if (thenArchive) openBulkArchive(ctx, active.map((c) => c.id), { reason: `职位已关闭（${job.title}）` });
  };

  const modal = openModal({
    title: `关闭「${job.title}」？`,
    content: el(
      'p',
      { class: 'confirm-message' },
      `该职位下仍有 ${active.length} 位流程中的候选人。关闭职位将同时下线公开职位页；除非您一并归档，否则这些候选人将继续保留在流程看板中。`
    ),
    footer: [
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => run(false) }, '仅关闭职位'),
      el('button', { class: 'btn btn-primary', onClick: () => run(true) }, `关闭并归档 ${active.length} 人…`),
    ],
  });
}

/** Ask where applications should land, then publish. */
function openPublishDialog(ctx, job) {
  const { store } = ctx;
  const email = el('input', {
    class: 'input',
    type: 'email',
    value: store.state.settings.applyEmail ?? '',
    placeholder: '请输入接收简历的邮箱地址',
  });
  email.addEventListener('keydown', (e) => e.key === 'Enter' && publish.click());

  const publish = el('button', { class: 'btn btn-primary' }, icon('globe', 15), '发布');
  publish.addEventListener('click', async () => {
    publish.disabled = true;
    try {
      const url = await publishJob(ctx, job.id, email.value);
      modal.close();
      // Going live is the outcome; copying the link is a convenience. A
      // clipboard the browser refuses (an iframe without permission, a
      // non-secure context) toasts its own error, and without this the
      // only word about a page that just went public would be that error.
      if (!(await copyText(url, '公开职位页已上线，链接已复制。'))) {
        // Names the button as it now reads. There are two copy buttons on
        // a published job and the other one, "Copy app link", hands back
        // the private in-app route instead of the public address.
        toast('公开职位页已上线，请点击下方「复制公开链接」获取地址。');
      }
    } catch (err) {
      publish.disabled = false;
      toast(err.message, 'error');
    }
  });

  const modal = openModal({
    title: `发布「${job.title}」`,
    content: [
      el(
        'p',
        { class: 'confirm-message' },
        '该职位将发布为独立的公开招聘页面，并提供邮件投递按钮。后续编辑职位时页面会自动更新，关闭职位时会自动下线。'
      ),
      field('简历接收邮箱', email, 'pub-email'),
    ],
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), publish],
  });
}
