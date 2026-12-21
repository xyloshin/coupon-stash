# Coupon Stash privacy and site access

XYLO LABS PTE. LTD. · Version 0.5.10 · 22 December 2026

Coupon Stash operates locally. It has no developer server, analytics SDK, sync service or advertising integration. XYLO LABS PTE. LTD. does not receive your codes or cart contents. We do not sell your information, share it with advertisers or use it for profiling. The extension processes this data only to verify, save, display and manage discounts in your browser.

## What the extension reads

Coupon Stash uses the storage permission. It runs only in regular browsing windows. Content scripts can run on HTTPS pages, including frames, to find coupon fields, checkout messages, totals and supported cart summaries. Cross-origin frames cannot start an attempt. The extension skips HTTP pages and does not run in Incognito or private windows. Access can be limited in the browser’s extension settings. This may prevent detection.

On each eligible page load, even if you haven’t entered a code, the extension reads the referring URL when available. It passes only the origin (scheme, hostname and port) to its local background worker to match a checkout redirect to a pending attempt. It keeps no list of referring pages. When you open the popup, the extension asks the active tab for its hostname to show codes for the current store.

Focusing or editing a recognized field can start a cart read. The extension can check the browser’s resource timing entries for successful cart requests on that store and briefly observe new requests while you type. It uses matching endpoint paths to locate cart data. It does not send a list of visited URLs to a developer service or intercept checkout submissions. Checks after Apply can fetch the store’s cart, checkout evidence or published promotion terms, using your browser’s existing store session. When the store identifies a checkout destination and a cart, the extension can check the original store’s HTTPS receipt after a redirect there, subject to browser origin rules. It sends a temporary fingerprint to the extension script there so the script can match a coupon on the receipt. For a matching form handled by the store’s JavaScript, one of the limited cart reads can occur during submission. Its result stays in memory for a possible redirect. Merchants receive normal web requests. The extension does not place orders or submit codes on your behalf.

When you retry a previously verified code on a supported BigCommerce cart, a named rejection can trigger a read of a single linked promotion terms page on the same HTTPS origin. Coupon Stash also checks coupon details published in the page. It does not append your code to a URL, read image calendars, access a merchant administration API or ask an external service to interpret the rejection. These checks run during a shopper's attempt.

## What is kept

- Local browser storage holds saved codes, store hostnames, timestamps, confirmation details, repeat counts and the amounts and currencies of the two most recent verified uses when available. Copying a code does not add a use. Removing a saved code also deletes its savings history. Older records without a verified allocation stay under Earlier saves. No full checkout page, payment information or full browsing history is kept as a coupon record.
- If a supported checkout rejects a previously verified code without confirming expiry, Coupon Stash may save a local warning for that entry. It links the retry time and attempt identifier to the saved version. It does not store the checkout’s error message.
- For Shopify and WooCommerce, the browser can compare a temporary cart fingerprint made from available currency, product identifiers, quantities and the identifier portion of a Shopify cart token. Coupon Stash does not save the underlying product list or raw cart token.
- Session storage holds the store origin, cart summary, tab context and temporary data about each attempt. On fields recognized as accepting both discounts and gift cards, the extension processes the submitted value locally and stores a one-way fingerprint with a fresh random value for each attempt. The unverified text is kept out of extension storage. For a coupon-only field, session storage can include the submitted code. Recognition depends on how the store labels the field. Attempts are eligible for two minutes. Session data can remain until cleanup, tab closure or browser restart. If a verified save fails, it can queue in session storage until retried or the session ends.
- Copy writes the selected code to your clipboard when you request it.

## Your controls

Keep dismisses the warning without changing the saved discount. A later verified success clears it automatically. Remove asks you to confirm before deleting the entry. A failed retry alone never deletes a saved code.

This update preserves existing saved codes, including any previously saved while the extension was enabled in private browsing. Saved data stays in this browser profile until an expiry is confirmed, you remove it, or extension data is cleared. Removing an entry also cancels any displayed pending update and in-flight attempts for that code at the same store. Removing the extension deletes its local collection. If storage is full, use the popup’s removal and retry controls. Treat anyone with access to this browser profile as able to read saved codes.
