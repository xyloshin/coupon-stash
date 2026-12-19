// Some hosted checkouts update the storefront cart on the same origin.
function isShopifyCheckout() {
  return location.protocol === 'https:' && /^\/checkouts\/cn\//.test(location.pathname) &&
    Boolean(document.querySelector('meta[name="serialized-checkoutLayout"]')) &&
    Boolean(document.querySelector('script[src^="https://cdn.shopify.com/cdn/shopifycloud/checkout-web/"]'));
}

function shopifyCartURL() {
  if (isShopifyCheckout()) return new URL('/cart.js', location.origin).href;
  if (!location.hostname.endsWith('.myshopify.com') &&
      !document.querySelector('script#shopify-features, meta[name="shopify-checkout-api-token"], link[rel="preconnect"][href="https://cdn.shopify.com"]')) return null;
  if (/^\/(?:[^/]+\/)?checkouts?(?:\/|$)/.test(location.pathname)) return null;
  const route = /^(\/(?:[a-z]{2,3}(?:-[a-z0-9]+)?\/)?cart)(?:\/(?:add|update|change)(?:\.js)?)?\/?$/i;
  const targets = [location.href, ...Array.from(document.forms, form => form.getAttribute('action')).filter(Boolean)];
  for (const target of targets) {
    let url;
    try { url = new URL(target, document.baseURI); } catch { continue; }
    const match = route.exec(url.pathname);
    if (url.origin === location.origin && match) return new URL(match[1] + '.js', url.origin).href;
  }
  return null;
}

async function shopifyDiscounts(url) {
  const response = await readCart(url);
  if (!response) return null;
  const cart = await response.json();
  if (!Array.isArray(cart?.items) || !Array.isArray(cart.cart_level_discount_applications)) return null;
  const codes = new Set(), money = new Map();
  // A zero or unparseable allocation is not a discount, but the code is
  // still attached. Its presence must block any inference of expiry.
  const attached = new Set();
  const orderAmounts = new Map(), lineAmounts = new Map();
  function add(target, application, amount) {
    if (application?.type !== 'discount_code' || !isCouponCode(application.title)) return;
    const code = application.title.toUpperCase();
    attached.add(code);
    if (!Number.isSafeInteger(amount) || amount <= 0) return;
    codes.add(code);
    target.set(code, (target.get(code) ?? 0) + amount);
  }
  for (const app of cart.cart_level_discount_applications) add(orderAmounts, app, app?.total_allocated_amount);
  for (const item of cart.items) {
    for (const allocation of item.line_level_discount_allocations || []) {
      add(lineAmounts, allocation.discount_application, allocation.amount);
    }
  }
  // Check both independent bounds in this snapshot. Do not compare totals
  // across requests where products or quantities could have changed.
  if (codes.size) {
    const units = raw => {
      const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
      return Number.isSafeInteger(n) && n >= 0 ? n : NaN;
    };
    let limit = Number.MAX_SAFE_INTEGER;
    if (cart.total_discount !== undefined) limit = units(cart.total_discount);
    if (cart.original_total_price !== undefined && cart.total_price !== undefined) {
      limit = Math.min(limit, units(cart.original_total_price) - units(cart.total_price));
    }
    if (!(limit > 0)) return null;
    let allocated = 0;
    for (const code of codes) {
      allocated += Math.max(orderAmounts.get(code) || 0, lineAmounts.get(code) || 0);
      if (allocated > limit) return null;
    }
  }
  const currency = cart.currency;
  if (typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) && Intl.supportedValuesOf('currency').includes(currency)) {
    // Shopify represents zero-decimal currencies with two appended zeroes.
    const digits = new Intl.NumberFormat('en', {style:'currency', currency}).resolvedOptions().maximumFractionDigits;
    for (const code of codes) {
      const order = orderAmounts.get(code), lines = lineAmounts.get(code);
      // Don't add cart-wide and item views of the same discount together.
      if (order && lines && order !== lines) continue;
      const units = order ?? lines;
      if (!Number.isSafeInteger(units) || (digits === 0 && units % 100 !== 0)) continue;
      money.set(code,{amount:units / 10 ** Math.max(2,digits),currency});
    }
  }
  const rejected = new Set();
  const eligible = new Set(attached);
  if (cart.discount_codes !== undefined && !Array.isArray(cart.discount_codes)) return null;
  for (const item of cart.discount_codes || []) {
    if (typeof item?.code !== 'string') return null;
    const code = item.code.toUpperCase();
    if (item.applicable === false) rejected.add(code);
    else eligible.add(code);
  }
  // A stale allocation and a rejection in the same response prove neither
  // success nor expiry. Treat this snapshot as unavailable, even as a baseline.
  for (const code of rejected) if (codes.has(code) || eligible.has(code)) return null;
  const identified = typeof cart.token === 'string' && Boolean(cart.token.split('?',1)[0]);
  return {codes, money, rejected, eligible, identified, fingerprint:await cartFingerprint(cart,true), serverTime: Date.parse(response.headers.get('date'))};
}

