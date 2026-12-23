// These IDs identify the delivery listings. Pickup listings have separate IDs.
const deliveryCartons = new Map([
  [9808226812187, 'yukimochi001'],
  [9808226844955, 'yukimochi002'],
  [9808226746651, 'yukimochi003'],
  [9808226418971, 'ryuhyo-kan-kamibako'],
  [9808226189595, 'dorayaki-2-6pcs'],
  [9808226156827, 'dorayaki-2-12'],
  [9808227238171, 'sekketo-small'],
  [9808226877723, 'sekketo-large'],
  [9808226091291, 'kitano-okurimono-small-kitano-okurimono-small'],
  [9808226025755, 'kitano-okurimono-large'],
]);

// Only the shipping listings. The development listing stays in draft until
// its schedule and outer packaging have been confirmed.
const boroProductIds = new Set([9808226484507, 8282059276335]);
const boroLimit = 18;

const devStore = 'sisiri-store.myshopify.com';
const firstPickup = '2027-01-07';
const dayMs = 86400000;
const jstOffset = 9 * 3600000;
const localDate = ms => new Date(ms + jstOffset).toISOString().slice(0, 10);
const giftHandles = new Set(['kitano-okurimono-large', 'kitano-okurimono-small-kitano-okurimono-small']);

function validDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return false;
  const date = new Date(day+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export function isPickupDay(day, domain) {
  if (!validDay(day)) return false;
  if (domain !== devStore || day <= '2026-12-27') return true;
  return day >= firstPickup && [0, 4, 5, 6].includes(new Date(day+'T00:00:00Z').getUTCDay());
}

// Never offer an extra slot. A pre-migration server may still return
// January holidays, or a slot starting 7 days before the previous-day cutoff.
export function isCurrentPickupSlot(slot, domain, now = Date.now()) {
  const day = slot?.pickup_date;
  if (!isPickupDay(day, domain) || slot.manual_status === 'closed' ||
      (slot.status && slot.status !== 'open')) return false;
  if (domain !== devStore || day < firstPickup || slot.manual_status === 'open') return true;
  const open = Date.parse(slot.sales_open_at);
  const close = Date.parse(slot.sales_close_at);
  if (!Number.isFinite(open) || !Number.isFinite(close)) return false;
  const earliest = Date.parse(day+'T00:00:00+09:00') - 7*dayMs;
  const from = open < earliest ? earliest + (open+jstOffset)%dayMs : open;
  return now >= from && now < close;
}

function minutes(raw) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw Error('Invalid pickup time');
  return Number(m[1])*60 + Number(m[2]);
}

// For pickup-only listings (e.g. ohagi), keep the product's existing
// weekdays and times. Sales begin seven calendar days before pickup in JST.
export function pickupOnlyDates(settings, domain, now = Date.now()) {
  const today = Date.parse(localDate(now)+'T00:00:00+09:00');
  const results = [];
  const nextMonday = (8 - new Date(today+jstOffset).getUTCDay()) % 7 || 7;
  const lead = Number(settings.closeBeforeDays);
  const closeDay = Number(settings.salesCloseDay);
  if (!Number.isInteger(lead) || lead < 0 || lead > 7 ||
      !Number.isInteger(closeDay) || closeDay < 0 || closeDay > 6) return results;
  for (let i = 0; i <= 7; ++i) {
    const midnight = today + i*dayMs;
    const day = localDate(midnight);
    const dow = new Date(midnight+jstOffset).getUTCDay();
    if (!settings.allowedDays.includes(dow) || !isPickupDay(day, domain)) continue;
    if (day < firstPickup && i < nextMonday) continue;
    const open = midnight - 7*dayMs + minutes(settings.salesStartTime)*60000;
    // Use the most recent configured closing weekday on/before the lead date.
    const until = lead + ((dow-lead-closeDay+14)%7);
    const close = midnight - until*dayMs + minutes(settings.salesCloseTime)*60000;
    if (open <= now && now < close) results.push({day, open, close});
  }
  return results.slice(0, settings.maxOptions || results.length);
}

