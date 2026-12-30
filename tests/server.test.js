const test = require('node:test'), assert = require('node:assert'), http = require('node:http');
const { fake } = require('./fake.js'), { createServer } = require('../server/server.js'), { createBitrix, nums, plain, toModel } = require('../server/bitrix.js'), { redact } = require('../server/yandex.js'), { seed } = require('../server/seed.js');
const { CATALOG } = require('../web/catalog.js'), { demoCrm } = require('../web/services.js'), { SAMPLES } = require('../web/samples.js');
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
async function setup(t, extra = {}) {
  const f = fake(), port = await listen(f.server);
  const env = { BITRIX_WEBHOOK_URL: `http://127.0.0.1:${port}/rest/1/secret/`, YANDEX_API_KEY: 'key', YANDEX_FOLDER_ID: 'folder', YANDEX_BASE_URL: `http://127.0.0.1:${port}/v1`, ...extra };
  const app = createServer(env, { pause: async () => {} }), p2 = await listen(app);
  t.after(() => { f.server.close(); app.close(); });
  const post = async (name, body = {}, headers = {}) => { const r = await fetch(`http://127.0.0.1:${p2}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { code: r.status, ...(x => Array.isArray(x) ? { list: x } : x)(await r.json()) }; };
  return { ...f, env, post, port: p2, b: createBitrix(env, fetch, async () => {}) };
}
test('каталог проходит путь туда и обратно через Битрикс24 без потерь', async t => {
  const { db, env, post, b } = await setup(t);
  await seed(b, env, () => {}); await seed(b, env, () => {}); // повторный запуск ничего не дублирует
  assert.equal(db.products.length, CATALOG.length);
  const c = await post('catalog'); assert.deepEqual([c.skipped, c.absent], [[], []]);
  c.models.forEach((m, i) => { const s = CATALOG[i]; for (const k of ['name', 'type', 'seats', 'extra', 'load', 'weight', 'fold', 'places', 'tyres', 'price', 'days', 'note', 'range']) assert.deepEqual(m[k], s[k], s.name + ' ' + k); });
});
test('товар без размеров или рублёвой цены в подбор не попадает', async t => {
  const { db, env, post, b } = await setup(t); await seed(b, env, () => {});
  const load = db.props.find(p => p.code === 'WC_LOAD').id; delete db.products[0]['property' + load]; db.prices[1].currency = 'USD';
  const c = await post('catalog'); assert.deepEqual(c.skipped.map(x => x.missing), [['Грузоподъёмность, кг'], ['Цена в рублях']]);
});
test('без свойств каталога сообщает, чего не хватает', async t => { const { post } = await setup(t); assert.equal((await post('catalog')).absent.length, 7); });
test('списочные свойства и габариты', () => {
  assert.deepEqual([nums('41, 43,46'), nums('40,5; 43'), nums(['41', '43'])], [[41, 43, 46], [40.5, 43], [41, 43]]);
  const get = o => k => o[k] ?? null, base = { type: 'Кресло-каталка', seats: '43; 46', load: '100', weight: '11,5', fold: 'Да', places: 'Дом, улица' };
  assert.equal(toModel({ id: 1, name: 'A' }, get({ ...base, width: '57' }), 1).m.extra, 11);
  assert.equal(toModel({ id: 1, name: 'A' }, get({ ...base, width: '54; 58' }), 1).m.extra, 12);
  assert.deepEqual(toModel({ id: 1, name: 'A' }, get({ ...base, width: '54; 58; 60' }), 1).bad, ['width']);
  assert.equal(plain('<p>Вес&nbsp;80</p>[b]кг[/b]<br>да'), 'Вес 80\nкг\nда');
});
test('переписка: чтение чата, отправка только при включённой настройке', async t => {
  const off = await setup(t), msg = [{ id: '1', senderid: '5', text: 'Нужна коляска' }, { id: '2', senderid: '0', text: 'Назначен оператор' }];
  off.db.chats[9] = [...msg]; assert.equal((await off.post('say', { id: 9, text: 'Вес?' })).sent, false); assert.equal(off.db.chats[9].length, 2);
  const on = await setup(t, { BITRIX_SEND: 'on' }); on.db.chats[9] = [...msg];
  assert.equal((await on.post('say', { id: 9, text: 'Вес?' })).sent, true);
  assert.deepEqual((await on.post('chat', { id: 9 })).messages.map(m => [m.from, m.text]), [['client', 'Нужна коляска'], ['shop', 'Вес?']]);
  assert.match((await on.post('say', { id: 8, text: 'Вес?' })).reason, /нет открытого чата/);
});
test('сам помощник ведёт только свежие заявки', async t => {
  const { db, env, post, b } = await setup(t); await seed(b, env, () => {});
  db.deals[0].createdTime = new Date(Date.now() - 48 * 3600e3).toISOString(); delete db.deals[1].createdTime;
  const got = Object.fromEntries((await post('requests')).list.map(x => [x.crmId, x.auto]));
  assert.deepEqual(db.deals.map(d => got[d.id]), [false, false, true, true, true]);
  const off = await setup(t, { BITRIX_AUTO_HOURS: '0' }); await seed(off.b, off.env, () => {});
  assert.ok((await off.post('requests')).list.every(x => !x.auto));
});
test('запись в сделку: комментарий и товар с ценой из каталога', async t => {
  const { db, env, post, b } = await setup(t); await seed(b, env, () => {});
  await post('comment', { id: 9, text: 'КП' }); assert.deepEqual(db.comments, [{ ENTITY_ID: 9, ENTITY_TYPE: 'deal', COMMENT: 'КП' }]);
  await post('choose', { id: 9, productId: db.products[1].id, price: 1 }); assert.deepEqual([db.rows[0].ownerType, db.rows[0].price], ['D', CATALOG[1].price]);
  assert.equal((await post('choose', { id: 9, productId: 5 })).code, 409);
});
test('лимит запросов повторяется, секрет вебхука не раскрывается', async t => {
  const { db, post } = await setup(t); db.limit = 2; assert.equal((await post('requests')).code, 200);
  db.limit = 10; const e = await post('requests'); assert.equal(e.code, 502); assert.doesNotMatch(JSON.stringify(e), /secret|rest/);
});
test('YandexGPT: заголовки, скрытие контактов, запасной путь без JSON-режима, ошибки', async t => {
  const { db, post } = await setup(t); db.ai = b => b.response_format ? 400 : '{"a":1}';
  assert.equal((await post('ai', { prompt: 'Тел. +7 (918) 123-45-67, a@b.ru, вес 82', json: true })).text, '{"a":1}');
  const { headers, body } = db.prompts[0];
  assert.deepEqual([headers.authorization, headers['x-data-logging-enabled'], headers['openai-project'], body.model], ['Api-Key key', 'false', 'folder', 'gpt://folder/yandexgpt-5.1']);
  assert.equal(body.messages[0].content, 'Тел. [телефон], [почта], вес 82');
  db.ai = () => 401; assert.match((await post('ai', { prompt: 'x' })).error, /не принял ключ/);
  assert.equal(redact('бюджет 130 000, вес 82, 89181234567'), 'бюджет 130 000, вес 82, [телефон]');
});
test('сервер не отвечает чужим сайтам и не отдаёт лишние файлы', async t => {
  const { post, port } = await setup(t);
  assert.equal((await post('status', {}, { Origin: 'http://evil.example' })).code, 403);
  assert.equal((await post('constructor')).code, 404); assert.equal((await post('comment', { id: '1 or 1', text: 'x' })).code, 400);
  const get = (path, host) => new Promise(r => http.get({ port, host: '127.0.0.1', path, headers: host ? { host } : {} }, x => { x.resume(); r(x.statusCode); }));
  assert.deepEqual([await get('/'), await get('/../.env.example'), await get('/%2e%2e/server/server.js'), await get('/', 'evil.example')], [200, 404, 404, 403]);
});
test('демо отвечает в том же формате', () => {
  const d = demoCrm(SAMPLES, CATALOG), id = d.requests()[0].crmId;
  assert.equal(d.say({ id, text: 'Вес?' }).sent, true); assert.equal(d.chat({ id }).messages.length, 2); assert.equal(d.catalog().models.length, 16);
});
