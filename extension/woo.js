// WooCommerce reports each coupon's share of the discount in currency minor units.
async function wooDiscounts(url) {
  const response = await readCart(url);
  if (!response) return null;
  const cart = await response.json();
  if (!Array.isArray(cart?.coupons)) return null;
  const codes = new Map();
  const units = n => {
    const value = typeof n === 'string' && /^\d+$/.test(n) ? Number(n) : n;
    return Number.isSafeInteger(value) && value >= 0 ? value : NaN;
  };
  let allocated = 0, tax = 0, currency, scale;
  for (const item of cart.coupons) {
    if (typeof item?.code !== 'string' || !item.totals) return null;
    const code = item.code.toUpperCase();
    if (!code || codes.has(code)) return null;
    const {total_discount, total_discount_tax, currency_code, currency_minor_unit} = item.totals;
    const discount = units(total_discount), savingsTax = units(total_discount_tax);
    const amount = discount + savingsTax;
    allocated += discount;
    tax += savingsTax;
    if (!Number.isSafeInteger(allocated + tax)) return null;
    if (amount > 0) {
      if (typeof currency_code !== 'string' || !/^[A-Z]{3}$/.test(currency_code) ||
          !Number.isInteger(currency_minor_unit) || currency_minor_unit < 0 || currency_minor_unit > 6) return null;
      currency ??= currency_code;
      scale ??= currency_minor_unit;
      if (currency !== currency_code || scale !== currency_minor_unit) return null;
      codes.set(code, {money:{amount:amount / 10 ** scale,currency}});
    } else {
      // A zero-value coupon is already attached but contributes no savings.
      codes.set(code, null);
    }
  }
  // WooCommerce rounds tax independently. Allow one minor unit per coupon
  // for tax rounding only, never for the underlying discount.
  const totals = cart.totals;
  if (allocated + tax > 0 && totals !== undefined) {
    if (!totals || (totals.currency_code !== undefined && totals.currency_code !== currency) ||
        (totals.currency_minor_unit !== undefined && totals.currency_minor_unit !== scale)) return null;
    if (totals.total_discount !== undefined && !(units(totals.total_discount) >= allocated)) return null;
    if (totals.total_discount_tax !== undefined &&
        !(units(totals.total_discount_tax) >= tax - (allocated ? codes.size : 0))) return null;
  }
  codes.fingerprint = await cartFingerprint(cart,false);
  return codes;
}
