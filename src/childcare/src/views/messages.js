/**
 * Messages: one conversation per child between the school and the family,
 * plus school-wide or room announcements.
 */
import { h, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, tabs, searchBox, emptyState, field, textInput, textarea, pill } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { navigate, setQuery } from '../ui/router.js';
import { app, isFamily, myName, myStudents } from '../app.js';
import { personName, matches, pluralize, firstName } from '../core/format.js';
import { sortRooms, guardiansOf } from '../core/people.js';
import { messagesName, sendMessage, markRead, isUnread, sortMessages } from '../core/messages.js';
import { formatDate, formatTime, timeAgo, toISODate } from '../core/dates.js';
import { saveFile, isImage } from '../files.js';
import { childAvatar, mediaGrid, roomDot } from './common.js';
import { pickChildren } from './log.js';

const who = () => ({ role: isFamily() ? 'family' : 'staff', uuid: app.user?.uuid || 'family' });

export function render(ctx) {
  const store = app.store;
  let tab = ctx.query.tab === 'announcements' ? 'announcements' : 'conversations';
  let current = ctx.params.id || null;
  let q = '';
  let unreadOnly = false;
  let lastLog = null; // { sid, el, count }: to keep the reader's place in the conversation across redraws
  let picked = false; // a family's first conversation opens by itself, once
  let draft = null; // { sid, node }: the composer, kept across redraws so a sync never wipes what is being typed

  const header = h('div');
  const drawHeader = () =>
    keepFocus(header, () =>
      header.replaceChildren(
        pageHeader({
          title: '家园消息',
          actions: isFamily()
            ? null
            : tab === 'announcements'
              ? [h('button.btn.primary', { type: 'button', onClick: () => openAnnouncementForm() }, icon('megaphone', 16), '发布公告')]
              : [h('button.btn', { type: 'button', onClick: sendToMany }, icon('users', 16), '群发消息'), h('button.btn.primary', { type: 'button', onClick: newConversation }, icon('plus', 16), '发起对话')],
        }),
        tabs({ label: '消息分类', items: [{ id: 'conversations', label: '私信对话' }, { id: 'announcements', label: '园所公告' }], selected: tab, onSelect: (t) => ((tab = t), setQuery({ tab: t === 'announcements' ? 'announcements' : null }), drawHeader(), body.redraw()) }),
      ),
    );
  drawHeader();

  if (current) store.open([messagesName(current)]);

  const body = ctx.live(() => (tab === 'announcements' ? announcements(ctx) : conversations()), ['threads', 'messages', 'students', 'announcements', 'rooms']);

  function conversations() {
    const kids = myStudents().filter((s) => s.status !== 'inactive' && s.status !== 'graduated');
    const threads = new Map(store.all('threads').map((t) => [t.id, t]));
    const rows = kids
      .map((s) => ({ s, t: threads.get(s.id) || null }))
      .filter(({ s, t }) => matches(personName(s), q) && (!unreadOnly || isUnread(t, who())))
      .sort((a, b) => String(b.t?.lastAt || '').localeCompare(String(a.t?.lastAt || '')) || personName(a.s).localeCompare(personName(b.s)));
    if (isFamily() && !current && !picked && kids.length) current = kids[0].id;
    if (kids.length) picked = true;
    if (current && !store.isOpen(messagesName(current))) store.open([messagesName(current)]);
    const list = h(
      'div.inbox-list',
      !isFamily() || kids.length > 1
        ? h(
            'div.inbox-tools',
            searchBox({ value: q, placeholder: '按幼儿姓名搜索', onInput: (v) => ((q = v), body.redraw()) }),
            !isFamily() ? h('label.check.inline.small', h('input', { type: 'checkbox', checked: unreadOnly, onChange: (e) => ((unreadOnly = e.target.checked), body.redraw()) }), h('span', '仅看未读')) : null,
          )
        : null,
      h(
        'ul.threads',
        { 'aria-label': '对话列表' },
        rows.slice(0, 300).map(({ s, t }) => {
          const unread = isUnread(t, who());
          return h(
            'li',
            h(
              `a.thread-item${current === s.id ? '.active' : ''}${unread ? '.unread' : ''}`,
              { href: `#/messages/${s.id}`, 'aria-current': current === s.id ? 'true' : null, onClick: (e) => (e.preventDefault(), openThread(s.id)) },
              childAvatar(s),
              h('span.thread-text', h('span.thread-top', h('span.thread-name', isFamily() ? `${firstName(s)}的老师` : personName(s)), t?.lastAt ? h('time.thread-time', timeAgo(t.lastAt)) : null), h('span.thread-preview', t?.lastText ? `${t.lastFrom === (isFamily() ? 'family' : 'staff') ? '我：' : ''}${t.lastText}` : '暂无消息')),
              unread ? h('span.unread-dot', h('span.sr-only', '未读')) : null,
            ),
          );
        }),
      ),
      !rows.length ? h('p.subtle.pick-empty', unreadOnly ? '暂无未读对话。' : '暂无对话。') : null,
    );
    return h(`div.inbox${current ? '.has-thread' : ''}`, list, h('div.thread-pane', current ? threadView(current) : emptyState({ icon: 'messages', title: '选择一段对话', text: '每位幼儿对应一个专属家园对话，供家长与教职工共同沟通。', compact: true })));
  }

  function openThread(id) {
    current = id;
    history.replaceState(null, '', `#/messages/${id}`);
    store.open([messagesName(id)]);
    body.redraw();
  }

  function threadView(sid) {
    const s = store.get('students', sid);
    // The school server never sends a family other children, but the family demo holds the whole sample school.
    if (!s || (isFamily() && !myStudents().some((k) => k.id === sid))) return emptyState({ icon: 'search', title: '未找到该对话', compact: true });
    const name = messagesName(sid);
    const loaded = store.isOpen(name);
    const msgs = sortMessages(store.all(name));
    const t = store.get('threads', sid);
    if (loaded && isUnread(t, who())) queueMicrotask(() => markRead(store, sid, who()));
    const fam = guardiansOf(store.all('guardians'), sid).filter((g) => !g.pickupOnly);
    const canSend = !isFamily() || app.settings().access?.parentsCanMessage !== false;
    let lastDay = '';
    const log = h(
      'div.msg-log',
      { role: 'log', 'aria-label': `关于 ${personName(s)} 的对话`, 'aria-live': 'polite' },
      !loaded
        ? h('div.skeleton-feed', h('div.skeleton'), h('div.skeleton'))
        : msgs.length
          ? msgs.map((m) => {
              const when = new Date(m.at);
              const day = toISODate(when);
              const mine = isFamily() ? m.from === 'family' && (!m.authorUuid || m.authorUuid === app.user?.uuid || app.demo) : m.from === 'staff';
              const sep = day !== lastDay ? h('div.msg-day', formatDate(day, { weekday: 'long', month: 'short', day: 'numeric' })) : null;
              lastDay = day;
              return [
                sep,
                h(
                  `div.msg${mine ? '.mine' : ''}`,
                  h('div.msg-meta', h('span', m.author || (m.from === 'staff' ? '教职工' : '家长')), h('time', formatTime(when.toTimeString().slice(0, 5)))),
                  m.text ? h('div.msg-bubble', m.text) : null,
                  m.media?.length ? mediaGrid(m.media, { ref: name, id: m.id }) : null,
                ),
              ];
            })
          : h('div.msg-empty', h('p', isFamily() ? `给${firstName(s)}的老师留言。` : `开始与${firstName(s)}的家长沟通。`), !isFamily() && fam.length ? h('p.subtle.small', `${fam.map((g) => personName(g)).join('、')}${fam.some((g) => g.memberUuid) ? '将收到消息' : '将在加入家长端后看到此消息'}。`) : null),
    );
    // Stay where the reader is, unless they were at the end or just sent something.
    // A log redrawn before its own scroll ran (the next frame can come first) passes on where it was headed.
    const prev = lastLog?.sid === sid && lastLog.count && lastLog.el.isConnected ? lastLog : null;
    const atEnd = !prev || (prev.pending ? prev.top === null : prev.el.scrollHeight - prev.el.scrollTop - prev.el.clientHeight < 48);
    const sentNow = prev && msgs.length > prev.count && msgs[msgs.length - 1].from === (isFamily() ? 'family' : 'staff');
    const keepTop = prev && !atEnd && !sentNow ? (prev.pending ? prev.top : prev.el.scrollTop) : null;
    const entry = (lastLog = { sid, el: log, count: loaded ? msgs.length : 0, top: keepTop, pending: true });
    setTimeout(() => {
      log.scrollTop = keepTop ?? log.scrollHeight;
      entry.pending = false;
    }, 0);
    return h(
      'section.thread',
      h(
        'header.thread-head',
        h('button.icon-btn.show-mobile', { type: 'button', 'aria-label': '返回对话列表', onClick: () => ((current = null), history.replaceState(null, '', '#/messages'), body.redraw()) }, icon('arrow-left')),
        childAvatar(s),
        h('div.grow', h('h2', isFamily() ? `${firstName(s)}的老师` : personName(s)), h('p.subtle.small', isFamily() ? store.get('rooms', s.roomId)?.name || '' : fam.map((g) => `${personName(g)}${g.relation ? `（${g.relation}）` : ''}`).join('、') || '暂无家长档案')),
        !isFamily() ? h('a.btn.sm.ghost', { href: `#/children/${sid}` }, '查看档案') : null,
      ),
      log,
      canSend ? composerFor(sid) : h('p.subtle.small.card-pad', '园所已关闭家长发消息功能。'),
    );
  }

  function composerFor(sid) {
    if (draft?.sid !== sid) draft = { sid, node: composer(sid) };
    return draft.node;
  }

  function composer(sid) {
    const input = h('textarea.textarea.msg-input', { rows: 1, placeholder: '输入消息内容', 'aria-label': '消息内容' });
    const files = [];
    const previews = h('div.upload-previews');
    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const drawPrev = () =>
      previews.replaceChildren(
        ...files.map((f, i) => {
          const url = URL.createObjectURL(f);
          return h('span.upload-thumb', h('img', { src: url, alt: '', onLoad: () => URL.revokeObjectURL(url) }), h('button.icon-btn.xs', { type: 'button', 'aria-label': `移除 ${f.name}`, onClick: () => (files.splice(i, 1), drawPrev()) }, icon('x', 13)));
        }),
      );
    fileInput.addEventListener('change', () => {
      files.push(...[...fileInput.files].filter((f) => isImage(f.type)).slice(0, 6));
      fileInput.value = '';
      drawPrev();
    });
    const send = h('button.btn.primary', { type: 'submit', 'aria-label': '发送' }, icon('send', 16), h('span.hide-mobile', '发送'));
    const form = h('form.composer', previews, h('div.composer-row', h('button.icon-btn', { type: 'button', 'aria-label': '添加照片', onClick: () => fileInput.click() }, icon('camera')), fileInput, input, send));
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    let sending = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      // Enter calls requestSubmit, which a disabled Send button does not stop.
      if (sending) return;
      const text = input.value.trim();
      const sent = [...files];
      if (!text && !sent.length) return;
      sending = true;
      send.disabled = true;
      try {
        const media = [];
        for (const f of sent) media.push(await saveFile(f, { area: 'messages', owner: sid }));
        sendMessage(store, { studentId: sid, text, from: isFamily() ? 'family' : 'staff', author: myName(), authorUuid: app.user?.uuid || '', media });
        // Keep anything typed or attached while the photos were uploading.
        if (input.value.trim() === text) {
          input.value = '';
          input.style.height = '';
        }
        // A sent photo may already have been taken out with its remove button.
        for (const f of sent) if (files.includes(f)) files.splice(files.indexOf(f), 1);
        drawPrev();
      } catch (err) {
        toast(err.message || '消息发送失败。', { type: 'error' });
      } finally {
        sending = false;
        send.disabled = false;
      }
    });
    setTimeout(() => !matchMedia('(max-width: 767px)').matches && input.focus(), 0);
    return form;
  }

  async function newConversation() {
    const ids = await pickChildren({ title: '选择要联系的幼儿家长', onlyIn: false });
    if (ids?.length) openThread(ids[0]);
  }

  async function sendToMany() {
    const ids = await pickChildren({ title: '选择群发对象', onlyIn: false });
    if (!ids?.length) return;
    const text = textarea({ rows: 5, placeholder: '请输入消息内容', required: true });
    openDialog({
      title: `向 ${ids.length} 位幼儿的家长群发消息`,
      body: h('div.stack', h('p.subtle.small', '每位家长将在各自的私信对话中收到此消息，回复也会进入各自对话中。'), field('消息内容', text)),
      footer: ({ close }) => [
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        h(
          'button.btn.primary',
          {
            type: 'button',
            onClick: () => {
              const body = text.value.trim();
              if (!body) return text.focus();
              for (const sid of ids) sendMessage(store, { studentId: sid, text: body, from: 'staff', author: myName(), authorUuid: app.user?.uuid || '' });
              toast(`已发送给 ${ids.length} 位幼儿的家长`);
              close();
            },
          },
          '发送',
        ),
      ],
    });
  }

  return h('div.page.wide-page.messages-page', header, body);
}

