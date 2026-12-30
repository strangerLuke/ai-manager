// Один раз готовит Битрикс24: стадии сделки и поле «Предложение ИИ». Ничего не удаляет и не меняет.
// Запуск: node cloud/setup.js --yes (нужен вебхук администратора CRM в .env)
const { loadEnv } = require('../server/server.js'), { createBitrix } = require('../server/bitrix.js'), { STAGES, FIELD } = require('./worker.js');

async function setup(b, env, log = console.log) {
  const cat = Number(env.BITRIX_CATEGORY_ID) || 0, ENTITY_ID = cat ? `DEAL_STAGE_${cat}` : 'DEAL_STAGE', full = c => cat ? `C${cat}:${c}` : c;
  const have = (await b.call('crm.status.list', { filter: { ENTITY_ID } })).result, first = have.find(s => s.STATUS_ID === full(env.BITRIX_NEW_STAGE || 'NEW'));
  if (!first) throw new Error('В воронке нет начальной стадии. Укажите её код в BITRIX_NEW_STAGE.');
  let sort = Number(first.SORT);
  for (const [code, name, color] of Object.values(STAGES)) {
    sort++;
    if (have.some(s => s.STATUS_ID === full(code))) continue;
    await b.call('crm.status.add', { fields: { ENTITY_ID, STATUS_ID: code, NAME: name, SORT: sort, COLOR: color } }); log('Стадия: ' + name);
  }
  const fields = (await b.call('crm.item.fields', { entityTypeId: 2, useOriginalUfNames: 'Y' })).result.fields;
  if (!fields[FIELD]) { await b.call('crm.deal.userfield.add', { fields: { FIELD_NAME: FIELD.replace('UF_CRM_', ''), USER_TYPE_ID: 'string', EDIT_FORM_LABEL: 'Предложение ИИ', LIST_COLUMN_LABEL: 'Предложение ИИ', SETTINGS: { ROWS: 15 } } }); log('Поле: Предложение ИИ'); }
}
if (require.main === module) (async () => {
  const env = loadEnv(), b = createBitrix(env);
  if (!b) throw new Error('Сначала укажите BITRIX_WEBHOOK_URL в файле .env');
  if (!process.argv.includes('--yes')) return console.log(`В воронку сделок портала ${b.host} будут добавлены стадии: ${Object.values(STAGES).map(s => s[1]).join('; ')}, и поле «Предложение ИИ».\nДля запуска: node cloud/setup.js --yes`);
  await setup(b, env); console.log('Готово.');
})().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { setup };
