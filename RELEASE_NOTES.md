# Coupon Stash v0.5.9

Coupon Stash now runs only on HTTPS pages in regular browsing windows. Existing saved codes stay in your browser profile. No additional permissions are required.

## What changed

- Verified discounts still save automatically on supported HTTPS checkouts, including combined coupon and gift-card fields.
- When a field is recognized as accepting both coupons and gift cards, the extension uses a temporary fingerprint for matching. Unverified text from that field stays out of extension storage.
- HTTP stores and private browsing windows are excluded, including HTTP carts that link to an HTTPS receipt. Previously saved entries remain available until you remove them or the store confirms expiry.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/coupon-stash/bfalkhbmikjgklpncfbmeanegfmkjdfk)** for Chrome and Brave. If you already use the store version, leave it installed to keep your saved codes.

For manual testing, verify `Coupon-Stash-0.5.9.zip` against `SHA256SUMS.txt`, extract it and load the folder containing `manifest.json` in a separate browser profile. To update an unpacked installation, finish pending saves, close checkout tabs, back up the old files and replace them in the same folder. Select **Reload** on the extensions page. To roll back, restore the backup in place and reload again.

Some checkouts only show a new total. Coupon Stash skips saves when it cannot tell which code earned the discount. Browser restrictions and immediate redirects can also prevent verification.

Released under the MIT license. Keep the accompanying `LICENSE.txt` with any copies you distribute.
