const $ = selector => document.querySelector(selector);
const storeButton = $('#store');
const allButton = $('#all');
const searchToggle = $('#toggle-search');
const search = $('#search');
const searchBox = $('#search-box');
const earlier = $('#earlier');
const announce = $('#announce');
const broaden = $('#broaden');
const content = $('main');
const copyShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘C' : 'Ctrl+C';
let earlierBeforeSearch;
let latestCopy = 0;
let resetCopy;
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const currencies = new Set(Intl.supportedValuesOf('currency'));
const formats = new Map();
const verified = item => Number.isSafeInteger(item.confirmations) && item.confirmations > 0;
let entries = [];
let store = '';
let problem = false;
const editButton = $('#edit');
let editing = false;
const command = data => chrome.runtime.sendMessage(data).catch(() => null);
let currentOnly = true;

async function currentStore() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  const tabId = tab?.id;
  if (tabId == null) return '';
  // Use the existing checkout content script, including its existing site access.
  try {
    return await chrome.tabs.sendMessage(tab.id, {type: 'current-store'}, {frameId: 0}) || '';
  } catch {
    return '';
  }
}

async function copyCode(button, code, hint) {
  const request = ++latestCopy;
  resetCopy?.();
  const value = code.textContent;
  const label = button.getAttribute('aria-label');
  let copied = false;
  try {
    await navigator.clipboard.writeText(value);
    copied = true;
  } catch {
    // Clipboard access can be denied. Select the code for manual copying.
  }
  // A late result must never select a former row or replace newer feedback.
  if (request !== latestCopy || !button.isConnected) return;
  if (!copied) {
    window.getSelection().selectAllChildren(code);
    hint.textContent = 'Press ' + copyShortcut + ' to copy';
    hint.hidden = false;
  }
  button.textContent = copied ? 'Copied' : 'Selected';
  button.dataset.result = button.textContent;
  button.setAttribute('aria-label', button.textContent + ' ' + value);
  announce.textContent = copied ? value + ' copied.' : 'Code selected. ' + hint.textContent + '.';
  resetCopy = () => {
    const selection = window.getSelection();
    if (!copied && code.contains(selection.anchorNode)) selection.removeAllRanges();
    hint.hidden = true;
    button.textContent = 'Copy';
    delete button.dataset.result;
    button.setAttribute('aria-label', label);
    resetCopy = undefined;
  };
}

// The amount belongs to the last confirmed use. Never infer a discount from
// the code, multiply by the use count, or reuse a pending update's amount.
function formatSaving(money) {
  const { amount, currency } = money ?? {};
  if (!Number.isFinite(amount) || amount <= 0 || !currencies.has(currency)) return '';
  if (!formats.has(currency)) {
    formats.set(currency, new Intl.NumberFormat(undefined, {
      style: 'currency', currency, currencyDisplay: 'code', maximumFractionDigits: 6
    }));
  }
  const format = formats.get(currency);
  const text = format.format(amount);
  return text === format.format(0) ? '' : text;
}

function showReuse(row, item, amount) {
  const receipt = row.querySelector('.reuse');
  const latest = receipt.querySelector('.current-saving');
  const prior = receipt.querySelector('.previous-saving');
  const previous = formatSaving(item.previousMoney);
  if (amount) {
    latest.textContent = amount + ' off';
    latest.hidden = false;
  }
  if (previous) {
    prior.textContent = 'Previous saving · ' + previous;
    prior.hidden = false;
  }
  const meta = row.querySelector('.meta');
  const date = meta.querySelector('.date');
  const today = new Date().toDateString() === new Date(item.saved).toDateString();
  date.textContent = today ? 'Today' : dateFormat.format(item.saved);
  const count = item.confirmations;
  const suffix = ['th','st','nd','rd'][count % 100 >= 11 && count % 100 <= 13 ? 0 : count % 10] || 'th';
  meta.querySelector('.history').textContent = count + suffix + ' successful use';
  receipt.insertBefore(meta, prior);
  receipt.hidden = false;
}

