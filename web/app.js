{
const E = Engine, F = E.FIELDS, $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const blank = { f: null, dropped: [], how: '', draft: null, offer: null, picked: null, extras: [], done: '', log: [], chosen: '', note: '', asks: 0, sent: '', busy: '', rev: 0, human: false };
const fresh = d => ({ ...blank, id: 'd' + d.crmId, reply: '', channel: 'Заявка', ...d, log: [], msgs: d.text ? [{ from: 'client', text: d.text }] : [], lastId: 0, loaded: false });
const ownBlank = () => ({ ...blank, id: 'own', name: 'Своя заявка', channel: 'Вручную', topic: 'Введите любой текст', text: '', reply: '', msgs: [], log: [], extras: [], loaded: true });
let S = { cur: '', mode: 'yandex', reqs: [], typed: {} };
let ready = false, svc = null, claude = null, downloads = null, catalog = [], skipped = null, hintTimer;

const cur = () => S.reqs.find(r => r.id === S.cur);
const clientText = r => r.msgs.filter(m => m.from === 'client').map(m => m.text).join('\n');
const say = t => { $('#live').textContent = t; clearTimeout(hintTimer); hintTimer = setTimeout(() => $('#live').textContent = '', 3500); };

// Состояние заявки каждый раз вычисляется из профиля, поэтому правка поля сразу меняет подбор.
function view(r) {
  if (!r.f) return { step: 0 };
  const p = E.val(r.f), esc_ = E.escalation(p), miss = E.missing(p);
  if (esc_.length) return { step: 1, p, miss, special: esc_ };
  if (miss.must.length) return { step: 1, p, miss };
  const res = E.match(p, catalog), picks = res.picks.filter(c => !r.picked || r.picked.includes(c.m.id));
  return { step: r.offer ? 3 : 2, p, miss, res, picks };
}
function status(r) {
  const v = view(r);
  if (r.done) return r.done;
  if (r.busy) return 'Помощник работает';
  if (!r.f) return 'Новая';
  if (v.special) return 'Нужен специалист';
  if (v.miss.must.length) return r.draft != null ? 'Нужен менеджер' : waiting(r) || r.msgs.at(-1).from === 'shop' ? 'Ждём ответ клиента' : 'Не хватает данных';
  return !v.res.picks.length ? 'Нет подходящих' : r.offer ? 'Ждёт утверждения' : 'Модели подобраны';
}
const NEEDS = ['Нужен специалист', 'Нужен менеджер', 'Не хватает данных', 'Нет подходящих', 'Ждёт утверждения']; // здесь ход за менеджером
const pause = ms => new Promise(f => setTimeout(f, ms));
const alive = r => S.reqs.includes(r); // заявку могли начать заново, пока помощник ждал

/* ---------- Действия ---------- */
// В демо-режиме YandexGPT не вызывается: данные ищут правила, тексты собираются по шаблонам, и это видно на экране.
const model = () => S.mode === 'claude' ? claude : svc.sample;
const aiName = () => S.mode === 'claude' ? 'Claude' : 'YandexGPT';
async function withAI(r, label, run, fallback) {
  const sample = model(); r.busy = `${aiName()}${sample ? '' : ' (демо)'} ${label}`; render(r);
  try { if (!sample) { await pause(1000); return fallback(); } return await run(sample); }
  catch (e) { tell(r, `${aiName()} не ответил, использованы правила. ${e?.code ? '' : e?.message || ''}`); return fallback(); }
  finally { r.busy = ''; }
}
const tell = (r, t) => { if (r === cur()) say(t); };
const crmError = e => say(e.message || 'Битрикс24 не отвечает.');
const crmName = () => svc.live ? 'Битрикс24' : 'Битрикс24, демо';
const addLog = (r, t) => r.log.push({ at: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), t });
// Имя клиента в YandexGPT не передаём: подставляем его в готовый текст.
const TOKEN = 'ИМЯ_КЛИЕНТА', alias = r => S.mode === 'claude' ? r.name : TOKEN, unalias = (t, r) => typeof t === 'string' ? t.replaceAll(TOKEN, r.name) : t;
const profileText = r => Object.entries(E.val(r.f)).map(([k, v]) => `${F[k].label}: ${F[k].options ? F[k].options[v] : E.dec(v) + ' ' + F[k].unit}`).join('\n');
async function comment(r, title, text) {
  if (!r.crmId) return true;
  try { await svc.crm('comment', { id: r.crmId, text: `${title}\n\n${text}` }); addLog(r, `Комментарий: ${title.toLowerCase()}`); return true; } catch (e) { crmError(e); return false; }
}
// Отправляет сообщение клиенту. Возвращает пустую строку или причину, почему оно не ушло.
async function deliver(r, text) {
  if (!r.crmId) return '';
  try { const x = await svc.crm('say', { id: r.crmId, text }); if (x.sent) { r.lastId = Math.max(r.lastId, x.id); remember(r, x.id); return ''; } return x.reason; } catch (e) { return e.message; }
}
// Номера своих сообщений помним между запусками, чтобы отличать их от сообщений менеджера.
const memory = () => { try { return JSON.parse(localStorage.getItem('assistant-sent')) || {}; } catch { return {}; } };
function remember(r, id) { if (svc.live) try { const m = memory(); (m[r.crmId] ||= []).push(id); localStorage.setItem('assistant-sent', JSON.stringify(m)); } catch { /* без памяти помощник просто осторожнее */ } }
const opening = new Map();
const open = r => { if (r.loaded || !r.crmId) return; if (!opening.has(r)) opening.set(r, load(r)); return opening.get(r); };
async function load(r) {
  try {
    const c = await svc.crm('chat', { id: r.crmId });
    if (c.messages.length) { r.msgs = c.messages.map(({ from, text }) => ({ from, text })); r.lastId = c.messages.at(-1).id; r.channel = c.channel;
      const own = memory()[r.crmId] || [], shop = c.messages.filter(m => m.from === 'shop');
      if (svc.live) { r.msgs = c.messages.map(m => ({ from: m.from === 'shop' && own.includes(m.id) ? 'bot' : m.from, text: m.text })); r.asks = shop.filter(m => own.includes(m.id)).length; r.human = shop.some(m => !own.includes(m.id)); }
    }
    else if (!r.msgs.length) r.msgs = [{ from: 'client', text: r.topic }];
    r.chat = !!c.chatId; r.loaded = true;
  } catch (e) { if (!r.msgs.length) r.msgs = [{ from: 'client', text: r.topic }]; r.loaded = true; r.auto = false; crmError(e); }
  render(r);
}
// Помощник ведёт заявку сам: разбор, вопросы, подбор, черновик предложения. Продолжает с того места, где остановился.
async function auto(r) {
  await open(r); if (!alive(r) || r.busy || r.done || !r.auto) return;
  if (!r.f) return parse(r);
  if (waiting(r)) return demoReply(r);
  if (!r.offer) return makeOffer(r);
}
// Имитация: клиент отвечает через несколько секунд. С настоящим Битрикс24 ответ приходит из чата.
async function demoReply(r) {
  if (svc.live || !r.reply || r.replied) return;
  await pause(3500); if (!alive(r) || r.replied || r.busy || !waiting(r)) return;
  r.replied = true; await answer(r, r.reply);
}
// Раз в 20 секунд ищем новые заявки и ответы клиентов в чатах.
let polling = false;
async function poll() {
  if (!svc?.live || polling) return; polling = true;
  try {
    const known = new Set(S.reqs.map(q => q.crmId)), added = (await svc.crm('requests')).filter(d => !known.has(d.crmId)).map(fresh);
    if (added.length) { S.reqs.unshift(...added); renderInbox(); for (const q of added.filter(q => q.auto)) await auto(q); }
    for (const r of S.reqs.filter(q => q.crmId && q.chat && q.f && !q.done && !q.busy && q.msgs.at(-1).from !== 'client')) {
      const c = await svc.crm('chat', { id: r.crmId }), news = c.messages.filter(m => m.id > r.lastId && m.from === 'client');
      if (!news.length || r.busy) continue;
      r.lastId = c.messages.at(-1).id; r.msgs.push(...news.map(({ from, text }) => ({ from, text }))); await parse(r);
    }
  } catch { /* проверим в следующий раз */ } finally { polling = false; }
}
async function parse(r) {
  const text = clientText(r);
  const got = await withAI(r, 'читает письмо', async sample => {
    const x = E.verifyFields(await sample.json(Prompts.extractPrompt(text), { cache: false }), text);
    return { ...x, how: `Разобрал ${aiName()}, цитаты сверены с письмом` };
  }, () => ({ fields: E.parseByRules(text), dropped: [], how: 'Имитация YandexGPT: данные нашли правила, без обращения к модели' }));
  const manual = Object.fromEntries(Object.entries(r.f || {}).filter(([, x]) => x.src === 'manager'));
  Object.assign(r, { f: { ...got.fields, ...manual }, dropped: got.dropped, how: got.how, offer: null, picked: null, draft: null, note: '', done: '', chosen: '' });
  makeDraft(r); render(r);
  const v = view(r);
  if (!v.special && v.miss.must.length && r.draft == null && !r.human && !waiting(r)) return ask(r); // не вмешиваемся, если с клиентом говорит менеджер или вопрос уже задан
  return makeOffer(r);
}
const waiting = r => r.msgs.at(-1)?.from === 'bot';
function makeDraft(r) {
  const v = view(r);
  if (v.special) r.draft = E.specialistText(r.name);
  else if (!v.miss.must.length) r.draft = v.res.picks.length ? null : E.noMatchText(r.name, v.res);
  else r.draft = r.asks >= E.MAX_ASKS ? E.clarifyTemplate(r.name, v.miss, 1) : null;
}
// Помощник сам отправляет вопросы клиенту. Менеджер подключается, если ответа по сути нет после MAX_ASKS сообщений.
async function ask(r) {
  const v = view(r), round = r.asks, keys = E.askKeys(v.miss, round), tpl = E.clarifyTemplate(r.name, v.miss, round);
  const text = await withAI(r, 'пишет клиенту', async sample => {
    const dialog = r.msgs.map(m => `${m.from === 'client' ? 'Клиент' : 'Магазин'}: ${m.text}`).join('\n\n');
    const x = await sample(Prompts.clarifyPrompt(alias(r), dialog, keys.map(k => F[k].ask), round), { cache: false });
    const text = unalias(x.text, r), bad = x.truncated ? 'текст оборван' : /ИМЯ_/i.test(text) ? 'ошибка в имени' : E.guardQuestions(text, v.p, keys.length);
    if (bad) tell(r, `Сообщение ${aiName()} не прошло проверку (${bad}). Взят шаблон.`);
    return bad ? tpl : text.trim();
  }, () => tpl);
  if (!alive(r)) return;
  r.asks++;
  r.note = await deliver(r, text);
  if (r.note) r.draft = text; // не ушло: сообщение остаётся менеджеру
  else { r.msgs.push({ from: 'bot', text }); if (r.crmId) addLog(r, 'Вопросы отправлены в чат клиента'); }
  render(r);
  return demoReply(r);
}
async function send(r) {
  const v = view(r), text = r.draft, hand = v.special || v.res;
  if (r.crmId && !r.note) { r.note = await deliver(r, text); if (r.note) { say(`Сообщение не ушло: ${r.note}.`); return render(); } addLog(r, 'Сообщение менеджера отправлено'); }
  if (hand) await comment(r, 'Нужен специалист по подбору', [...(v.special || ['Нет модели, которая проходит по всем условиям']), '', profileText(r)].join('\n'));
  r.note = '';
  r.msgs.push({ from: 'shop', text: r.draft });
  r.draft = null; r.done = v.special || v.res ? 'Передано специалисту' : '';
  render(r);
}
async function answer(r, text) {
  if (!text.trim()) { render(); return say('Напишите ответ клиента.'); }
  r.msgs.push({ from: 'client', text: text.trim() }); delete S.typed.reply; await parse(r);
}
async function makeOffer(r) {
  const { p, picks } = view(r), rev = r.rev; if (!picks?.length) return;
  const tpl = E.proposalTemplate(r.name, p, picks);
  const offer = await withAI(r, 'готовит предложение', async sample => {
    const facts = { client: Object.fromEntries(Object.entries(p).map(([k, x]) => [F[k].label, F[k].options ? F[k].options[x] : x])), models: picks.map(c => ({ id: c.m.id, name: c.m.name, type: TYPE[c.m.type], note: c.m.note, seat_cm: c.seat, total_width_cm: c.width, max_user_weight_kg: c.m.load, chair_weight_kg: c.m.weight, folds: c.m.fold, tyres: c.m.tyres, ...(c.m.range ? { range_km: c.m.range } : {}) })) };
    const x = await sample.json(Prompts.proposalPrompt(alias(r), clientText(r), facts), { cache: false }) || {};
    const o = { why: {}, notes: [], by: 'ai' }, take = (t, allow, def, where) => { t = unalias(t, r); const bad = /ИМЯ_/i.test(t) ? 'ошибка в имени' : E.guardText(t, allow); if (bad) o.notes.push(`${where}: ${bad}`); return bad ? def : t.trim(); };
    const every = [picks.length, ...picks.flatMap(c => E.allowedNumbers(p, c))];
    o.intro = take(x.intro, every, tpl.intro, 'вступление'); o.closing = take(x.closing, every, tpl.closing, 'концовка');
    for (const c of picks) o.why[c.m.id] = take(x.why?.[c.m.id], E.allowedNumbers(p, c), tpl.why[c.m.id], c.m.name);
    return o;
  }, () => ({ ...tpl, notes: [], by: 'rules' }));
  if (rev !== r.rev) { render(r); return makeOffer(r); } // менеджер успел изменить данные: собираем заново
  r.offer = offer; r.no = r.no || offerNo(r); r.done = ''; render(r);
}
// Одно подтверждение: предложение уходит клиенту в чат и записывается в сделку.
const canSend = r => !svc.live || !!r.crmId && svc.status.crm.send;
async function approve(r) {
  const text = offerText(r); let fail = '';
  if (canSend(r) && r.sent !== text) { // при повторе после сбоя записи второй раз клиенту не пишем
    fail = await deliver(r, text);
    if (!fail) { r.sent = text; r.msgs.push({ from: 'shop', text }); if (r.crmId) addLog(r, 'Предложение отправлено в чат клиента'); }
  }
  if (r.crmId && !await comment(r, `Коммерческое предложение № ${r.no}`, `${text}\n\nДанные клиента\n${profileText(r)}`)) return render(r);
  r.done = 'Предложение утверждено'; render(r);
  tell(r, fail ? `Клиенту не ушло: ${fail}. Скопируйте текст и отправьте сами.` : canSend(r) ? `Предложение отправлено клиенту${svc.live ? '' : ' (имитация)'}.` : 'Предложение утверждено. Скопируйте текст и отправьте клиенту.');
}
async function choose(r, id) {
  const m = catalog.find(x => x.id === id);
  try { const x = await svc.crm('choose', { id: r.crmId, productId: m.productId }); r.chosen = m.name; r.done = 'Клиент выбрал модель'; addLog(r, `Товар добавлен в сделку: ${m.name}, ${E.money(x.price)}`); } catch (e) { crmError(e); }
  render(r);
}
function offerNo(r) { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${z(d.getDate())}${z(d.getMonth() + 1)}-${r.crmId || 1}`; }

/* ---------- Предложение: текст и файл ---------- */
const extras = p => svc.live ? [] : ACCESSORIES.filter(a => a.when(p)); // аксессуары пока только в условном каталоге
const extrasOf = (r, p) => extras(p).filter(a => r.extras.includes(a.id));
const spec = c => `${TYPE[c.m.type]}, сиденье ${c.seat} см, общая ширина ${c.width} см, до ${c.m.load} кг, вес коляски ${E.dec(c.m.weight)} кг${c.m.range ? `, запас хода ${c.m.range} км` : ''}`;
const term = c => c.m.days == null ? 'Срок уточнит менеджер' : c.m.days ? `Под заказ, ${c.m.days} дн.` : 'В наличии';
const certNote = p => p.cert === 'yes' ? 'Сертификат СФР: проверим, соответствует ли модель вашей ИПРА, и какую сумму он покроет. Если цена выше номинала, разницу можно доплатить.' : '';
function offerText(r) {
  const { p, picks } = view(r), o = r.offer, ex = extrasOf(r, p);
  return [o.intro, ...picks.map((c, i) => `${i + 1}. ${c.m.name}: ${E.money(c.m.price)}\n${o.why[c.m.id]}\n${spec(c)}. ${term(c)}.`),
    ex.length ? 'Дополнительно:\n' + ex.map(a => `– ${a.name}: ${E.money(a.price)}`).join('\n') : '', certNote(p), o.closing].filter(Boolean).join('\n\n');
}
function sheet(r, edit) {
  const { p, picks } = view(r), o = r.offer, ex = extrasOf(r, p), ed = k => edit ? ` contenteditable="true" role="textbox" aria-label="Текст, можно изменить" data-edit="${k}"` : '';
  return `<article class="sheet"><header><div><b>Коммерческое предложение</b>№ ${esc(r.no)} для клиента: ${esc(r.name)}</div><div>${esc(svc.status.shop || 'Магазин ТСР')}${svc.live ? '' : ' (демо)'}<br>${new Date().toLocaleDateString('ru-RU')}</div></header>
  <p${ed('intro')}>${esc(o.intro)}</p>
  ${picks.map(c => `<div class="offer">${chairSvg(c.m.type)}<div><h3>${esc(c.m.name)}</h3><p${ed('why.' + c.m.id)}>${esc(o.why[c.m.id])}</p><small>${esc(spec(c))}</small></div><div><div class="price">${E.money(c.m.price)}</div><small>${term(c)}</small></div></div>`).join('')}
  ${ex.length ? `<div class="extra"><h3>Дополнительно</h3><ul>${ex.map(a => `<li>${a.name}, ${E.money(a.price)}. ${a.why}</li>`).join('')}</ul></div>` : ''}
  <div class="extra">${certNote(p) ? `<p>${certNote(p)}</p><br>` : ''}<p${ed('closing')}>${esc(o.closing)}</p></div>
  <p class="fine">Цены указаны за одну штуку, без доставки. ${svc.live ? '' : 'Условный каталог, предложение не является офертой.'}</p></article>`;
}
// Файл самостоятельный: свои стили, без внешних ссылок, готов к печати в PDF.
const FILE_CSS = `*{box-sizing:border-box}body{margin:auto;max-width:860px;padding:32px 24px;font:16px/1.5 "Golos Text",Arial,sans-serif;color:#121a26;background:#fff}p,h3,ul{margin:0}
.sheet{border-top:6px solid #ffbb00;padding-top:24px}header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 24px;margin-bottom:18px;font-size:14px}header b{display:block;font-size:24px}
.offer{display:grid;grid-template-columns:120px 1fr auto;gap:18px;padding:16px 0;border-top:1px solid #cfd6e0;break-inside:avoid}.offer svg{width:120px;height:96px;color:#1d2e56}.price{font-size:22px;font-weight:700;white-space:nowrap}small{display:block;color:#4c586a;font-size:14px;margin-top:4px}
.offer:first-of-type{margin-top:18px}.extra{border-top:1px solid #cfd6e0;padding:14px 0}.extra ul{padding-left:20px}.fine{font-size:13px;color:#4c586a;margin-top:14px}
@media(max-width:520px){.offer{grid-template-columns:1fr}}@media print{body{padding:0}}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}`;
async function saveFile(r) {
  const html = `<!DOCTYPE html><html lang="ru" data-theme="light"><head><meta charset="utf-8"><title>Предложение ${esc(r.no)}</title><style>${FILE_CSS}</style></head><body>${sheet(r, false)}</body></html>`;
  const name = `predlozhenie-${r.no}.html`;
  try {
    if (downloads) await downloads.save({ filename: name, data: html });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = name; a.click(); URL.revokeObjectURL(a.href); }
    say('Файл готов. Чтобы получить PDF, откройте его и выберите «Печать».');
  } catch { say('Файл не сохранён.'); }
}

/* ---------- Отрисовка ---------- */
function mark(text, r) { // подсвечиваем цитаты, на которых держатся поля профиля
  let h = esc(text);
  const qs = [...new Set(Object.values(r.f || {}).map(x => x.q).filter(q => q && q.length > 1))].sort((a, b) => b.length - a.length);
  if (!qs.length) return h;
  const re = new RegExp(qs.map(q => esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  return h.replace(re, m => `<mark>${m}</mark>`);
}
function field(k, r, v) {
  const f = F[k], x = r.f[k], need = v.miss.must.includes(k), id = 'f-' + k;
  const ctl = f.options ? `<select id="${id}" data-f="${k}"><option value="">не указано</option>${Object.entries(f.options).map(([o, t]) => `<option value="${o}"${x?.v === o ? ' selected' : ''}>${t}</option>`).join('')}</select>`
    : `<input id="${id}" data-f="${k}" inputmode="decimal" placeholder="не указано" value="${esc(x ? E.dec(x.v) : '')}">`;
  const src = need ? 'Нужно уточнить' : !x ? '' : x.src === 'manager' ? 'Указал менеджер' : `«${esc(x.q)}»${x.warn ? ' <span class="warn">сверьте число</span>' : ''}`;
  return `<div class="${need ? 'need' : ''}"><label for="${id}">${f.label}${f.unit ? ', ' + f.unit : ''}</label>${ctl}<small>${src}</small></div>`;
}
const btn = (act, text, cls = '', off = false) => `<button data-act="${act}" class="${cls}"${off || cur().busy ? ' disabled' : ''}>${text}</button>`;

function renderChat(r, v) {
  if (r.id === 'own' && !r.text) return `<h2>Своя заявка</h2><p class="note">Вставьте письмо клиента или придумайте его. Не вводите настоящие имена и контакты.</p>
    <label for="own-name">Имя клиента</label><input id="own-name" value="${esc(S.typed['own-name'] || 'Клиент')}"><br><br>
    <label for="own-text">Текст заявки</label><textarea id="own-text" rows="8" placeholder="Нужна коляска для папы, вес 90 кг…">${esc(S.typed['own-text'])}</textarea><div class="row">${btn('own', 'Разобрать заявку', 'go')}</div>`;
  const wait = r.f && !r.done && r.msgs.at(-1)?.from !== 'client', typing = !svc.live && r.reply && !r.replied;
  return `<h2>${esc(r.topic)}</h2>${r.msgs.map(m => `<div class="msg ${m.from}"><small>${m.from === 'client' ? `${esc(r.name)}, ${esc(r.channel)}` : m.from === 'bot' ? `AI-помощник, отправлено ${r.crmId ? 'в чат' : 'автоматически'}` : 'Менеджер'}</small>${m.from === 'client' ? mark(m.text, r) : esc(m.text)}</div>`).join('')}
  ${wait && typing ? '<p class="note" role="status"><span class="busy"></span>Клиент отвечает (имитация)…</p>' : wait ? `<label for="reply">${svc.live && r.crmId ? 'Ответ клиента не из чата' : 'Ответ клиента (имитация)'}</label><textarea id="reply" rows="6">${esc(S.typed.reply ?? (r.replied ? '' : r.reply))}</textarea><div class="row">${btn('reply', svc.live && r.crmId ? 'Добавить ответ' : 'Получить ответ', 'go')}</div>` : ''}
  ${!svc.live && r.f || r.id === 'own' ? `<div class="row">${btn('reset', r.id === 'own' ? 'Другая заявка' : 'Показать заново')}</div>` : ''}
  ${r.crmId ? `<div class="crm"><h3>Сделка № ${r.crmId} <span class="tag">${crmName()}</span></h3>${r.log.length ? `<ul>${r.log.map(x => `<li><time>${x.at}</time> ${esc(x.t)}</li>`).join('')}</ul>` : '<p class="note">Здесь появится всё, что помощник запишет в сделку.</p>'}</div>` : ''}`;
}
function renderWork(r, v) {
  if (r.id === 'own' && !r.text) return '<h2>Помощник ждёт заявку</h2><p class="note">После разбора здесь появятся данные клиента, вопросы или подходящие модели.</p>';
  const names = ['Данные', 'Вопросы', 'Подбор', 'Предложение'];
  const doneTo = v.step === 0 ? 0 : v.step === 1 ? 1 : v.step === 2 ? 2 : r.done ? 4 : 3;
  let h = `<ol class="steps">${names.map((n, i) => `<li class="${i < doneTo ? 'done' : i === doneTo ? 'now' : ''}"${i === doneTo ? ' aria-current="step"' : ''}>${n}</li>`).join('')}</ol>`;
  const wait = r.busy ? `<p class="row" role="status"><span><span class="busy"></span>${r.busy}…</span></p>` : '';
  if (!r.f) return h + `<div class="block"><h2>Новая заявка</h2><p class="note">${r.auto || r.busy ? 'Помощник сам найдёт в письме вес, мерки, условия и бюджет, спросит клиента о недостающем и подготовит предложение.' : 'Эта сделка создана давно, поэтому помощник не пишет клиенту без вашей команды.'}</p>${r.auto || r.busy ? '' : btn('parse', 'Разобрать заявку', 'go')}${wait}</div>`;
  if (r.offer && v.picks?.length && !r.done) h += `<div class="ready"><b>Предложение готово.</b> Проверьте его и утвердите.<button data-act="goto" class="go">Перейти к предложению</button></div>`;

  h += `<div class="block"><h2>Что известно о клиенте</h2><p class="note">${esc(r.how)}. Под каждым полем фраза из письма, любое значение можно исправить.${r.dropped.length ? ` <span class="warn">Не подтверждено цитатой и отброшено: ${esc(r.dropped.join(', '))}.</span>` : ''}</p>
    <div class="fields">${Object.keys(F).filter(k => !['age', 'active', 'posture'].includes(k) || r.f[k]).map(k => field(k, r, v)).join('')}</div>${wait}</div>`;

  if (v.special) h += `<div class="block"><h2>Передать специалисту</h2><div class="alert"><b>Помощник не подбирает модель сам.</b><ul>${v.special.map(t => `<li>${t}</li>`).join('')}</ul></div>${draftBox(r, 'Отправить клиенту и передать заявку')}</div>`;
  else if (v.miss.must.length) {
    const left = v.miss.must.map(k => F[k].label.toLowerCase()).join(', ');
    h += '<div class="block">' + (r.draft != null && r.note ? `<h2>Вопросы не отправлены</h2><p class="note"><span class="warn">Причина: ${esc(r.note)}.</span> Скопируйте текст и отправьте клиенту сами.</p>${draftBox(r, 'Отметить отправленным')}`
      : r.draft != null ? `<h2>Нужна помощь менеджера</h2><p class="note">Помощник спросил ${E.MAX_ASKS} раза, но ответа всё ещё нет: ${left}. Напишите или позвоните клиенту сами.</p>${draftBox(r, 'Отправить от менеджера')}`
      : waiting(r) || r.busy || r.msgs.at(-1).from === 'shop' ? `<h2>${waiting(r) ? 'Помощник спросил клиента' : 'Помощник уточняет данные'}</h2><p class="note">Ждём: ${left}. Когда клиент ответит, подбор и предложение появятся сами. Известное значение можно вписать выше.</p>`
      : `<h2>Не хватает данных</h2><p class="note">Нужны: ${left}.</p>${btn('ask', 'Спросить клиента', 'go')}`) + '</div>';
  }
  else {
    const res = v.res;
    h += `<div class="block"><h2>${res.picks.length ? `Подобрано ${res.picks.length} из ${res.total} моделей каталога` : 'Подходящих моделей нет'}</h2>`;
    if (res.picks.length) h += `<div class="picks">${res.picks.map((c, i) => `<div class="pick ${i ? '' : 'best'}"><div class="pic">${chairSvg(c.m.type)}</div><div class="in"><span class="role">${c.role}</span><h3>${esc(c.m.name)}</h3><div class="price">${E.money(c.m.price)}</div><ul>${E.reasons(c, v.p).map(t => `<li>${esc(t)}</li>`).join('')}<li>${term(c)}</li></ul><label><input type="checkbox" id="pk-${c.m.id}" data-pick="${c.m.id}"${v.picks.includes(c) ? ' checked' : ''}> В предложение</label></div></div>`).join('')}</div>`;
    else h += `<div class="alert"><b>Помощник не предлагает неподходящую коляску.</b> ${res.near.length ? 'Ближе всего эти модели, им мешает одно условие:' : 'Обсудите условия со специалистом.'}<ul>${res.near.slice(0, 3).map(c => `<li>${esc(c.m.name)}: ${c.fails[0].t}</li>`).join('')}</ul></div>${draftBox(r, 'Отправить клиенту и передать заявку')}`;
    h += `<details><summary>Почему не выбраны остальные (${res.total - res.picks.length})</summary><ul>${res.rest.map(c => `<li><b>${esc(c.m.name)}</b>: подходит, но хуже отвечает условиям клиента</li>`).join('')}${res.rejected.map(c => `<li><b>${esc(c.m.name)}</b>: ${c.fails.map(f => f.t).join('; ')}</li>`).join('')}</ul></details>`;
    if (res.picks.length) h += `<div class="row">${extras(v.p).map(a => `<label class="row" style="margin:0"><input type="checkbox" id="ex-${a.id}" data-extra="${a.id}"${r.extras.includes(a.id) ? ' checked' : ''}> ${a.name}, ${E.money(a.price)}</label>`).join('')}</div><div class="row">${btn('offer', r.offer ? 'Составить заново' : 'Составить предложение', r.offer ? '' : 'go', !v.picks.length)}</div>`;
    h += '</div>';
    if (r.offer && v.picks.length) h += `<div class="block" id="offer"><h2>Предложение клиенту</h2><p class="note">${r.offer.by === 'ai' ? 'Пояснения написал ИИ. Цены и характеристики подставлены из каталога.' : 'Имитация YandexGPT: текст собран по шаблону. Цены и характеристики из каталога.'} Абзацы можно править прямо в листе.${r.offer.notes.length ? ` <span class="warn">Проверка заменила фрагменты шаблоном (${esc(r.offer.notes.join('; '))}).</span>` : ''}</p>${sheet(r, true)}
      <div class="row">${r.done ? '<b>Утверждено менеджером</b>' : btn('approve', canSend(r) ? 'Утвердить и отправить клиенту' : r.crmId ? 'Утвердить и записать в сделку' : 'Утвердить', 'go')}${btn('copy', 'Скопировать текст письма')}${btn('save', 'Скачать предложение')}</div>${r.done && r.crmId ? r.chosen ? `<p class="row"><b>В сделке: ${esc(r.chosen)}</b></p>` : `<div class="row"><span>Что выбрал клиент?</span>${v.picks.map(c => `<button data-choose="${c.m.id}"${r.busy ? ' disabled' : ''}>${esc(c.m.name)}</button>`).join('')}</div>` : ''}</div>`;
  }
  return h;
}
const draftBox = (r, label) => r.draft == null ? (r.busy ? '' : `<p class="note">${r.done ? 'Письмо в переписке, заявка передана.' : 'Письмо отправлено, ждём ответ клиента.'}</p>`)
  : `<label for="draft">Черновик письма</label><textarea id="draft" rows="11">${esc(r.draft)}</textarea><div class="row">${btn('send', label, 'go')}</div>`;

function renderInbox() {
  const sx = $('#inbox').scrollLeft;
  $('#inbox').innerHTML = S.reqs.map(q => { const t = status(q); return `<button data-req="${q.id}" aria-current="${q.id === S.cur}"><b>${esc(q.name)}</b>${esc(q.topic)}<small><span class="${NEEDS.includes(t) ? 'todo' : ''}">${t}</span></small></button>`; }).join('') + (S.reqs.some(q => q.id === 'own') ? '' : '<button data-req="own"><b>Своя заявка</b>Введите любой текст<small>Попробовать</small></button>');
  $('#inbox').scrollLeft = sx; $('#mode').disabled = S.reqs.some(q => q.busy);
}
// Заявки, которые идут в фоне, меняют только список: открытую заявку не перерисовываем, чтобы не сбить ввод.
function render(only) {
  if (!ready) return;
  if (only && only !== cur()) return renderInbox();
  if (!cur()) S.cur = S.reqs[0]?.id || (S.reqs.push(ownBlank()), 'own');
  const r = cur(), v = view(r), foc = document.activeElement?.id;
  renderInbox();
  $('#chat').innerHTML = renderChat(r, v); $('#work').innerHTML = renderWork(r, v);
  $('#mode').innerHTML = `<option value="yandex">YandexGPT${svc.sample ? '' : ' (демо)'}</option>${claude ? '<option value="claude">Claude (живая модель)</option>' : ''}`;
  $('#mode').value = S.mode === 'claude' && claude ? 'claude' : 'yandex';
  $('#source').innerHTML = svc.live ? `<b>${esc(svc.status.crm.host)}</b><br>${svc.status.crm.send ? 'Сообщения уходят клиентам' : 'Клиентам ничего не отправляется'}` : '<b>Демо</b><br>Сделки и каталог вымышлены';
  const parts = [svc.live ? '' : 'Битрикс24', S.mode === 'claude' && claude || svc.sample ? '' : 'YandexGPT'].filter(Boolean);
  $('#demo').hidden = !parts.length; $('#demo').textContent = `Демо-режим: ${parts.join(' и ')} ${parts.length > 1 ? 'имитируются' : 'имитируется'}, настоящего подключения нет.`;
  $('#foot').textContent = svc.live ? 'Каталог и заявки получены из Битрикс24.' : 'Клиенты, каталог и цены вымышлены, письма никуда не отправляются.';
  $('#skip').innerHTML = skipped && (skipped.absent.length || skipped.list.length) ? `<details><summary>${skipped.absent.length ? 'Каталог не готов к подбору' : `Товаров без нужных характеристик: ${skipped.list.length}`}</summary>${skipped.absent.length ? `<p>Добавьте в Битрикс24 свойства товара: ${esc(skipped.absent.join(', '))}.</p>` : `<ul>${skipped.list.map(x => `<li>${esc(x.name)}: ${esc(x.missing.join(', '))}</li>`).join('')}</ul>`}</details>` : '';
  if (foc) document.getElementById(foc)?.focus({ preventScroll: true });
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.req) {
    if (b.dataset.req === 'own' && !S.reqs.some(q => q.id === 'own')) S.reqs.push(ownBlank());
    S.cur = b.dataset.req; delete S.typed.reply; render(); return open(cur());
  }
  const r = cur(), a = b.dataset.act;
  if (a === 'goto') return $('#offer').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  if (r.busy) return;
  if (b.dataset.choose) { b.disabled = true; return choose(r, b.dataset.choose); }
  if (a) b.disabled = true;
  if (a === 'parse') { r.auto = true; await open(r); parse(r); }
  if (a === 'own') {
    const t = $('#own-text').value.trim(); if (!t) { b.disabled = false; return say('Введите текст заявки.'); }
    Object.assign(r, ownBlank(), { name: $('#own-name').value.trim() || 'Клиент', topic: 'Своя заявка', text: t, msgs: [{ from: 'client', text: t }] }); parse(r);
  }
  if (a === 'send') { if (!r.draft.trim()) { b.disabled = false; return say('Письмо пустое.'); } send(r); }
  if (a === 'reply') { r.replied = true; answer(r, $('#reply').value); }
  if (a === 'ask') ask(r);
  if (a === 'offer') makeOffer(r);
  if (a === 'approve') approve(r);
  if (a === 'copy' || a === 'save') b.disabled = false;
  if (a === 'copy') navigator.clipboard.writeText(offerText(r)).then(() => say('Текст скопирован.'), () => say('Браузер не разрешил копирование.'));
  if (a === 'save') saveFile(r);
  if (a === 'reset') {
    if (r.id === 'own') S.reqs[S.reqs.indexOf(r)] = ownBlank();
    else { const { id, crmId, name, topic, text, channel, reply } = r; S.reqs[S.reqs.indexOf(r)] = { ...fresh({ id, crmId, name, topic, text, channel, reply }), loaded: true, auto: true }; }
    S.typed = {}; render(); if (r.id !== 'own') auto(cur());
  }
});
document.addEventListener('input', e => {
  const t = e.target, r = cur();
  if (t.id === 'draft') r.draft = t.value;
  else if (['reply', 'own-text', 'own-name'].includes(t.id)) S.typed[t.id] = t.value;
  else if (t.dataset.edit) { const [k, id] = t.dataset.edit.split('.'); if (id) r.offer.why[id] = t.innerText; else r.offer[k] = t.innerText; r.done = ''; }
});
document.addEventListener('change', async e => {
  const t = e.target, r = cur();
  if (t.id === 'mode') { S.mode = t.value; render(); return say('Новая модель сработает со следующей заявки. Уже готовую можно показать заново.'); }
  if (t.dataset.f) {
    const k = t.dataset.f, f = F[k]; let v = t.value.trim();
    if (!f.options && v) { v = Number(v.replace(/\s/g, '').replace(',', '.')); if (!Number.isFinite(v) || v < f.min || v > f.max) { say(`${f.label}: от ${f.min} до ${f.max} ${f.unit}.`); return render(); } }
    if (v === '') delete r.f[k]; else r.f[k] = { v, q: '', src: 'manager' };
    Object.assign(r, { offer: null, picked: null, done: '', rev: r.rev + 1 });
    makeDraft(r); render(); if (!r.busy) makeOffer(r); // правка пересобирает предложение, но клиенту ничего не отправляет
  }
  if (t.dataset.pick) { const all = view(r).res.picks.map(c => c.m.id), now = new Set(r.picked || all); t.checked ? now.add(t.dataset.pick) : now.delete(t.dataset.pick); r.picked = all.filter(x => now.has(x)); r.offer = null; r.done = ''; r.rev++; render(); if (!r.busy) makeOffer(r); }
  if (t.dataset.extra) { r.extras = t.checked ? [...r.extras, t.dataset.extra] : r.extras.filter(x => x !== t.dataset.extra); r.done = ''; render(); }
});

const hot = window.claude?.hot;
async function start(d) {
  svc = await Services.connect(SAMPLES, CATALOG, !window.claude);
  if (d?.reqs?.length) S = d;
  try { const c = await svc.crm('catalog'); catalog = c.models; skipped = { absent: c.absent, list: c.skipped }; } catch (e) { crmError(e); }
  S.reqs.forEach(q => { q.busy = ''; });
  if (!S.reqs.length) try { S.reqs = (await svc.crm('requests')).map(fresh); } catch (e) { crmError(e); }
  ready = true; render(); await open(cur());
  if (svc.live) { for (const q of S.reqs.filter(q => q.auto)) await auto(q); setInterval(poll, 20000); }
  else S.reqs.filter(q => q.id !== 'own').forEach((q, i) => setTimeout(() => auto(q), 800 + i * 3000)); // в демо заявки приходят одна за другой
}
hot?.snapshot?.(() => S);
hot?.ready ? hot.ready(start) : start(hot?.data);
window.claude?.use?.('sample').then(s => { claude = s; render(); });
window.claude?.use?.('downloads').then(d => { downloads = d; });
}
