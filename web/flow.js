// Шаги помощника, общие для программы менеджера и серверной версии: обращения к модели с проверкой ответа и текст предложения.
(function (root) {
  const node = typeof module !== 'undefined';
  const E = node ? require('./engine.js') : root.Engine, P = node ? require('./ai.js') : root.Prompts, { TYPE } = node ? require('./catalog.js') : root;
  const F = E.FIELDS;
  // Имя клиента в YandexGPT не передаём: подставляем его в готовый текст.
  const TOKEN = 'ИМЯ_КЛИЕНТА', unalias = (t, name) => typeof t === 'string' ? t.replaceAll(TOKEN, name) : t;
  const nameBug = t => /ИМЯ_/i.test(t) ? 'ошибка в имени' : '';

  const read = async (sample, text) => E.verifyFields(await sample.json(P.extractPrompt(text)), text);

  // Вопросы клиенту. Если текст модели не прошёл проверку, bad содержит причину, а text шаблон.
  const questions = (name, miss, round) => E.clarifyTemplate(name, miss, round);
  async function ask(sample, { name, msgs, p, miss, round }) {
    const keys = E.askKeys(miss, round), dialog = msgs.map(m => `${m.from === 'client' ? 'Клиент' : 'Магазин'}: ${m.text}`).join('\n\n');
    const x = await sample(P.clarifyPrompt(TOKEN, dialog, keys.map(k => F[k].ask), round)), text = unalias(x.text, name);
    const bad = x.truncated ? 'текст оборван' : nameBug(text) || E.guardQuestions(text, p, keys.length);
    return { bad, text: bad ? questions(name, miss, round) : text.trim() };
  }
  const plainOffer = (name, p, picks) => ({ ...E.proposalTemplate(name, p, picks), notes: [], by: 'rules' });
  async function offer(sample, { name, text, p, picks }) {
    const tpl = E.proposalTemplate(name, p, picks);
    const facts = { client: Object.fromEntries(Object.entries(p).map(([k, x]) => [F[k].label, F[k].options ? F[k].options[x] : x])), models: picks.map(c => ({ id: c.m.id, name: c.m.name, type: TYPE[c.m.type], note: c.m.note, seat_cm: c.seat, total_width_cm: c.width, max_user_weight_kg: c.m.load, chair_weight_kg: c.m.weight, folds: c.m.fold, tyres: c.m.tyres, ...(c.m.range ? { range_km: c.m.range } : {}) })) };
    const x = await sample.json(P.proposalPrompt(TOKEN, text, facts)) || {};
    const o = { why: {}, notes: [], by: 'ai' }, take = (t, allow, def, where) => { t = unalias(t, name); const bad = nameBug(t) || E.guardText(t, allow); if (bad) o.notes.push(`${where}: ${bad}`); return bad ? def : t.trim(); };
    const every = [picks.length, ...picks.flatMap(c => E.allowedNumbers(p, c))];
    o.intro = take(x.intro, every, tpl.intro, 'вступление'); o.closing = take(x.closing, every, tpl.closing, 'концовка');
    for (const c of picks) o.why[c.m.id] = take(x.why?.[c.m.id], E.allowedNumbers(p, c), tpl.why[c.m.id], c.m.name);
    return o;
  }

  const profileText = f => Object.entries(E.val(f)).map(([k, v]) => `${F[k].label}: ${F[k].options ? F[k].options[v] : E.dec(v) + ' ' + F[k].unit}`).join('\n');
  const spec = c => `${TYPE[c.m.type]}, сиденье ${c.seat} см, общая ширина ${c.width} см, до ${c.m.load} кг, вес коляски ${E.dec(c.m.weight)} кг${c.m.range ? `, запас хода ${c.m.range} км` : ''}`;
  const term = c => c.m.days == null ? 'Срок уточнит менеджер' : c.m.days ? `Под заказ, ${c.m.days} дн.` : 'В наличии';
  const certNote = p => p.cert === 'yes' ? 'Сертификат СФР: проверим, соответствует ли модель вашей ИПРА, и какую сумму он покроет. Если цена выше номинала, разницу можно доплатить.' : '';
  const offerText = (o, p, picks, extra = []) => [o.intro, ...picks.map((c, i) => `${i + 1}. ${c.m.name}: ${E.money(c.m.price)}\n${o.why[c.m.id]}\n${spec(c)}. ${term(c)}.`),
    extra.length ? 'Дополнительно:\n' + extra.map(a => `– ${a.name}: ${E.money(a.price)}`).join('\n') : '', certNote(p), o.closing].filter(Boolean).join('\n\n');

  const api = { read, ask, questions, offer, plainOffer, profileText, spec, term, certNote, offerText };
  if (node) module.exports = api; else root.Flow = api;
})(this);
