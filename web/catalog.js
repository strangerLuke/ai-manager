// Условный каталог: названия, характеристики и цены вымышлены.
// extra: сколько сантиметров колёса и рама добавляют к ширине сиденья (общая ширина = сиденье + extra).
// Массивы и правила лежат отдельно от интерфейса, чтобы заменить их выгрузкой из реального каталога.
(function (root) {
  const CATALOG = [
    { id: 'dom100', name: 'Навигатор Дом 100', type: 'manual', seats: [41, 43, 46], extra: 17, load: 110, weight: 15.5, fold: true, places: ['indoor'], tyres: 'цельнолитые', price: 18900, days: 0, note: 'Простая комнатная коляска' },
    { id: 'gorod200', name: 'Навигатор Город 200', type: 'manual', seats: [41, 43, 46, 48], extra: 20, load: 125, weight: 16.8, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 27400, days: 0, note: 'Быстросъёмные задние колёса' },
    { id: 'lait250', name: 'Навигатор Лайт 250', type: 'manual', seats: [41, 43, 46, 48], extra: 19, load: 120, weight: 12.9, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 38600, days: 0, note: 'Алюминиевая рама' },
    { id: 'komfort300', name: 'Навигатор Комфорт 300', type: 'manual', seats: [41, 43, 46, 48], extra: 22, load: 130, weight: 22, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 46900, days: 3, note: 'Откидная спинка и подголовник' },
    { id: 'uzkiy40', name: 'Навигатор Узкий 40', type: 'manual', seats: [38, 41, 43, 46], extra: 13, load: 100, weight: 13.8, fold: true, places: ['indoor'], tyres: 'цельнолитые', price: 29900, days: 0, note: 'Для узких дверей' },
    { id: 'kat50', name: 'Спутник 50', type: 'transit', seats: [43, 46], extra: 11, load: 100, weight: 11.5, fold: true, places: ['indoor', 'outdoor'], tyres: 'цельнолитые', price: 16700, days: 0, note: 'Кресло-каталка, управляет сопровождающий' },
    { id: 'kat80', name: 'Спутник 80 Лайт', type: 'transit', seats: [43, 46, 48], extra: 12, load: 120, weight: 10.2, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 24300, days: 0, note: 'Лёгкая каталка с тормозами на ручках' },
    { id: 'start', name: 'Актив Старт', type: 'active', seats: [36, 38, 41, 43, 46], extra: 18, load: 120, weight: 12.4, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 74500, days: 5, note: 'Складная активная коляска' },
    { id: 'sprint', name: 'Актив Спринт', type: 'active', seats: [36, 38, 41, 43], extra: 17, load: 110, weight: 9.8, fold: false, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 118000, days: 7, note: 'Жёсткая рама, спинка складывается, колёса снимаются' },
    { id: 'karbon', name: 'Актив Карбон', type: 'active', seats: [36, 38, 41], extra: 16, load: 100, weight: 7.9, fold: false, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 246000, days: 21, note: 'Карбоновая рама под заказ' },
    { id: 'edvor', name: 'Электро Двор 500', type: 'electric', seats: [43, 46, 48, 51], extra: 16, load: 130, weight: 48, fold: false, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 139000, days: 0, range: 20, note: 'Управление джойстиком' },
    { id: 'efold', name: 'Электро Фолд 300', type: 'electric', seats: [43, 46, 48], extra: 15, load: 120, weight: 26, fold: true, places: ['indoor', 'outdoor'], tyres: 'цельнолитые', price: 168000, days: 4, range: 18, note: 'Складывается, управление джойстиком' },
    { id: 'emax', name: 'Электро Макс 800', type: 'electric', seats: [51, 56], extra: 14, load: 180, weight: 72, fold: false, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 289000, days: 14, range: 30, note: 'Усиленная рама, управление джойстиком' },
    { id: 'opora160', name: 'Опора 180', type: 'manual', seats: [51, 56, 61], extra: 22, load: 180, weight: 25, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 52800, days: 3, note: 'Усиленная рама' },
    { id: 'opora200', name: 'Опора 220 Плюс', type: 'manual', seats: [56, 61], extra: 24, load: 220, weight: 29, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 69400, days: 10, note: 'Усиленная рама и двойная крестовина' },
    { id: 'rostok', name: 'Росток', type: 'child', seats: [28, 31, 34], extra: 24, load: 50, weight: 17, fold: true, places: ['indoor', 'outdoor'], tyres: 'пневматические', price: 94000, days: 14, note: 'Детская, подбирает специалист' }
  ];
  const ACCESSORIES = [
    { id: 'pillow', name: 'Подушка на сиденье, гелевая', price: 5900, when: () => true, why: 'Мягче сидеть при долгой посадке. Толщину учитываем при выборе высоты сиденья.' },
    { id: 'ramp', name: 'Пандус складной, 1,5 м', price: 14800, when: p => p.usage === 'both' || p.usage === 'outdoor', why: 'Нужен, если на выходе из дома есть ступени или высокий порог.' }
  ];
  const TYPE = { manual: 'Механическая', transit: 'Каталка', active: 'Активная', electric: 'Электрическая', child: 'Детская' };
  const api = { CATALOG, ACCESSORIES, TYPE };
  if (typeof module !== 'undefined') module.exports = api; else Object.assign(root, api);
})(this);
