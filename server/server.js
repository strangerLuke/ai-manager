// Локальный сервер: отдаёт страницу и хранит ключи, чтобы они не попадали в браузер.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { createYandex } = require('./yandex.js'), { createBitrix } = require('./bitrix.js');
const WEB = path.join(__dirname, '..', 'web');
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };

function createServer(env, deps = {}) {
  const ai = createYandex(env, deps.fetch), crm = createBitrix(env, deps.fetch, deps.pause);
  const need = x => { if (!x) throw Object.assign(new Error('Битрикс24 не подключён'), { status: 409 }); return x; };
  const id = v => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) throw Object.assign(new Error('Неверный номер'), { status: 400 }); return n; };
  const text = (v, max) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw Object.assign(new Error('Неверный текст'), { status: 400 }); return v; };
  const routes = {
    status: () => ({ ai: ai && { name: ai.name, model: ai.model }, crm: crm && { host: crm.host, entity: crm.entity, send: crm.canSend }, shop: env.SHOP_NAME || '' }),
    ai: b => { if (!ai) throw Object.assign(new Error('YandexGPT не подключён'), { status: 409 }); return ai.ask(text(b.prompt, 30000), !!b.json); },
    catalog: b => need(crm).catalog(!!b.force),
    requests: () => need(crm).requests(),
    chat: b => need(crm).chat(id(b.id)),
    say: b => need(crm).say(id(b.id), text(b.text, 5000)),
    comment: b => need(crm).comment(id(b.id), text(b.text, 20000)),
    choose: b => need(crm).choose(id(b.id), id(b.productId))
  };
  return http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' }); res.end(body); };
    const json = (code, o) => send(code, JSON.stringify(o));
    try {
      // Программа рассчитана на один компьютер: чужие сайты не должны обращаться к ней через браузер менеджера.
      const host = req.headers.host || '';
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return json(403, { error: 'Доступ только с этого компьютера' });
      const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (name.startsWith('/api/')) {
        const fn = Object.hasOwn(routes, name.slice(5)) && routes[name.slice(5)];
        if (!fn) return json(404, { error: 'Нет такого запроса' });
        if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] || '') || (req.headers.origin && req.headers.origin !== 'http://' + host)) return json(403, { error: 'Запрос отклонён' });
        let raw = ''; req.setEncoding('utf8');
        for await (const c of req) { raw += c; if (raw.length > 100000) return json(413, { error: 'Слишком большой запрос' }); }
        return json(200, await fn(JSON.parse(raw || '{}')));
      }
      const file = path.join(WEB, name === '/' ? 'index.html' : path.normalize(name));
      if (!file.startsWith(WEB + path.sep) || !MIME[path.extname(file)] || !fs.existsSync(file)) return send(404, 'Не найдено', 'text/plain');
      send(200, fs.readFileSync(file), MIME[path.extname(file)]);
    } catch (e) { json(e.status || (e instanceof SyntaxError ? 400 : 500), { error: e.status ? e.message : 'Внутренняя ошибка' }); if (!e.status) console.error(e.message); }
  });
}

function loadEnv() { const f = path.join(__dirname, '..', '.env'); if (fs.existsSync(f)) process.loadEnvFile(f); return process.env; }
if (require.main === module) {
  try {
    const env = loadEnv(), port = Number(env.PORT) || 8080;
    createServer(env).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Порт ${port} занят. Укажите другой PORT в файле .env.` : e.message); process.exit(1); })
      .listen(port, '127.0.0.1', () => {
        console.log(`Помощник работает: http://localhost:${port}`);
        console.log('YandexGPT: ' + (env.YANDEX_API_KEY && env.YANDEX_FOLDER_ID ? 'ключ задан' : 'не подключён, работают правила'));
        console.log('Битрикс24: ' + (env.BITRIX_WEBHOOK_URL ? `вебхук задан, отправка клиентам ${env.BITRIX_SEND === 'on' ? 'ВКЛЮЧЕНА' : 'выключена'}` : 'не подключён, заявки и каталог условные'));
      });
  } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { createServer, loadEnv };
