import { esc } from './format.js';
import { fmtModified, isPlanFile, otherPlansSentence, pickNewest } from './latestPick.js';

const DB_NAME = 'mpp-viewer';
const STORE = 'handles';
const KEY = 'latest-folder';

const UNSUPPORTED = 'Auto-open needs Chrome or Edge. Use Open file… instead.';
const BLOCKED = 'Your browser would not allow that folder.';
const GONE = 'That folder is no longer available.';
const DENIED = 'Permission was denied. Choose the folder again.';
const CHOOSE = 'Choose the folder that holds your project plan. The newest file is the one most recently modified. The browser cannot see a created date. Only files directly in that folder are considered.';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(req.error || new Error('IndexedDB blocked'));
  });
}

/** Read the saved folder handle. A missing or unusable database is a first run. */
async function loadHandle() {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      let value = null;
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => {
        const got = req.result ?? null;
        value = got && typeof got.queryPermission === 'function' ? got : null;
      };
      tx.oncomplete = () => resolve(value);
      tx.onerror = (event) => {
        event.preventDefault();
        reject(tx.error);
      };
      tx.onabort = () => reject(tx.error || new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

async function saveHandle(handle) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = (event) => {
        event.preventDefault();
        reject(tx.error);
      };
      tx.onabort = () => reject(tx.error || new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

async function clearHandle() {
  try {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = (event) => {
          event.preventDefault();
          reject(tx.error);
        };
        tx.onabort = () => reject(tx.error || new Error('IndexedDB aborted'));
      });
    } finally {
      db.close();
    }
  } catch {
    /* storage may already be gone */
  }
}

function folderLabel(handle) {
  return handle?.name || 'this folder';
}

function reasonFor(error) {
  if (error?.name === 'NotAllowedError') return DENIED;
  if (error?.name === 'SecurityError') return BLOCKED;
  return GONE;
}

/**
 * @param {{ open: (file: File) => Promise<{ ok: boolean, reader?: { label: string }, warnings?: string[], fallbackErrors?: { reader: string, error?: Error }[] }>, setStatus: (html: string, kind?: string) => void }} deps
 */