// Eurus publishes the promotion schedule on the same card as its copyable code.
// Resolve the end in the merchant's timezone, rejecting incomplete or conflicting cards.
function publishedCouponEnd(code, conflict = null) {
  let end = null;
  for (const card of document.querySelectorAll('.promo-code-item')) {
    const labels = Array.from(card.querySelectorAll('[x-ref="code_value"]'), el => el.textContent.trim().toUpperCase());
    if (!labels.includes(code)) continue;
    if (labels.some(label => label !== code)) return conflict;
    let schedule;
    try { schedule = JSON.parse(card.getAttribute('x-countdown-data')); } catch { return conflict; }
    if (schedule?.set_end_date !== true) return conflict;
    const {end_year:y, end_month:m, end_day:d, end_hour:h, end_minute:min, timezone:tz} = schedule;
    if (![y,m,d,h,min].every(Number.isInteger) || y < 2000 || y > 2100 || m < 1 || m > 12 ||
        d < 1 || d > 31 || h < 0 || h > 23 || min < 0 || min > 59 || !Number.isFinite(tz) || Math.abs(tz) > 14) return conflict;
    const local = new Date(Date.UTC(y,m-1,d,h,min));
    if (local.getUTCDate() !== d) return conflict;
    const deadline = local.getTime() - tz * 3600000;
    if (end !== null && end !== deadline) return conflict;
    end = deadline;
  }
  return end;
}

// Follow the storefront's own promotion-terms link only on a failed retry.
// Recognize one explicit, dated offer in one sentence. Ambiguous terms or
// repeated mentions of a code cannot establish when that offer expired.
function datedOffer(terms, code) {
  const mentions = Array.from(terms.querySelectorAll('main li, main p')).filter(el =>
    !el.querySelector('li,p') && el.textContent.toUpperCase().includes(code));
  if (mentions.length !== 1) return null;
  const text = mentions[0].textContent.replace(/\s+/g, ' ').trim();
  const match = /^On ([A-Za-z]+) (\d{1,2}), (20\d\d) from (\d{1,2})(?::(\d\d))?\s*(am|pm)\s*[-–]\s*(\d{1,2}):(\d\d)\s*(am|pm) (UTC|GMT|PST|PDT), (?:enjoy|get|save) (\d{1,2}|100)% off (?:on )?[\p{L}\p{N} '-]{1,80} with (?:the )?(?:coupon|discount|promo) code ([\p{L}\p{N}._-]+?)[.!]?$/iu.exec(text);
  if (!match || match[12].toUpperCase() !== code || +match[11] === 0) return null;
  const months = 'january february march april may june july august september october november december'.split(' ');
  const month = months.indexOf(match[1].toLowerCase());
  const day = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year,month,day));
  if (month < 0 || date.getUTCDate() !== day || date.getUTCMonth() !== month) return null;
  const clock = (hour,minute,period) => {
    if (+hour < 1 || +hour > 12 || +minute > 59) return NaN;
    return (+hour % 12 + (period.toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(minute);
  };
  const start = clock(match[4],match[5] || 0,match[6]);
  const end = clock(match[7],match[8],match[9]);
  if (!(start <= end)) return null;
  const offset = {UTC:0,GMT:0,PST:-8,PDT:-7}[match[10].toUpperCase()];
  const midnight = date.getTime() - offset * 3600000;
  return {start:midnight + start * 60000, end:midnight + (end + 1) * 60000};
}

async function storefrontOffer(code) {
  const cart = await readCartDocument(new URL('/cart', location.origin));
  if (!cart) return null;
  const links = new Set();
  for (const a of cart.querySelectorAll('a[href]')) {
    if (!/^(?:promotions|promotion(?:al)? terms(?: (?:and|&) conditions)?)$/i.test(a.textContent.trim())) continue;
    let url;
    try { url = new URL(a.getAttribute('href'),location.origin); } catch { continue; }
    if (url.origin === location.origin && !url.search && !url.hash && !url.username && !url.password &&
        /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?pages\/promotion(?:al)?-terms(?:-and-conditions)?\/?$/i.test(url.pathname)) links.add(url.href);
  }
  if (links.size !== 1) return null;
  const terms = await readCartDocument([...links][0]);
  return terms && datedOffer(terms,code);
}
