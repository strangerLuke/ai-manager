// Имитация серверов Yandex AI Studio и Битрикс24 по их документации. Используется в тестах и при ручной проверке.
const http = require('node:http');
function fake() {
  const db = { props: [], products: [], prices: [], deals: [], comments: [], rows: [], chats: {}, calls: [], prompts: [], limit: 0, ai: null };
  let n = 100; const next = () => ++n;
  const page = (key, all, b) => { const s = b.start || 0; return { result: { [key]: all.slice(s, s + 50) }, total: all.length, ...(s + 50 < all.length ? { next: s + 50 } : {}) }; };
  const m = {
    'catalog.catalog.list': b => page('catalogs', [{ id: 27, iblockId: 27, productIblockId: 25 }, { id: 25, iblockId: 25, productIblockId: null }], b),
    'catalog.productProperty.list': b => page('productProperties', db.props, b),
    'catalog.productProperty.add': b => { const p = { ...b.fields, id: next() }; db.props.push(p); return { result: { productProperty: p } }; },
    'catalog.productPropertyEnum.list': b => page('productPropertyEnums', (db.enums || []).filter(e => e.propertyId === b.filter.propertyId), b),
    'catalog.product.list': b => b.filter?.iblockId === 25 && b.select.includes('id') ? page('products', db.products, b) : { error: '200040300000', error_description: 'Iblock Not Found' },
    'catalog.product.add': b => { const p = { available: 'Y', ...b.fields, id: next() }; for (const k in p) if (/^property/.test(k)) p[k] = { value: p[k], valueId: next() }; db.products.push(p); return { result: { element: p } }; },
    'catalog.price.add': b => { db.prices.push(b.fields); return { result: { price: b.fields } }; },
    'catalog.price.list': b => page('prices', db.prices.filter(p => b.filter['@productId'].includes(p.productId) && p.catalogGroupId === b.filter.catalogGroupId), b),
    'crm.item.add': b => { const x = { createdTime: new Date().toISOString(), ...b.fields, id: next() }; db.deals.push(x); return { result: { item: x } }; },
    'crm.item.list': b => ({ result: { items: b.entityTypeId === 3 ? [{ id: 7, name: 'Марина' }] : [...db.deals].reverse() }, total: db.deals.length }),
    'imopenlines.crm.chat.get': b => ({ result: db.chats[b.CRM_ENTITY] ? [{ CHAT_ID: String(b.CRM_ENTITY), CONNECTOR_ID: 'telegrambot', CONNECTOR_TITLE: 'Telegram' }] : [] }),
    'imopenlines.session.history.get': b => { const l = db.chats[b.CHAT_ID]; return { result: { message: Object.fromEntries(l.map(x => [x.id, x])), usersMessage: { ['chat' + b.CHAT_ID]: l.map(x => String(x.id)).reverse() }, users: { 5: { connector: true }, 1: { connector: false } } } }; },
    'imopenlines.crm.message.add': b => { const id = next(); db.chats[b.CHAT_ID].push({ id: String(id), senderid: String(b.USER_ID), text: b.MESSAGE }); return { result: id }; },
    'crm.timeline.comment.add': b => { db.comments.push(b.fields); return { result: next() }; },
    'crm.item.productrow.add': b => { db.rows.push(b.fields); return { result: { productRow: b.fields } }; }
  };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c; const b = JSON.parse(raw || '{}');
    const out = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/v1/chat/completions') { db.prompts.push({ headers: req.headers, body: b }); const a = db.ai(b); return typeof a === 'number' ? out(a, { error: {} }) : out(200, { choices: [{ message: { content: a }, finish_reason: 'stop' }] }); }
    const name = req.url.replace(/^\/rest\/1\/secret\//, '').replace(/\.json$/, ''); db.calls.push(name);
    if (db.limit-- > 0) return out(503, { error: 'QUERY_LIMIT_EXCEEDED' });
    const r = m[name] ? m[name](b) : { error: 'ERROR_METHOD_NOT_FOUND', error_description: 'Method not found!' };
    out(r.error ? 400 : 200, r);
  });
  return { db, server };
}
module.exports = { fake };