export function startLatest({ open, setStatus }) {
  const root = document.getElementById('latest');
  if (!root) return;

  if (typeof window.showDirectoryPicker !== 'function') {
    setStatus(UNSUPPORTED, 'info');
    return;
  }

  root.hidden = false;
  let savedHandle = null;

  function fill(...nodes) {
    root.replaceChildren(...nodes.filter(Boolean));
  }

  function paragraph(text) {
    const p = document.createElement('p');
    p.textContent = text;
    return p;
  }

  function button(label, testid, onClick, primary = false) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.dataset.testid = testid;
    el.className = primary ? 'primary' : 'small';
    el.addEventListener('click', onClick);
    return el;
  }

  function actions(...nodes) {
    const div = document.createElement('div');
    div.className = 'latest-actions';
    for (const node of nodes) if (node) div.append(node);
    return div;
  }

  function showChooser(reason) {
    setStatus(reason ? esc(reason) : 'Choose the folder that holds your project plan.', reason ? 'error' : 'info');
    const choose = button('Choose folder', 'latest-choose', () => { void pickFolder(); }, true);
    const reload = savedHandle
      ? button('Reload latest', 'latest-reload', () => { void scanAndOpen(savedHandle); })
      : null;
    fill(paragraph(CHOOSE), actions(choose, reload));
  }

  function showPrompt(handle) {
    const name = folderLabel(handle);
    setStatus(`Open the latest plan in <b>${esc(name)}</b>.`, 'info');
    const grant = button('Open latest plan', 'latest-grant', () => { void grantPermission(handle); }, true);
    fill(paragraph(`Open the latest plan in ${name}.`), actions(grant));
  }

  function showEmpty(name) {
    setStatus(`No .mpp or .mpt files found in <b>${esc(name)}</b>.`, 'info');
    fill(actions(
      button('Choose a different folder', 'latest-choose', () => showChooser()),
      button('Reload latest', 'latest-reload', () => { void scanAndOpen(savedHandle); }),
    ));
  }

  function showActions(sorted, index, name, skipped) {
    const reload = button('Reload latest', 'latest-reload', () => { void scanAndOpen(savedHandle); });
    const change = button('Choose a different folder', 'latest-choose', () => showChooser());
    let switcher = null;
    if (sorted.length > 1) {
      const label = document.createElement('label');
      label.append(document.createTextNode('Also in this folder'));
      const select = document.createElement('select');
      select.dataset.testid = 'latest-switch';
      for (let i = 0; i < sorted.length; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = `${sorted[i].name} — modified ${fmtModified(sorted[i].lastModified)}`;
        if (i === index) opt.selected = true;
        select.append(opt);
      }
      select.addEventListener('change', () => {
        void openPicked(sorted, Number(select.value), name, skipped);
      });
      label.append(select);
      switcher = label;
    }
    fill(actions(reload, change, switcher));
  }

  async function forget(reason) {
    savedHandle = null;
    await clearHandle();
    showChooser(reason);
  }

  async function pickFolder() {
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'mpp-latest', mode: 'read' });
    } catch (error) {
      if (error?.name === 'AbortError') return;
      setStatus(BLOCKED, 'error');
      return;
    }
    try {
      await saveHandle(handle);
    } catch {
      /* this visit can still open the folder; the next visit asks again */
    }
    savedHandle = handle;
    await scanAndOpen(handle);
  }

  async function grantPermission(handle) {
    let perm;
    try {
      perm = await handle.requestPermission({ mode: 'read' });
    } catch (error) {
      await forget(reasonFor(error));
      return;
    }
    if (perm === 'denied') {
      await forget(DENIED);
      return;
    }
    if (perm !== 'granted') return;
    savedHandle = handle;
    await scanAndOpen(handle);
  }

  async function readCandidates(handle) {
    const files = [];
    const skipped = [];
    for await (const entry of handle.values()) {
      if (entry.kind !== 'file' || !isPlanFile(entry.name)) continue;
      try {
        const file = await entry.getFile();
        files.push({ name: file.name, lastModified: file.lastModified, file });
      } catch {
        skipped.push(entry.name);
      }
    }
    return { sorted: pickNewest(files), skipped };
  }

  async function openPicked(sorted, index, name, skipped) {
    const chosen = sorted[index];
    if (!chosen) return;
    const result = await open(chosen.file);
    if (!result?.ok) {
      showActions(sorted, index, name, skipped);
      return;
    }
    const fallbackErrors = result.fallbackErrors || [];
    const warnings = result.warnings || [];
    const fb = fallbackErrors.length
      ? ` (after ${esc(fallbackErrors.map((f) => f.reader).join(', '))} failed: ${esc(fallbackErrors[0].error?.message)})`
      : '';
    const warn = warnings.length ? `<br>Partly read: ${warnings.map(esc).join('; ')}` : '';
    const skip = skipped.length
      ? `<br>Skipped ${skipped.map(esc).join(', ')} (could not read ${skipped.length === 1 ? 'it' : 'them'}).`
      : '';
    const kind = warnings.length || skipped.length ? 'warn' : 'ok';
    setStatus(
      `Opened <b>${esc(chosen.file.name)}</b> (modified ${esc(fmtModified(chosen.lastModified))}) from <b>${esc(name)}</b> with ${esc(result.reader?.label)}${fb}. ${esc(otherPlansSentence(sorted.length - 1))} Nothing was uploaded.${warn}${skip}`,
      kind,
    );
    showActions(sorted, index, name, skipped);
  }

  async function scanAndOpen(handle) {
    if (!handle) return;
    const name = folderLabel(handle);
    document.body.classList.add('busy');
    setStatus(`Looking in <b>${esc(name)}</b> for the newest plan… A cloud-only file may need to download.`, 'info');
    fill(paragraph('Checking this folder…'));
    try {
      const { sorted, skipped } = await readCandidates(handle);
      if (sorted.length === 0) {
        if (skipped.length > 0) {
          showChooser(`Could not read the plan files in ${name}.`);
          return;
        }
        showEmpty(name);
        return;
      }
      await openPicked(sorted, 0, name, skipped);
    } catch (error) {
      if (error?.name === 'NotAllowedError' || error?.name === 'NotFoundError' || error?.name === 'SecurityError') {
        await forget(reasonFor(error));
        return;
      }
      showChooser('Could not read that folder.');
    } finally {
      document.body.classList.remove('busy');
    }
  }

  void (async () => {
    setStatus('Looking for a saved folder…', 'info');
    fill(paragraph('Looking for a saved folder…'));
    let handle = null;
    try {
      handle = await loadHandle();
    } catch {
      handle = null;
    }
    if (!handle) {
      showChooser();
      return;
    }
    savedHandle = handle;
    let perm;
    try {
      perm = await handle.queryPermission({ mode: 'read' });
    } catch (error) {
      await forget(reasonFor(error));
      return;
    }
    if (perm === 'granted') {
      await scanAndOpen(handle);
      return;
    }
    if (perm === 'denied') {
      await forget(DENIED);
      return;
    }
    showPrompt(handle);
  })();
}
