// Битрикс24 через входящий вебхук. Права вебхука: crm, catalog, imopenlines.
// Документация методов: https://apidocs.bitrix24.ru
const KIND = { deal: { type: 2, letter: 'D' }, lead: { type: 1, letter: 'L' } };

// Поле помощника → код или название свойства товара в каталоге. Названия можно поменять в server/fields.json.
const FIELDS = require('./fields.json');
const REQUIRED = ['type', 'seats', 'width', 'load', 'weight', 'fold', 'places'];

const plain = s => String(s ?? '').replace(/<br\s*\/?>|<\/p>|\[br\]/gi, '\n').replace(/<[^>]*>|\[\/?[a-z]+(?:=[^\]]*)?\]/gi, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
const nums = v => [v].flat().join('; ').split(/[;/\s]+|,(?=\s|\d{2}(?!\d))/).filter(Boolean).map(x => Number(x.replace(',', '.').replace(/[^\d.]/g, '') || NaN)).filter(n => n > 0);
const TYPES = [[/детск/i, 'child'], [/электр/i, 'electric'], [/катал/i, 'transit'], [/актив/i, 'active'], [/механ|ручн|базов|усилен/i, 'manual']];

// Превращает товар каталога в модель для подбора. Без обязательных размеров товар не участвует: догадки опасны.
function toModel(product, get, price) {
  const seats = nums(get('seats') ?? ''), widths = nums(get('width') ?? ''), type = TYPES.find(([re]) => re.test(String(get('type') ?? '')))?.[1];
  const where = [get('places') ?? ''].flat().join(' '), fold = String(get('fold') ?? ''), one = k => nums(get(k) ?? '')[0];
  // Один габарит на все размеры относим к самому широкому сиденью; список габаритов берём попарно, с худшим случаем.
  const extra = !seats.length || !widths.length ? null : widths.length === seats.length ? Math.max(...widths.map((w, i) => w - seats[i])) : widths.length === 1 ? widths[0] - Math.max(...seats) : null;
  const m = {
    id: 'b' + product.id, productId: Number(product.id), name: String(product.name), type, seats, extra,
    load: one('load'), weight: one('weight'), fold: /^(да|y|yes|1|true|складн)/i.test(fold),
    places: [...(/дом|кварт|помещ/i.test(where) ? ['indoor'] : []), ...(/улиц|прогул/i.test(where) ? ['outdoor'] : [])],
    tyres: String(get('tyres') || 'не указаны').toLowerCase(), price, days: product.available === 'N' ? one('days') ?? null : one('days') ?? 0, note: String(get('note') || '')
  };
  if (one('range')) m.range = one('range');
  const bad = [];
  if (!type) bad.push('type'); if (!seats.length) bad.push('seats'); if (extra == null || !(extra > 0)) bad.push('width');
  if (!m.load) bad.push('load'); if (!m.weight) bad.push('weight'); if (!fold) bad.push('fold'); if (!m.places.length) bad.push('places'); if (!(price > 0)) bad.push('price');
  return { m, bad };
}