function shippingDate(item) {
  const selected = item.properties?._grain_shipping_date;
  if (selected) {
    const iso = String(selected).match(/^\d{4}-(\d{2})-(\d{2})$/);
    if (iso) return '-' + Number(iso[1]) + '-' + Number(iso[2]);
    return '';
  }
  const options = (item.options_with_values || []).map(option => option.value);
  for (const value of [...options, item.variant_title || '']) {
    const match = String(value).normalize('NFKC').match(
      /(?:(\d{4})年)?\s*(\d{1,2})月\s*(\d{1,2})日\s*(?:\([日月火水木金土](?:曜日)?\))?\s*発送/
    );
    if (match) return ['', Number(match[2]), Number(match[3])].join('-');
  }
  return '';
}


// A shopper may select delivery before the window opens and leave the tab
// open. Only re-read the app at a boundary. Never infer availability here.
const firstShippingOpen = Date.parse('2026-12-30T10:00:00+09:00');
const firstShippingClose = Date.parse('2027-01-05T12:00:00+09:00');
const weekMs = 7 * dayMs;

export function nextShippingBoundary(now) {
  if (now < firstShippingOpen) return firstShippingOpen;
  const elapsed = Math.floor((now - firstShippingOpen) / weekMs) * weekMs;
  const cutoff = firstShippingClose + elapsed;
  return now < cutoff ? cutoff : firstShippingOpen + elapsed + weekMs;
}

export function shippingWaitMessage(now = Date.now()) {
  return now < firstShippingOpen
    ? '次回は12月30日（水）午前10時から、1月6日（水）発送分の受付を予定しています。'
    : '通常は水曜日の午前10時から翌週火曜日の正午までご注文いただけます。';
}

export function watchShippingWindow(domain, refresh) {
  if (domain !== devStore) return () => {};
  let boundary = nextShippingBoundary(Date.now());
  let timer;
  function check() {
    clearTimeout(timer);
    if (document.hidden) return;
    const now = Date.now();
    const due = now >= boundary;
    if (due) boundary = nextShippingBoundary(now);
    timer = setTimeout(check, Math.min(weekMs, boundary - now));
    if (due) refresh();
  }
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  check();
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', check);
  };
}

// During the development-store cutover the old server can still return
// Thursday shipments. Only narrow the server's list, never create a slot.
export function isCurrentShippingSlot(slot, domain) {
  if (domain !== 'sisiri-store.myshopify.com') return true;
  const day = String(slot?.ship_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '2027-01-06') return false;
  if (slot.status && slot.status !== 'open') return false;
  if (slot.manual_status === 'closed') return false;
  return slot.manual_status === 'open' || new Date(day + 'T00:00:00Z').getUTCDay() === 3;
}

