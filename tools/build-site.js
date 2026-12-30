// Собирает программу в один файл build/site/index.html: стили, код и шрифты внутри, внешних запросов нет.
// Файл открывается двойным щелчком, папку build/site можно загрузить на любой хостинг статических сайтов.
const fs = require('node:fs'), path = require('node:path'), web = path.join(__dirname, '..', 'web'), out = path.join(__dirname, '..', 'build', 'site');
const read = f => fs.readFileSync(path.join(web, f), 'utf8');
const fonts = read('fonts/fonts.css').replace(/url\(([\w.]+)\)/g, (_, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(web, "fonts", f)).toString('base64')})`);
const html = read('index.html')
  .replace(/<meta name="claude:search"[^>]*>\n/, '')
  .replace(/<link rel="stylesheet" href="fonts\/fonts\.css">/, () => `<style>\n${fonts}</style>`)
  .replace(/<link rel="stylesheet" href="style\.css">/, () => `<style>\n${read('style.css')}</style>`)
  .replace(/<script src="(\w+\.js)"><\/script>/g, (_, f) => `<script>\n${read(f).replace(/<\/script/g, '<\\/script')}\n</script>`);
const left = html.match(/(?:src|href)="(?!#)[^"$]*"/g);
if (left) throw new Error('Остались внешние ссылки: ' + left.join(', '));
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log(path.join(out, 'index.html'));