// ---- Announcements ----------------------------------------------------------------

function announcements(ctx) {
  const store = app.store;
  const kidsRooms = new Set(myStudents().map((s) => s.roomId));
  const list = store
    .all('announcements')
    .filter((a) => !isFamily() || !a.roomIds?.length || a.roomIds.some((r) => kidsRooms.has(r)))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.at).localeCompare(String(a.at)));
  if (!list.length) return emptyState({ icon: 'megaphone', title: '暂无园所公告', text: isFamily() ? '园所发布的通知和公告会显示在这里。' : '向全园或指定班级发布放假通知、活动提醒和重要公告。', actions: isFamily() ? null : [h('button.btn.primary', { type: 'button', onClick: () => openAnnouncementForm() }, '发布公告')] });
  const focus = ctx.query.id;
  // Once per visit: a later redraw (any sync) must not pull the reader back.
  if (focus && ctx.scrolledTo !== focus) {
    ctx.scrolledTo = focus;
    setTimeout(() => document.getElementById(`ann-${focus}`)?.scrollIntoView({ block: 'center' }), 50);
  }
  return h(
    'div.announcements',
    list.map((a) =>
      h(
        `article.announcement${a.pinned ? '.pinned' : ''}`,
        { id: `ann-${a.id}` },
        h(
          'header',
          h('h2', a.pinned ? h('span.pin-flag', icon('pin', 14), h('span.sr-only', '已置顶')) : null, a.title),
          !isFamily()
            ? h(
                'div.row',
                h('button.icon-btn.sm', { type: 'button', 'aria-label': `编辑 ${a.title}`, onClick: () => openAnnouncementForm(a) }, icon('pencil', 15)),
                h('button.icon-btn.sm', { type: 'button', 'aria-label': `删除 ${a.title}`, onClick: async () => (await confirmDialog({ title: '删除此公告？', message: a.title, confirmLabel: '删除', danger: true })) && store.remove('announcements', a.id) }, icon('trash', 15)),
              )
            : null,
        ),
        h('p.ann-meta', [a.author, a.at ? timeAgo(a.at) : ''].filter(Boolean).join(' · '), ' ', a.roomIds?.length ? a.roomIds.map((r) => roomDot(store.get('rooms', r))) : pill('全园', 'plain')),
        h('p.ann-body', a.body),
      ),
    ),
  );
}

