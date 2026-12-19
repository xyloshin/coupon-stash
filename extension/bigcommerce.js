// Read the cart used by BigCommerce's Stencil storefront. Record only the
// coupon deductions and totals. The opaque cart id is hashed for continuity.
const bigCommerceCartsPath = '/api/storefront/carts';

function bigCommerceCartPage(page) {
  return page.location.protocol === 'https:' && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cart(?:\.php)?\/?$/i.test(page.location.pathname) &&
    page.document.querySelector('[data-cart] [data-cart-content]') &&
    page.document.querySelector('[data-cart] [data-cart-totals]');
}

async function bigCommerceReceipt(response) {
  if (!response || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) return null;
  const carts = await response.json();
  if (!Array.isArray(carts) || carts.length !== 1) return null;
  const cart = carts[0];
  const currency = cart?.currency?.code;
  if (!/^[A-Z]{3}$/.test(currency || '') || !Number.isFinite(cart.cartAmount) || cart.cartAmount < 0 ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(cart.id || '') || !Array.isArray(cart.coupons)) return null;

  const codes = new Map();
  for (const coupon of cart.coupons) {
    if (!isCouponCode(coupon?.code) || !Number.isFinite(coupon.discountedAmount) || coupon.discountedAmount < 0) return null;
    const code = coupon.code.toUpperCase();
    if (codes.has(code)) return null;
    codes.set(code, {amount:-coupon.discountedAmount,currency});
  }
  const cartKey = await receiptCartKey(cart.id);
  return {codes, serverTime:Date.parse(response.headers.get('date')), total:{currency,amount:cart.cartAmount,cartKey}};
}

// Read only fresh, visible, code-specific cart feedback. A cart restriction,
// usage limit or contradictory message must never become expiry evidence.
function bigCommerceNotice(code, visible) {
  const selector = '#alert-modal .modal-content,[role="alert"],[role="dialog"] .swal2-html-container,' +
    '.swal2-modal .swal2-content,.alertBox-message,[aria-live="assertive"]';
  let notice = null;
  for (const el of document.querySelectorAll(selector)) {
    if (!visible(el) || el.closest('[hidden],[inert],[aria-hidden="true"]')) continue;
    const text = el.innerText.trim().replace(/\s+/g,' ');
    if (!/\b(?:coupon|discount|promo|promotion)\b/i.test(text)) continue;
    if ([...el.querySelectorAll('*')].some(child=>child.textContent.trim() &&
        (!visible(child) || child.closest('[hidden],[inert],[aria-hidden="true"]')))) return 'conflict';
    const match = /^(?:the )?(?:coupon(?: code)?|(?:promo|promotion|discount) code) ["“']?([\p{L}\p{N}._-]+)["”']? (?:you entered )?(has expired|is expired|expired|is not valid|is invalid|does not exist|was not found|is not recognized|has already been used)[.!]?$/iu.exec(text);
    if (!match || match[1].toUpperCase() !== code) return 'conflict';
    const kind = /expired/i.test(match[2]) ? 'expired' : 'declined';
    if (notice && notice !== kind) return 'conflict';
    notice = kind;
  }
  return notice;
}

// Only absolute instants. The shopper and the store can be in different time
// zones. Reject calendar rollovers, ambiguous local times and date-only copy.
function promotionTime(value) {
  if (typeof value !== 'string') return NaN;
  const m = /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(value);
  if (!m || m[5] === '-00:00') return NaN;
  const d = new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2]-1 || d.getUTCDate() !== +m[3]) return NaN;
  return Date.parse(value);
}

// Parse only coupon-bound evidence. No product prices, general sale dates,
// recurring daily hours or guessed time zones. A second conflicting window
// disables retirement, including when the same code is advertised again.
function publishedCouponWindows(root, code) {
  const windows = [];
  const matches = s => typeof s === 'string' && s.trim().toUpperCase() === code;
  function add(from,until) {
    windows.push({start:promotionTime(from),end:promotionTime(until)});
  }
  for (const card of root.querySelectorAll('[data-coupon-code],[data-promo-code],[data-discount-code]')) {
    const labels = ['couponCode','promoCode','discountCode'].map(k=>card.dataset[k]).filter(x=>x!==undefined);
    if (!labels.some(matches)) continue;
    const {validFrom,validUntil,startDate,endDate} = card.dataset;
    if (!labels.every(matches)) add(null,null);
    if (validFrom !== undefined || validUntil !== undefined) add(validFrom,validUntil);
    if (startDate !== undefined || endDate !== undefined) add(startDate,endDate);
  }
  // Use BigCommerce promotion objects only when the store itself embeds them.
  // There is no request to a merchant management API.
  for (const script of root.querySelectorAll('script[type="application/json"]')) {
    const text = script.textContent;
    if (text.length > 262144 || !text.toUpperCase().includes(code)) continue;
    let data;
    try { data = JSON.parse(text); } catch { continue; }
    const items = Array.isArray(data?.promotions) ? data.promotions :
      Array.isArray(data) ? data : [data?.data ?? data];
    for (const offer of items) {
      if (offer?.redemption_type !== 'COUPON') continue;
      const codes = Array.isArray(offer.codes) ? offer.codes : [offer.codes];
      for (const item of codes) {
        if (!matches(item?.code)) continue;
        const starts = [offer.start_date,item.schedule?.valid_from].filter(x=>x!=null).map(promotionTime);
        const ends = [offer.end_date,item.schedule?.valid_until].filter(x=>x!=null).map(promotionTime);
        windows.push({start:Math.max(...starts), end:Math.min(...ends)});
      }
    }
  }
  for (const el of root.querySelectorAll('main p,main li,[data-banner] p,.banner p,[data-promotion]')) {
    if (el.closest('[hidden],[inert],[aria-hidden="true"],[contenteditable],form') || el.children.length>8) continue;
    const line = el.textContent.trim().replace(/\s+/g,' ');
    if (line.length>300) continue;
    const m = /^(?:use )?(?:coupon|promo|promotion|discount) code[: ]+([\p{L}\p{N}._-]+)[, ]+(?:is )?valid from (\S+) (?:until|to) (\S+?)[.!]?$/iu.exec(line);
    if (m && matches(m[1])) add(m[2],m[3]);
  }
  return windows;
}

function uniqueCouponWindow(windows) {
  const first = windows[0];
  if (!first || !Number.isFinite(first.start) || !Number.isFinite(first.end) || first.start >= first.end) return null;
  return windows.every(w=>w.start===first.start && w.end===first.end) ? first : null;
}

async function bigCommerceOffer(code) {
  const offers = publishedCouponWindows(document,code);
  const links = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    if (!/^(?:promotions?|coupon terms|promo(?:tion(?:al)?)? terms(?: (?:and|&) conditions)?)$/i.test(a.textContent.trim())) continue;
    let u;
    try { u = new URL(a.href); } catch { continue; }
    if (u.origin !== location.origin || u.protocol !== 'https:' || u.search || u.hash || u.username || u.password) continue;
    if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:pages\/)?(?:promotions?|(?:coupon|promo|promotion|promotional)-terms(?:-and-conditions)?)\/?$/i.test(u.pathname)) links.add(u.href);
  }
  if (links.size > 1) return null;
  if (links.size) {
    const terms = await readCartDocument([...links][0]);
    if (!terms) return null;
    offers.push(...publishedCouponWindows(terms,code));
  }
  return uniqueCouponWindow(offers);
}
