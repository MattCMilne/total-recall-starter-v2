import { draft, fitComposer } from '../drafts.js';
import { chatFinder, capabilities, queueNote } from '../chat-tools.js';
import { chatList } from '../chat-list.js';
import { chatMenu, projectButton } from '../chat-menu.js';
import { workSteps } from '../steps.js';
// Talking to your agent.
import { h, fill, icon, api, md, toast, oops, dialog, confirmBox, copy, when, doing } from '../ui.js';
import { presence, app, go, onLive, loadChats, agentName } from '../app.js';
import { greeting } from '../greeting.js';
import { okSlip, inFull } from './ok.js';
import { modelButton } from './model.js';

const OPEN = ['running', 'waiting', 'queued'];

/** The box you type in. Used for new chats, open chats and on Home. */
export function composer({ chat = null, placeholder, onsent, autofocus }) {
  const keep = draft(app.me.id, chat, toast);
  const limits = 'Up to 10 files, 25 MB each.';
  const hint = h('small.attachment-note', { hidden: true }, limits);
  const box = h('textarea', { rows: 1, placeholder: placeholder || `Message ${agentName()}`, 'aria-label': 'Message', enterkeyhint: 'send' });
  const files = [];
  const chips = h('div.chips');
  const picker = h('input', { type: 'file', multiple: true, hidden: true });
  const send = h('button.send', { type: 'button', 'aria-label': 'Send' }, icon('send'));
  let sending = false;
  let requestId = null;
  let project = null; // a new chat about something from a project starts in that project
  const size = () => { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, 220)}px`; };
  const ready = () => { send.disabled = sending || files.some((f) => !f.id) || !(box.value.trim() || files.some((f) => f.id)); };
  const drawChips = () => fill(chips, files.map((f) => h(`span.chip${f.failed ? '.bad' : ''}`, f.preview ? h('img', { src: f.preview, alt: '' }) : icon('page'), h('span', f.name), f.id || f.failed ? null : h('small', 'Uploading'), h('button', { 'aria-label': `Remove ${f.name}`, onclick: () => { files.splice(files.indexOf(f), 1); drawChips(); ready(); } }, icon('x')))));
  async function attach(list) {
    if (list.length + files.length > 10) toast('Only the first 10 files fit. Send the rest separately.');
    for (const file of [...list].slice(0, 10 - files.length)) {
      if (file.size > 25 * 1024 * 1024) { toast(`${file.name} is over 25 MB. Put it in Library instead, or send a link.`); continue; }
      const f = { name: file.name || 'photo.png', preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null };
      files.push(f); drawChips(); ready();
      api('/api/files', { raw: true, body: file, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) } })
        .then((r) => { f.id = r.id; f.mime = r.mime; f.size = r.size; }).catch((err) => { f.failed = true; toast('Could not attach ' + f.name + '. Remove it and try again. ' + limits); }).finally(() => { drawChips(); ready(); });
    }
  }
  async function go1() {
    if (send.disabled) return;
    const text = box.value.trim();
    const ids = files.filter((f) => f.id).map((f) => f.id);
    requestId ||= crypto.randomUUID();
    sending = true; ready(); box.readOnly = true;
    try {
      const id = chat || (await api('/api/conversations', { body: project ? { projectId: project } : {} })).id;
      const r = await api(`/api/conversations/${id}/messages`, { body: { text, files: ids, requestId } });
      requestId = null; box.value = ''; files.length = 0; drawChips(); keep.save(''); size();
      onsent?.(id, r);
    } catch (err) { oops(err); /* the words stay in the box, and the same id means it can never go out twice */ } finally { sending = false; box.readOnly = false; ready(); if (matchMedia('(hover: hover)').matches) box.focus(); }
  }
  box.value = keep.read();
  box.addEventListener('input', () => { size(); ready(); keep.save(box.value); requestId = null; });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); go1(); } });
  box.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); attach(f); } });
  picker.addEventListener('change', () => { attach(picker.files); picker.value = ''; });
  send.addEventListener('click', go1);
  const el = h('div.composer', hint, chips, h('div.composer-row', h('button.ghost.round', { type: 'button', 'aria-label': 'Add a photo or file', title: limits, onfocus: () => { hint.hidden = false; }, onblur: () => { hint.hidden = true; }, onclick: () => { hint.hidden = false; picker.click(); } }, icon('clip')), box, send), h('div.composer-foot', modelButton()), picker);
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drop'); attach(e.dataTransfer.files); });
  setTimeout(() => { size(); ready(); if (autofocus && matchMedia('(hover: hover)').matches) box.focus(); }, 0);
  const disconnect = fitComposer(box, size);
  return Object.assign(el, { disconnect, reuse: async (text) => {
    if (box.value && box.value !== text && !await confirmBox('Replace your draft?', 'The text in the message box will be replaced.', 'Replace')) return;
    el.write(text);
  }, write: (t) => { requestId = null; box.value = t; size(); ready(); box.focus(); keep.save(t); }, attach,
    /** A file the app has already. */
    give: (f, inProject) => { files.push({ id: f.file, name: f.name, mime: f.mime, size: f.size, preview: /^image\//.test(f.mime) ? `/files/${f.file}` : null }); project = inProject || null; requestId = null; drawChips(); ready(); }, into: (id) => { project = id || null; } });
}

/** An OK request. Also shown on Home. */
export function approvalSlip(a, { chat, title } = {}) {
  const [what, ...rest] = String(a.summary).split('\n\n');
  const detail = rest.join('\n\n');
  const said = { once: 'You said OK', session: 'You said OK for this chat', always: 'You said always OK', deny: 'You said no', expired: 'Not answered in time' }[a.decision];
  const answer = (choice) => async () => {
    try {
      await api(`/api/approvals/${a.id}`, { body: { choice } });
      toast('Your agent received your answer.');
    } catch (err) {
      if (err.data?.approval) { toast('This request is no longer waiting.'); return; }
      throw err;
    }
  };
  return h(`div.slip${a.decision ? '.done' : ''}`, { 'data-approval': a.id },
    h('strong', a.decision ? said : `${agentName(true)} needs your OK`), h('p', what.charAt(0).toUpperCase() + what.slice(1)), detail ? inFull(/^[A-Z][\w ()/-]{1,40}:/.test(detail) ? 'div.letter' : 'pre', detail, { open: !a.decision }) : null, // a message reads like a message, a command like a command
    a.decision ? null : h('div.row', doing('button.primary', 'OK, do it', answer('once'), 'Sending your OK…'), a.choices.includes('session') ? doing('button', 'OK for this whole chat', answer('session'), 'Sending…') : null, doing('button', 'No', answer('deny'), 'Sending…'), chat ? h('a.quiet', { href: `/chat/${chat}` }, title ? `See the chat: ${title}` : 'See the chat') : null));
}

export async function show(main, id, params) {
  if (!id) return newChat(main, params);
  // A fast reply can finish between the first read and mounting this page.
  let missed = false;
  const listening = onLive((ev) => { if (ev.chat === id || ev.type === 'back') missed = true; });
  const data = await api(`/api/conversations/${id}`).finally(listening);
  if (location.pathname !== '/chat/' + id) return {};
  const chat = data.conversation;
  const nodes = new Map();
  const slips = new Map();
  const live = new Map(); // id -> { since, status, text, el, frame }
  const queue = h('small.queue-note', { hidden: true, role: 'status' });
  const stopping = new Set();
  async function stop(m) {
    stopping.add(m.id); draw(m);
    try { await api(`/api/messages/${m.id}/stop`, { method: 'POST' }); }
    catch (err) {
      stopping.delete(m.id);
      const latest = nodes.get(m.id)?.m;
      if (latest && OPEN.includes(latest.status)) { draw(latest); oops(err); }
    }
  }
  const log = h('div.log', { role: 'log' });
  const scroller = h('div.scroll', log);
  const jump = h('button.jump', { hidden: true, onclick: () => bottom(true) }, icon('down'), 'Latest');
  const title = h('h1', chat.title);
  const nearEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
  const bottom = (smooth) => { scroller.scrollTo?.({ top: scroller.scrollHeight, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' }); jump.hidden = true; };
  const grew = (was) => { if (was) bottom(); else jump.hidden = false; };
  let follow = true;
  scroller.addEventListener('scroll', () => { follow = nearEnd(); jump.hidden = follow; }, { passive: true });
  // The activity strip, keyboard and font changes can all change the available height.
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (follow) bottom(); else jump.hidden = nearEnd();
  });
  resize?.observe(scroller);

  function draw(m) {
    const was = nearEnd();
    const working = OPEN.includes(m.status);
    const files = (m.attachments || []).map((f) => (/^image\//.test(f.mime) ? h('a', { href: `/files/${f.id}`, target: '_blank' }, h('img', { src: `/files/${f.id}`, alt: f.name, loading: 'lazy' })) : h('a.chip', { href: `/files/${f.id}`, target: '_blank' }, icon('page'), h('span', f.name))));
    let el;
    if (m.role === 'user') el = h('div.msg.me', files.length ? h('div.files', files) : null, m.content ? [h('div.bubble', m.content),
      h('button.ghost.reuse', { onclick: () => write.reuse(m.content), title: 'Copy the text into your message box' }, 'Use again')] : null);
    else {
      const body = md(m.content || '');
      if (working) live.set(m.id, { since: new Date(m.created_at), status: m.status, text: m.content || '', el: body });
      else { live.delete(m.id); stopping.delete(m.id); }
      queueNote(live, queue);
      const words = { queued: 'Next in line', waiting: 'Waiting for your OK' }[m.status] || m.progress || (m.content ? 'Writing' : 'Reading');
      const repeated = m.steps?.at(-1) === words;
      el = h(m.status === 'queued' ? 'div.msg.them.queued' : 'div.msg.them', workSteps(m, working), body,
        working ? h('div.doing', h('i.dot.live'), h(repeated ? 'span.words.sr' : 'span.words', words), h('span.clock'), stopping.has(m.id) ? h('small', 'Stopping…') : h('button.ghost', { onclick: () => stop(m) }, 'Stop')) : null,
        m.status === 'stopped' ? h('p.note', 'Stopped. Anything already done stays done.') : null,
        m.status === 'failed' ? h('div.fail', h('p', m.error || 'That did not work.'), h('button', { onclick: () => again(m) }, 'Send it again')) : null,
        !working && m.content ? h('div.tools', h('button.ghost.round', { 'aria-label': 'Copy', title: 'Copy', onclick: () => copy(m.content) }, icon('copy')), h('small', when(m.finished_at || m.created_at))) : null);
    }
    el.dataset.id = m.id;
    const old = nodes.get(m.id);
    if (old) old.el.replaceWith(el); else log.append(el);
    nodes.set(m.id, { el, m });
    for (const s of slips.values()) if (s.a.message_id === m.id) { const d = el.querySelector('.doing'); if (d) d.before(s.el); else el.append(s.el); }
    grew(was);
  }
  function drawSlip(a) {
    const el = a.state ? okSlip(a) : approvalSlip(a); // an app waits for your OK, or a file or a command does
    slips.get(a.id)?.el.remove();
    for (const old of log.querySelectorAll(`[data-ok="${a.id}"]`)) old.remove();
    slips.set(a.id, { a, el });
    const host = nodes.get(a.message_id)?.el; if (!host) return;
    const was = nearEnd(); const d = host.querySelector('.doing'); if (d) d.before(el); else host.append(el); grew(was);
  }
  function again(m) {
    const list = [...nodes.values()].map((n) => n.m);
    const q = list.slice(0, list.findIndex((x) => x.id === m.id)).reverse().find((x) => x.role === 'user');
    if (q) write.reuse(q.content);
  }
  function seen(message) {
    if (!message || document.hidden || !log.isConnected || !nodes.has(message)) return;
    api(`/api/conversations/${id}/read`, { body: { message }, quiet: true })
      .then((r) => { if (r.read) loadChats(); }).catch(() => {});
  }
  async function reload() {
    const fresh = await api(`/api/conversations/${id}`).catch(() => null);
    if (!fresh || !log.isConnected) return;
    chatChanged(fresh.conversation);
    if (fresh.messages.length) log.querySelector('.center')?.remove();
    for (const m of fresh.messages) {
      const have = nodes.get(m.id)?.m;
      if (have && !OPEN.includes(have.status) && OPEN.includes(m.status)) continue;
      if (have?.steps?.length > m.steps?.length) continue;
      if (!have || have.status !== m.status || have.content !== m.content || have.progress !== m.progress || have.steps?.length !== m.steps?.length) draw(m);
    }
    seen(fresh.conversation.unread_message_id);
    [...fresh.approvals, ...fresh.oks].forEach((a) => { const have = slips.get(a.id); if (!have || have.a.decision !== a.decision || have.a.state !== a.state) drawSlip(a); });
  }

  const write = composer({ chat: id, autofocus: true, onsent: (_id, r) => { if (r.userMessage) { log.querySelector('.center')?.remove(); if (!nodes.has(r.userMessage.id)) draw(r.userMessage); if (!nodes.has(r.reply.id)) draw(r.reply); bottom(); } loadChats(); } });
  let project = projectButton(chat);
  function chatChanged(row) {
    if (row.id !== id) return;
    Object.assign(chat, row);
    title.textContent = chat.title;
    const next = projectButton(chat);
    project.replaceWith(next); project = next;
  }
  const more = h('button.ghost.round', { 'aria-label': 'More', onclick: (e) => chatMenu(e.currentTarget, chat, finder.open) }, icon('dots'));
  const finder = chatFinder(log, more);
  fill(main, h('header.bar', h('a.button.ghost.round.only-phone', { href: '/chat', 'aria-label': 'All chats' }, icon('back')), title, project, more), finder.bar, scroller, h('div.dock', jump, queue, write));
  if (!data.messages.length) log.append(h('p.note.center', 'Say anything to start.'));
  data.messages.forEach(draw);
  seen(chat.unread_message_id);
  [...data.approvals, ...data.oks].forEach(drawSlip);
  requestAnimationFrame(() => bottom());

  const off = onLive((ev) => {
    if (ev.type === 'back') return reload();
    if (ev.chat !== id) return;
    if (ev.type === 'message') { log.querySelector('.center')?.remove(); draw(ev.message); if (ev.message.role === 'assistant' && ev.message.status === 'done') seen(ev.message.id); }
    if (ev.type === 'delta') {
      const l = live.get(ev.id); if (!l) return;
      l.text = (l.text + ev.delta).trimStart();
      if (ev.length !== l.text.length) { reload(); return; } // a piece went missing, so read it again
      l.frame ||= requestAnimationFrame(() => { l.frame = null; if (live.get(ev.id) !== l) return; const was = nearEnd(); const n = md(l.text); l.el.replaceWith(n); l.el = n; grew(was); });
    }
    if (ev.type === 'progress') { const w = nodes.get(ev.id)?.el.querySelector('.words'); if (w && ev.progress) { w.classList.remove('sr'); w.textContent = ev.progress; } }
    if (ev.type === 'status') { const n = nodes.get(ev.id); if (n) { n.m = { ...n.m, status: ev.status, progress: ev.progress, steps: ev.steps ?? n.m.steps, content: ev.steps ? '' : live.get(ev.id)?.text ?? n.m.content }; draw(n.m); } }
    if (ev.type === 'approval') drawSlip(ev.approval);
    if (ev.type === 'ok') drawSlip(ev.ok);
    if (ev.type === 'title') { chat.title = ev.title; title.textContent = ev.title; }
  });
  if (missed) reload();
  const tick = setInterval(() => { for (const [mid, l] of live) { const s = Math.round((Date.now() - l.since) / 1000); const c = nodes.get(mid)?.el.querySelector('.clock'); if (c) c.textContent = s < 8 ? '' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; } }, 1000);
  return { chatChanged, leave: () => { off(); resize?.disconnect(); write.disconnect?.(); clearInterval(tick); } };
}

function newChat(main, params) {
  const list = chatList(true);
  const write = composer({ autofocus: true, onsent: (id) => { loadChats(); go(`/chat/${id}`); } });
  const ideasBox = h('div.ideas'); const helloBox = h('div.hello'); const words = greeting();
  const drawHello = () => { const w = words(); fill(helloBox, h('span.mark.large', { class: presence().cls }, h('i')), h('h1', w.hello), h('p.lead', w.ask)); };
  const drawIdeas = () => {
    const plan = app.setup?.plan;
    const ideas = [
      ['What can you do for me this week?', 'What can you do for me this week? Look at what you know about me first.'],
      ['What’s on my list?', 'What’s on my list right now, and what would you do first?'],
      app.setup?.steps.find((s) => s.key === 'history')?.works ? ['What have I been going around in circles on?', 'Look through my library. What have I been going around in circles on lately?'] : ['Interview me', 'Interview me so you know me better. Ten short questions, one at a time. Save what matters.'],
      !app.setup?.steps.find((s) => s.key === 'job')?.done
        ? [`Prepare “${plan?.firstJob?.title || 'my first job'}”`, `Help me describe my first job${plan?.firstJob?.oneJob ? ', ' + plan.firstJob.oneJob : ''}. Ask what needs my approval, then send me to “Give it a real job” in Setup, to build and test it with one builder, Codex or Claude Code.`]
        : ['Take something off my plate', 'Help me plan the next job for my builder. Ask what I need and what must wait for my approval.'],
    ];
    const ready = capabilities(app.setup?.steps);
    fill(ideasBox, ready ? h('p.note', ready) : null, ideas.map(([label, text]) => h('button', { onclick: () => write.write(text) }, label)));
  };
  fill(main, h('div.scroll', h('div.wrap.fresh', helloBox, ideasBox, h('div.only-phone', h('h2', 'Chats'), list.input, list.rows), h('a.quiet.only-phone', { href: '/chat?archived=1' }, 'Archived chats'))), h('div.dock', write));
  list.refresh(); drawHello(); drawIdeas();
  const off = onLive((ev) => { if (['chats-loaded', 'title'].includes(ev.type)) list.refresh(); if (ev.type === 'setup-loaded') { drawHello(); drawIdeas(); } });
  if (params.has('search')) setTimeout(() => {
    if (document.querySelector('.frame.collapsed')) document.querySelector('.divider-toggle')?.click();
    const search = matchMedia('(max-width: 860px)').matches ? list.input : document.querySelector('.side .chat-search');
    search?.focus(); search?.scrollIntoView({ block: 'center' });
  }, 0);
  if (params.get('archived')) archive();
  const say = params.get('say') || '';
  if (params.get('with')) api(`/api/shelf/${encodeURIComponent(params.get('with'))}`).then((x) => {
    history.replaceState({}, '', '/chat');
    if (x.url) { write.into(x.project_id); write.write(`${x.title}: ${x.url}\n\n${say}`); } else { write.give(x, x.project_id); write.write(say); }
  }).catch(oops); else if (say) write.write(say);
  return { leave: () => { off(); write.disconnect?.(); } };
}

async function archive() {
  const rows = h('div.rows');
  dialog("Archived chats", rows, { wide: true });
  const draw = async () => {
    const list = await api('/api/conversations?archived=1');
    fill(rows, list.length ? list.map((c) => h('div.item', h('span.grow', c.title), h('small', when(c.archived_at)),
      h('button', { onclick: async () => { await api(`/api/conversations/${c.id}`, { method: 'PATCH', body: { archived: false } }).catch(oops); loadChats(); draw(); } }, 'Restore'),
      h('button.bad', { onclick: async () => { if (await confirmBox('Delete this chat for good?', `“${c.title}” will be gone. This cannot be undone. Its files stay in your Library.`, 'Delete it', { danger: true })) { await api(`/api/conversations/${c.id}`, { method: 'DELETE' }).catch(oops); draw(); } } }, 'Delete'))) : h('p.note', 'Nothing archived.'));
  };
  await draw().catch(oops);

}
