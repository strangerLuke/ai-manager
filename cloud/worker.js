// Серверная версия: раз в минуту проверяет сделки Битрикс24 и ведёт их без открытой программы.
// Своей базы данных нет. Всё состояние видно менеджеру в Битрикс24: стадия сделки, переписка и поле с предложением.
const E = require('../web/engine.js'), Flow = require('../web/flow.js');

const FIELD = 'UF_CRM_AI_OFFER';
const STAGES = {
  review: ['AI_REVIEW', 'ИИ: проверьте предложение', '#FFBB00'], // помощник подготовил, ход за менеджером
  approved: ['AI_APPROVED', 'ИИ: отправить клиенту', '#1D2E56'], // менеджер перенёс сюда сделку: это и есть утверждение
  sent: ['AI_SENT', 'ИИ: предложение отправлено', '#7BD500'],
  human: ['AI_HUMAN', 'ИИ: нужен менеджер', '#FF5752']
};
const squash = s => String(s || '').replace(/\s+/g, ' ').trim();

function createWorker(crm, env = {}, deps = {}) {
  const now = deps.now || Date.now, log = deps.log || (() => {});
  const cat = Number(env.BITRIX_CATEGORY_ID) || 0, stage = code => cat ? `C${cat}:${code}` : code;
  const newStage = stage(env.BITRIX_NEW_STAGE || 'NEW'), hours = env.BITRIX_AUTO_HOURS ? Number(env.BITRIX_AUTO_HOURS) : 24;
  const quiet = env.QUIET_SECONDS ? Number(env.QUIET_SECONDS) : 40; // клиент может писать несколькими сообщениями подряд
  const seen = new Map(), fails = new Map(); // живут, пока жив экземпляр функции; потерять их не страшно
  let ready = false;

  // Без стадий и поля результат некуда записать, а модель вызывалась бы впустую каждую минуту.
  async function check() {
    if (ready) return;
    const have = new Set((await crm.call('crm.status.list', { filter: { ENTITY_ID: cat ? `DEAL_STAGE_${cat}` : 'DEAL_STAGE' } })).result.map(s => s.STATUS_ID));
    const fields = (await crm.call('crm.item.fields', { entityTypeId: 2, useOriginalUfNames: 'Y' })).result.fields;
    const lost = [newStage, ...Object.values(STAGES).map(([code]) => stage(code))].filter(s => !have.has(s));
    if (lost.length || !fields[FIELD]) throw new Error(`В Битрикс24 нет стадий или поля (${[...lost, ...(fields[FIELD] ? [] : [FIELD])].join(', ')}). Запустите cloud/setup.js.`);
    ready = true;
  }
  const deals = (code, extra = {}) => crm.list('crm.item.list', 'items', { entityTypeId: 2, useOriginalUfNames: 'Y', select: ['id', 'title', 'comments', 'contactId', 'createdTime', 'stageId', FIELD], filter: { stageId: code, ...extra }, order: { id: 'ASC' } });
  const move = (d, name, fields = {}) => crm.call('crm.item.update', { entityTypeId: 2, id: d.id, useOriginalUfNames: 'Y', fields: { ...fields, stageId: stage(STAGES[name][0]) } });
  // Сначала стадия, потом комментарий: при сбое посередине комментарии не будут повторяться каждую минуту.
  const toHuman = async (d, why, text = '') => { await move(d, 'human'); await crm.comment(d.id, `Помощнику нужен менеджер\n\n${why}${text ? '\n\n' + text : ''}`); return 'human'; };
  async function clientName(d) {
    if (!d.contactId) return 'Клиент';
    const c = (await crm.call('crm.item.list', { entityTypeId: 3, select: ['id', 'name'], filter: { id: d.contactId } })).result.items?.[0];
    return squash(c?.name) || 'Клиент';
  }
  // YandexGPT не ответил: шаг выполняют правила и шаблоны, заявка не ждёт.
  async function withAI(d, sample, run, fallback) {
    if (!sample) return fallback();
    try { return await run(sample); } catch (e) { log(`Сделка ${d.id}: YandexGPT не ответил (${e.message}), использованы правила`); return fallback(); }
  }

  // Утверждённое предложение отправляем ровно в том виде, в каком его оставил менеджер.
  async function sendOffer(d) {
    const text = String(d[FIELD] || '').trim();
    if (!text) return toHuman(d, 'Предложение пустое, отправлять нечего.');
    const c = await crm.chat(d.id), last = c.messages.filter(m => m.user === crm.operator).at(-1);
    if (squash(last?.text) !== squash(text)) { // иначе прошлый запуск успел отправить текст, но не сменил стадию
      const x = await crm.say(d.id, text).catch(e => ({ sent: false, reason: e.message }));
      if (!x.sent) return toHuman(d, `Предложение не ушло клиенту: ${x.reason}. Отправьте его сами, текст в поле «Предложение ИИ».`);
    }
    await move(d, 'sent'); return 'sent';
  }

  async function lead(d, sample) {
    const c = await crm.chat(d.id), mine = c.messages.filter(m => m.user === crm.operator).length;
    if (c.messages.some(m => m.from === 'shop' && m.user !== crm.operator)) return 'skip'; // с клиентом уже говорит сотрудник
    if (c.active && !mine) { const who = await crm.owner(c.chatId); if (who && who !== crm.operator) return 'skip'; }
    if (!mine && !(now() - Date.parse(d.createdTime) < hours * 3600e3)) return 'skip'; // старым клиентам первыми не пишем
    const last = c.messages.at(-1);
    if (last && last.from !== 'client') return 'wait';
    if (last && now() - last.at < quiet * 1000) return 'wait';
    const text = c.messages.length ? c.messages.filter(m => m.from === 'client').map(m => m.text).join('\n') : squash(String(d.comments || '').replace(/<[^>]*>/g, ' '));
    if (!text) return 'wait';

    const { models } = await crm.catalog();
    if (!models.length) throw new Error('В каталоге нет колясок со всеми нужными характеристиками');
    const name = await clientName(d);
    const { fields } = await withAI(d, sample, s => Flow.read(s, text), () => ({ fields: E.parseByRules(text) }));
    const p = E.val(fields), special = E.escalation(p), miss = E.missing(p), known = 'Данные клиента\n' + (Flow.profileText(fields) || 'пока нет');
    if (special.length) return toHuman(d, special.join('\n'), `${known}\n\nЧерновик ответа\n${E.specialistText(name)}`);
    if (miss.must.length) {
      if (mine >= E.MAX_ASKS) return toHuman(d, `Помощник спросил ${mine} раза, но данных всё ещё не хватает: ${miss.must.map(k => E.FIELDS[k].label.toLowerCase()).join(', ')}.`, known);
      const q = { name, msgs: c.messages.length ? c.messages : [{ from: 'client', text }], p, miss, round: mine };
      const ask = c.chatId ? await withAI(d, sample, async s => (await Flow.ask(s, q)).text, () => Flow.questions(name, miss, mine)) : Flow.questions(name, miss, mine);
      const x = await crm.say(d.id, ask, last?.id).catch(e => ({ sent: false, reason: e.message }));
      if (x.changed) return 'wait'; // клиент дописал, пока помощник думал: ответим на следующей минуте
      return x.sent ? 'asked' : toHuman(d, `Вопросы не ушли клиенту: ${x.reason}.`, `${known}\n\nЧерновик вопросов\n${ask}`);
    }
    const res = E.match(p, models);
    if (!res.picks.length) return toHuman(d, 'Ни одна коляска не проходит по всем условиям.', `${res.near.slice(0, 3).map(x => `${x.m.name}: ${x.fails[0].t}`).join('\n')}\n\n${known}\n\nЧерновик ответа\n${E.noMatchText(name, res)}`);
    const offer = await withAI(d, sample, s => Flow.offer(s, { name, text, p, picks: res.picks }), () => Flow.plainOffer(name, p, res.picks));
    await move(d, 'review', { [FIELD]: Flow.offerText(offer, p, res.picks) });
    await crm.comment(d.id, `Предложение готово\n\nПроверьте текст в поле «Предложение ИИ», при необходимости исправьте. Чтобы отправить его клиенту, перенесите сделку в стадию «${STAGES.approved[1]}».\n\n${known}${offer.notes.length ? `\n\nПроверка заменила фрагменты шаблоном: ${offer.notes.join('; ')}` : ''}`);
    return 'review';
  }

  // Один запуск. Новые сделки не начинаем после budget миллисекунд, чтобы закончить до следующей минуты.
  async function tick(sample, budget = 25000) {
    const start = now(), done = {};
    await check();
    const run = async (d, fn) => {
      const bad = fails.get(d.id); if (bad && bad.n >= 3 && now() - bad.at < 3600e3) return; // повторный сбой: пауза на час
      seen.set(d.id, now());
      try { const r = await fn(); fails.delete(d.id); done[r] = (done[r] || 0) + 1; }
      catch (e) { fails.set(d.id, { n: (bad?.n || 0) + 1, at: now() }); done.error = (done.error || 0) + 1; log(`Сделка ${d.id}: ${e.message}`); }
    };
    const queue = [...(await deals(stage(STAGES.approved[0]))).map(d => [d, () => sendOffer(d)])];
    const fresh = await deals(newStage, { '>=createdTime': new Date(now() - 14 * 86400e3).toISOString() });
    fresh.sort((a, b) => (seen.get(a.id) || 0) - (seen.get(b.id) || 0)); // первыми те, до кого давно не доходила очередь
    queue.push(...fresh.map(d => [d, () => lead(d, sample)]));
    let n = 0;
    for (const [d, fn] of queue) { if (now() - start > budget) break; n++; await run(d, fn); }
    if (n < queue.length) done.later = queue.length - n;
    return done;
  }
  return { tick };
}

// Модель в том виде, в каком её ждёт web/flow.js.
function sampleOf(ai) {
  if (!ai) return null;
  const sample = prompt => ai.ask(prompt, false);
  sample.json = async prompt => { const { text } = await ai.ask(prompt, true); return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); };
  return sample;
}
module.exports = { createWorker, sampleOf, STAGES, FIELD };
