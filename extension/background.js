importScripts('rules.js');

const {local, session} = chrome.storage;
// Only the worker and popup need the saved collection.
local.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'});
const storageWarning = 'storageProblem';
const retryKey = key => 'pending:' + key;
const failedKey = key => 'failed:' + key;
const read = async (area,key) => (await area.get(key))[key];
const lastUse = item => item?.lastAttempt ?? item?.saved ?? 0;
const keyFor = (store,code) => 'coupon:' + store + ':' + code.toUpperCase();
const currencies = new Set(Intl.supportedValuesOf('currency'));
function saving(money) {
  const {amount, currency} = money ?? {};
  return Number.isFinite(amount) && amount > 0 && currencies.has(currency)
    ? {amount, currency} : null;
}

async function badge(text) {
  if (!chrome.action) return;
  try { await chrome.action.setBadgeText({text}); }
  catch { /* The tab can close during a write. */ }
}

async function warning() {
  // Keep this signal independent of storage.local, including at its quota.
  await badge('!');
  await session.set({[storageWarning]: true});
}

async function updateWarning() {
  if (!await read(session,storageWarning)) return;
  if (Object.keys(await session.get(null)).some(k=>k.startsWith('pending:'))) return;
  await session.remove(storageWarning);
  await badge('');
}

// Preserve the actual successful checkout time on retries. Queue only the
// newest result per store/code and never evict an existing coupon to fit it.
async function persist(key,item) {
  const retry = retryKey(key);
  const pending = await read(session,retry);
  if (lastUse(pending) > lastUse(item)) return false;
  // A verified use supersedes the old warning, even if the save has to queue.
  await local.remove(failedKey(key));
  try {
    await local.set({[key]:item});
  } catch {
    await warning();
    await session.set({[retry]:item});
    return false;
  }
  if (pending) await session.remove(retry);
  await updateWarning();
  return true;
}

async function matchesCoupon(attempt, key) {
  if (!attempt?.origin) return false;
  const store = new URL(attempt.origin).hostname;
  if (!attempt.digest) return isCouponCode(attempt.code) && keyFor(store,attempt.code) === key;
  const prefix = 'coupon:' + store + ':';
  return key.startsWith(prefix) && await couponDigest(attempt.id,key.slice(prefix.length)) === attempt.digest;
}

// Cancel only attempts for this exact store and code. Messages are serialized,
// so a new submission after removal can earn the code again.
async function cancelAttempts(couponKey, through = Infinity) {
  const keys = [];
  for (const [k,a] of Object.entries(await session.get(null))) {
    if (k.startsWith('attempt:') && a?.time <= through && await matchesCoupon(a,couponKey)) keys.push(k);
  }
  if (keys.length) await session.remove(keys);
}

// The popup may free space and retry failed writes, never approve a discount.
async function popup(message) {
  if (message.type === 'retry') {
    for (const [k,item] of Object.entries(await session.get(null))) {
      if (!k.startsWith('pending:coupon:')) continue;
      const key = k.slice('pending:'.length);
      const current = await read(local,key);
      if (lastUse(current) >= lastUse(item)) await session.remove(k);
      else await persist(key,item);
    }
    await updateWarning();
    return true;
  }
  if (['keep','forget'].includes(message.type) && message.key?.startsWith('coupon:')) {
    const current = await read(local,message.key);
    if (!current || current.saved !== message.saved || current.confirmationId !== message.id) return false;
    const retry = retryKey(message.key);
    const pending = await read(session,retry);
    // The collection may have changed since the popup rendered. A new queued
    // confirmation must never be discarded by an older Remove button.
    if (pending?.confirmationId !== message.pendingId || pending?.saved !== message.pendingSaved) return false;
    const marker = failedKey(message.key);
    const failure = await read(local,marker);
    const active = failure && failure.id === current.confirmationId && failure.saved === current.saved;
    if ((active ? failure.attempt : undefined) !== message.failureId) return false;
    if (message.type === 'keep') {
      if (!active) return false;
      await local.remove(marker);
      return true;
    }
    await cancelAttempts(message.key);
    await local.remove([message.key,marker]);
    if (pending) {
      await session.remove(retry);
      await updateWarning();
    }
    return true;
  }
  return false;
}

