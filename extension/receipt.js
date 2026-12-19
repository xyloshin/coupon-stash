// Restrict receipt discovery to known cart routes with a visible cart summary.
// Never replay a checkout, application, payment, or order URL.
function receiptCartURL() {
  let page = window;
  try { if (window.top.location.origin === location.origin) page = window.top; }
  catch { return null; }
  const url = page.location;
  const publicHTTP = url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.search) return null;
  if (bigCommerceCartPage(page)) return url.origin + bigCommerceCartsPath;
  if (!/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:cart|basket|bag)\/?$/i.test(url.pathname)) return null;
  const summaries = Array.from(page.document.querySelectorAll('table,dl[aria-label]')).filter(table =>
    table.getClientRects().length && receiptSummary(table) !== null);
  // Some carts render an interactive total in the tab and an itemized
  // receipt on a fresh GET. The merchant response is still required twice.
  if (summaries.length > 1 || (!summaries.length && !Array.from(page.document.querySelectorAll(
      '#total,[data-testid="order-total"]')).some(el => el.getClientRects().length))) return null;
  if (publicHTTP) {
    const canonical = page.document.querySelectorAll('link[rel~="canonical"][href]');
    if (canonical.length !== 1 || summaries.length !== 1 || !validReceiptId(summaries[0].dataset.cartId)) return null;
    return secureReceiptUpgrade(canonical[0].href) ? canonical[0].href : null;
  }
  return url.origin + url.pathname;
}

function receiptMoney(value) {
  const match = /^(-|−)?\s*([A-Z]{3})\s*(\d+(?:\.\d{1,3})?)$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[3]);
  return Number.isFinite(amount) ? {currency:match[2], amount:match[1] ? -amount : amount} : null;
}

function receiptSummary(table) {
  const title = table.getAttribute('aria-label') || table.caption?.textContent || '';
  if (!/^(?:(?:cart|basket|order) (?:summary|totals)|récapitulatif (?:du panier|de la commande))$/i.test(title.trim()) ||
      table.closest('[hidden],[aria-hidden="true"],[inert]')) return null;
  // A server-rendered definition list is another common itemized receipt.
  // Only accept unambiguous label-value pairs under a single summary heading.
  if (table.matches('dl')) {
    const nodes = Array.from(table.children);
    if (!nodes.length || nodes.length % 2 || nodes.some((el,i) =>
        el.localName !== (i%2 ? 'dd' : 'dt') ||
        el.matches('[hidden],[aria-hidden="true"],[inert]') ||
        el.querySelector('template,script,style,[hidden],[aria-hidden="true"],[inert],dl,table'))) return null;
    const normalized = document.createElement('table');
    normalized.setAttribute('aria-label', title);
    for (let i=0; i<nodes.length; i+=2) {
      const row = normalized.insertRow();
      row.insertCell().textContent = nodes[i].textContent;
      row.insertCell().textContent = nodes[i+1].textContent;
    }
    return receiptSummary(normalized);
  }
  const codes = new Map();
  let total;
  for (const row of table.rows) {
    if (row.closest('table') !== table || row.closest('[hidden],[aria-hidden="true"],[inert]') || row.cells.length !== 2) continue;
    const [labelCell, amountCell] = row.cells;
    if (row.querySelector('template,script,style,[hidden],[aria-hidden="true"],[inert]')) continue;
    const label = labelCell.textContent.trim();
    const amount = receiptMoney(amountCell.textContent);
    if (/^(?:grand total|order total|cart total|total|total de la commande)$/i.test(label)) {
      if (total || !amount || amount.amount < 0) return null;
      total = amount;
      continue;
    }
    const coupon = /^(?:discount code|coupon(?: code)?|promo code|code de réduction|code promo)\s*(?::\s*|\s+)([\p{L}\p{N}._-]+)$/iu.exec(label);
    if (!coupon) continue;
    const code = coupon[1].toUpperCase();
    if (!isCouponCode(code) || codes.has(code) || !amount) return null;
    codes.set(code, amount);
  }
  if (!total || [...codes.values()].some(amount => amount.currency !== total.currency)) return null;
  return {total,codes};
}

function secureReceiptUpgrade(target) {
  if (!target || location.protocol !== 'http:' || location.port) return false;
  const url = new URL(target);
  return url.protocol === 'https:' && url.hostname === location.hostname && !url.port &&
    !url.username && !url.password && !url.search && !url.hash && url.pathname === location.pathname;
}

function validReceiptId(id) {
  return /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id || '');
}

let currentReceiptIdentity;
async function receiptCartKey(id) {
  // On an HTTP entry page Web Crypto hashing is unavailable. Use a per-page
  // opaque tag so the actual cart identifier never leaves the content script.
  if (!crypto.subtle) {
    if (currentReceiptIdentity?.id !== id) {
      currentReceiptIdentity = {id, key:Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')};
    }
    return currentReceiptIdentity.key;
  }
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
}

function receiptCheckoutOrigin() {
  const origins = new Set();
  for (const el of document.querySelectorAll('a[href],form[action]')) {
    const label = el.matches('a') ? el.textContent : el.querySelector('button[type="submit"],input[type="submit"]')?.textContent;
    if (!/^(?:proceed to )?(?:secure )?checkout$/i.test((label || '').trim())) continue;
    let url;
    try {url = new URL(el.getAttribute('href') || el.getAttribute('action'), document.baseURI);} catch {continue;}
    if (url.protocol === 'https:' && url.origin !== location.origin && !url.username && !url.password) origins.add(url.origin);
  }
  return origins.size === 1 ? [...origins][0] : null;
}

async function readCartDocument(url, merchantHandoff = false) {
  const response = await readCart(url, merchantHandoff);
  if (!response || !/^text\/html\b/i.test(response.headers.get('content-type') || '')) return null;
  const limit = 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); return null; }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0, html = '';
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return null; }
    html += decoder.decode(value, {stream:true});
  }
  // Template contents stay inert, including scripts, images, and iframes.
  const template = document.createElement('template');
  template.innerHTML = html + decoder.decode();
  return template.content;
}

async function readReceiptCart(url, merchantHandoff = false) {
  if (new URL(url).pathname === bigCommerceCartsPath) return bigCommerceReceipt(await readCart(url,merchantHandoff));
  const upgraded = secureReceiptUpgrade(url);
  const fragment = await readCartDocument(url,merchantHandoff || upgraded);
  if (!fragment) return null;
  let summary = null;
  for (const table of fragment.querySelectorAll('table,dl[aria-label]')) {
    const receipt = receiptSummary(table);
    if (!receipt) continue;
    if (summary) return null;
    summary = receipt;
    const id = table.getAttribute('data-cart-id');
    if (upgraded) {
      const shown = Array.from(document.querySelectorAll('table[data-cart-id]')).filter(el =>
        el.getClientRects().length && receiptSummary(el));
      if (!validReceiptId(id) || shown.length !== 1 || shown[0].dataset.cartId !== id) return null;
    }
    if (validReceiptId(id)) {
      summary.total.cartKey = await receiptCartKey(id);
    }
  }
  return summary;
}