export function openAnnouncementForm(existing = null) {
  const store = app.store;
  const a = structuredClone(existing || { title: '', body: '', roomIds: [], pinned: false });
  const rooms = new Set(a.roomIds || []);
  const title = textInput({ value: a.title, required: true, placeholder: '例如：下周一教职工培训闭园通知' });
  const body = textarea({ value: a.body, rows: 6 });
  const pinned = h('input', { type: 'checkbox', checked: !!a.pinned });
  openDialog({
    title: existing ? '编辑公告' : '发布公告',
    size: 'wide',
    body: h(
      'div.stack',
      field('标题', title, { required: true }),
      field('正文', body),
      h('div.field', h('span.field-label', '可见范围'), h('div.check-grid', sortRooms(store.all('rooms')).map((r) => {
        const c = h('input', { type: 'checkbox', checked: rooms.has(r.id), onChange: () => (c.checked ? rooms.add(r.id) : rooms.delete(r.id)) });
        return h('label.check', c, roomDot(r));
      })), h('span.hint', '若全部不勾选，则面向全园家长可见。')),
      h('label.check', pinned, h('span', '置顶显示')),
    ),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!title.value.trim()) return title.focus();
            store.put('announcements', { ...a, title: title.value.trim(), body: body.value.trim(), roomIds: [...rooms], pinned: pinned.checked, author: a.author || myName(), at: a.at || new Date().toISOString() });
            toast(existing ? '公告已保存' : '公告已发布');
            close();
            if (!existing) navigate('/messages?tab=announcements');
          },
        },
        existing ? '保存' : '发布',
      ),
    ],
  });
}