async function handle(message, sender) {
  if (sender.tab?.incognito || chrome.extension?.inIncognitoContext) return;
  if (sender.url?.startsWith('chrome-extension:') && sender.url === chrome.runtime.getURL('popup.html')) return popup(message);
  if (sender.tab?.id == null || !sender.url) return;
  const site = new URL(sender.url);
  if (site.protocol !== 'https:') return;
  const tabId = sender.tab.id;
  const key = 'attempt:' + tabId + ':' + sender.frameId;
  if (message.type === 'attempt' && isCouponCode(message.code)) {
    // A newer retry supersedes older negative evidence for this store/code,
    // even after the new tab closes or the shopper dismisses its warning.
    // Keep positive evidence eligible for the normal confirmation checks.
    const target = keyFor(site.hostname,message.code);
    const changes = {};
    for (const [k,a] of Object.entries(await session.get(null))) {
      if (k !== key && k.startsWith('attempt:') && !a?.superseded && !a?.savedAt &&
          await matchesCoupon(a,target))
        changes[k] = {...a,superseded:true};
    }
    // A combined field may hold a gift card. Never put its unverified value
    // in either storage area, including during a redirect or a worker restart.
    const identity = message.mixed ? {digest:await couponDigest(message.id,message.code)} : {code:message.code};
    await session.set({...changes,[key]: {
      id:message.id, ...identity, origin:site.origin, document:sender.documentId,
      baseline:message.baseline, mixed:message.mixed, dedicated:message.dedicated, time:Date.now()
    }});
    return;
  }
  const attempt = await read(session,key);
  if (!attempt) return;
  if (Date.now() - attempt.time >= attemptLifetime) {
    await session.remove(key);
    return;
  }
  const sameSite = attempt.origin === site.origin;
  if (message.type === 'resume') {
    if (attempt.document === sender.documentId || attempt.savedAt) return;
    const handoff = sender.frameId === 0 && site.protocol === 'https:' &&
      message.referrerOrigin === attempt.origin && !attempt.handoffDocument &&
      attempt.baseline?.checkoutOrigin === site.origin && attempt.baseline.receiptTotal?.cartKey &&
      attempt.baseline.receiptURL && new URL(attempt.baseline.receiptURL).origin === attempt.origin;
    if (!sameSite) {
      if (!handoff) return;
      attempt.handoffDocument = sender.documentId;
      await session.set({[key]: attempt});
      const {code,...transfer} = attempt;
      return {...transfer, digest:attempt.digest || await couponDigest(attempt.id,code), handoff:true};
    }
    return {...attempt,handoff:false};
  }
  if (message.id !== attempt.id || (!sameSite && attempt.handoffDocument !== sender.documentId)) return;
  if (message.type === 'supersede') {
    // Another Apply without a usable cart baseline must still end the old
    // attempt. Do not let that attempt resume after navigation.
    if (sameSite && attempt.document === sender.documentId) await session.remove(key);
    return;
  }
  const store = new URL(attempt.origin).hostname;
  const submitted = attempt.digest ? message.code : attempt.code;
  if (!isCouponCode(submitted)) return;
  const couponKey = keyFor(store,submitted);
  if (attempt.digest && !await matchesCoupon(attempt,couponKey)) return;
  const pendingKey = retryKey(couponKey);
  if (['previous-verification','retired','declined'].includes(message.type) &&
      (attempt.superseded || attempt.prompted || Date.now() < attempt.time)) return;
  if (message.type === 'previous-verification' && sameSite && attempt.document === sender.documentId) {
    const prior = await read(local,couponKey);
    return prior?.confirmations ? prior.saved : undefined;
  }
  if (message.type === 'declined') {
    // A decline may flag only a previously verified revision, never create,
    // refresh or remove a coupon. Ignore delayed messages from older tabs.
    if (!sameSite || attempt.document !== sender.documentId || attempt.savedAt ||
        !attempt.dedicated || (attempt.mixed && !message.hosted)) return;
    const prior = await read(local,couponKey);
    if (!prior?.confirmations || !prior.confirmationId || !Number.isFinite(prior.saved) ||
        (message.expectedSaved !== undefined && message.expectedSaved !== prior.saved) ||
        prior.saved >= attempt.time || await read(session,pendingKey)) return;
    const marker = failedKey(couponKey);
    const previous = await read(local,marker);
    if (previous && previous.time >= attempt.time) return;
    attempt.prompted = true;
    await session.set({[key]:attempt});
    // A full disk must never put an optional warning into the coupon retry queue.
    await local.set({[marker]:{id:prior.confirmationId,saved:prior.saved,attempt:attempt.id,time:attempt.time}})
      .catch(()=>{});
    return;
  }
  if (message.type === 'retired') {
    const schedule = message.proof === 'schedule' && Number.isFinite(message.offerEnd) &&
      Number.isFinite(message.serverTime) && message.offerEnd <= message.serverTime;
    const explicit = message.proof === 'expired' && message.offerEnd == null;
    const hostedOffer = schedule && Number.isFinite(message.offerStart) && message.offerStart < message.offerEnd;
    if (!sameSite || attempt.document !== sender.documentId || attempt.savedAt ||
        (!explicit && !schedule) || (message.offerStart != null && !hostedOffer) ||
        (attempt.mixed && !hostedOffer)) return;
    const current = await read(local,couponKey);
    const pending = await read(session,pendingKey);
    const newer = item => item && (!Number.isFinite(item.saved) || item.saved >= attempt.time ||
      lastUse(item) >= attempt.time || (schedule && item.saved >= message.offerEnd));
    if (newer(current) || newer(pending)) return;
    if (message.expectedSaved !== undefined && ((!hostedOffer && !explicit) || !current?.confirmations ||
        current.saved !== message.expectedSaved || pending)) return;
    if (schedule && (!current?.confirmations || pending ||
        (hostedOffer && current.saved < message.offerStart))) return;
    const failure = await read(local,failedKey(couponKey));
    if (failure?.time > attempt.time) return;
    if (pending) await session.remove(pendingKey);
    if (current) await local.remove([couponKey,failedKey(couponKey)]);
    await cancelAttempts(couponKey, attempt.time);
    await updateWarning();
  } else if (message.type === 'confirmed' && message.cartConfirmed === true && !attempt.savedAt) {
    // The queue already includes every verified use up to its latest
    // revision. Extend that record once. A storage retry is never a use.
    const durable = await read(local,couponKey);
    const queued = await read(session,pendingKey);
    const previous = lastUse(queued) > lastUse(durable) ? queued : durable;
    if (lastUse(previous) > attempt.time || previous?.confirmationId === attempt.id) return;
    attempt.savedAt = Date.now();
    await session.set({[key]:attempt});
    const count = Number.isSafeInteger(previous?.confirmations) && previous.confirmations > 0
      ? previous.confirmations : 0;
    await persist(couponKey,{
      store,code:submitted,saved:attempt.savedAt,confirmationId:attempt.id,
      lastAttempt:attempt.time,firstVerified:previous?.firstVerified ?? attempt.savedAt,
      confirmations:count+1, money:saving(message.money),
      // Only the immediately preceding verified use. A missing amount must
      // never cause an older saving to move forward or a retry to count twice.
      ...(count ? {previousMoney:saving(previous.money)} : {})
    });
  }
}

let writes = Promise.resolve();
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  writes = writes.then(()=>handle(message,sender)).then(result=>reply(result ?? null),async()=>{
    await warning().catch(()=>{});
    reply(null);
  }).catch(()=>{});
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  writes = writes.then(async()=>{
    const keys = Object.keys(await session.get(null)).filter(k=>k.startsWith('attempt:'+tabId+':'));
    if (keys.length) await session.remove(keys);
  }).catch(()=>{});
});