// The cart may have been open since before the cutoff. Use the app's current
// slots rather than the shopper's clock, including any manual overrides.
export async function shippingWindowError(items, domain, now = Date.now()) {
  const requested = new Map();
  for (const { properties, handle } of items) {
    if (domain === devStore && giftHandles.has(handle)) {
      const recipe = parseRecipe(properties?._grain_component_units);
      if (properties?._grain_inventory_enabled !== 'true' || !Object.keys(recipe).length ||
          !Object.values(recipe).every(n => Number.isSafeInteger(n) && n > 0)) {
        return '北の贈りものは販売準備中です。カートから削除してお進みください。';
      }
    }
    if (domain === devStore && (properties?._grain_stock_method === 'pickup' || properties?.['配送方法'] === '店舗受け取り')) {
      const day = normalizePickupDay(properties._grain_pickup_date || properties['希望日時']);
      if (!isPickupDay(day, domain)) return '選択した受取日は休業日です。別の日をお選びください。';
      if (day >= firstPickup && !properties._grain_pickup_slot_id) {
        const from = Number(properties._sisiri_pickup_opens);
        const until = Number(properties._sisiri_pickup_closes);
        const midnight = Date.parse(day+'T00:00:00+09:00');
        if (!(from >= midnight - 7*dayMs && from <= now && now < until && until < midnight+dayMs)) {
          return '受取予約の受付期間を確認できません。商品ページで日時を選び直してください。';
        }
      }
    }
    if (!properties?._grain_shipping_slot_id && !properties?._grain_pickup_slot_id) continue;
    const group = properties._grain_inventory_group || properties._sisiri_schedule_group ||
      (properties._grain_shipping_slot_id || properties._grain_pickup_slot_id).split(':')[0];
    if (!group) return '商品ページで発送日を選び直してください。';
    const method = properties._grain_stock_method === 'pickup' ? 'pickup' : 'shipping';
    const key = method + ':' + group;
    if (!requested.has(key)) requested.set(key, {method,group,rows:[]});
    requested.get(key).rows.push(properties);
  }
  const results = await Promise.all(Array.from(requested.values(), async ({method,group,rows}) => {
    const url = '/apps/mochi/' + method + '-slots?group=' + encodeURIComponent(group);
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('Shipping schedule unavailable');
    const { slots } = await response.json();
    if (method === 'pickup') return rows.every(row => slots.some(slot =>
      slot.id === row._grain_pickup_slot_id && slot.pickup_date === row._grain_pickup_date &&
      isCurrentPickupSlot(slot, domain, now)));
    return rows.every(row => slots.some(slot =>
      isCurrentShippingSlot(slot, domain) &&
      slot.id === row._grain_shipping_slot_id && slot.ship_date === row._grain_shipping_date &&
      slot.delivery_dates.includes(row._grain_delivery_date)));
  }));
  if (results.every(Boolean)) return '';
  if (Array.from(requested.values()).some((entry,i) => entry.method === 'pickup' && !results[i])) {
    return '選択した受取日は受付を終了しました。商品ページで別の受取日をお選びください。';
  }
  return '選択した発送分は現在ご注文いただけません。商品ページでお届け日を選び直してください。';
}

export function deliveryCartError(items, cartons, packingError) {
  const knownHandles = new Set(cartons.flatMap(carton => carton[4]));
  const frozenHandles = new Set(cartons.filter(carton => carton[0] === 'frozen').flatMap(carton => carton[4]));
  const lines = [];
  let boroQuantity = 0;
  let boroDate = '';
  let orderYear = '';
  for (const item of items) {
    if (item.properties?._grain_stock_method === 'pickup') continue;
    const productId = Number(item.product_id);
    const handle = deliveryCartons.get(productId) || item.handle;
    if (!boroProductIds.has(productId) && !knownHandles.has(handle)) continue;
    const rawDate = item.properties?._grain_shipping_date || item.variant_title || '';
    const year = String(rawDate).normalize('NFKC').match(/(\d{4})[-年]/)?.[1];
    if (year && orderYear && year !== orderYear) return '発送日が異なる商品は、発送日ごとに分けてご注文ください。';
    if (year) orderYear = year;
    if (boroProductIds.has(productId)) {
      const date = shippingDate(item);
      if (!date) return '商品ページで発送日を選び直してください。';
      if (boroDate && date !== boroDate) return '発送日が異なる商品は、発送日ごとに分けてご注文ください。';
      boroDate = date;
      boroQuantity += item.quantity;
      continue;
    }
    lines.push({handle, quantity: item.quantity, shippingDate: shippingDate(item)});
  }
  const error = packingError(lines);
  if (error || !boroQuantity) return error;
  if (lines.some(line => line.shippingDate !== boroDate)) return '発送日が異なる商品は、発送日ごとに分けてご注文ください。';
  if (boroQuantity > boroLimit) return 'ぼうろは1注文18個までです。数量を減らすか、大口注文としてお問い合わせください。';
  // Preview only: mixed ambient orders need the outside dimensions of the shipping unit.
  if (lines.some(line => !frozenHandles.has(line.handle))) return 'ぼうろと他の常温商品の同梱についてはお問い合わせください。';
  return '';
}

// Do not infer pickup from the shopper's free text. Check that the selected
// item really is non-shippable in Shopify, including carts saved before rollout.
function normalizePickupDay(raw) {
  const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s|$)/.exec(String(raw || ''));
  if (!parts) return '';
  return [parts[1], parts[2].padStart(2,'0'), parts[3].padStart(2,'0')].join('-');
}

