/**
 * Writing help powered by 本地智能引擎. Requests run with the signed-in agent's
 * own account (user pays), and nothing is sent until the agent asks.
 */
import { h } from '../ui/dom.js';
import { openMenu } from '../ui/popover.js';
import { toast, toastError } from '../ui/toast.js';
import { escapeHtml, textToHtml } from '../shared/html.js';
import { sdk } from '../client/puter.js';

function textOf(res) {
  if (typeof res === 'string') return res;
  const c = res?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => p.text || '').join('');
  return String(res ?? '');
}

async function ask(system, user) {
  const p = sdk();
  if (!p?.ai?.chat) throw new Error('当前环境暂不支持智能助手');
  const res = await p.ai.chat([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]);
  return textOf(res).trim().replace(/\u2014/g, '，');
}

const STYLE = '请使用自然、温和、专业的简体中文撰写，不要使用表情符号，也不要编造对话中未提及的事实、价格、链接或承诺。';

export async function aiSummary({ subject, conversation }) {
  return ask(
    `你负责为客服人员总结客户工单。请用 2 到 4 句简短的中文概括：客户遇到的问题、已尝试的方案以及当前仍待处理的事项。${STYLE}`,
    `主题：${subject}\n\n对话记录：\n${conversation}`,
  );
}

const ACTIONS = [
  { id: 'draft', label: '起草回复', needsText: false },
  { id: 'improve', label: '润色优化', needsText: true },
  { id: 'friendly', label: '更亲切友好', needsText: true },
  { id: 'formal', label: '更正式专业', needsText: true },
  { id: 'shorter', label: '精简内容', needsText: true },
  { id: 'fix', label: '修正错别字与语病', needsText: true },
];

export function aiAssist({ anchor, editor, subject, conversation, requester, agent, articles, internal }) {
  const hasText = !editor.isEmpty();
  openMenu(anchor, [
    { heading: '写作助手' },
    ...ACTIONS.map((a) => ({
      label: a.label,
      disabled: a.needsText && !hasText,
      run: () => runAction(a.id),
    })),
  ], { label: '写作助手' });

  async function runAction(id) {
    const current = editor.getText();
    const busy = toast('智能助手正在撰写', { persistent: true });
    // Typing during the request would be overwritten by the result.
    editor.setBusy(true);
    try {
      let out;
      if (id === 'draft') {
        const kb = articles.slice(0, 30).map((a) => `- ${a.title}：${a.excerpt || ''}`).join('\n');
        out = await ask(
          `你是客服人员 ${agent?.name || '客服'}，正在撰写${internal ? '一条供团队成员查看的内部备注' : `一条发给客户${requester?.name ? ` ${requester.name}` : ''}的回复`}。${STYLE} 请礼貌问候客户、解答其问题并在结尾署名。仅在帮助文章相关时参考使用。只需直接返回消息正文。`,
          `主题：${subject}\n\n当前对话记录：\n${conversation() || '（暂无消息）'}\n\n参考帮助文章：\n${kb || '（无）'}\n\n${current ? `需要包含的客服要点：\n${current}` : ''}`,
        );
      } else {
        const how = {
          improve: '在保持原意的前提下，提升这条客服消息的清晰度与流畅度。',
          friendly: '在保持原意的前提下，将这条客服消息改写得更温和亲切。',
          formal: '在保持原意的前提下，将这条客服消息改写得更正式专业。',
          shorter: '在保留所有要点的前提下，使这条客服消息更简短直接。',
          fix: '修正这条客服消息中的错别字、语病与标点问题，不要更改其他内容。',
        }[id];
        out = await ask(`${how} ${STYLE} 只需直接返回改写后的正文。`, current);
      }
      editor.setBusy(false);
      editor.replaceHtml(textToHtml(out));
      toast('已插入智能建议，发送前请仔细核对。', { kind: 'success' });
    } catch (e) {
      toastError(e, '写作助手当前不可用');
    } finally {
      busy.close();
      editor.setBusy(false);
    }
  }
}

export { h, escapeHtml };
