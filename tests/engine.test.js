const test = require('node:test'), assert = require('node:assert');
const E = require('../web/engine.js'), { CATALOG } = require('../web/catalog.js'), { SAMPLES } = require('../web/samples.js');
const run = id => { const s = SAMPLES.find(x => x.id === id); return E.val(E.parseByRules(s.text + '\n' + s.reply)); };
const ids = p => E.match(p, CATALOG).picks.map(c => c.m.id);

test('заявка 1: сначала не хватает мерок, после ответа есть три модели', () => {
  const first = E.val(E.parseByRules(SAMPLES[0].text));
  assert.deepEqual(first, { age: 78, usage: 'both' });
  assert.deepEqual(E.missing(first).must, ['weight', 'hip', 'drive', 'door']);
  const p = run('z1');
  assert.deepEqual(p, { weight: 82, hip: 41, door: 68, age: 78, budget: 40000, usage: 'both', drive: 'attendant', car: 'yes' });
  assert.deepEqual(E.missing(p).must, []);
  assert.equal(ids(p).length, 3); assert.equal(ids(p)[0], 'kat80');
});
test('заявка 2: данных хватает сразу, активные модели первыми', () => {
  const p = run('z2');
  assert.deepEqual([p.weight, p.hip, p.door, p.budget, p.drive, p.usage, p.car, p.active], [70, 36, 75, 130000, 'self', 'both', 'yes', 'yes']);
  assert.deepEqual(E.missing(p).must, []);
  const got = E.match(p, CATALOG).picks; assert.equal(got.length, 3); assert.equal(got[0].m.type, 'active');
});
test('заявка 3: только электрические', () => {
  const p = run('z3'); assert.equal(p.cert, 'yes');
  const got = E.match(p, CATALOG).picks; assert.ok(got.length >= 2); assert.ok(got.every(c => c.m.type === 'electric'));
});
test('заявка 4: подходящих нет, причина в проёме', () => {
  const p = run('z4'), r = E.match(p, CATALOG);
  assert.equal(p.usage, 'indoor'); assert.equal(r.picks.length, 0); assert.equal(r.near[0].fails[0].k, 'door');
  assert.match(E.noMatchText('Сергей', r), /проём от 80 см/);
});
test('заявка 5: ребёнок уходит к специалисту', () => assert.equal(E.escalation(run('z5')).length, 2));

test('ни одна рекомендованная модель не нарушает ограничений на сетке профилей', () => {
  let n = 0;
  for (const drive of ['self', 'attendant', 'electric']) for (const usage of ['indoor', 'outdoor', 'both'])
    for (let weight = 40; weight <= 200; weight += 20) for (let hip = 30; hip <= 58; hip += 2) for (const door of [60, 68, 76, 90]) for (const budget of [undefined, 30000, 150000]) {
      const p = { drive, usage, weight, hip, door, budget };
      const picks = E.match(p, CATALOG).picks; assert.ok(picks.length <= 3); assert.equal(new Set(picks).size, picks.length);
      for (const c of picks) { n++;
        assert.ok(c.m.load >= weight * 1.1); assert.ok(c.seat > hip); assert.notEqual(c.m.type, 'child');
        if (usage !== 'outdoor') assert.ok(c.width + 2 <= door);
        if (usage !== 'indoor') assert.ok(c.m.places.includes('outdoor'));
        if (budget) assert.ok(c.m.price <= budget * 1.15);
      }
    }
  assert.ok(n > 1000);
});
test('поля ИИ без дословной цитаты отбрасываются', () => {
  const t = 'Вес 82 кг, бёдра сорок один';
  const r = E.verifyFields({ weight: { value: 82, quote: 'вес 82 кг' }, hip: { value: 41, quote: 'бедра сорок один' }, door: { value: 70, quote: 'дверь 70' }, drive: { value: 'rocket', quote: 'вес' }, age: { value: 900, quote: '82' } }, t);
  assert.equal(r.fields.weight.warn, false); assert.equal(r.fields.hip.warn, true);
  assert.deepEqual(r.dropped, ['Кто управляет', 'Самый узкий проём', 'Возраст']);
});
test('текст ИИ с чужим числом, ценой или скидкой не проходит', () => {
  assert.equal(E.guardText('Сиденье 46 см вам подойдёт.', [46]), '');
  assert.match(E.guardText('Весит всего 9 кг.', [46]), /число 9/);
  assert.ok(E.guardText('Сделаем скидку.', [])); assert.ok(E.guardText('Цена 100 ₽', [100]));
  assert.deepEqual(E.numbers('40 000 и 10,2'), [40000, 10.2]);
});
test('бюджет, вес коляски и опасные формулировки', () => {
  assert.equal(E.val(E.parseByRules('бюджет 45 тыс')).budget, 45000);
  assert.equal(E.val(E.parseByRules('не дороже 60 000 руб')).budget, 60000);
  assert.equal(E.val(E.parseByRules('Нужна коляска для прогулок')).usage, undefined);
});
test('вопросы ИИ уходят клиенту только после проверки', () => {
  assert.equal(E.guardQuestions('Здравствуйте!\n1. Вес?\n2. Ширина?', {}, 2), '');
  assert.match(E.guardQuestions('1. Вес?', {}, 2), /не все/);
  assert.ok(E.guardQuestions('1. Вес? 2. Ширина? Сделаем скидку', {}, 2));
  assert.match(E.guardQuestions('1. Вес? 2. Ширина? Привезём за 14 дней', {}, 2), /число 14/);
  const miss = { must: ['hip'], nice: ['cert'] };
  assert.deepEqual([E.askKeys(miss, 0), E.askKeys(miss, 1)], [['hip', 'cert'], ['hip']]);
});
