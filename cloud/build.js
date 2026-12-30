// Собирает папку build/function: только то, что нужно функции. Её загружает cloud/deploy.sh, а zip можно загрузить в консоли.
const fs = require('node:fs'), path = require('node:path'), root = path.join(__dirname, '..'), out = path.join(root, 'build', 'function');
fs.rmSync(out, { recursive: true, force: true });
for (const f of ['cloud/index.js', 'cloud/worker.js', 'server/bitrix.js', 'server/yandex.js', 'server/fields.json', 'web/engine.js', 'web/ai.js', 'web/flow.js', 'web/catalog.js']) {
  fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true }); fs.copyFileSync(path.join(root, f), path.join(out, f));
}
fs.writeFileSync(path.join(out, 'index.js'), "exports.handler = require('./cloud/index.js').handler;\n");
console.log(out);