function makeRow(item) {
  const row = $('#row').content.firstElementChild.cloneNode(true);
  row.querySelector('.domain span').textContent = item.store;
  row.querySelector('.domain').hidden = currentOnly && !document.body.classList.contains('show-host');
  const code = row.querySelector('.code');
  code.textContent = item.code;
  const date = row.querySelector('.date');
  date.dateTime = new Date(item.saved).toISOString();
  date.textContent = (verified(item) ? 'Last worked ' : 'Previously saved ') + dateFormat.format(item.saved);
  date.title = new Date(item.saved).toLocaleString();
  const amount = verified(item) ? formatSaving(item.money) : '';
  const repeated = verified(item) && item.confirmations > 1;
  if (repeated && !item.failureId && !item.pending && Object.hasOwn(item,'previousMoney')) {
    showReuse(row, item, amount);
  } else if (amount) {
    const savings = document.createElement('strong');
    savings.className = 'savings';
    savings.textContent = 'Saved ' + amount;
    savings.title = 'Savings on the last verified use';
    row.querySelector('.headline').append(savings);
  }
  if (repeated && row.querySelector('.reuse').hidden) {
    row.querySelector('.history').textContent = 'Worked ' + item.confirmations + ' times';
  }
  const forget = row.querySelector('.forget');
  const cancel = row.querySelector('.cancel');
  const keep = row.querySelector('.keep');
  const failed = row.querySelector('.failed');
  const review = Boolean(item.failureId);
  failed.hidden = keep.hidden = !review;
  keep.setAttribute('aria-label','Keep ' + item.code + ' from ' + item.store);
  const revision = {key:item.key,saved:item.saved,id:item.confirmationId,failureId:item.failureId,
    pendingId:item.pending?.confirmationId,pendingSaved:item.pending?.saved};
  const prompt = row.querySelector('.prompt');
  prompt.textContent = item.pending ? 'Remove saved and pending copies?' : 'Remove saved code?';
  const removeError = row.querySelector('.remove-error');
  const removeLabel = 'Remove ' + item.code + ' from ' + item.store;
  forget.hidden = !review && !problem && !editing;
  forget.setAttribute('aria-label', removeLabel);
  function resetRemoval() {
    forget.disabled = false;
    forget.dataset.ready = 'no';
    prompt.hidden = true;
    failed.hidden = keep.hidden = !review;
    forget.setAttribute('aria-label', removeLabel);
    cancel.hidden = true;
  }
  cancel.onclick = () => {
    resetRemoval();
    forget.focus();
  };
  keep.onclick = async () => {
    keep.disabled = forget.disabled = true;
    removeError.hidden = true;
    const ok = await command({type:'keep',...revision});
    announce.textContent = ok ? item.code + ' kept.' : 'Could not keep ' + item.code + '.';
    if (!ok && keep.isConnected) {
      keep.disabled = forget.disabled = false;
      removeError.textContent = 'Couldn’t dismiss. Try again.';
      removeError.hidden = false;
      keep.focus();
    } else if (document.activeElement === document.body) {
      (searchBox.hidden ? searchToggle : search).focus();
    }
  };
  forget.onclick = async () => {
    if (forget.dataset.ready !== 'yes') {
      removeError.hidden = true;
      forget.dataset.ready = 'yes';
      cancel.hidden = false;
      failed.hidden = keep.hidden = true;
      prompt.hidden = false;
      const action = item.pending ? 'Remove saved and pending copies of ' : 'Remove saved code ';
      forget.setAttribute('aria-label', action + item.code + ' from ' + item.store);
      return;
    }
    forget.disabled = true;
    cancel.disabled = true;
    const ok = await command({type:'forget',...revision});
    announce.textContent = ok ? item.code + ' removed.' : 'Could not remove ' + item.code + '.';
    if (!ok && forget.isConnected) {
      cancel.disabled = false;
      resetRemoval();
      removeError.textContent = 'Couldn’t remove. Try again.';
      removeError.hidden = false;
    }
    // These controls survive list refreshes, even after the last removal.
    // Respect a user who has already moved to another control.
    if (document.activeElement === document.body || document.activeElement === forget) {
      if (!ok && forget.isConnected) forget.focus();
      else (searchBox.hidden ? searchToggle : search).focus();
    }
  };
  const copy = row.querySelector('.copy');
  copy.setAttribute('aria-label', 'Copy ' + item.code);
  copy.onclick = () => copyCode(copy, code, row.querySelector('.copy-hint'));
  return row;
}

