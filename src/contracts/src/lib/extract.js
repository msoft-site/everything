/**
 * AI obligation extraction. The model is asked for strict JSON; parsing is
 * defensive anyway because models decorate output with prose and fences.
 * Everything returned is a *suggestion* — the user reviews each obligation
 * before it is saved.
 */

import { isValidISO } from './dates.js';

export const OWNERS = ['us', 'them', 'mutual'];

/** Cadences an obligation can carry; anything else is treated as one-off. */
export const REPEATS = ['monthly', 'quarterly', 'annually'];

/** Cap pasted contract text so a full MSA doesn't blow the context window. */
export const MAX_EXTRACT_CHARS = 60000;

export function buildExtractionPrompt(text) {
  const clipped = String(text).slice(0, MAX_EXTRACT_CHARS);
  return [
    '你是一名专业合同法务分析师。请阅读下方合同文本，提炼其中约定的具体履约义务。',
    '仅返回一个 JSON 数组，不要包含任何解释文字或 Markdown 代码块标记。每个元素格式如下：',
    '{"text": "<用简体中文概括的一句话履约义务，不超过140字>",',
    ' "owner": "us" | "them" | "mutual",',
    ' "due": "YYYY-MM-DD" | null,',
    ' "repeat": "none" | "monthly" | "quarterly" | "annually"}',
    '规则：',
    '- "us" 表示接收服务/货物或付款的我方；"them" 表示合同相对方；双方共同受约束的义务用 "mutual"。',
    '- 仅在文本明确写出截止日期或可由明确日期推算时填写 due，否则设为 null。',
    '- 当文本表明义务按周期重复履行（如每月、每季、每年）时设置对应的 repeat，否则设为 "none"。',
    '- 重点涵盖付款节点、交付成果、提前通知要求、保密义务、保险/合规要求与定期汇报义务。',
    '- 提取 3 至 15 条实质性义务，跳过不产生具体履行动作的通用格式条款。',
    '',
    '合同文本：',
    '"""',
    clipped,
    '"""',
  ].join('\n');
}

/**
 * Parse whatever the model produced into clean obligation objects.
 * Accepts a bare array, an object wrapping one ({obligations: [...]}), and
 * fenced/prefixed variants of both. Returns [] when nothing salvageable.
 */
export function parseObligations(raw) {
  if (Array.isArray(raw)) return sanitize(raw);
  let text = String(raw ?? '').trim();
  if (!text) return [];
  // Strip markdown fences (```json ... ```).
  text = text.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();

  const candidates = [];
  try {
    candidates.push(JSON.parse(text));
  } catch {
    // Fall back to the first bracketed span that parses.
    const start = text.search(/[[{]/);
    if (start !== -1) {
      const open = text[start];
      const close = open === '[' ? ']' : '}';
      const end = text.lastIndexOf(close);
      if (end > start) {
        try {
          candidates.push(JSON.parse(text.slice(start, end + 1)));
        } catch { /* nothing salvageable */ }
      }
    }
  }

  for (const c of candidates) {
    if (Array.isArray(c)) return sanitize(c);
    if (c && typeof c === 'object') {
      const arr = Object.values(c).find(Array.isArray);
      if (arr) return sanitize(arr);
    }
  }
  return [];
}

function sanitize(list) {
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text ?? item.obligation ?? item.description ?? '').trim();
    if (!text) continue;
    const owner = OWNERS.includes(item.owner) ? item.owner : 'us';
    const due = isValidISO(item.due) ? item.due : null;
    // A cadence is kept as a plain string here; it only becomes a schedule
    // once the user confirms the first due date it should count from.
    const raw = String(item.repeat ?? item.recurrence ?? item.frequency ?? '').trim().toLowerCase();
    const repeat = REPEATS.includes(raw) ? raw
      : raw === 'yearly' ? 'annually'
        : raw === 'quarter' ? 'quarterly'
          : raw === 'month' || raw === 'per month' ? 'monthly' : null;
    out.push({ text: text.slice(0, 200), owner, due, repeat });
    if (out.length >= 25) break;
  }
  return out;
}

/**
 * Ask 本地智能引擎 for the obligations in `text`.
 * Throws on transport errors; resolves [] when the model finds none.
 */
export async function extractObligations(text) {
  const response = await puter.ai.chat(buildExtractionPrompt(text));
  const content = typeof response === 'string' ? response : response?.message?.content;
  // Some providers return content as an array of blocks.
  const flat = Array.isArray(content)
    ? content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n')
    : content;
  return parseObligations(flat);
}
