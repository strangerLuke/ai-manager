// YandexGPT через Yandex AI Studio (OpenAI-совместимый Chat Completions API).
// Документация: https://aistudio.yandex.ru/docs/en/ai-studio/operations/generation/completions-basic
const MODEL = 'yandexgpt-5.1';

// Телефоны и почта для подбора не нужны, поэтому в модель не передаются.
const redact = s => String(s)
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[почта]')
  .replace(/(?<!\d)(?:\+7|8|7)[\s\-(]*\d{3}[\s\-)]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g, '[телефон]');

function createYandex(env, fetchFn = fetch) {
  // На сервере в Yandex Cloud ключ не нужен: функция получает временный токен сервисного аккаунта.
  const key = env.YANDEX_API_KEY, iam = env.YANDEX_IAM_TOKEN, folder = env.YANDEX_FOLDER_ID, model = env.YANDEX_MODEL || MODEL;
  if (!(key || iam) || !folder) return null;
  const url = (env.YANDEX_BASE_URL || 'https://ai.api.cloud.yandex.net/v1') + '/chat/completions';
  async function call(prompt, json) {
    const res = await fetchFn(url, {
      method: 'POST', signal: AbortSignal.timeout(Number(env.YANDEX_TIMEOUT_MS) || 45000),
      headers: { 'Content-Type': 'application/json', Authorization: iam ? `Bearer ${iam}` : `Api-Key ${key}`, 'OpenAI-Project': folder, 'x-data-logging-enabled': 'false' },
      body: JSON.stringify({ model: `gpt://${folder}/${model}`, temperature: json ? 0 : 0.3, max_tokens: 2000, messages: [{ role: 'user', content: redact(prompt) }], ...(json ? { response_format: { type: 'json_object' } } : {}) })
    });
    return res;
  }
  return {
    name: 'YandexGPT', model,
    async ask(prompt, json) {
      let res = await call(prompt, json);
      if (res.status === 400 && json) res = await call(prompt + '\n\nВерни только JSON, без пояснений.', false); // модель без JSON-режима
      if (!res.ok) throw Object.assign(new Error({ 401: 'Yandex Cloud не принял ключ', 403: 'у ключа нет доступа к модели', 404: 'модель не найдена', 429: 'исчерпан лимит запросов' }[res.status] || `YandexGPT ответил ошибкой ${res.status}`), { status: 502 });
      const c = (await res.json()).choices?.[0];
      if (!c?.message?.content || c.finish_reason === 'content_filter') throw Object.assign(new Error('YandexGPT не дал ответа'), { status: 502 });
      return { text: c.message.content, truncated: c.finish_reason === 'length' };
    }
  };
}
module.exports = { createYandex, redact };
