const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { execFileSync } = require('node:child_process');
const { fake } = require('./fake.js'), { createBitrix } = require('../server/bitrix.js'), { createYandex } = require('../server/yandex.js'), { seed } = require('../server/seed.js'), { setup } = require('../cloud/setup.js'), { createWorker, sampleOf, FIELD } = require('../cloud/worker.js');
const { SAMPLES } = require('../web/samples.js');
const old = () => new Date(Date.now() - 120e3).toISOString(), client = (id, text, date = old()) => ({ id: String(id), senderid: '5', text, date });

// Портал с каталогом, пятью заявками и чатами в очереди: ни один сотрудник диалоги ещё не взял.
async function portal(t, extra = {}, cloudEnv = {}) {
  const f = fake(); await new Promise(r => f.server.listen(0, '127.0.0.1', r)); t.after(() => f.server.close());
  const url = `http://127.0.0.1:${f.server.address().port}`, env = { BITRIX_WEBHOOK_URL: url + '/rest/1/secret/', BITRIX_SEND: 'on', ...extra };
  const quiet = async () => {}, b = createBitrix(env, fetch, quiet); await seed(b, env, () => {});
  if (!extra.noSetup) await setup(b, env, () => {});
  f.db.deals.forEach((d, i) => { const s = SAMPLES.find(s => d.title.includes(s.name)); d.sample = s; f.db.chats[d.id] = [client(1, s.text)]; f.db.queued.add(d.id); });
  const logs = [], make = () => createWorker(createBitrix(env, fetch, quiet), { ...env, ...cloudEnv }, { log: m => logs.push(m) });
  const deal = name => f.db.deals.find(d => d.sample.name === name), chat = name => f.db.chats[deal(name).id];
  return { ...f, env, url, b, logs, make, worker: make(), deal, chat };
}
const STAGE = d => d.stageId || 'NEW';