function render() {
  resetCopy?.();
  storeButton.disabled = !store;
  storeButton.setAttribute('aria-pressed', String(currentOnly));
  allButton.setAttribute('aria-pressed', String(!currentOnly));
  const term = search.value.trim().toLowerCase();
  const results = term ? entries.filter(item =>
    (item.store + ' ' + item.code).toLowerCase().includes(term)
  ) : entries;
  const matches = currentOnly ? results.filter(item => item.store === store) : results;
  if (!entries.length || problem) editing = false;
  editButton.hidden = (!matches.length && !editing) || problem;
  editButton.textContent = editing ? 'Done' : 'Edit';
  editButton.setAttribute('aria-pressed',String(editing));
  const older = matches.filter(item => !verified(item));
  $('#list').replaceChildren(...matches.filter(verified).map(makeRow));
  earlier.hidden = older.length === 0;
  if (term) {
    earlierBeforeSearch ??= earlier.open;
    if (older.length) earlier.open = true;
  } else if (earlierBeforeSearch !== undefined) {
    earlier.open = earlierBeforeSearch;
    earlierBeforeSearch = undefined;
  }
  $('#earlier summary').textContent = 'Earlier saves (' + older.length + ')';
  $('#older-list').replaceChildren(...older.map(makeRow));
  const empty = $('#empty');
  empty.hidden = matches.length > 0;
  if (empty.hidden) return;
  const title = $('#empty h2');
  const detail = $('#empty p');
  broaden.hidden = !currentOnly || !results.length;
  broaden.textContent = term ? 'Show matches in All codes' : 'View all codes';
  if (term) {
    title.textContent = currentOnly ? 'No matches at ' + store : 'No matching codes';
    detail.textContent = results.length ? '' : 'Try a different store or code.';
  } else if (!entries.length) {
    title.textContent = 'No saved codes yet';
    detail.textContent = 'Apply a code at checkout. On supported stores, it’s saved here once the store confirms a discount.';
  } else {
    title.textContent = 'No codes for ' + store;
    detail.textContent = '';
  }
}

function setView(useStore) {
  editing = false;
  currentOnly = useStore;
  render();
  content.scrollTop = 0;
}

function toggleSearch() {
  searchBox.hidden = !searchBox.hidden;
  searchToggle.setAttribute('aria-expanded', String(!searchBox.hidden));
  searchToggle.setAttribute('aria-label', searchBox.hidden ? 'Search saved codes' : 'Close search');
  if (searchBox.hidden) {
    search.value = '';
    searchToggle.focus();
    render();
  } else {
    search.focus();
  }
}

async function init() {
  store = await currentStore();
  currentOnly = Boolean(store);
  if (store) {
    // Keep long hosts unambiguous instead of truncating a domain suffix.
    storeButton.title = store;
    storeButton.setAttribute('aria-label', 'This store, ' + store);
    const label = $('#store span');
    label.textContent = store;
    if (label.scrollWidth > label.clientWidth) {
      label.textContent = 'This store';
      document.body.classList.add('show-host');
    }
  }
  let revision = 0;
  async function refresh() {
    const request = ++revision;
    const [data,state] = await Promise.all([chrome.storage.local.get(null),chrome.storage.session.get(null)]);
    if (request !== revision) return;
    problem = Boolean(state.storageProblem);
    $('#problem').hidden = !problem;
    const waiting = Object.keys(state).filter(k=>k.startsWith('pending:coupon:')).length;
    $('#problem-title').textContent = waiting
      ? waiting + (waiting === 1 ? ' unsaved update' : ' unsaved updates')
      : 'Changes couldn’t be saved';
    $('#why').textContent = waiting
      ? 'Remove an old code to free space, then retry before closing your browser.'
      : 'Check available storage and try again. Your saved codes are still here.';
    entries = Object.entries(data)
      .filter(([key]) => key.startsWith('coupon:'))
      .map(([key, item]) => {
        const pending = state['pending:'+key], failure = data['failed:'+key];
        const failureId = !pending && failure && failure.id === item?.confirmationId &&
          failure.saved === item?.saved ? failure.attempt : undefined;
        return {...item,key,pending,failureId};
      })
      .filter(item => typeof item?.store === 'string' && typeof item.code === 'string' && Number.isFinite(item.saved) && Number.isFinite(new Date(item.saved).getTime()))
      .sort((a, b) => b.saved - a.saved);
    render();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some(key=>key.startsWith('coupon:') || key.startsWith('failed:coupon:')) ||
        area === 'session' && Object.keys(changes).some(key=>key==='storageProblem' || key.startsWith('pending:'))) refresh();
  });
  $('#retry').onclick = async () => {
    $('#retry').disabled = true;
    await command({type:'retry'});
    await refresh();
    $('#retry').disabled = false;
    if (problem) $('#why').textContent = 'Retry failed. Free up space and try again before closing your browser.';
  };
  storeButton.onclick = () => setView(true);
  allButton.onclick = () => setView(false);
  broaden.onclick = () => {
    setView(false);
    (searchBox.hidden ? allButton : search).focus();
  };
  editButton.onclick = () => { editing = !editing; render(); };
  searchToggle.onclick = toggleSearch;
  search.oninput = () => { render(); content.scrollTop = 0; };
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !searchBox.hidden && !event.isComposing) {
      event.preventDefault();
      toggleSearch();
    }
  });
  await refresh();
}

init();