function createBitrix(env, fetchFn = fetch, pause = ms => new Promise(r => setTimeout(r, ms))) {
  const hook = (env.BITRIX_WEBHOOK_URL || '').trim().replace(/\/*$/, '/');
  if (hook === '/') return null;
  const u = new URL(hook), local = ['127.0.0.1', 'localhost'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new Error('BITRIX_WEBHOOK_URL должен начинаться с https://');
  const kind = KIND[env.BITRIX_ENTITY || 'deal'], entity = KIND[env.BITRIX_ENTITY] ? env.BITRIX_ENTITY : 'deal';
  if (!kind) throw new Error('BITRIX_ENTITY может быть deal или lead');
  const canSend = env.BITRIX_SEND === 'on', operator = Number(env.BITRIX_OPERATOR_ID) || Number(u.pathname.split('/')[2]) || 0;

  // Запросы идут по одному: облачный Битрикс24 ограничивает частоту. Адрес вебхука секретный, в ошибки он не попадает.
  let queue = Promise.resolve();
  const call = (method, params = {}) => { const job = queue.then(() => run(method, params)); queue = job.catch(() => {}); return job; };
  async function run(method, params) {
    for (let n = 0; ; n++) {
      let body, status;
      try {
        const res = await fetchFn(hook + method + '.json', { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(params) });
        status = res.status; body = await res.json();
      } catch { throw Object.assign(new Error('Битрикс24 не отвечает'), { status: 502 }); }
      if (body.error === 'QUERY_LIMIT_EXCEEDED' && n < 3) { await pause(1000 * 2 ** n); continue; }
      if (body.error || status >= 400) throw Object.assign(new Error(`Битрикс24, ${method}: ${plain(body.error_description || body.error || status)}`), { status: 502, code: body.error });
      return body;
    }
  }
  async function list(method, key, params) {
    const out = [];
    for (let start = 0; start != null && out.length < 1000;) { const b = await call(method, { ...params, start }); out.push(...(b.result[key] || [])); start = b.next ?? null; }
    return out;
  }

  let cache = null;
  async function catalog(force) {
    if (cache && !force && Date.now() - cache.at < 300000) return cache.data;
    let iblockId = Number(env.BITRIX_IBLOCK_ID);
    if (!iblockId) iblockId = (await list('catalog.catalog.list', 'catalogs', {})).find(c => !c.productIblockId)?.iblockId;
    if (!iblockId) throw Object.assign(new Error('В Битрикс24 не найден каталог товаров. Укажите BITRIX_IBLOCK_ID.'), { status: 502 });
    const props = await list('catalog.productProperty.list', 'productProperties', { filter: { iblockId } });
    const same = s => String(s || '').trim().toLowerCase(), map = {};
    for (const [k, names] of Object.entries(FIELDS)) map[k] = props.find(p => names.some(n => same(n) === same(p.code) || same(n) === same(p.name)));
    const absent = REQUIRED.filter(k => !map[k]).map(k => FIELDS[k].at(-1));
    if (absent.length) return (cache = { at: Date.now(), data: { models: [], skipped: [], absent } }).data;
    const enums = {};
    for (const p of Object.values(map)) if (p?.propertyType === 'L') for (const e of await list('catalog.productPropertyEnum.list', 'productPropertyEnums', { filter: { propertyId: p.id } })) enums[p.id + ':' + e.id] = e.value;
    const products = await list('catalog.product.list', 'products', { select: ['id', 'iblockId', 'name', 'active', 'available', ...Object.values(map).filter(Boolean).map(p => 'property' + p.id)], filter: { iblockId, active: 'Y' } });
    const prices = {};
    for (let i = 0; i < products.length; i += 50) for (const x of await list('catalog.price.list', 'prices', { filter: { '@productId': products.slice(i, i + 50).map(p => p.id), catalogGroupId: Number(env.BITRIX_PRICE_GROUP) || 1 } })) if (x.currency === 'RUB') prices[x.productId] = Number(x.price);
    const models = [], skipped = [];
    for (const p of products) {
      const get = k => {
        const q = map[k], raw = q && p['property' + q.id]; if (raw == null) return null;
        const v = [raw].flat().map(x => x?.value ?? (typeof x === 'object' ? null : x)).filter(x => x != null && x !== '').map(x => enums[q.id + ':' + x] ?? x);
        return v.length > 1 ? v : v[0] ?? null;
      };
      if (!get('type')) continue; // не коляска
      const { m, bad } = toModel(p, get, prices[p.id]);
      if (bad.length) skipped.push({ name: m.name, missing: bad.map(k => k === 'price' ? 'Цена в рублях' : FIELDS[k].at(-1)) }); else models.push(m);
    }
    return (cache = { at: Date.now(), data: { models, skipped, absent: [] } }).data;
  }

  // auto: свежая заявка, помощник ведёт её сам. Старым клиентам без команды менеджера не пишем.
  const hours = env.BITRIX_AUTO_HOURS ? Number(env.BITRIX_AUTO_HOURS) : 24;
  async function requests() {
    const filter = entity === 'deal' ? { closed: 'N', ...(env.BITRIX_CATEGORY_ID ? { categoryId: Number(env.BITRIX_CATEGORY_ID) } : {}) } : {};
    const b = await call('crm.item.list', { entityTypeId: kind.type, select: ['id', 'title', 'comments', 'contactId', 'createdTime', 'stageSemanticId', ...(entity === 'lead' ? ['name'] : [])], filter, order: { id: 'DESC' }, start: 0 });
    const items = (b.result.items || []).filter(x => entity === 'deal' || !x.stageSemanticId || x.stageSemanticId === 'P').slice(0, 20);
    const ids = [...new Set(items.map(x => x.contactId).filter(Boolean))], names = {};
    if (ids.length) for (const c of (await call('crm.item.list', { entityTypeId: 3, select: ['id', 'name'], filter: { '@id': ids } })).result.items || []) names[c.id] = c.name;
    return items.map(x => ({ crmId: Number(x.id), name: plain(x.name || names[x.contactId]) || 'Клиент', topic: plain(x.title) || `Заявка ${x.id}`, text: plain(x.comments), auto: Date.now() - Date.parse(x.createdTime) < hours * 3600e3 }));
  }

  // Переписка из открытой линии, от старых сообщений к новым. active: диалог взят в работу, только туда Битрикс24 разрешает писать.
  async function chat(crmId) {
    const find = async only => (await call('imopenlines.crm.chat.get', { CRM_ENTITY_TYPE: entity, CRM_ENTITY: crmId, ACTIVE_ONLY: only })).result || [];
    let chats = await find('Y'); const active = chats.length > 0;
    if (!active) chats = await find('N'); // новый диалог ещё ждёт оператора в очереди
    if (!chats.length) return { chatId: null, active, channel: '', messages: [] };
    const id = Number(chats[0].CHAT_ID), h = (await call('imopenlines.session.history.get', { CHAT_ID: id, LIMIT: 200 })).result || {};
    const order = [...(Object.values(h.usersMessage || {})[0] || Object.keys(h.message || {}).sort((a, b) => b - a))].reverse();
    const messages = order.map(k => h.message?.[k]).filter(m => m && String(m.senderid) !== '0' && plain(m.text))
      .map(m => ({ id: Number(m.id), from: h.users?.[m.senderid]?.connector ? 'client' : 'shop', user: Number(m.senderid), at: Date.parse(m.date) || 0, text: plain(m.text) }));
    return { chatId: id, active, channel: chats[0].CONNECTOR_TITLE || 'Чат', messages };
  }
  // lastId: отправить, только если после этого сообщения в чате ничего не появилось.
  async function say(crmId, text, lastId) {
    if (!canSend) return { sent: false, reason: 'отправка клиентам выключена в настройках' };
    const c = await chat(crmId); // чат берём из сделки, а не из запроса браузера
    if (!c.chatId) return { sent: false, reason: 'у заявки нет чата с клиентом' };
    if (lastId != null && c.messages.at(-1)?.id !== lastId) return { sent: false, changed: true, reason: 'в чате появилось новое сообщение' };
    if (!c.active) await call('imopenlines.operator.answer', { CHAT_ID: c.chatId }); // забираем диалог из очереди
    const id = (await call('imopenlines.crm.message.add', { CRM_ENTITY_TYPE: entity, CRM_ENTITY: crmId, USER_ID: operator, CHAT_ID: c.chatId, MESSAGE: text })).result;
    return { sent: true, id: Number(id) || 0 };
  }
  // Кто ведёт диалог: номер сотрудника или 0.
  const owner = async chatId => Number((await call('imopenlines.dialog.get', { CHAT_ID: chatId })).result?.owner) || 0;
  const comment = async (crmId, text) => ({ id: (await call('crm.timeline.comment.add', { fields: { ENTITY_ID: crmId, ENTITY_TYPE: entity, COMMENT: text } })).result });
  // Добавляет выбранный товар к заявке. Уже записанные товары не трогаем, цену берём из каталога, а не из браузера.
  async function choose(crmId, productId) {
    const m = (await catalog(true)).models.find(x => x.productId === productId);
    if (!m) throw Object.assign(new Error('Товар больше не найден в каталоге'), { status: 409 });
    await call('crm.item.productrow.add', { fields: { ownerId: crmId, ownerType: kind.letter, productId, price: m.price, quantity: 1 } });
    return { price: m.price };
  }
  return { host: u.hostname, entity, canSend, operator, call, list, catalog, requests, chat, say, owner, comment, choose };
}
module.exports = { createBitrix, toModel, plain, nums };