test('весь путь без открытой программы: вопросы, предложение, утверждение, отправка', async t => {
  const { db, worker, deal, chat, make } = await portal(t);
  await worker.tick(null);
  assert.deepEqual(['Марина', 'Алексей', 'Ольга', 'Сергей', 'Ирина'].map(n => STAGE(deal(n))), ['NEW', 'AI_REVIEW', 'NEW', 'AI_HUMAN', 'AI_HUMAN']);
  assert.equal(chat('Марина').length, 2); assert.equal(chat('Марина')[1].senderid, '1');
  assert.equal(chat('Алексей').length, 1, 'до утверждения предложение клиенту не уходит'); assert.equal(chat('Сергей').length, 1); assert.equal(chat('Ирина').length, 1);
  await worker.tick(null); await make().tick(null); assert.equal(chat('Марина').length, 2, 'новый экземпляр функции не спрашивает повторно');

  chat('Марина').push(client(9001, SAMPLES[0].reply)); await worker.tick(null);
  assert.equal(STAGE(deal('Марина')), 'AI_REVIEW'); assert.match(deal('Марина')[FIELD], /Спутник 80 Лайт/);
  Object.assign(deal('Марина'), { [FIELD]: 'Правка менеджера.\n\nСпутник 80 Лайт', stageId: 'AI_APPROVED' }); await worker.tick(null);
  assert.equal(chat('Марина').at(-1).text, 'Правка менеджера.\n\nСпутник 80 Лайт'); assert.equal(STAGE(deal('Марина')), 'AI_SENT');
  const n = chat('Марина').length; await worker.tick(null); assert.equal(chat('Марина').length, n);
  assert.equal(db.comments.filter(c => c.ENTITY_ID === deal('Сергей').id).length, 1);
});
test('сбой после отправки не приводит к повторному письму', async t => {
  const { worker, deal, chat } = await portal(t); await worker.tick(null);
  const d = deal('Алексей'); chat('Алексей').push({ id: '9100', senderid: '1', text: d[FIELD], date: old() }); d.stageId = 'AI_APPROVED';
  await worker.tick(null); assert.equal(chat('Алексей').length, 2); assert.equal(STAGE(d), 'AI_SENT');
});
test('не вмешивается, если с клиентом говорит сотрудник', async t => {
  const { db, worker, deal, chat } = await portal(t);
  chat('Марина').push({ id: '2', senderid: '7', text: 'Здравствуйте, это Олег', date: old() }, client(3, 'Вес 80 кг'));
  db.queued.delete(deal('Ольга').id); db.owners[deal('Ольга').id] = 7; // взял диалог, но ещё не написал
  await worker.tick(null); assert.deepEqual([chat('Марина').length, chat('Ольга').length, STAGE(deal('Ольга'))], [3, 1, 'NEW']);
});
test('ждёт, пока клиент допишет, и не отвечает на старые заявки', async t => {
  const { worker, deal, chat } = await portal(t);
  chat('Марина')[0].date = new Date().toISOString(); deal('Ольга').createdTime = new Date(Date.now() - 48 * 3600e3).toISOString();
  await worker.tick(null); assert.deepEqual([chat('Марина').length, chat('Ольга').length], [1, 1]);
});
test('сообщение, пришедшее во время ответа, отменяет отправку', async t => {
  const { worker, chat } = await portal(t); let once = true;
  const sample = async () => { if (once) { once = false; chat('Марина').push(client(9200, 'Вес 82 кг')); } throw new Error('нет ответа'); }; sample.json = async () => { throw new Error('нет ответа'); };
  await worker.tick(sample); assert.ok(chat('Марина').every(m => m.senderid !== '1'));
});
test('после трёх сообщений без данных зовёт менеджера; без чата и без отправки тоже', async t => {
  const { worker, deal, chat, db } = await portal(t);
  for (let i = 0; i < 4; i++) { await worker.tick(null); chat('Марина').push(client(9300 + i, 'не знаю')); }
  assert.equal(STAGE(deal('Марина')), 'AI_HUMAN'); assert.equal(chat('Марина').filter(m => m.senderid === '1').length, 3);
  const q = await portal(t); delete q.db.chats[q.deal('Марина').id]; await q.worker.tick(null);
  assert.equal(STAGE(q.deal('Марина')), 'AI_HUMAN'); assert.match(q.db.comments.find(c => c.ENTITY_ID === q.deal('Марина').id).COMMENT, /нет чата/);
  const off = await portal(t, { BITRIX_SEND: 'off' }); await off.worker.tick(null); assert.equal(off.chat('Марина').length, 1); assert.equal(STAGE(off.deal('Марина')), 'AI_HUMAN');
});
test('без настройки Битрикс24 модель не вызывается, сбойная сделка не повторяется без конца', async t => {
  const a = await portal(t, { noSetup: true }); let calls = 0; const s = async () => { calls++; }; s.json = s;
  await assert.rejects(a.worker.tick(s), /setup\.js/); assert.equal(calls, 0);
  const { worker, db, logs } = await portal(t); db.products.length = 0;
  for (let i = 0; i < 5; i++) await worker.tick(s);
  assert.equal(calls, 0); assert.equal(logs.length, 15); assert.doesNotMatch(logs.join(), /secret|rest\//);
});
test('функция целиком: сборка, токен сервисного аккаунта, проверка ответов модели, ответ без ошибок', async t => {
  const { db, url, env, deal, chat } = await portal(t);
  db.ai = b => b.response_format ? (/коммерческого/.test(b.messages[0].content) ? '{"intro":"ИМЯ_КЛИЕНТА, здравствуйте! Скидка 50%","why":{},"closing":"Ждём ответа."}' : JSON.stringify({ weight: { value: 70, quote: 'вес 70 кг' }, hip: { value: 36, quote: 'ширина бёдер 36 см' }, usage: { value: 'both', quote: 'каждый день на работу и по дому' }, drive: { value: 'self', quote: 'Езжу сам' }, door: { value: 75, quote: 'Двери дома 75 см' } })) : 'Дарим скидку';
  const dir = execFileSync('node', [path.join(__dirname, '../cloud/build.js')], { encoding: 'utf8' }).trim();
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-')); fs.cpSync(dir, copy, { recursive: true }); t.after(() => fs.rmSync(copy, { recursive: true })); // вне репозитория: проверяем, что файлов хватает
  const set = { ...env, YANDEX_FOLDER_ID: 'folder', YANDEX_BASE_URL: url + '/v1' }; Object.assign(process.env, set); t.after(() => Object.keys(set).forEach(k => delete process.env[k]));
  const { handler } = require(path.join(copy, 'index.js')), out = await handler({}, { token: { access_token: 'iam' } });
  assert.equal(out.statusCode, 200); assert.equal(JSON.parse(out.body).error, undefined, out.body);
  assert.equal(db.prompts[0].headers.authorization, 'Bearer iam');
  assert.match(deal('Алексей')[FIELD], /Ждём ответа/); assert.doesNotMatch(deal('Алексей')[FIELD], /Скидка|ИМЯ_/); assert.doesNotMatch(chat('Марина').at(-1).text, /скидку/);
  delete process.env.BITRIX_WEBHOOK_URL; delete require.cache[require.resolve(path.join(copy, 'cloud/index.js'))];
  assert.equal((await require(path.join(copy, 'cloud/index.js')).handler({}, {})).statusCode, 200);
});
test('повторная настройка ничего не дублирует, стадии стоят до успешной', async t => {
  const { db, b, env } = await portal(t); await setup(b, env, () => {});
  assert.equal(db.stages.length, 7); assert.ok(db.stages.filter(s => /^AI_/.test(s.STATUS_ID)).every(s => s.SORT > 10 && s.SORT < 20));
});
