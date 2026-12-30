// Точка входа Yandex Cloud Functions. Вызывает таймер раз в минуту, публичного адреса у функции нет.
const { createBitrix } = require('../server/bitrix.js'), { createYandex } = require('../server/yandex.js'), { createWorker, sampleOf } = require('./worker.js');
let worker = null, busy = false;

module.exports.handler = async (event, context) => {
  if (busy) return { statusCode: 200, body: 'предыдущий запуск ещё идёт' };
  busy = true;
  try {
    const env = process.env;
    if (!worker) {
      const crm = createBitrix({ ...env, BITRIX_ENTITY: 'deal' });
      if (!crm) throw new Error('Не задан BITRIX_WEBHOOK_URL');
      worker = createWorker(crm, env, { log: m => console.log(m) });
    }
    const ai = createYandex({ YANDEX_TIMEOUT_MS: '12000', ...env, YANDEX_IAM_TOKEN: context?.token?.access_token });
    if (!ai) console.log('YandexGPT не подключён, работают правила и шаблоны');
    const done = await worker.tick(sampleOf(ai));
    if (Object.keys(done).length) console.log(JSON.stringify(done)); // только счётчики: тексты клиентов в журнал не пишем
    return { statusCode: 200, body: JSON.stringify(done) };
  } catch (e) { console.error(e.message); return { statusCode: 200, body: 'ошибка, подробности в журнале' }; } // иначе таймер запустит повтор поверх следующей минуты
  finally { busy = false; }
};
