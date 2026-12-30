// Детерминированная часть помощника: какие данные нужны, что подходит, сколько стоит, можно ли верить тексту ИИ.
// Здесь нет обращений к модели, поэтому один и тот же профиль всегда даёт один и тот же подбор.
(function (root) {
  // Настройки магазина. Припуск к ширине бёдер взят из открытых рекомендаций (README), запасы по весу
  // и проёму это допущения прототипа, их должен утвердить специалист магазина.
  const RULES = { seatIdeal: 5, seatMin: 2.5, seatMax: 7, loadReserve: 1.1, doorGap: 2, budgetOver: 1.15 };

  const FIELDS = {
    weight: { label: 'Вес пользователя', unit: 'кг', min: 8, max: 300, ask: 'Сколько весит человек, для которого подбираем коляску?' },
    hip: { label: 'Ширина бёдер', unit: 'см', min: 15, max: 90, ask: 'Какая ширина бёдер в самом широком месте? Измерьте сидя, по прямой, в обычной одежде.' },
    usage: { label: 'Где ездить', options: { indoor: 'дома', outdoor: 'на улице', both: 'дома и на улице' }, ask: 'Где будете пользоваться коляской: только дома, на улице или и там и там?' },
    drive: { label: 'Кто управляет', options: { self: 'сам, руками', attendant: 'сопровождающий', electric: 'электропривод' }, ask: 'Кто будет управлять коляской: сам пользователь руками, сопровождающий, или нужен электропривод?' },
    door: { label: 'Самый узкий проём', unit: 'см', min: 40, max: 200, ask: 'Какая ширина самого узкого дверного проёма дома? Часто это ванная. Мерьте просвет при открытой двери.' },
    budget: { label: 'Бюджет', unit: '₽', min: 3000, max: 3000000, ask: 'На какой бюджет ориентируетесь?' },
    car: { label: 'Возить в машине', options: { yes: 'да', no: 'нет' }, ask: 'Нужно ли складывать коляску и возить её в машине?' },
    cert: { label: 'Сертификат СФР', options: { yes: 'есть', no: 'нет' }, ask: 'Есть ли у вас электронный сертификат СФР на коляску?' },
    age: { label: 'Возраст', unit: 'лет', min: 1, max: 110 },
    active: { label: 'Активный пользователь', options: { yes: 'да', no: 'нет' } },
    posture: { label: 'Сложная посадка', options: { yes: 'да', no: 'нет' } }
  };
  const REQUIRED = ['weight', 'hip', 'usage', 'drive'];
  const USEFUL = ['budget', 'car', 'cert'];

  const val = p => Object.fromEntries(Object.entries(p || {}).map(([k, f]) => [k, f && f.v]).filter(([, v]) => v != null && v !== ''));
  const money = n => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '\u00a0') + '\u00a0₽';
  const dec = n => String(n).replace('.', ',');

  // Чего не хватает. must останавливает подбор, nice только улучшает его.
  function missing(p) {
    const must = REQUIRED.filter(k => p[k] == null);
    if (p.usage !== 'outdoor' && p.door == null) must.push('door');
    return { must, nice: USEFUL.filter(k => p[k] == null) };
  }

  // Когда помощник не подбирает сам, а передаёт заявку специалисту.
  function escalation(p) {
    const why = [];
    if (p.age != null && p.age < 18) why.push('Коляска нужна ребёнку: размеры и поддержку посадки определяет специалист.');
    if (p.posture === 'yes') why.push('Человеку трудно удерживать посадку, есть пролежни или другая сложность: нужна консультация физического терапевта или эрготерапевта.');
    return why;
  }

  function pickSeat(hip, seats) {
    const ok = seats.filter(s => s - hip >= RULES.seatMin && s - hip <= RULES.seatMax);
    return ok.sort((a, b) => Math.abs(a - hip - RULES.seatIdeal) - Math.abs(b - hip - RULES.seatIdeal) || a - b)[0] || null;
  }

  // Проверяет модель по обязательным условиям и возвращает причины отказа.
  function check(m, p) {
    const fails = [];
    const kinds = { self: ['manual', 'active'], attendant: ['transit', 'manual'], electric: ['electric'] }[p.drive];
    if (!kinds.includes(m.type)) fails.push({ k: 'type', t: 'не подходит способ управления' });
    if (p.usage !== 'indoor' && !m.places.includes('outdoor')) fails.push({ k: 'place', t: 'не для улицы' });
    const seat = pickSeat(p.hip, m.seats);
    if (!seat) fails.push({ k: 'seat', t: `нет сиденья под бёдра ${dec(p.hip)} см` });
    const need = Math.ceil(p.weight * RULES.loadReserve);
    if (need > m.load) fails.push({ k: 'load', t: `выдерживает ${m.load} кг, а с запасом нужно ${need} кг` });
    const width = seat ? seat + m.extra : null;
    if (seat && p.usage !== 'outdoor' && width + RULES.doorGap > p.door) fails.push({ k: 'door', t: `ширина ${width} см, нужен проём от ${width + RULES.doorGap} см`, need: width + RULES.doorGap });
    if (p.budget && m.price > p.budget * RULES.budgetOver) fails.push({ k: 'budget', t: `цена ${money(m.price)} заметно выше бюджета` });
    return { m, seat, width, fails };
  }

  function score(c, p) {
    const m = c.m; let s = 50;
    s -= Math.abs(c.seat - p.hip - RULES.seatIdeal) * 3;
    if (p.drive === 'attendant' && m.type === 'transit') s += 14;
    if (p.active === 'yes') s += m.type === 'active' ? 25 : -10;
    if (p.active !== 'yes' && m.type === 'active') s -= 15;
    if (p.usage !== 'indoor' && m.tyres === 'пневматические') s += 10;
    if (p.car === 'yes') s += (m.fold ? 10 : 0) + Math.max(0, 20 - m.weight);
    if (p.budget) s += m.price <= p.budget ? 10 : -15;
    if (p.budget) s -= 10 * m.price / p.budget;
    s -= Math.min(m.days ?? 10, 20) / 2;
    if (m.load > p.weight * 1.8) s -= 6; // избыточно усиленная рама тяжелее и дороже
    return Math.round(s * 10) / 10;
  }

  function match(p, catalog) {
    const all = catalog.map(m => check(m, p));
    const fit = all.filter(c => !c.fails.length).map(c => ({ ...c, score: score(c, p) })).sort((a, b) => b.score - a.score || a.m.price - b.m.price);
    const picks = fit.slice(0, 1);
    if (fit.length > 1) {
      const best = fit[0], rest = fit.slice(1);
      const cheap = rest.filter(c => c.m.price < best.m.price).sort((a, b) => b.score - a.score)[0];
      if (cheap) picks.push(cheap);
      for (const c of rest) if (picks.length < 3 && !picks.includes(c)) picks.push(c);
    }
    picks.forEach((c, i) => {
      const b = picks[0].m;
      c.role = i === 0 ? 'Рекомендуем' : c.m.price < b.price ? `Дешевле на ${money(b.price - c.m.price)}`
        : c.m.weight < b.weight ? `Легче на ${dec(+(b.weight - c.m.weight).toFixed(1))} кг`
        : b.type === 'transit' && c.m.type === 'manual' ? 'Можно ехать самостоятельно' : c.m.load > b.load ? 'Больше запас по весу' : 'Альтернатива';
    });
    const rejected = all.filter(c => c.fails.length);
    // Модели, которым мешает ровно одно условие: подсказка менеджеру, что можно обсудить с клиентом.
    const near = rejected.filter(c => c.fails.length === 1 && c.fails[0].k !== 'type').sort((a, b) => (a.width || 0) - (b.width || 0));
    return { picks, rejected, near, rest: fit.filter(c => !picks.includes(c)), total: all.length, fit: fit.length };
  }

  // Причины выбора собираются из проверенных фактов, без участия модели.
  function reasons(c, p) {
    const r = [`Сиденье ${c.seat} см: на ${dec(c.seat - p.hip)} см шире бёдер`];
    if (p.usage !== 'outdoor') r.push(`Общая ширина ${c.width} см, проём ${dec(p.door)} см`);
    r.push(`Выдерживает ${c.m.load} кг при весе ${dec(p.weight)} кг`);
    if (p.car === 'yes') r.push(c.m.fold ? `Складывается, весит ${dec(c.m.weight)} кг` : `Рама не складывается, вес ${dec(c.m.weight)} кг: проверьте багажник`);
    if (p.usage !== 'indoor' && c.m.tyres === 'пневматические') r.push('Пневматические шины смягчают неровности');
    if (p.budget && c.m.price > p.budget) r.push(`Дороже бюджета на ${money(c.m.price - p.budget)}`);
    return r;
  }

  // --- Разбор текста без ИИ: запасной режим ---
  function parseByRules(text) {
    const out = {};
    const put = (k, v, q) => { if (out[k] == null && v != null) out[k] = { v, q: q.trim(), src: 'rules' }; };
    const num = (k, re, conv = x => +x.replace(',', '.')) => {
      const m = re.exec(text); if (!m) return;
      const v = conv(m[1], m), f = FIELDS[k];
      if (v >= f.min && v <= f.max) put(k, v, m[0]);
    };
    const has = (k, v, re) => { const m = re.exec(text); if (m) put(k, v, m[0]); };
    num('weight', /(?<![а-яё])вес(?:ит|ом|а|у)?(?![а-яё])[^.\d]{0,15}(\d{1,3}(?:,\d)?)/i);
    num('weight', /(\d{2,3})\s*(?:кг|килограмм)/i);
    num('hip', /(?:б[её]д[а-яё]*|таз[а-яё]*)[^\d]{0,30}?(\d{2}(?:,\d)?)/i);
    num('door', /(?:про[её]м[а-яё]*|двер[а-яё]*)[^.\d]{0,40}?(\d{2,3})/i);
    num('age', /(\d{1,3})\s*(?:лет|год)/i);
    num('budget', /(?:бюджет[а-яё]*|не дороже|в пределах|(?<![а-яё])до)[^.\d]{0,15}(\d[\d \u00a0]*\d|\d)\s*(тыс[а-яё]*|т\.?\s?р|к(?![а-яё])|руб[а-яё]*|р(?![а-яё])|₽)/i,
      (x, m) => +x.replace(/[^\d]/g, '') * (/^(тыс|т|к)/i.test(m[2]) ? 1000 : 1));
    const inn = /(?:по квартире|по дому|(?<![а-яё])дома|в помещении|в квартире)/i.exec(text);
    const only = /только (?:по квартире|по дому|дома|в квартире)/i.exec(text);
    const outd = /(?:во двор[а-яё]*|на улиц[а-яё]*|по улице|гуля[а-яё]*|прогул[а-яё]*|на работу)/i.exec(text);
    if (only) put('usage', 'indoor', only[0]);
    else if (inn && outd) put('usage', 'both', outd[0]);
    else if (inn) put('usage', 'indoor', inn[0]);
    // Одно упоминание прогулки не означает, что дома коляска не нужна: оставляем вопрос клиенту.
    has('usage', 'outdoor', /только (?:на улиц[а-яё]*|для прогулок|для улицы)/i);
    has('drive', 'electric', /(?:электропривод[а-яё]*|электроколяск[а-яё]*|электрическ[а-яё]*)/i);
    has('drive', 'attendant', /(?:возить буд[а-яё]* (?:я|мы)|буд[а-яё]* возить (?:я|мы)|сопровождающ[а-яё]*)/i);
    has('drive', 'self', /(?:езжу сам[а-яё]*|сам[а-яё]* (?:буд[а-яё]* )?(?:езд[а-яё]*|управля[а-яё]*))/i);
    has('car', 'yes', /(?:багажник[а-яё]*|вожу машину|в машин[а-яё]*)/i);
    has('cert', 'no', /(?:нет|без) (?:электронного )?сертификата/i);
    has('cert', 'yes', /(?:есть|получили|имеется) (?:электронный )?сертификат/i);
    has('active', 'yes', /активн[а-яё]* коляск[а-яё]*/i);
    has('posture', 'yes', /(?:спину[^.,]{0,8} не держит|не держит (?:спину|голову)|пролежн[а-яё]*)/i);
    return out;
  }

  // --- Контроль ответов ИИ ---
  const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”„]/g, '').replace(/\s+/g, ' ').trim();

  // Каждое поле от модели должно опираться на дословную цитату из письма клиента.
  function verifyFields(raw, text) {
    const out = {}, dropped = [], src = norm(text);
    for (const [k, f] of Object.entries(FIELDS)) {
      const r = raw && raw[k]; if (!r || typeof r !== 'object' || r.value == null || r.value === '') continue;
      const q = String(r.quote || ''), found = norm(q).length > 1 && src.includes(norm(q));
      if (!found) { dropped.push(f.label); continue; }
      if (f.options) { if (Object.hasOwn(f.options, r.value)) out[k] = { v: r.value, q, src: 'ai' }; else dropped.push(f.label); continue; }
      const v = Number(r.value);
      if (!Number.isFinite(v) || v < f.min || v > f.max) { dropped.push(f.label); continue; }
      const digits = numbers(q);
      const seen = digits.includes(v) || (k === 'budget' && digits.includes(v / 1000)) || (k === 'budget' && digits.includes(v / 1e6));
      out[k] = { v, q, src: 'ai', warn: !seen }; // число названо словами или пересчитано: просим менеджера взглянуть
    }
    return { fields: out, dropped };
  }

  function numbers(s) {
    return (String(s).replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1').match(/\d+(?:[.,]\d+)?/g) || []).map(x => +x.replace(',', '.'));
  }

  // Числа в тексте ИИ сверяются с профилем и карточкой товара. Цены и скидки моделью не пишутся вовсе.
  function guardText(t, allowed, max = 700) {
    if (typeof t !== 'string' || !t.trim()) return 'пустой текст';
    if (t.length > max) return 'слишком длинный текст';
    if (/₽|руб|скидк|бесплатн|гарантир|вылеч|вылечит/i.test(t)) return 'цена, скидка или обещание';
    const bad = numbers(t).filter(n => !allowed.includes(n));
    return bad.length ? `число ${dec(bad[0])}, которого нет в данных` : '';
  }
  const allowedNumbers = (p, c) => {
    const a = Object.values(p).filter(x => typeof x === 'number');
    // Номер из названия модели тоже допустим («Спутник 80 Лайт»).
    if (c) a.push(c.seat, c.width, c.m.load, c.m.weight, c.m.days, c.seat - p.hip, ...(c.m.range ? [c.m.range] : []), ...numbers(c.m.name));
    return a;
  };

  // --- Тексты по шаблону ---
  // Что спросить в этом сообщении: в первый раз ещё и желательное, дальше только обязательное.
  const MAX_ASKS = 3; // после стольких сообщений без результата диалог забирает менеджер
  const askKeys = (miss, round) => (round ? miss.must : [...miss.must, ...miss.nice]).slice(0, 6);
  // Вопросы уходят клиенту без менеджера, поэтому сообщение ИИ проверяется перед отправкой.
  function guardQuestions(t, p, count) {
    const list = Array.from({ length: Math.max(count, 3) }, (_, i) => i + 1);
    return guardText(t, [...list, ...allowedNumbers(p)], 1800) || ((t.match(/\?/g) || []).length < count ? 'заданы не все вопросы' : '');
  }
  function clarifyTemplate(name, miss, round = 0) {
    const keys = askKeys(miss, round);
    if (round) return `Спасибо! Осталось уточнить:\n\n${keys.map((k, i) => `${i + 1}. ${FIELDS[k].ask}`).join('\n')}\n\nЕсли измерить не получается, так и напишите, подключу менеджера.`;
    return `${hello(name)} Я виртуальный помощник магазина. Чтобы коляска подошла по размеру и прошла в двери, ответьте, пожалуйста, на несколько вопросов:\n\n`
      + keys.map((k, i) => `${i + 1}. ${FIELDS[k].ask}`).join('\n')
      + '\n\nЕсли что-то сложно измерить, напишите, подключу менеджера. После ответа менеджер пришлёт 2–3 подходящие модели с ценами.';
  }
  function proposalTemplate(name, p, picks) {
    const why = c => {
      const place = p.usage === 'indoor' ? 'для дома' : p.usage === 'outdoor' ? 'для улицы' : 'для дома и улицы';
      const t = [`Подходит ${place}.`, c.m.note ? `${c.m.note}.` : ''].filter(Boolean);
      if (p.usage !== 'outdoor') t.push(`Проходит в проём ${dec(p.door)} см.`);
      if (p.car === 'yes' && c.m.fold) t.push('Складывается для перевозки в машине.');
      return t.join(' ');
    };
    return {
      intro: `${hello(name)} Спасибо за ответы. По вашим меркам ${picks.length === 1 ? 'подошла одна модель' : 'подошли такие модели'}. Начать советую с первой: она лучше всего отвечает вашим условиям.`,
      why: Object.fromEntries(picks.map(c => [c.m.id, why(c)])),
      closing: 'Напишите, какая модель вам ближе. Перед оформлением ещё раз сверим мерки, наличие и доставку в ваш город.'
    };
  }
  function noMatchText(name, r) {
    const door = r.near.find(c => c.fails[0].k === 'door');
    return `${hello(name)} Мы проверили все модели по вашим меркам, и готового варианта пока нет.`
      + (door ? ` Главная причина: для подходящей по размеру коляски нужен проём от ${door.fails[0].need} см.` : '')
      + ' Не хотим предлагать модель, которая не пройдёт в дверь или не выдержит вес.\n\nПередаю вашу заявку специалисту.'
      + (door ? ' Измерьте, пожалуйста, просвет при полностью открытой двери и напишите, можно ли снять дверное полотно: иногда это добавляет несколько сантиметров.' : ' Он свяжется с вами и предложит решение.');
  }
  const hello = name => name && name !== 'Клиент' ? `Здравствуйте, ${name}!` : 'Здравствуйте!';
  const specialistText = (name) => `${hello(name)} Спасибо, что написали. В вашей ситуации коляску важно подобрать вместе со специалистом: он поможет снять мерки и определит, какая поддержка нужна при посадке. Поэтому я не буду советовать модель по переписке.\n\nПередаю заявку на консультацию. Напишите, пожалуйста, удобное время для звонка, ваш город и есть ли рекомендации врача или ИПРА.`;

  const api = { RULES, FIELDS, val, money, dec, missing, escalation, pickSeat, check, match, reasons, parseByRules, verifyFields, numbers, guardText, allowedNumbers, MAX_ASKS, askKeys, guardQuestions, clarifyTemplate, proposalTemplate, noMatchText, specialistText };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(this);
