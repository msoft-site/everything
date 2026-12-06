/** Import/export: CSV views of the data and a full JSON backup format. */

import { toCSV } from '../lib/csv.js';
import { isSafeId } from '../lib/id.js';
import { stageLabel } from './pipeline.js';
import { lastContactedAt } from './emails.js';
import { interviewZone, isProposed } from './interviews.js';
import { candidateTags } from './tags.js';

export const BACKUP_VERSION = 1;
const ARRAY_COLLECTIONS = ['jobs', 'candidates', 'interviews', 'scorecards', 'offers'];

/* ---- CSV exports ------------------------------------------------------ */

const jobTitle = (state, id) => state.jobs.find((j) => j.id === id)?.title ?? '';

export function candidatesCSV(state) {
  const rows = [['姓名', '邮箱', '电话', '职位', '阶段', '状态', '来源', '链接', '备注', '标签', '创建时间', '最近联系']];
  for (const c of state.candidates) {
    rows.push([
      c.name,
      c.email,
      c.phone,
      jobTitle(state, c.jobId),
      stageLabel(c.stage, state.settings),
      c.status,
      c.source,
      c.link,
      c.notes,
      candidateTags(c).join('; '),
      c.createdAt,
      lastContactedAt(c) ?? '',
    ]);
  }
  return toCSV(rows);
}

/**
 * The schedule as a spreadsheet. Two columns exist because the times
 * alone do not say enough: every interview is read on a clock (a row
 * saying 10:00 can be nine hours from the row above it), and a proposal
 * mirrors its earliest option, so without a status a choice of times
 * nobody has accepted exported as a settled booking.
 */
export function interviewsCSV(state) {
  const candidateName = (id) => state.candidates.find((c) => c.id === id)?.name ?? '';
  const rows = [
    ['日期', '开始时间', '结束时间', '时区', '状态', '候选人', '职位', '面试类型', '面试官', '地点', '会议链接', '备注'],
  ];
  for (const i of state.interviews) {
    rows.push([
      i.date,
      i.start,
      i.end,
      // The zone the app itself reads these times in: the interview's own,
      // else the account default, else this device's.
      interviewZone(i, state.settings),
      isProposed(i) ? 'proposed' : 'scheduled',
      candidateName(i.candidateId),
      jobTitle(state, i.jobId),
      i.type,
      (i.interviewers ?? []).join('; '),
      i.location,
      i.meetingLink,
      i.notes,
    ]);
  }
  return toCSV(rows);
}

export function offersCSV(state) {
  const candidateName = (id) => state.candidates.find((c) => c.id === id)?.name ?? '';
  const rows = [['候选人', '职位', '状态', '年薪', '币种', '奖金', '股权', '入职日期', '有效期', '发送时间', '签署时间']];
  for (const o of state.offers) {
    rows.push([
      candidateName(o.candidateId),
      jobTitle(state, o.jobId),
      o.status,
      o.salary,
      o.currency,
      o.bonus ?? '',
      o.equity,
      o.startDate,
      o.expires ?? '',
      o.sentAt ?? '',
      o.signedAt ?? '',
    ]);
  }
  return toCSV(rows);
}

/* ---- Candidate import mapping ----------------------------------------- */

export const IMPORT_FIELDS = [
  { key: 'name', label: '姓名', required: true, match: /name|姓名/i },
  { key: 'email', label: '邮箱', match: /mail|邮箱/i },
  { key: 'phone', label: '电话', match: /phone|tel|mobile|电话|手机/i },
  { key: 'source', label: '来源', match: /source|origin|channel|来源|渠道/i },
  { key: 'link', label: '链接', match: /link|url|linkedin|portfolio|website|链接|主页/i },
  { key: 'notes', label: '备注', match: /note|comment|备注/i },
  // Exported by candidatesCSV, so it has to come back: a spreadsheet
  // round-trip that silently dropped everyone's labels was the one
  // column the app could write and not read.
  { key: 'tags', label: '标签', match: /tag|label|标签/i },
];

