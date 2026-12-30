// Рисунок коляски по её типу: боковой вид, цвет наследуется от текста.
function chairSvg(type) {
  const el = type === 'electric', tr = type === 'transit', ac = type === 'active';
  const R = el ? 24 : tr ? 21 : 42, cx = 78, cy = 138 - R, r = el ? 20 : ac ? 9 : 14, fx = ac ? 138 : 146;
  const back = ac ? 50 : 26, wheel = (x, y, q) => `<circle cx="${x}" cy="${y}" r="${q}" fill="none" stroke="currentColor" stroke-width="6"/><circle cx="${x}" cy="${y}" r="3.5" fill="currentColor"/>`;
  const spokes = R > 30 ? [0, 30, 60, 90, 120, 150].map(a => `<path d="M${cx - 39} ${cy}h78" transform="rotate(${a} ${cx} ${cy})" stroke="currentColor" stroke-width="1" opacity=".5"/>`).join('') : '';
  return `<svg viewBox="0 0 210 146" role="img" aria-label="Коляска, вид сбоку"><g stroke-linecap="round" stroke-linejoin="round" fill="none">`
    + `<path d="M62 ${back}L68 84H140L152 122H172" stroke="currentColor" stroke-width="6"/>`
    + (ac ? '' : `<path d="M62 ${back}H44" stroke="currentColor" stroke-width="7"/><path d="M70 60H120V84" stroke="currentColor" stroke-width="5"/>`)
    + `<path d="M68 84L${cx} ${cy}M136 84L${fx - 6} ${138 - r}" stroke="currentColor" stroke-width="5"/>`
    + `<path d="M70 76H136" stroke="#ffbb00" stroke-width="12"/><path d="M${ac ? 69 : 68} ${back + 8}L72 68" stroke="#ffbb00" stroke-width="9"/>`
    + (el ? `<path d="M88 94h38v20H88z" fill="currentColor"/><path d="M116 60l4-14" stroke="currentColor" stroke-width="5"/><circle cx="121" cy="44" r="4" fill="currentColor"/>` : '')
    + spokes + wheel(cx, cy, R) + wheel(fx - 6, 138 - r, r) + `</g></svg>`;
}
