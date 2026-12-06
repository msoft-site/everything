/** Two-step CSV import wizard: paste or pick a file, map columns, import. */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { field, jobSelect } from './components.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { fromCSVCell, parseCSVWithLines } from '../lib/csv.js';
import { guessColumn, IMPORT_FIELDS, looksLikeHeader } from '../core/transfer.js';
import { parseApplicationEmail } from '../core/jobpage.js';
import { plural } from '../lib/format.js';

/**
 * Why there is nowhere to file a candidate. An account with four closed
 * jobs is told to reopen one, not to "create a job first" — which reads
 * like a bug to someone looking straight at the four.
 */
function openJobsMissing(store, need) {
  return store.state.jobs.length === 0
    ? `请先创建一个职位，${need}。`
    : `当前所有职位均已关闭，${need}。请重新开放一个职位或新建职位。`;
}

export function openImportWizard(ctx) {
  const { store } = ctx;
  const jobs = store.state.jobs.filter((j) => j.status !== 'closed');
  if (jobs.length === 0) {
    toast(openJobsMissing(store, '导入候选人需要关联在招职位'), 'error');
    return;
  }

  const body = el('div', { style: { display: 'contents' } });
  const modal = openModal({ title: '导入候选人', wide: true, content: body });

  // The CSV text survives the wizard's steps: coming Back from the
  // mapping step to fix a column must not throw away what was pasted.
  let csvText = '';
  // So do the mapping choices — Back exists to fix the CSV, and there is
  // no review step after this one: silently reverting the target job to
  // the first job (or the mappings to the guesses) imports every row
  // wrong with no undo. Column picks reset only when the CSV's header
  // shape changes; the job and dedupe choices are file-independent.
  let jobChoice = null;
  let dedupeChoice = true;
  let savedColumns = null;

  /* Step 1: get CSV text */
  function renderSource() {
    const textarea = el('textarea', {
      class: 'textarea',
      id: 'imp-csv',
      rows: 8,
      placeholder: '在此粘贴 CSV 数据：每行一位候选人，首行可包含表头，例如：\n姓名, 邮箱, 电话, 来源, 备注',
    });
    textarea.value = csvText;
    const fileInput = el('input', { type: 'file', accept: '.csv,text/csv,text/plain', style: { display: 'none' } });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      try {
        textarea.value = await file.text();
      } catch {
        // A file moved, renamed, or on a disconnected volume rejects the
        // read; without this the click just silently does nothing.
        toast(`无法读取 ${file.name}，请检查文件后重试。`, 'error');
      }
      fileInput.value = '';
    });

    const next = el('button', { class: 'btn btn-primary' }, '继续');
    next.addEventListener('click', () => {
      csvText = textarea.value;
      const rows = parseCSVWithLines(csvText);
      if (rows.length === 0) {
        toast('暂无可导入的数据，请粘贴 CSV 内容或选择文件。', 'error');
        return;
      }
      renderMapping(rows);
    });

    body.replaceChildren(
      el(
        'div',
        { class: 'field' },
        // for/id, not a bare <label>: this is one control, so the visible
        // words have to be its accessible name too. Unassociated, the box
        // fell back to naming itself after its own placeholder — which is
        // a worked example, not a label, and is not what a voice-control
        // user reads on the screen in front of them.
        el('label', { for: 'imp-csv' }, 'CSV 数据'),
        textarea,
        el(
          'div',
          { class: 'input-row' },
          el('button', { class: 'btn btn-sm', onClick: () => fileInput.click() }, icon('upload', 14), '选择文件'),
          el('span', { class: 'muted small' }, '或在上方直接粘贴')
        ),
        fileInput
      ),
      el('div', { class: 'modal-footer no-pad' }, el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), next)
    );
  }

  /* Step 2: map columns, pick the job, import */
  function renderMapping(rows) {
    const hasHeader = looksLikeHeader(rows[0].cells);
    const headers = hasHeader ? rows[0].cells.map((h) => String(h).trim()) : rows[0].cells.map((_, i) => `第 ${i + 1} 列`);
    const dataRows = hasHeader ? rows.slice(1) : rows;
    if (dataRows.length === 0) {
      toast('该文件只包含表头行，没有候选人数据。', 'error');
      return;
    }

    const job = jobSelect(jobs, jobChoice ?? jobs[0]?.id);
    job.addEventListener('change', () => (jobChoice = job.value));
    const dedupe = el('input', { type: 'checkbox', class: 'task-check', checked: dedupeChoice, id: 'imp-dedupe' });
    dedupe.addEventListener('change', () => (dedupeChoice = dedupe.checked));

    const signature = JSON.stringify(headers);
    if (savedColumns?.signature !== signature) savedColumns = { signature, values: {} };

    const columnPickers = {};
    const mappingRows = IMPORT_FIELDS.map((f) => {
      const select = el(
        'select',
        { class: 'select', 'aria-label': `${f.label}对应的列` },
        el('option', { value: '-1' }, '文件中不包含此项'),
        headers.map((h, i) => el('option', { value: String(i), selected: i === guessColumn(headers, f) }, h))
      );
      const saved = savedColumns.values[f.key];
      if (saved !== undefined && [...select.options].some((o) => o.value === saved)) select.value = saved;
      select.addEventListener('change', () => (savedColumns.values[f.key] = select.value));
      columnPickers[f.key] = select;
      return el(
        'div',
        { class: 'mapping-row' },
        el('span', { class: 'mapping-label' }, f.label + (f.required ? ' *' : '')),
        select
      );
    });

    const entryAt = ({ cells, line }) => {
      // The skip report points the user back at their spreadsheet, so it
      // must carry the source line — the index here is blind to the
      // header row and any blank lines the parser dropped.
      const entry = { row: line };
      for (const f of IMPORT_FIELDS) {
        const idx = Number(columnPickers[f.key].value);
        entry[f.key] = idx >= 0 ? fromCSVCell(cells[idx]) : '';
      }
      return entry;
    };

    const preview = el('div', { class: 'import-preview muted small' });
    const renderPreview = () => {
      const samples = dataRows.slice(0, 3).map(entryAt);
      preview.replaceChildren(
        el('span', {}, `共 ${dataRows.length} 行 · 预览：`),
        samples
          .map((s) => [s.name || '（无姓名）', s.email].filter(Boolean).join(' '))
          .join(' · ')
      );
    };
    for (const select of Object.values(columnPickers)) select.addEventListener('change', renderPreview);
    renderPreview();

    const run = el('button', { class: 'btn btn-primary' }, icon('upload', 15), `导入 ${dataRows.length} 位候选人`);
    run.addEventListener('click', async () => {
      if (Number(columnPickers.name.value) < 0) {
        toast('请选择包含姓名的列。', 'error');
        return;
      }
      run.disabled = true;
      try {
        const { added, skipped } = await store.importCandidates(dataRows.map(entryAt), {
          jobId: job.value,
          skipDuplicates: dedupe.checked,
        });
        modal.close();
        toast(`已导入 ${added} 位候选人${skipped.length ? `，跳过 ${skipped.length} 行` : ''}`);
        if (skipped.length > 0) showSkipped(skipped);
      } catch (err) {
        run.disabled = false;
        toast(err.message, 'error');
      }
    });

    body.replaceChildren(
      field('将所有候选人添加至该职位', job, 'imp-job'),
      el('div', { class: 'field' }, el('label', {}, '字段映射'), el('div', { class: 'mapping-grid' }, mappingRows)),
      el('label', { class: 'task-label', for: 'imp-dedupe' }, dedupe, el('span', {}, '跳过邮箱已存在的重复记录')),
      preview,
      el(
        'div',
        { class: 'modal-footer no-pad' },
        el('button', { class: 'btn btn-ghost', onClick: () => renderSource() }, icon('arrow-left', 14), '上一步'),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
        run
      )
    );
  }

  function showSkipped(skipped) {
    const report = openModal({
      title: `已跳过 ${skipped.length} 行`,
      content: el(
        'ul',
        { class: 'skip-list' },
        skipped.slice(0, 50).map((s) => el('li', {}, `第 ${s.row} 行：${s.reason}`)),
        skipped.length > 50 ? el('li', {}, `…以及另外 ${skipped.length - 50} 行`) : null
      ),
      footer: [el('span', { class: 'grow' }), el('button', { class: 'btn btn-primary', onClick: () => report.close() }, '完成')],
    });
  }

  renderSource();
}

