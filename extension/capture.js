(() => {
  if (location.protocol !== 'https:' || chrome.extension?.inIncognitoContext) return;
  // Only the storefront and its same-origin checkout frames can start an attempt.
  if (window !== top && Array.from(location.ancestorOrigins).some(origin => origin !== location.origin)) return;
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.type === 'current-store' && sender.id === chrome.runtime.id) reply(location.hostname);
  });

  const coupon = /coupon|discount|promo|voucher|[iİ]nd[iİ]r[iİ]m|kupon|réduction|remise|rabais/i;
  const gift = /gift[\s_-]*card|store credit|carte cadeau/i;
  const reject = /\binvalid(?:e)?\b|expired|ineligible|minimum spend|not (?:valid|eligible|applicable|applied|available)|cannot|couldn.t|unable|does not exist|did not apply|failed to apply|expiré|non valide|pas applicable/i;
  const apply = /\b(?:apply|redeem|add code|appliquer|valider|utiliser|uygula)\b/i;
  const visible = el => el.getClientRects().length > 0 && (el.checkVisibility
    ? el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})
    : getComputedStyle(el).visibility === 'visible');
  const clean = text => (text || '').replace(/\s+/g, ' ').trim();
  const send = message => chrome.runtime.sendMessage(message).catch(() => null);
  let watcher;
  let cartBefore;
  let generation = 0;
  let lastSubmission;

  function fieldLabel(el) {
    if (!(el instanceof HTMLInputElement) || !['text', 'search', 'tel'].includes(el.type) || !visible(el)) return '';
    if (/one-time-code|password|cc-[a-z-]+|webauthn/i.test(el.autocomplete)) return '';
    const root = el.getRootNode();
    const labelledBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(id => root.getElementById(id)?.textContent || '');
    const label = [...labelledBy, el.name, el.id, el.placeholder, el.getAttribute('aria-label'),
      ...Array.from(el.labels || [], l => l.textContent)].join(' ');
    if (!coupon.test(label) || /password|verification|one.time|security|\botp\b|card number|cv[cv]/i.test(label)) return '';
    return label;
  }

  let stopDiscovery;
  // A store may finish loading its cart while the shopper types. Discover
  // only before the click. A response obtained after Apply is not a baseline.
  function observeLoadingCart(field) {
    if (!trustedOrigin() || typeof PerformanceObserver === 'undefined') return;
    let pending;
    const observer = new PerformanceObserver(list=>{
      if (!list.getEntries().some(r=>['fetch','xmlhttprequest'].includes(r.initiatorType) &&
          r.responseStatus===200 && observedCart(r.name))) return;
      clearTimeout(pending);
      pending = setTimeout(()=>{
        const source = cartSource();
        if (!source.observed || !field.isConnected || !fieldLabel(field)) return;
        cancel();
        beginRead(field,source);
      },30);
    });
    function cancel() {
      observer.disconnect();
      clearTimeout(pending);
      clearTimeout(timeout);
      if (stopDiscovery === cancel) stopDiscovery = null;
    }
    const timeout=setTimeout(cancel,5000);
    stopDiscovery=cancel;
    observer.observe({type:'resource'});
  }

  function readBeforeEdit(event) {
    if (!event.isTrusted) return;
    const field = event.composedPath()[0];
    if (!fieldLabel(field)) return;
    if (event.type === 'input' && cartBefore?.field === field &&
        Date.now() - cartBefore.time < attemptLifetime) return;
    stopDiscovery?.();
    const source = cartSource();
    if (!source.woo && !source.shopify && !source.bigcommerce) observeLoadingCart(field);
    beginRead(field,source);
  }

  function beginRead(field,source) {
    const {woo,shopify} = source;
    const url = woo?.href || shopify || source.bigcommerce || receiptCartURL();
    if (!url) return;
    const baseline = {field, url, observed:source.observed, receipt: !woo && !shopify, time: Date.now(), codes: null};
    cartBefore = baseline;
    baseline.pending = (woo ? wooDiscounts(url) : shopify ? shopifyDiscounts(url) : readReceiptCart(url)).then(cart => {
      baseline.codes = woo ? cart : cart?.codes;
      baseline.rejected = cart?.rejected;
      baseline.eligible = cart?.eligible;
      baseline.fingerprint = cart?.fingerprint;
      baseline.total = cart?.total;
    }).catch(() => {}).finally(() => { baseline.complete = true; });
  }
  document.addEventListener('focusin', readBeforeEdit, true);
  document.addEventListener('input', readBeforeEdit, true);

  // Read a labeled final total only. Keep the currency so unlike amounts never compare.
  function total(roots) {
    const selector = '#total, [data-testid="order-total"], .order-total .amount, .wc-block-components-totals-footer-item .wc-block-components-totals-item__value';
    for (const root of roots) {
      for (const el of root.querySelectorAll(selector)) {
        if (!visible(el)) continue;
        const text = clean(el.innerText).replace(/\s/g, '');
        const match = /^([^\d.,-]*)(\d[\d.,]*)([^\d.,-]*)$/.exec(text);
        if (!match) continue;
        const number = match[2];
        const decimals = /([.,])\d{1,2}$/.exec(number);
        const amount = decimals
          ? Number(number.slice(0, decimals.index).replace(/[.,]/g, '') + '.' + number.slice(decimals.index + 1))
          : Number(number.replace(/[.,]/g, ''));
        if (Number.isFinite(amount)) return {amount, currency: match[1] + match[3]};
      }
    }
    return null;
  }

  function matcher(code) {
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(?<![\\p{L}\\p{N}_.-])' + escaped + '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])', 'iu');
  }
  function hostedApplied(code) {
    const prefix = 'discount code ' + code.toLowerCase() + ' has been applied';
    return Array.from(document.querySelectorAll('[role="status"],[aria-live]')).some(el => {
      const text = clean(el.textContent).toLowerCase();
      return text.startsWith(prefix) && /^(?:[.!\s]*$|[.!\s]*updated total price\s*:)/.test(text.slice(prefix.length));
    });
  }

  function hostedInvalid(field, code) {
    if (!field?.isConnected || !visible(field) || field.name !== 'reductions' ||
        field.getAttribute('aria-invalid') !== 'true' || (field.value && field.value.trim().toUpperCase() !== code)) return false;
    const ids = [field.getAttribute('aria-errormessage'),field.getAttribute('aria-describedby')].filter(Boolean).join(' ').split(/\s+/);
    return ids.some(id => {
      const el = field.getRootNode().getElementById(id);
      return el && visible(el) && /^enter a valid discount code(?: or gift card)?[.!]?$/i.test(clean(el.textContent));
    });
  }

  // Read whole checkout messages. A child span such as "X has expired" in
  // "X has expired for this cart only" is not an expiry notice.
  function retryNotice(field, token, dedicated) {
    if (!field?.isConnected || !visible(field)) return null;
    const root = field.getRootNode();
    const selector = '[role="alert"],[role="status"],.woocommerce-error,.wc-block-components-validation-error';
    const elements = new Set(root.querySelectorAll(selector));
    const linked = new Set();
    for (const attr of ['aria-errormessage','aria-describedby']) {
      for (const id of (field.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
        const el = root.getElementById(id);
        if (el && field.getAttribute('aria-invalid') === 'true') {
          linked.add(el);
          elements.add(el);
        }
      }
    }
    let found = null;
    for (const el of elements) {
      if (!visible(el) || el.closest('[hidden],[inert],[aria-hidden="true"]')) continue;
      const text = clean(el.innerText);
      if (!text || text.length > 400) continue;
      const named = token.test(text);
      const tied = linked.has(el) || (dedicated && field.form && el.closest('form') === field.form);
      if (!named && !tied && !coupon.test(text)) continue;
      const line = text.replace(token,'§').replace(/["“”«»‘’']/g,'');
      let kind;
      if (named && (/^(?:sorry,? )?(?:(?:this )?(?:coupon|discount|promo|voucher)(?: code)?\s*:?\s+)?§ (?:has expired|is expired|cannot be applied because it has expired)[.!]?$/i.test(line) ||
          /^(?:le )?code(?: de réduction| promo)? § (?:a expiré|est expiré)[.!]?$/i.test(line))) kind = 'expired';
      else if ((named && /^(?:(?:the |this )?(?:coupon|discount|promo|voucher|promotion)(?: code)?\s*:?\s+)?§ (?:you entered )?(?:is invalid|is not valid|was not found|does not exist|is not recogni[sz]ed|has already been (?:used|redeemed)|is no longer valid)[.!]?$/i.test(line)) ||
               (tied && /^(?:invalid (?:coupon|discount|promo)?\s*code|(?:this )?(?:coupon|discount|promo) code (?:is invalid|is not valid|has already been used))[.!]?$/i.test(line))) kind = 'declined';
      else if (reject.test(text) || /minimum|excluded|spend|restric|already used|usage limit|not found|unavailable|try again/i.test(text)) return 'conflict';
      if (kind && (found && found !== kind || [...el.querySelectorAll('*')].some(child=>clean(child.textContent) && !visible(child)))) return 'conflict';
      if (kind) found = kind;
    }
    return found;
  }

  function snapshot(roots, token) {
    const state = {named: false, discountNamed: false, removal: false, chip: false, generic: false, error: false,
      wooRow: false, otherApplied: false, terminal: false, saving: false, gift: false, busy: false, total: total(roots)};
    const selector = 'p,span,small,li,div,strong,button,aside,a[aria-label],[role="status"],[role="alert"]';
    for (const root of roots) {
      for (const el of root.querySelectorAll(selector)) {
        if (el.childElementCount > 4) continue;
        const label = clean(el.getAttribute('aria-label'));
        const raw = el.textContent || '';
        if (raw.length > 200 && !label) continue;
        if (!visible(el)) continue;
        const line = raw.length < 201 ? clean(el.innerText) : '';
        const named = token.test(line);
        // Layout boxes and parent innerText can include fully transparent children.
        if ((named || coupon.test(line) || reject.test(line)) && el.childElementCount && Array.from(el.querySelectorAll('*')).some(child =>
            child.childElementCount === 0 && clean(child.textContent) && line.includes(clean(child.textContent)) && !visible(child))) continue;
        const status = el.matches('[role="status"],[role="alert"],.woocommerce-error,.wc-block-components-validation-error');
        if (!named && /^(?:discount|promo|coupon|voucher)(?: code)? ["“']?[\p{L}\p{N}._-]+["”']? (?:was |has been )?(?:successfully )?(?:applied|redeemed)[.!]?$/iu.test(line) &&
            !/^(?:coupon|promo|voucher|discount) code (?:successfully )?applied[.!]?$/i.test(line) &&
            !/^(?:coupon|promo|voucher|discount) (?:code )?successfully applied[.!]?$/i.test(line)) state.otherApplied = true;
        const other = /^(?:["“])?([\p{L}\p{N}._-]+)(?:["”])? (?:was |has been )?(?:successfully )?(?:applied|redeemed)[.!]?$/iu.exec(line);
        if (!named && other && !/^(?:coupon|discount|promo|voucher|code)$/i.test(other[1])) state.otherApplied = true;
        // Only a newly displayed checkout error naming the exact code may retire it.
        if (named && el.closest('[role="alert"],[role="status"],.woocommerce-error,.wc-block-components-validation-error,form')) {
          const message = line.replace(token, '§').replace(/["“”«»‘’']/g, '').trim();
          if (/^(?:sorry,? )?(?:(?:this )?(?:coupon|discount|promo|voucher)(?: code)?\s*:?\s+)?§ (?:has expired|is expired|cannot be applied because it has expired)[.!]?$/i.test(message) ||
              /^(?:le )?code(?: de réduction| promo)? § (?:a expiré|est expiré)[.!]?$/i.test(message)) state.terminal = true;
        }
        if (named && /^you saved /i.test(line)) {
          const message = line.replace(token, '§');
          const percent = /^you saved (\d+(?:[.,]\d+)?)% (?:with|using) §[.!]?$/i.exec(message);
          const rate = percent ? Number(percent[1].replace(',', '.')) : 0;
          if (rate > 0 && rate <= 100) {
            state.named = true;
            state.discountNamed = true;
            if (el.closest('[role="alert"],[role="status"],form')) state.saving = true;
          }
        }
        if ((named || (status && (coupon.test(line) || /^invalid code/i.test(line)))) && reject.test(line)) state.error = true;
        if ((named || token.test(label)) && gift.test(line + ' ' + label)) state.gift = true;
        if (token.test(label) && /remove|retirer|supprimer/i.test(label) && coupon.test(label)) state.removal = true;
        if (/^(?:discount|coupon(?: code)?|promo(?:tional)? code) (?:successfully )?applied(?: successfully)?[.!]?$/i.test(line)) state.generic = true;
        if (!named || reject.test(line)) continue;
        const phrase = line.replace(token, '§').replace(/["“”«»]/g, '').trim();
        if (/^(?:(?:discount|promo|coupon|voucher|code)(?: code)?\s*[: ]\s*)?§\s+(?:(?:was|is|has been) )?(?:successfully )?(?:applied|redeemed)(?: successfully)?[.!]?$/i.test(phrase) ||
            /^(?:successfully )?(?:applied|redeemed)[: ]+(?:(?:coupon|discount|promo|voucher)(?: code)? )?§[.!]?$/i.test(phrase) ||
            /^(?:le )?code(?: de réduction| promo)? § (?:a été |est )?appliqué[.!]?$/i.test(phrase)) {
          state.named = true;
          if (coupon.test(phrase)) state.discountNamed = true;
        }
        if (/^§\s*[×✕]$/.test(phrase)) state.chip = true;
      }
      if (Array.from(root.querySelectorAll('.cart_totals .woocommerce-remove-coupon[data-coupon]')).some(el =>
          visible(el) && el.dataset.coupon.match(token)?.[0] === el.dataset.coupon)) state.wooRow = true;
      if (Array.from(root.querySelectorAll('[aria-busy="true"],.blockUI.blockOverlay')).some(visible)) state.busy = true;
    }
    return state;
  }

  // On WooCommerce, ask the store's own cart which coupons it accepted.
  function wooCartURL() {
    if (!document.querySelector('meta[name="generator"][content^="WooCommerce"],.wp-block-woocommerce-cart,.woocommerce-cart-form,.woocommerce-checkout')) return null;
    const link = document.querySelector('link[rel="https://api.w.org/"]');
    if (!link) return null;
    let url;
    try { url = new URL(link.href); } catch { return null; }
    if (url.origin !== location.origin || url.username || url.password || url.hash) return null;
    // WordPress can advertise a query-based REST root. Never replay other
    // parameters (including cart actions) while reading coupon evidence.
    if (url.search) {
      if (url.searchParams.size !== 1 || url.searchParams.get('rest_route') !== '/') return null;
      url.searchParams.set('rest_route', '/wc/store/v1/cart');
    }
    else url.pathname = url.pathname.replace(/\/?$/, '/') + 'wc/store/v1/cart';
    return url;
  }

  // Timing identifies a read-only cart endpoint, never proof that a code worked.
  // Use exact secure same-origin routes. No query replay,
  // response interception, extra host permission or speculative endpoint probing.
  function trustedOrigin() {
    return location.protocol === 'https:';
  }

  function observedCart(value) {
    if (!value || !trustedOrigin()) return null;
    let url;
    try { url = new URL(value); } catch { return null; }
    const path = url.pathname;
    const cleanURL = location.origin + path;
    // WordPress api-fetch may append this exact locale selector. Discover
    // only a Woo cart and always read the canonical, parameter-free URL.
    if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?wp-json\/wc\/store\/v1\/cart\/?$/i.test(path)) {
      if (url.href !== cleanURL && url.href !== cleanURL + '?_locale=user') return null;
      return {woo:new URL(cleanURL)};
    }
    if (url.href !== cleanURL) return null;
    if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cart\.js$/i.test(path)) return {shopify:url.href};
    if (path === bigCommerceCartsPath) return {bigcommerce:url.href};
    return null;
  }

  function cartSource() {
    const woo = wooCartURL();
    if (woo) return {woo};
    const shopify = shopifyCartURL();
    if (shopify) return {shopify};
    if (!trustedOrigin()) return {};
    const candidates = new Set();
    for (const frame of new Set([window,window.top])) {
      try {
        if (frame.location.origin !== location.origin) continue;
        for (const entry of frame.performance.getEntriesByType('resource')) {
          if (!['fetch','xmlhttprequest'].includes(entry.initiatorType) ||
              entry.responseStatus !== 200) continue;
          const source = observedCart(entry.name);
          if (!source) continue;
          candidates.add(source.woo?.href || entry.name);
          if (candidates.size > 1) return {};
        }
      } catch { /* Do not follow cross-origin frames. */ }
    }
    if (candidates.size !== 1) return {};
    return {...observedCart([...candidates][0]),observed:true};
  }

  function stop() {
    if (!watcher) return;
    if (watcher.mixed && lastSubmission?.id === watcher.id) lastSubmission = null;
    watcher.observer.disconnect();
    watcher.departure?.abort();
    clearTimeout(watcher.tick);
    clearTimeout(watcher.expiry);
    watcher = null;
  }

  function watch(attempt, roots, fieldBaseline) {
    stop();
    let token = attempt.code && matcher(attempt.code);
    const before = attempt.baseline;
    const known = before.observed && !attempt.handoff && observedCart(before.cartURL);
    const api = !attempt.handoff && (known?.woo || (!known && wooCartURL()));
    const shopify = !attempt.handoff && !api && (known?.shopify || (!known && shopifyCartURL()));
    let code = attempt.code?.toUpperCase();
    const receiptOrigin = before.receiptURL && new URL(before.receiptURL).origin;
    const merchantHandoff = attempt.handoff && before.receiptTotal?.cartKey &&
      receiptOrigin === attempt.origin && receiptOrigin.startsWith('https://') &&
      before.checkoutOrigin === location.origin;
    const localReceipt = receiptOrigin === location.origin;
    const receipt = !api && !shopify && (localReceipt || merchantHandoff) ? before.receiptURL : null;
    const cartURL = api?.href || shopify || receipt;
    if (!cartURL) {
      if (attempt.mixed && lastSubmission?.id === attempt.id) lastSubmission = null;
      return;
    }
    const bigCommerceRetry = receipt && !attempt.handoff && /^coupon[-_]?code$/i.test(fieldBaseline?.field.name) &&
      !attempt.mixed && receipt === location.origin + bigCommerceCartsPath;
    const startedAt = performance.now();
    let previouslyRejected = before.previouslyRejected;
    let previouslyAttached = before.previouslyAttached;
    let receiptTotal = before.receiptTotal;
    let baselineAbsent = before.cartURL === cartURL && before.cartAbsent;
    // A Woo cart read started during typing can finish after a fast Apply.
    // It must still show the code absent before a later read allocates it.
    // A late storefront response cannot establish the pre-submit state on
    // its own. Bind it to the same Shopify cart and a named success below.
    const lateShopify = shopify && !isShopifyCheckout() && fieldBaseline?.url === cartURL && !fieldBaseline.codes;
    const pendingWooBaseline = api && fieldBaseline?.url === cartURL && !fieldBaseline.codes;
    if (receipt && fieldBaseline?.url === receipt && !fieldBaseline.codes) {
      fieldBaseline.pending.then(() => {
        receiptTotal = fieldBaseline.total;
        baselineAbsent = Boolean(fieldBaseline.codes && !fieldBaseline.codes.has(code));
      });
    }
    // HTML cart pages are larger than API responses. Keep the two early
    // retries, then make one final read after a slower checkout can settle.
    const receiptRetryDelays = [900, 900, 5000];
    const maxCartReads = receipt ? receiptRetryDelays.length + 1 : 10;
    let cartReads = 0;
    const state = {id:attempt.id, mixed:attempt.mixed, observer: new MutationObserver(() => schedule(65)), tick: 0,
      checking: false, nextRequest: 0};
    watcher = state;
    function schedule(ms) {
      if (watcher !== state || state.tick) return;
      state.tick = setTimeout(() => { state.tick = 0; check(); }, ms);
    }
    // Start the first read in the submit bubble phase, after the storefront's
    // form handler. An immediate redirect can otherwise discard the document
    // before even a fast response is parsed. Only a real handoff can use this
    // earlier snapshot. Ordinary checkouts still get their settled check.
    function readSource() {
      if (shopify) return shopifyDiscounts(cartURL);
      if (receipt) return readReceiptCart(receipt, Boolean(merchantHandoff));
      return wooDiscounts(cartURL);
    }
    async function departureRead() {
      const early = state.early;
      state.early = null;
      if (state.leaving && early) {
        const result = await early;
        if (watcher !== state) return null;
        if (!result) return null;
        const codes = api ? result : result.codes;
        if (codes?.has(code)) return result;
        // The store may have returned a pre-Apply cart. Recheck on
        // departure, within the same budget and merchant Retry-After.
      }
      if (++cartReads > maxCartReads) return null;
      return readSource();
    }
    // A named decline must follow this form's native request. Keep the
    // same-document, stable cart and exact-code checks throughout the lookup.
    async function checkBigCommerceRetry(first, notice) {
      const field = fieldBaseline?.field;
      const unchanged = cart => cart && cart.codes.size === 0 && receiptTotal?.cartKey &&
        cart.total.cartKey === receiptTotal.cartKey && cart.total.currency === receiptTotal.currency &&
        cart.total.amount === receiptTotal.amount;
      function stillRejected() {
        if (watcher !== state || !field?.isConnected || field.value.trim().toUpperCase() !== code ||
            bigCommerceNotice(code, visible) !== notice) return false;
        const current = snapshot(roots,token);
        if (!visible(field) || current.busy || current.gift || current.named || current.generic ||
            current.chip || current.removal || current.otherApplied) return false;
        const calls = performance.getEntriesByName(location.origin+'/remote/v1/apply-code','resource')
          .filter(r=>r.startTime >= startedAt && ['fetch','xmlhttprequest'].includes(r.initiatorType));
        return calls.length === 1 && calls[0].responseStatus === 200;
      }
      if (!attempt.dedicated || before.bigCommerceNotice || !baselineAbsent || fieldBaseline.codes?.size !== 0 ||
          !unchanged(first) || !stillRejected() || cartReads >= maxCartReads) return;
      const saved = await send({type:'previous-verification',id:attempt.id});
      if (!Number.isFinite(saved) || !stillRejected()) return;
      const started = performance.now();
      const explicit = notice === 'expired';
      const offers = publishedCouponWindows(document, code);
      const offer = explicit ? uniqueCouponWindow(offers) : await bigCommerceOffer(code);
      const elapsed = offer && saved >= offer.start && saved < offer.end &&
        Number.isFinite(first.serverTime) && first.serverTime >= offer.end;
      if (explicit && offers.length && !elapsed) return;
      await new Promise(resolve=>setTimeout(resolve,Math.max(0,1200-(performance.now()-started))));
      if (!stillRejected()) return;
      cartReads++;
      const second = await readSource();
      if (!unchanged(second) || !stillRejected()) return;
      const latest = publishedCouponWindows(document,code);
      if ((explicit || elapsed) && (latest.length || offers.length)) {
        const current = uniqueCouponWindow(latest);
        if (!current || !offer || current.start !== offer.start || current.end !== offer.end) return;
      }
      const proof = {type:'retired',id:attempt.id,expectedSaved:saved};
      if (explicit) {
        await send({...proof,proof:'expired'});
      } else if (elapsed && Number.isFinite(second.serverTime) && second.serverTime >= first.serverTime) {
        await send({...proof,proof:'schedule',offerStart:offer.start,offerEnd:offer.end,serverTime:second.serverTime});
      } else {
        await send({type:'declined',id:attempt.id,expectedSaved:saved});
      }
    }
    async function checkCart(retire) {
      // Cart updates are asynchronous. Retry a bounded number of times even if
      // a classic checkout replaces its markup before the server responds.
      const wait = state.nextRequest - Date.now();
      if (wait > 0) { schedule(wait); return; }
      if (cartReads >= maxCartReads) { stop(); return; }
      state.checking = true;
      let codes, shopCart, receiptCart;
      try {
        const response = await departureRead();
        if (watcher !== state) return;
        // A switched cart cannot verify or invalidate this attempt. Stop
        // even if a later poll might switch back to the original cart.
        if (!receipt && response) {
          const initial = fieldBaseline?.fingerprint ?? before.fingerprint;
          if ((initial ?? null) !== response.fingerprint) { stop(); return; }
        }
        // A resumed private attempt has only a comparison digest. Recover a
        // coupon from the merchant response, never from checkout field text.
        if (!code) {
          const candidates = api ? response : response?.codes;
          for (const candidate of candidates?.keys() || []) {
            if (!isCouponCode(candidate) || await couponDigest(attempt.id,candidate) !== attempt.digest) continue;
            if (watcher !== state) return;
            code = attempt.code = candidate;
            token = matcher(code);
            break;
          }
          if (!code) {
            if (watcher !== state) return;
            if (cartReads >= maxCartReads) { stop(); return; }
            state.checking = false;
            state.nextRequest = Date.now() + (receipt ? receiptRetryDelays[cartReads-1] : 1000);
            schedule(state.nextRequest - Date.now());
            return;
          }
        }
        if (shopify) { shopCart = response; codes = shopCart?.codes; }
        else if (receipt) {
          // The merchant must newly itemize this exact coupon as a deduction in
          // the same currency and return a lower total in the same cart summary.
          const cart = receiptCart = response;
          const item = cart?.codes.get(code);
          // Clicking Apply again without another edit emits no focus/input event.
          // Keep the latest post-attempt receipt as a short-lived baseline only
          // while this same document, field, code and cart are still current.
          if (watcher === state && !attempt.handoff && fieldBaseline?.field &&
              lastSubmission?.field === fieldBaseline.field && lastSubmission.code === attempt.code) {
            lastSubmission.retry = null;
            if (cart && !item && !retire && !bigCommerceRetry && baselineAbsent &&
                cart.total.currency === receiptTotal?.currency && cart.total.cartKey === receiptTotal?.cartKey &&
                cart.total.amount === receiptTotal?.amount && snapshot(roots,token).error) {
              lastSubmission.retry = {field:fieldBaseline.field, receipt:true, url:receipt,
                time:Date.now(), codes:cart.codes, total:cart.total, complete:true};
            }
          }
          if (cart && item?.amount < 0 && receiptTotal?.cartKey === cart.total.cartKey &&
              receiptTotal?.currency === cart.total.currency &&
              Math.abs(receiptTotal.amount - cart.total.amount + item.amount) < 0.000001) {
            codes = new Map([[code,{money:{amount:-item.amount,currency:item.currency}}]]);
          }
        } else codes = response;
      }
      catch {
        if (merchantHandoff && watcher === state) { stop(); return; }
        if (!code) { if (watcher === state) stop(); return; }
        // An unavailable cart cannot confirm or retire a code.
      }
      if (watcher !== state) return;
      const notice = bigCommerceRetry && bigCommerceNotice(code,visible);
      if (notice === 'expired' || notice === 'declined') {
        try { await checkBigCommerceRetry(receiptCart,notice); }
        catch { /* Missing or unreadable merchant evidence preserves the entry. */ }
        if (watcher === state) stop();
        return;
      }
      const field = fieldBaseline?.field;
      const sameInput = () => field?.isConnected && visible(field) && field.value.trim().toUpperCase() === code;
      const cleanFailure = live => !live.busy && !live.gift && !live.named && !live.removal &&
        !live.chip && !live.otherApplied && !live.wooRow && !live.generic &&
        (!before.total || !live.total || (before.total.amount === live.total.amount && before.total.currency === live.total.currency));
      const absent = baselineAbsent && !previouslyAttached && codes && !codes.has(code) && !shopCart?.eligible.has(code);
      if (lateShopify && (retire || !shopCart?.identified)) { stop(); return; }
      // A second click on the same field may produce no focus or edit event.
      // Retain only a recent, matching, coupon-free cart after a rejection.
      // Capture it before the expiry wait, so a retry supersedes that wait.
      if (!receipt && !attempt.handoff && field && lastSubmission?.id === attempt.id) {
        lastSubmission.retry = null;
        if (absent && !attempt.mixed && sameInput() && snapshot(roots,token).error) {
          lastSubmission.retry = {field, url:cartURL, observed:before.observed, receipt:false, retry:true,
            time:Date.now(), codes, rejected:shopCart?.rejected, eligible:shopCart?.eligible,
            fingerprint:shopCart?.fingerprint ?? codes.fingerprint, complete:true};
        }
      }
      if (retire) {
        // A single empty cart can precede a delayed allocation. Require two
        // settled reads with the same unambiguous notice and deadline.
        const end = shopCart ? publishedCouponEnd(code,NaN) : null;
        const consistent = trustedOrigin() && absent && sameInput() && previouslyRejected !== true &&
          !before.chip && !before.named && !before.gift && !before.removal && !before.wooRow &&
          cleanFailure(snapshot(roots,token)) && retryNotice(field,token,attempt.dedicated) === 'expired' &&
          (end === null || end <= shopCart.serverTime);
        if (!consistent) { stop(); return; }
        if (!state.expiryRead) {
          state.expiryRead = {end,time:performance.now(),server:shopCart?.serverTime};
          state.checking = false;
          state.nextRequest = Date.now()+1210;
          schedule(1210);
          return;
        }
        if (state.expiryRead.end === end && performance.now()-state.expiryRead.time >= 1200) {
          if (end === null) send({type:'retired',proof:'expired',id:attempt.id});
          else if (shopCart.serverTime >= state.expiryRead.server)
            send({type:'retired',proof:'schedule',offerEnd:end,serverTime:shopCart.serverTime,id:attempt.id});
        }
        stop();
        return;
      }
      const allocated = api || receipt ? codes?.get(code) : codes?.has(code);
      if (allocated) {
        const live = snapshot(roots,token);
        const notice = retryNotice(field,token,attempt.dedicated);
        const conflict = live.error || live.terminal || notice ||
          (bigCommerceRetry && bigCommerceNotice(code,visible)) ||
          (isShopifyCheckout() && hostedInvalid(field,code));
        if (live.gift || live.otherApplied || (api && !allocated.money)) { stop(); return; }
        // A provisional allocation and a rejection prove neither success nor
        // expiry. Re-read once, and require the checkout to explicitly switch
        // to success for this code before accepting a conflicting allocation.
        if (conflict && !state.recheckedRetry && cartReads < maxCartReads) {
          state.recheckedRetry = true;
          state.checking = false;
          state.nextRequest = Date.now() + 900;
          schedule(900);
          return;
        }
        if (conflict) { stop(); return; }
        if (state.recheckedRetry || fieldBaseline?.retry) {
          if (attempt.mixed || !sameInput() || live.busy || !live.named) { stop(); return; }
        }
      }
      // A fast classic-cart POST can finish before the typing-time GET. Accept
      // that overlap only with a new exact coupon row, lower total, success
      // notice and an independent allocation for this code in the current cart.
      const now = allocated && pendingWooBaseline && !baselineAbsent ? snapshot(roots, token) : null;
      const newWooReceipt = now && !attempt.handoff && !attempt.mixed && !before.wooRow &&
        now.wooRow && !before.generic && now.generic && !now.busy && !now.error && !now.gift &&
        !now.otherApplied && before.total?.currency && before.total.currency === now.total?.currency &&
        now.total.amount < before.total.amount;
      // A parallel storefront tab can update this cart. The hosted checkout
      // must also announce that this submission applied the same discount.
      const hostedConfirmed = !isShopifyCheckout() || (!before.hostedApplied && hostedApplied(code));
      const lateSuccess = lateShopify && allocated && snapshot(roots,token);
      const correlated = !lateShopify || (lateSuccess?.named && !lateSuccess.error && !lateSuccess.gift &&
        !lateSuccess.busy && !lateSuccess.otherApplied && !before.error && field?.isConnected &&
        field.value.trim().toUpperCase() === code);
      if (!retire && correlated && hostedConfirmed && (baselineAbsent || newWooReceipt) && allocated && !before.named && !before.discountNamed &&
          !before.removal && !before.chip && !before.wooRow) {
        send({type: 'confirmed', cartConfirmed: true, id: attempt.id, code:attempt.code, money: api || receipt ? allocated.money : shopCart?.money.get(code) ?? null});
        stop();
        return;
      }
      // Shopify uses applicable:false for both expired and cart-restricted offers.
      // A new rejection must agree with this exact offer's explicit end schedule.
      const retry = !lateShopify && trustedOrigin() && !receipt && !attempt.handoff && absent && attempt.dedicated &&
        !before.retryNotice && !before.terminal && !before.named && !before.removal && !before.chip &&
        !before.wooRow && !before.gift && !before.hostedApplied && !before.hostedInvalid &&
        previouslyRejected !== true && sameInput() && cleanFailure(snapshot(roots,token));
      const feedback = retry && retryNotice(field,token,attempt.dedicated);
      const hosted = retry && isShopifyCheckout() && hostedInvalid(field,code) && !hostedApplied(code);
      const canUseSchedule = retry && shopCart && previouslyRejected === false &&
        !attempt.mixed && shopCart.rejected.has(code) && feedback !== 'conflict';
      let deadline = canUseSchedule ? publishedCouponEnd(code) : null;
      let offer = null;
      if (hosted && shopCart && previouslyRejected === false && feedback !== 'conflict') {
        // Shopify omits declined hosted codes from cart.js. Bind the new field
        // error to the same verified offer, and read the merchant's schedule.
        state.offerLookup ??= send({type:'previous-verification',id:attempt.id,code:attempt.code}).then(async saved => {
          if (!Number.isFinite(saved) || watcher !== state) return null;
          const published = await storefrontOffer(code);
          return published && saved >= published.start && saved < published.end ? published : null;
        }).catch(() => null);
        offer = await state.offerLookup;
        if (watcher !== state) return;
        if (offer && sameInput() && hostedInvalid(field,code) && !hostedApplied(code) &&
            cleanFailure(snapshot(roots,token))) deadline = offer.end;
      }
      if (deadline !== null && deadline <= shopCart.serverTime) {
        if (state.rejectedDeadline === deadline && shopCart.serverTime < state.rejectedServer) {
          stop();
          return;
        }
        if (state.rejectedDeadline === deadline && Date.now() - state.rejectedAt >= 900) {
          send({type: 'retired', proof: 'schedule', serverTime: shopCart.serverTime, id: attempt.id, code:attempt.code, offerEnd: deadline, offerStart: offer?.start});
          stop();
          return;
        }
        if (state.rejectedDeadline !== deadline) state.rejectedAt = Date.now();
        state.rejectedDeadline = deadline;
        state.rejectedServer = shopCart.serverTime;
      } else {
        state.rejectedDeadline = null;
        // Only a fresh, specific rejection on two settled reads can flag a
        // saved code. A missing allocation or applicable:false alone cannot.
        const signal = hosted ? 'hosted' : !attempt.mixed && feedback === 'declined' ? 'named' : null;
        if (!signal || state.signal !== signal) state.signalAt = Date.now();
        state.signal = signal;
        if (signal && !state.prompted && Date.now()-state.signalAt >= 900) {
          state.prompted = true;
          send({type:'declined',id:attempt.id,code:attempt.code,hosted:Boolean(hosted)});
        }
      }
      state.checking = false;
      if (cartReads >= maxCartReads) { stop(); return; }
      const interval = receipt ? receiptRetryDelays[cartReads - 1] :
        Math.min(3000, 900 * (1 + Math.floor(cartReads / 3)));
      state.nextRequest = Date.now() + interval;
      schedule(interval);
    }
    function check() {
      if (watcher !== state || state.checking) return;
      if (!code) { checkCart(false); return; }
      const now = snapshot(roots, token);
      const isTerminal = now.terminal && !before.terminal && !before.retryNotice &&
        retryNotice(fieldBaseline?.field,token,attempt.dedicated) === 'expired';
      const canExpire = isTerminal && !receipt && !attempt.mixed && !attempt.handoff && !now.busy && !now.gift;
      if (!canExpire) state.expiryRead = null;
      if (canExpire) { checkCart(true); return; }
      checkCart(false);
    }
    // Some merchants apply the coupon and immediately navigate to a hosted
    // checkout. Read their own cart while the originating document is alive.
    if ((receipt || api || shopify) && window === top && window.navigation) {
      state.departure = new AbortController();
      const form = fieldBaseline?.field?.form;
      // A plain HTML receipt without a cart ID cannot be recovered from
      // another origin. Start the same bounded read before this page unloads.
      const earlyHTML = receipt && trustedOrigin() && !receiptTotal?.cartKey &&
        receipt === location.origin + location.pathname;
      if (form && (known || earlyHTML) && baselineAbsent && !attempt.handoff && !isShopifyCheckout()) {
        window.addEventListener('submit', event => {
          if (!event.isTrusted || !event.defaultPrevented || event.target !== form ||
              watcher !== state || cartReads || state.checking ||
              fieldBaseline.field.value.trim().toUpperCase() !== code) return;
          cartReads++;
          state.early = readSource().catch(() => null);
        }, {once:true, signal:state.departure.signal});
      }
      window.navigation.addEventListener('navigate', event => {
        if (!event.isTrusted || !event.destination.url?.startsWith('https://') ||
            new URL(event.destination.url).origin === location.origin ||
            state.checking || !baselineAbsent || cartReads >= maxCartReads) return;
        state.departure.abort();
        state.leaving = true;
        state.nextRequest = 0;
        check();
      }, {signal: state.departure.signal});
    }
    for (const root of roots) state.observer.observe(root, {subtree: true, childList: true,
      characterData: true, attributes: true, attributeFilter: ['hidden','class','style','aria-label','aria-busy']});
    state.expiry = setTimeout(stop, Math.max(1, attempt.time + attemptLifetime - Date.now()));
    // A quick submit can precede the response to the checkout's typing-time
    // cart read. Keep that exact request and start follow-up reads only after
    // it has finished. An unavailable or already allocated cart proves nothing.
    if ((shopify || api) && fieldBaseline?.url === cartURL && !fieldBaseline.codes) {
      state.checking = true;
      fieldBaseline.pending.then(() => {
        if (watcher !== state) return;
        if (!fieldBaseline.codes || (shopify && !fieldBaseline.rejected)) { stop(); return; }
        baselineAbsent = !fieldBaseline.codes.has(code);
        previouslyRejected = fieldBaseline.rejected?.has(code);
        previouslyAttached = fieldBaseline.eligible?.has(code);
        state.checking = false;
        schedule(65);
      });
    } else schedule(65);
  }

  function submit(field, source) {
    const label = fieldLabel(field);
    if (!label || !isCouponCode(field.value.trim())) return;

    stopDiscovery?.();
    const code = field.value.trim();
    // Enter can synthesize a click. Deduplicate that pair only, never two
    // physical clicks or two separate presses of the Apply key.
    if (source === 'implicit' && lastSubmission?.source === 'enter' &&
        lastSubmission.field === field && lastSubmission.code === code &&
        performance.now() - lastSubmission.time < 100) return;
    const retry = lastSubmission?.field === field && lastSubmission.code === code && lastSubmission.retry;
    if (!cartBefore && retry && Date.now()-retry.time < 5000) {
      const current = cartSource();
      const url = current.woo?.href || current.shopify || current.bigcommerce || receiptCartURL();
      if (retry.url === url) cartBefore = retry;
    }
    // Unsupported fields never create an attempt.
    if (cartBefore?.field !== field || Date.now()-cartBefore.time >= attemptLifetime ||
        (cartBefore.complete && !cartBefore.codes)) {
      if (lastSubmission?.field === field) {
        stop();
        send({type:'supersede',id:lastSubmission.id});
        lastSubmission = null;
      }
      return;
    }
    const roots = [...new Set([field.getRootNode(), document])];
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    lastSubmission = {id, field, code, source, time:performance.now()};
    const scope = field.form || field.parentElement?.parentElement || field.getRootNode();
    const controls = field.form ? field.form.elements : scope.querySelectorAll('input,textarea,select');
    const dedicated = Array.from(controls).every(el =>
      el === field || !visible(el) || el.matches('button,fieldset,output,input[type=submit],input[type=button]'));
    const attempt = {type: 'attempt', code, id, mixed: gift.test(label), dedicated,
      baseline: snapshot(roots, matcher(code)), time: Date.now()};
    attempt.baseline.retryNotice = retryNotice(field,matcher(code),dedicated);

    if (isShopifyCheckout()) {
      attempt.baseline.hostedApplied = hostedApplied(code);
      attempt.baseline.hostedInvalid = hostedInvalid(field, code.toUpperCase());
    }
    const baseline = cartBefore;
    const matchingBaseline = baseline?.field === field && Date.now() - baseline.time < attemptLifetime ? baseline : null;
    if (matchingBaseline?.observed) {
      attempt.baseline.observed = true;
      attempt.baseline.cartURL = matchingBaseline.url;
    }
    if (matchingBaseline?.receipt) {
      attempt.baseline.receiptURL = matchingBaseline.url;
      if (matchingBaseline.url === location.origin + bigCommerceCartsPath) {
        attempt.baseline.bigCommerceNotice = bigCommerceNotice(code.toUpperCase(), visible);
      }
    }
    if (matchingBaseline?.codes) {
      attempt.baseline.cartURL = baseline.url;
      attempt.baseline.observed = baseline.observed;
      attempt.baseline.cartAbsent = !baseline.codes.has(code.toUpperCase());
      if (baseline.fingerprint) attempt.baseline.fingerprint = baseline.fingerprint;
      if (baseline.eligible?.has(code.toUpperCase())) attempt.baseline.previouslyAttached = true;
      if (baseline.receipt) {
        attempt.baseline.receiptTotal = baseline.total;
        if (baseline.total?.cartKey) attempt.baseline.checkoutOrigin = receiptCheckoutOrigin();
      }
      if (baseline.rejected) attempt.baseline.previouslyRejected = baseline.rejected.has(code.toUpperCase());
    }
    // A new edit must obtain a new cart snapshot before the next submission.
    cartBefore = null;
    generation++;
    send(attempt);
    watch(attempt, roots, matchingBaseline);
  }

  document.addEventListener('keydown', event => {
    if (event.isTrusted && !event.isComposing && event.key === 'Enter') submit(event.composedPath()[0], 'enter');
  }, true);
  document.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const button = event.composedPath().find(el => el.matches?.('button,input[type=submit],input[type=button],[role=button]'));
    if (!button || !apply.test([button.innerText, button.value, button.getAttribute('aria-label')].join(' '))) return;
    const scope = button.form || button.parentElement?.parentElement || button.getRootNode();
    const controls = button.form ? button.form.elements : scope.querySelectorAll('input');
    const fields = Array.from(controls).filter(fieldLabel);
    if (fields.length === 1) submit(fields[0], event.detail === 0 ? 'implicit' : 'click');
  }, true);

  window.addEventListener('pagehide', event => {
    // A cached document can outlive the checkout. Drop mixed-field state before freezing.
    if (event.persisted && watcher?.mixed) stop();
    lastSubmission = null;
    cartBefore = null;
    stopDiscovery?.();
  });
  let referrerOrigin = '';
  try { referrerOrigin = new URL(document.referrer).origin; } catch { /* Direct visit. */ }
  send({type: 'resume', referrerOrigin}).then(attempt => {
    if (attempt?.baseline && !generation) watch(attempt, [document]);
  });
})();
