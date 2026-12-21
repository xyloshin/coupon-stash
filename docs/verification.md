# How Coupon Stash verifies a discount

## Automatic saves only

Apply a discount as usual. On a supported cart, Coupon Stash looks for a new positive discount allocated to the exact submitted code. It stores the code, date, repeat count and amount when available. The popup never asks you to confirm a price drop.

From version 0.5.10, each repeat confirmation moves the last verified saving to the previous line. The popup omits either amount if the store did not provide enough information for that use. It never fills the gap with an earlier discount. Copying, failed attempts and retrying a storage write do not advance the history. A confirmation means the store applied the code. It does not establish that a purchase took place.

A storefront can display just the new total and still provide the evidence in its cart API. Coupon Stash recognizes supported Shopify, WooCommerce and BigCommerce cart requests. It also checks itemized cart summaries. It never applies a code or removes a discount from a cart to test whether the total changes.

On WooCommerce, the extension also recognizes a successful cart request ending in `?_locale=user`. It drops the locale selector before reading the cart. The request only identifies the cart. Saving still requires a new discount for the submitted code. WooCommerce savings include the tax reduction attributed to that coupon.

If the store provides only an unitemized total or success message, Coupon Stash skips the save. A sale, a different coupon or a gift card can produce the same visible result. Missing permissions, blocked requests and redirects can limit coverage. Coupon Stash skips HTTP pages entirely. It runs only in regular browsing windows.

When a Shopify or WooCommerce cart provides stable details, Coupon Stash compares them before and after Apply. A changed cart identifier, currency, item ID or quantity stops the attempt. Reordering items or rotating the private key on the same Shopify cart leaves the comparison intact. A merchant that adds a free item can therefore cause a missed save. Where no comparable details exist, the usual allocation and expiry checks still apply.

On a combined discount and gift-card field, a new random identifier and the submitted code produce a temporary fingerprint. After a redirect, the extension can compare that fingerprint with itemized coupon entries. A gift-card payment alone never qualifies as a discount.

When a store switches immediately to a hosted checkout, Coupon Stash can start reading the original cart as the form is submitted. It can still miss a discount if the page closes before any reliable response arrives.

Previously saved entries without a verified allocation, including old manual entries, remain under **Earlier saves**. They become verified if a later checkout supplies evidence.

The popup follows the browser's light or dark appearance. The first tab shows the current hostname when it fits. For long hostnames it says **This store** and each result shows the full hostname. **All codes** shows the store for each entry.

Search keeps your text across tabs. If only another store matches, **Show matches in All codes** opens those results. Matching earlier saves open automatically. Clear the search to restore the previous view. Only the most recent copy action shows **Copied** or **Selected**. If the browser blocks clipboard access, use the shortcut shown beside the selected code.

## Savings and removal

The mint tag shows what the code saved on its last verified use. It appears only for a positive amount in a recognized currency. A code without a known amount still works with Copy. Earlier saves have no tag until a store verifies them. Long codes wrap above their tags and only the code goes to the clipboard.

For Shopify, the popup shows the amount attributable to the exact code on its last verified use. Item allocations are summed once. If cart and item amounts disagree or the currency is missing, the popup omits the amount. A cart response that simultaneously credits and rejects the same code is ignored.

If Shopify reports a total discount, it must cover all coupon allocations. The same rule applies to the difference between the original and discounted prices when the cart supplies both. Mirrored item and order views count once. WooCommerce coupons must agree with the reported cart discount, currency and decimal scale when present. Duplicate coupon rows invalidate the reading. A later consistent response can still verify the code.

If a supported checkout rejects a previously verified code without proving expiry, the popup can show **Didn’t work last time**. **Keep** dismisses that warning. **Remove** asks for confirmation and **Cancel** returns to the warning. Ignoring the warning keeps the record. A fresh verified discount clears the warning. A code at another store is independent.

The warning needs a fresh, recognizable response tied to the same code and a readable cart without an allocation for it. A price change or an inapplicable cart flag alone is insufficient. Unrecognized checkout messages may leave the saved entry unchanged. The popup never interrupts checkout.

Use **Edit** to remove a code that a merchant cannot conclusively mark expired. Choose **Remove** for that store and code, then confirm the removal or select **Cancel** to keep it. **Done** exits editing. A fresh verified use can save the code again. Automatic saving and verified expiry still require no confirmation.

If removal fails, the row shows an error and **Remove** starts a fresh confirmation. After success, keyboard focus returns to the search field or its button unless you have already moved elsewhere.

## Expiry and recovery

A retry can remove a code if the merchant explicitly says that exact code expired and its cart agrees, or a matching merchant deadline has passed and the checkout rejection is corroborated. Invalidity, a missing code, eligibility restrictions, minimum spend and temporary errors alone keep the record. No purchase or scheduled merchant polling is required.

For Shopify and WooCommerce, an explicit expiry message must still agree with a second cart read at least 1.2 seconds later. A missing second response, a late allocation, a code still attached at zero value or conflicting Shopify offer dates block this deletion. BigCommerce also checks for hidden text in its message and conflicting applied indicators.

A new Apply in the same field ends the previous check, even if the text has not changed. A recent matching cart that showed no allocation after rejection can supply the next baseline for up to five seconds. Reusing that evidence requires a fresh success naming the code and a matching allocation. Without a usable baseline, Coupon Stash stops the old check and skips that attempt.

If an allocation arrives alongside an error, Coupon Stash checks again within its existing request budget. The error must clear, the checkout must name the code as successful and the store must still credit it. A temporary allocation cannot overwrite saved history while the error remains.

When multiple tabs retry the same code at one store, only the newest attempt can issue a warning or remove it. Closing that tab or choosing **Keep** cannot revive an older rejection. A fresh retry can establish expiry later. Older attempts may still report a real discount if the record has not since been removed or superseded by a newer verified use.

For supported BigCommerce carts the same rules run on every domain. A fresh, exact expiry message or a verified promotion window can establish expiry on a retry. The checkout must also report a matching failed attempt and the cart must stay unchanged. A generic rejection on its own never removes a code, regardless of how often it happens. A store that only publishes dates in an image can leave an expired code in the collection.

An **!** badge signals a storage issue. Open the popup, free space if needed and select **Retry** in the same session. If a displayed code also has a pending update, confirming removal cancels both for that store. An update that arrived after the popup was displayed is protected. Each distinct verified use extends the latest pending count. Retrying storage does not increment it. Pending saves are temporary. Closing the browser, reloading or disabling the extension can lose pending work. If that happens, reapply the discount.