export function pickupCartError(items) {
  let pickupDay = '';
  let hasMainItem = false;
  let hasPickup = false;
  for (const item of items) {
    const p = item.properties || {};
    if (p._sisiri_shipping_accessory || item.handle === 'noshi-fee' || item.handle?.startsWith('paper-bag-')) continue;
    hasMainItem = true;
    const pickup = p._grain_stock_method === 'pickup' || p['配送方法'] === '店舗受け取り';
    if (pickup) {
      hasPickup = true;
      if (item.requires_shipping !== false || p._grain_stock_method === 'delivery' || p._grain_shipping_date) {
        return '店舗受け取りの設定を確認できません。該当商品を削除し、商品ページからもう一度お選びください。';
      }
      const day = normalizePickupDay(p._grain_pickup_date || p['希望日時']);
      if (!day || normalizePickupDay(p['希望日時']) !== day || ((p._sisiri_schedule_group || p._grain_inventory_enabled === 'true') && !p._grain_pickup_slot_id)) {
        return '商品ページで店舗受け取りの日時を選び直してください。';
      }
      if (pickupDay && pickupDay !== day) return '受取日が異なる商品は、受取日ごとに分けてご注文ください。';
      pickupDay = day;
    } else if (p._sisiri_schedule_group && (!p._grain_shipping_slot_id || !p._grain_shipping_date || !p._grain_delivery_date)) {
      return '商品ページで発送日を選び直してください。';
    } else if (item.variant_title === '店舗受け取り専用' ||
               ((p._sisiri_method_required || p._grain_stock_method === 'delivery') && item.requires_shipping === false)) {
      return '商品ページでお受け取り方法を選び直してください。';
    }
  }
  if (items.length && !hasMainItem) return '紙袋・のしは商品と一緒にご注文ください。';
  if (hasPickup && items.some(i => i.requires_shipping && i.properties?._sisiri_shipping_accessory)) {
    return '付属品の配送設定が古くなっています。紙袋・のしを追加し直してください。';
  }
  return '';
}

function parseRecipe(raw) {
  if (!raw) return {};
  const recipe = typeof raw === 'string' ? JSON.parse(raw.replace(/&quot;|&#34;|&#x22;/gi, '"')) : raw;
  if (!recipe || Array.isArray(recipe) || typeof recipe !== 'object') throw new Error('Invalid recipe');
  return recipe;
}

// Rebuild quantities after every AJAX edit. The application checks the sum of
// all lines sharing a slot (including different box sizes and recipes).
export async function inventoryError(items) {
  const checks = [];
  for (const item of items) {
    const p = item.properties || {};
    if (p._grain_inventory_enabled !== 'true') continue;
    const method = p._grain_stock_method;
    const groupName = p._grain_inventory_group;
    const unitsPerItem = Number(p._grain_units_per_item);
    if (!groupName || !Number.isSafeInteger(unitsPerItem) || unitsPerItem < 1 ||
        !['pickup','delivery'].includes(method) ||
        !(method === 'pickup' ? p._grain_pickup_slot_id : p._grain_shipping_slot_id)) {
      return '受取日時を確認できません。商品ページで選び直してください。';
    }
    checks.push({groupName,method,unitsPerItem,quantity:item.quantity,
      shippingSlotId:p._grain_shipping_slot_id, shippingDate:p._grain_shipping_date, deliveryDate:p._grain_delivery_date,
      pickupSlotId:p._grain_pickup_slot_id, pickupDate:p._grain_pickup_date,
      componentUnits:parseRecipe(p._grain_component_units)});
  }
  if (!checks.length) return '';
  const response = await fetch('/apps/mochi/grain-stock/check', {
    method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin',
    body:JSON.stringify({items:checks})
  });
  if (!response.ok) throw new Error('Stock unavailable');
  const result = await response.json();
  if (result.allAvailable === true && !result.skipped) return '';
  if (result.skipped) return '在庫を確認できませんでした。時間をおいて再度お試しください。';
  return '現在の在庫・受付状況ではご注文いただけません。数量または受取日時を変更してください。';
}