/** Best-guess column index for a field from the header row, or -1. */
export function guessColumn(headers, field) {
  return headers.findIndex((h) => field.match.test(String(h)));
}

/**
 * Does the first row look like column names rather than a person? Every
 * alternative matches the whole cell — a substring match would classify
 * data rows as headers (a LinkedIn URL contains "link", "Sourced"
 * contains "source") and silently swallow the first candidate.
 */
export function looksLikeHeader(row) {
  return row.some((cell) =>
    /^(full ?)?name$|^e-?mail( address)?$|^(tele)?phone( number)?$|^mobile$|^source$|^origin$|^channel$|^(profile |linkedin |portfolio )?(link|url)$|^linkedin$|^website$|^portfolio$|^notes?$|^comments?$|^tags?$|^labels?$|^姓名$|^邮箱$|^电话$|^手机$|^来源$|^渠道$|^链接$|^备注$|^标签$/i.test(
      String(cell).trim()
    )
  );
}

/* ---- Per-candidate export ---------------------------------------------- */

/**
 * One person's complete file — profile, history, follow-ups, interviews,
 * scorecards, offers, onboarding, and the attachment list (files
 * themselves live in the user's cloud). A direct answer to a data-access
 * request.
 */
export function candidateExport(state, candidateId, now = new Date()) {
  const candidate = state.candidates.find((c) => c.id === candidateId);
  if (!candidate) throw new Error('未找到该候选人。');
  const job = state.jobs.find((j) => j.id === candidate.jobId);
  return {
    app: 'hiring',
    kind: 'candidate',
    exportedAt: now.toISOString(),
    candidate,
    job: job ? { id: job.id, title: job.title } : null,
    interviews: state.interviews.filter((i) => i.candidateId === candidateId),
    scorecards: state.scorecards.filter((s) => s.candidateId === candidateId),
    offers: state.offers.filter((o) => o.candidateId === candidateId),
    onboarding: state.onboarding?.[candidateId] ?? null,
  };
}

/* ---- Backup ------------------------------------------------------------ */

export function buildBackup(state, now = new Date()) {
  return {
    app: 'hiring',
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data: {
      jobs: state.jobs,
      candidates: state.candidates,
      interviews: state.interviews,
      scorecards: state.scorecards,
      offers: state.offers,
      onboarding: state.onboarding,
      settings: state.settings,
    },
  };
}

/** Structural validation; returns human-readable problems, empty when ok. */
export function validateBackup(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object') return ['这不是有效的备份文件。'];
  if (payload.app !== 'hiring') errors.push('此文件并非由本应用导出。');
  if (!Number.isInteger(payload.version) || payload.version > BACKUP_VERSION) {
    errors.push('此备份来自更高版本的应用，当前无法读取。');
  }
  const data = payload.data;
  if (!data || typeof data !== 'object') return [...errors, '备份文件中不包含任何数据。'];
  for (const key of ARRAY_COLLECTIONS) {
    if (!Array.isArray(data[key])) errors.push(`备份文件中缺少 ${key} 数据。`);
  }
  if (errors.length > 0) return errors;

  // Job and candidate ids become file paths in the user's cloud
  // ("hiring-public/<id>.html", attachment directories); an id that could
  // step outside those paths must never make it into the store.
  if (data.jobs.some((j) => !isSafeId(j?.id) || !j?.title)) errors.push('存在格式异常的职位记录。');
  if (data.candidates.some((c) => !isSafeId(c?.id) || !c?.name)) errors.push('存在格式异常的候选人记录。');
  // The cross-checks below dereference every record; once one is known to
  // be malformed, stop here — this function reports problems, never throws.
  if (errors.length > 0) return errors;
  const jobIds = new Set(data.jobs.map((j) => j.id));
  if (data.candidates.some((c) => !jobIds.has(c.jobId))) {
    errors.push('存在候选人关联了备份中不存在的职位。');
  }
  if (data.onboarding !== undefined && (typeof data.onboarding !== 'object' || Array.isArray(data.onboarding))) {
    errors.push('入职计划数据格式异常。');
  }
  return errors;
}
