// Read cart evidence with browser-enforced origin checks and merchant backoff.
let nextCartRead = 0;
async function readCart(url, merchantHandoff = false) {
  if (location.protocol !== 'https:' || new URL(url).protocol !== 'https:' || Date.now() < nextCartRead) return null;
  const response = await fetch(url, {credentials:merchantHandoff ? 'include' : 'same-origin', mode:merchantHandoff ? 'cors' : 'same-origin',
    referrerPolicy:'no-referrer', cache:'no-store',
    redirect:'error', signal:AbortSignal.timeout(3500)});
  if (response.status === 429 || response.status === 503) {
    const header = response.headers.get('Retry-After');
    const retryAt = header && /^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header);
    nextCartRead = Math.max(nextCartRead, Number.isFinite(retryAt) && retryAt > Date.now() ? retryAt : Date.now() + 60_000);
  }
  return response.ok ? response : null;
}

// Compare only stable cart details. Prices and line keys may change when
// the discount is applied. Never put raw cart tokens or item lists in storage.
async function cartFingerprint(cart, shopify) {
  const currency = shopify ? cart.currency : cart.totals?.currency_code;
  const token = shopify && typeof cart.token === 'string' ? cart.token.split('?',1)[0] : '';
  const lines = [];
  if (Array.isArray(cart.items)) {
    for (const item of cart.items) {
      const id = item?.variant_id ?? item?.id;
      if ((typeof id === 'string' && id) || Number.isSafeInteger(id)) {
        lines.push(JSON.stringify([String(id),item.quantity]));
      }
    }
  }
  if (!token && !lines.length && !currency) return null;
  // A page-scoped opaque ID is used if Web Crypto is unavailable.
  return receiptCartKey(JSON.stringify([token,currency,lines.sort()]));
}
