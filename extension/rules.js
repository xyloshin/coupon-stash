const attemptLifetime = 120_000;

function isCouponCode(value) {
  return typeof value === 'string' &&
    /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u.test(value) &&
    !/^\d{12,}$/.test(value.replace(/[._-]/g, ''));
}
