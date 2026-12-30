// Связь с сервисами. Если страница открыта через server/server.js и ключи заданы, запросы идут в настоящие
// YandexGPT и Битрикс24. Иначе работает имитация Битрикс24 с теми же запросами и ответами, всё хранится в памяти страницы.
(function (root) {
  function demoCrm(samples, catalog) {
    const deals = samples.map((s, i) => ({ crmId: 1041 + i, name: s.name, topic: s.topic, text: s.text, channel: s.channel, reply: s.reply, msgs: [{ id: 1, from: 'client', text: s.text }] }));
    const find = id => deals.find(d => d.crmId === id), last = d => d.msgs.at(-1).id;
    return {
      status: () => ({ ai: null, crm: null, shop: '' }),
      requests: () => deals.map(({ msgs, ...d }) => ({ ...d, auto: true })),
      catalog: () => ({ models: catalog.map(m => ({ ...m, productId: m.id })), skipped: [], absent: [] }),
      chat: ({ id }) => ({ chatId: id, channel: find(id).channel, messages: find(id).msgs.map(m => ({ ...m })) }),
      say: ({ id, text }) => { const d = find(id); d.msgs.push({ id: last(d) + 1, from: 'shop', text }); return { sent: true, id: last(d) }; },
      comment: () => ({ id: Date.now() }),
      choose: ({ productId }) => ({ price: catalog.find(m => m.id === productId).price })
    };
  }
  async function connect(samples, catalog, allowServer = true) {
    const demo = demoCrm(samples, catalog);
    const post = async (name, body = {}) => {
      const res = await fetch('api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const x = await res.json(); if (!res.ok) throw new Error(x.error || 'Ошибка сервера'); return x;
    };
    let st = demo.status(), server = false;
    if (allowServer && /^http/.test(location.protocol)) try { st = await post('status'); server = true; } catch { /* сервера нет: остаётся демо */ }
    const crm = st.crm ? post : async (name, body) => demo[name](body || {});
    let sample = null;
    if (st.ai) { sample = prompt => post('ai', { prompt }); sample.json = async prompt => { const { text } = await post('ai', { prompt, json: true }); return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); }; }
    return { status: st, server, crm, live: !!st.crm, sample };
  }
  if (typeof module !== 'undefined') module.exports = { demoCrm }; else root.Services = { connect };
})(this);
