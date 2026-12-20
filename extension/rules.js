const attemptLifetime = 120_000;

function isCouponCode(value) {
  return typeof value === 'string' &&
    /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u.test(value) &&
    !/^\d{12,}$/.test(value.replace(/[._-]/g, ''));
}

// The random attempt ID salts each comparison independently. A new checkout
// document can match merchant coupon rows without receiving the original input.
async function couponDigest(id, code) {
  const input = new TextEncoder().encode(JSON.stringify([id,code.toUpperCase()]));
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), n=>n.toString(16).padStart(2,'0')).join('');
}