/**
 * One-click intake for a structured application email from the public
 * job page: paste the received email, the fields and target job parse
 * out, and the candidate lands on the right pipeline — with the same
 * duplicate-by-email skipping the CSV import applies.
 */
export function openPasteApplication(ctx) {
  const { store } = ctx;
  const jobs = store.state.jobs.filter((j) => j.status !== 'closed');
  if (jobs.length === 0) {
    toast(openJobsMissing(store, '接收申请需要关联在招职位'), 'error');
    return;
  }

  const text = el('textarea', {
    class: 'textarea',
    rows: 9,
    placeholder:
      '请在此粘贴收到的申请邮件（建议包含邮件主题）。\n\n通过公开职位页发送的申请会自动解析所有字段与所属职位；其他自由格式邮件也会尽力提取信息。',
  });
  // No aria-label here: field() below gives this select a real <label
  // for>, and an aria-label overrides it. The two disagreed — the screen
  // read "Add to this job" while a screen reader said "Job for this
  // candidate", and a voice-control user asking for the control by the
  // words in front of them matched nothing.
  const job = jobSelect(jobs, jobs[0]?.id);
  const preview = el('div', { class: 'paste-preview' });

  let parsed = null;
  let lastParsedJobId = null;

  function renderPreview() {
    parsed = parseApplicationEmail(text.value);
    // Auto-select the job only when the parsed token changes: the re-parse
    // on every keystroke — and again at Add time — must not silently undo
    // a job the recruiter picked by hand.
    const tokenChanged = parsed.jobId !== lastParsedJobId;
    lastParsedJobId = parsed.jobId;
    if (!text.value.trim()) {
      preview.replaceChildren();
      return;
    }
    const matchedJob = store.state.jobs.find((j) => j.id === parsed.jobId);
    if (tokenChanged && matchedJob && jobs.some((j) => j.id === matchedJob.id)) job.value = matchedJob.id;
    const existing = parsed.email
      ? store.state.candidates.find(
          (c) => c.email.toLowerCase() === parsed.email.toLowerCase()
        )
      : null;
    const row = (label, value) =>
      value
        ? el('div', { class: 'paste-preview-row' }, el('span', { class: 'paste-preview-label' }, label), el('span', {}, value))
        : null;
    // replaceChildren stringifies null into a literal "null" text node;
    // keep only real nodes.
    preview.replaceChildren(...[
      parsed.name || parsed.email
        ? el(
            'div',
            { class: 'paste-preview-grid' },
            row('姓名', parsed.name),
            row('邮箱', parsed.email),
            row('电话', parsed.phone),
            row('链接', parsed.link),
            row('备注', parsed.notes.length > 120 ? `${parsed.notes.slice(0, 120)}…` : parsed.notes),
            // A token that resolves to a closed job never reaches the
            // select (it lists open jobs only) — asserting the bare title
            // here would claim a filing the Add button won't perform.
            row(
              '职位',
              matchedJob
                ? jobs.some((j) => j.id === matchedJob.id)
                  ? matchedJob.title
                  : `${matchedJob.title} 已关闭，请在下方另选`
                : parsed.jobId
                  ? '未找到对应职位，请在下方选择'
                  : '未识别到职位标识，请在下方选择'
            ),
            // Screening answers get their own stacked block below the
            // fielded rows: a question is a sentence, and the label
            // column beside those is 46px wide.
            parsed.answers.length > 0
              ? el(
                  'div',
                  { class: 'paste-preview-answers' },
                  parsed.answers.map((a) =>
                    el(
                      'div',
                      {},
                      el('div', { class: 'answer-q' }, a.label),
                      el('div', { class: 'answer-a' }, a.answer.length > 120 ? `${a.answer.slice(0, 120)}…` : a.answer)
                    )
                  )
                )
              : null
          )
        : el('p', { class: 'muted small' }, '暂未识别到字段，至少需要包含姓名，其余字段均为选填。'),
      existing
        ? el(
            'div',
            { class: 'form-error' },
            icon('circle-alert', 15),
            el('span', { class: 'grow' }, `${parsed.email} 已归属于候选人 ${existing.name}。`),
            el(
              'button',
              {
                class: 'btn btn-sm',
                onClick: () => {
                  modal.close();
                  ctx.navigate(`candidates/${existing.id}`);
                },
              },
              '查看档案'
            )
          )
        : null,
    ].filter(Boolean));
  }
  text.addEventListener('input', renderPreview);

  const add = el('button', { class: 'btn btn-primary' }, icon('user-plus', 15), '添加候选人');
  add.addEventListener('click', async () => {
    renderPreview();
    if (!parsed?.name) {
      toast('未在邮件中找到姓名，请添加一行 "Name: 姓名"。', 'error');
      return;
    }
    add.disabled = true;
    try {
      const { added, skipped } = await store.importCandidates(
        [
          {
            name: parsed.name,
            email: parsed.email,
            phone: parsed.phone,
            link: parsed.link,
            notes: parsed.notes,
            source: '招聘官网',
            answers: parsed.answers,
          },
        ],
        { jobId: job.value, skipDuplicates: true }
      );
      if (added === 0) {
        add.disabled = false;
        toast(skipped[0]?.reason ?? '未能添加候选人。', 'error');
        return;
      }
      const candidate = store.state.candidates.at(-1);
      modal.close();
      ctx.navigate(`candidates/${candidate.id}`);
      toast(`已从申请邮件添加 ${candidate.name}`);
    } catch (err) {
      add.disabled = false;
      toast(err.message, 'error');
    }
  });

  const modal = openModal({
    title: '粘贴申请邮件',
    wide: true,
    content: [
      field('申请邮件内容', text, 'paste-email'),
      preview,
      field('添加至此职位', job, 'paste-job'),
    ],
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), add],
  });
}
