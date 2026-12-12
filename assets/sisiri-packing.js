// Product cartons stay upright. All footprints in the packing table are square.
export const cartons = [
  ['frozen', 117, 45, 18, ['yukimochi001','yukimochi-4pcs']],
  ['frozen', 167, 45, 6, ['yukimochi002','yukimochi-9pcs']],
  ['frozen', 217, 45, 3, ['yukimochi003','yukimochi-16pcs']],
  ['frozen', 123, 23, 10, ['ryuhyo-kan-kibako','ryuhyo-kan-kamibako']],
  ['ambient', 175, 55, 4, ['dorayaki-kuro-6pcs','dorayaki-siro-6pcs','dorayaki-2-6pcs']],
  ['ambient', 225, 55, 2, ['dorayaki-kuro-12pcs','dorayaki-siro-12pcs','dorayaki-2-12']],
  ['ambient', 94, 36, 18, ['sekketo-small']],
  ['ambient', 135, 35, 6, ['sekketo-large']],
  ['ambient', 175, 55, 4, ['kitano-okurimono-small-kitano-okurimono-small']],
  ['ambient', 225, 55, 2, ['kitano-okurimono-large']]
];
const byHandle = new Map();
for (const carton of cartons) {
  for (const handle of carton[4]) byHandle.set(handle, carton);
}

function fits(rows) {
  // Each free space has a fully supported base. Try both floor partitions
  // and prioritize filling existing stacks before starting another stack.
  for (const splitAcrossWidth of [true, false]) {
    const spaces = [[370, 245, 150]];
    let packed = 0;
    for (const [side, height] of rows) {
      const slot = spaces.findIndex(([w,d,h]) => side <= w && side <= d && height <= h);
      if (slot < 0) break;
      const [w,d,h] = spaces.splice(slot, 1)[0];
      const next = [[side,side,h-height], [w-side,splitAcrossWidth ? d : side,h],
        [splitAcrossWidth ? side : w,d-side,h]];
      spaces.unshift(...next.filter(([a,b,c]) => a >= 94 && b >= 94 && c >= 23));
      packed++;
    }
    if (packed === rows.length) return true;
  }
  return false;
}

export function packingError(lines) {
  let date = '';
  const counts = new Map();
  const largeOrder = 'M・80サイズ1箱での通常購入上限を超えています。数量を減らすか、大口注文としてお問い合わせください。';
  for (const {handle, quantity, method, shippingDate} of lines) {
    const carton = byHandle.get(handle);
    if (!carton || method === 'pickup') continue;
    if (!shippingDate) return '商品ページで発送日を選び直してください。';
    if (date && date !== shippingDate) return '発送日が異なる商品は、発送日ごとに分けてご注文ください。';
    date = shippingDate;
    const count = (counts.get(carton) || 0) + quantity;
    if (count > carton[3]) return largeOrder;
    counts.set(carton, count);
  }
  for (const temperature of ['frozen','ambient']) {
    const rows = [];
    for (const [[band, side, height], quantity] of counts) {
      if (band === temperature) {
        for (let i = 0; i < quantity; i++) rows.push([side,height]);
      }
    }
    rows.sort((a,b) => b[0]-a[0] || b[1]-a[1]);
    if (!fits(rows)) return largeOrder;
  }
  return '';
}
