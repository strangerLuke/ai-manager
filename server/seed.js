// Наполняет ТЕСТОВЫЙ портал Битрикс24 условным каталогом и заявками. Запуск: node server/seed.js --yes
const { loadEnv } = require('./server.js'), { createBitrix } = require('./bitrix.js'), FIELDS = require('./fields.json');
const { CATALOG, TYPE } = require('../web/catalog.js'), { SAMPLES } = require('../web/samples.js');

async function seed(b, env, log = console.log) {
  const iblockId = Number(env.BITRIX_IBLOCK_ID) || (await b.list('catalog.catalog.list', 'catalogs', {})).find(c => !c.productIblockId)?.iblockId;
  if (!iblockId) throw new Error('Каталог товаров не найден. Укажите BITRIX_IBLOCK_ID.');
  const props = await b.list('catalog.productProperty.list', 'productProperties', { filter: { iblockId } }), ids = {};
  for (const [k, [code, name]] of Object.entries(FIELDS)) {
    ids[k] = props.find(p => p.code === code)?.id || (await b.call('catalog.productProperty.add', { fields: { iblockId, name, code, propertyType: 'S', active: 'Y' } })).result.productProperty.id;
  }
  const have = new Set((await b.list('catalog.product.list', 'products', { select: ['id', 'iblockId', 'xmlId'], filter: { iblockId } })).map(p => p.xmlId));
  for (const m of CATALOG) {
    if (have.has('demo-' + m.id)) continue;
    const v = { type: TYPE[m.type], seats: m.seats.join('; '), width: m.seats.map(s => s + m.extra).join('; '), load: m.load, weight: m.weight, fold: m.fold ? 'да' : 'нет', places: m.places.map(x => x === 'indoor' ? 'дома' : 'на улице').join(', '), tyres: m.tyres, days: m.days, range: m.range, note: m.note };
    const fields = { iblockId, name: m.name, xmlId: 'demo-' + m.id, active: 'Y' };
    for (const [k, x] of Object.entries(v)) if (x != null) fields['property' + ids[k]] = String(x);
    const id = (await b.call('catalog.product.add', { fields })).result.element.id;
    await b.call('catalog.price.add', { fields: { productId: id, catalogGroupId: Number(env.BITRIX_PRICE_GROUP) || 1, price: m.price, currency: 'RUB' } });
    log('Товар: ' + m.name);
  }
  const type = b.entity === 'deal' ? 2 : 1;
  const old = new Set((await b.call('crm.item.list', { entityTypeId: type, select: ['id', 'title'], filter: { '%title': '[демо]' } })).result.items.map(x => x.title));
  for (const s of [...SAMPLES].reverse()) {
    const title = `[демо] ${s.name}: ${s.topic}`; if (old.has(title)) continue;
    await b.call('crm.item.add', { entityTypeId: type, fields: { title, comments: s.text } }); log('Заявка: ' + title);
  }
}
if (require.main === module) (async () => {
  const env = loadEnv(), b = createBitrix(env);
  if (!b) throw new Error('Сначала укажите BITRIX_WEBHOOK_URL в файле .env');
  if (!process.argv.includes('--yes')) return console.log(`Будут созданы свойства, ${CATALOG.length} условных товаров и ${SAMPLES.length} заявок на портале ${b.host}.\nЗапускайте только на тестовом портале: node server/seed.js --yes`);
  await seed(b, env); console.log('Готово.');
})().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { seed };
