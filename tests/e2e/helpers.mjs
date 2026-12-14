import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

const requireFromRepo = createRequire(path.join(REPO_ROOT, 'package.json'));
const esbuild = requireFromRepo('esbuild');

// ---------------------------------------------------------------------------
// 1. Minimal DOM & Browser Global Shims (zero external deps, Node v24-safe)
// ---------------------------------------------------------------------------

function escapeHtmlAttr(val) {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(val) {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

class TextEl {
  constructor(value, ownerDocument) {
    this.nodeType = 3;
    this.nodeValue = String(value ?? '');
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v ?? '');
  }
  toHtml() {
    return escapeHtmlText(this.nodeValue);
  }
}

class CommentEl {
  constructor(value, ownerDocument) {
    this.nodeType = 8;
    this.nodeValue = String(value ?? '');
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }
  get textContent() {
    return '';
  }
  toHtml() {
    return '';
  }
}

export class NodeEl {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tagName || 'div').toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.childNodes = this.children;
    this.attributes = {};
    this.style = {};
    this.eventListeners = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.files = [];
  }

  set className(val) {
    this.setAttribute('class', val);
  }
  get className() {
    return this.attributes.class || '';
  }

  set id(val) {
    this.setAttribute('id', val);
  }
  get id() {
    return this.attributes.id || '';
  }

  setAttribute(k, v) {
    const key = String(k);
    if (key === 'disabled') {
      this.disabled = v !== false && v !== 'false';
    }
    if (key === 'checked') {
      this.checked = v !== false && v !== 'false';
    }
    if (key === 'value') {
      this.value = String(v ?? '');
    }
    this.attributes[key] = String(v ?? '');
  }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k)
      ? this.attributes[k]
      : null;
  }
  removeAttribute(k) {
    if (k === 'disabled') this.disabled = false;
    if (k === 'checked') this.checked = false;
    delete this.attributes[k];
  }
  hasAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k);
  }

  addEventListener(type, fn) {
    if (!this.eventListeners[type]) this.eventListeners[type] = [];
    if (!this.eventListeners[type].includes(fn)) {
      this.eventListeners[type].push(fn);
    }
  }
  removeEventListener(type, fn) {
    if (!this.eventListeners[type]) return;
    this.eventListeners[type] = this.eventListeners[type].filter((f) => f !== fn);
  }
  dispatchEvent(evt) {
    const eventObj =
      evt && typeof evt === 'object'
        ? evt
        : { type: String(evt), target: this, currentTarget: this };
    if (!eventObj.target) eventObj.target = this;
    eventObj.currentTarget = this;
    if (!eventObj.preventDefault) eventObj.preventDefault = () => {};
    if (!eventObj.stopPropagation) eventObj.stopPropagation = () => {};
    const list = this.eventListeners[eventObj.type] || [];
    for (const fn of [...list]) {
      fn.call(this, eventObj);
    }
    return true;
  }

  click() {
    this.dispatchEvent({ type: 'click', bubbles: true, target: this });
  }
  focus() {}
  blur() {}
  remove() {
    if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
      this.parentNode.removeChild(this);
    }
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  get firstChild() {
    return this.children[0] || null;
  }
  get lastChild() {
    return this.children[this.children.length - 1] || null;
  }

  set textContent(v) {
    this.children.length = 0;
    if (v !== '' && v !== null && v !== undefined) {
      const txt = new TextEl(v, this.ownerDocument);
      txt.parentNode = this;
      this.children.push(txt);
    }
  }
  get textContent() {
    return this.children.map((c) => c.textContent ?? '').join('');
  }

  get innerHTML() {
    return this.children
      .map((c) => (typeof c.toHtml === 'function' ? c.toHtml() : ''))
      .join('');
  }
  set innerHTML(val) {
    this.children.length = 0;
    if (val) {
      const txt = new TextEl(val, this.ownerDocument);
      txt.parentNode = this;
      this.children.push(txt);
    }
  }

  get outerHTML() {
    return this.toHtml();
  }

  toHtml() {
    const tag = this.tagName.toLowerCase();
    const attrs = Object.entries(this.attributes)
      .map(([k, v]) => ` ${k}="${escapeHtmlAttr(v)}"`)
      .join('');
    if (tag === 'input' || tag === 'img' || tag === 'br' || tag === 'hr') {
      return `<${tag}${attrs} />`;
    }
    return `<${tag}${attrs}>${this.innerHTML}</${tag}>`;
  }

  getBoundingClientRect() {
    return {
      width: 360,
      height: 220,
      top: 0,
      left: 0,
      right: 360,
      bottom: 220,
      x: 0,
      y: 0,
    };
  }

  findAll(predicate) {
    const out = [];
    const visit = (node) => {
      if (!node || node.nodeType !== 1) return;
      if (predicate(node)) out.push(node);
      for (const child of node.children || []) visit(child);
    };
    for (const child of this.children) visit(child);
    return out;
  }

  querySelectorAll(selector) {
    const sel = String(selector || '').trim();
    if (!sel) return [];
    if (/^[a-zA-Z0-9_-]+$/.test(sel)) {
      const tag = sel.toUpperCase();
      return this.findAll((n) => n.tagName === tag);
    }
    const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (attrMatch) {
      const [, attr, expected] = attrMatch;
      return this.findAll((n) =>
        expected === undefined
          ? n.hasAttribute(attr)
          : n.getAttribute(attr) === expected
      );
    }
    return [];
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

export function createMemoryStorage(seed = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seed || {})) {
    if (v === undefined || v === null) continue;
    store.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  return {
    get length() {
      return store.size;
    },
    key(idx) {
      return Array.from(store.keys())[idx] ?? null;
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

export function installBrowserShims({
  isOnline = true,
  localStorageSeed = {},
  origin = 'https://consistent-being.app',
  hash = '#/',
  onConfirm = () => false,
} = {}) {
  const storage = createMemoryStorage(localStorageSeed);
  const windowListeners = new Map();
  const confirmCalls = [];
  const alertCalls = [];
  const clipboardWrites = [];

  const nav = {
    onLine: Boolean(isOnline),
    userAgent: 'ConsistentBeing-E2E-Node/24',
    clipboard: {
      writeText: async (txt) => {
        clipboardWrites.push(String(txt));
      },
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    value: nav,
    configurable: true,
    writable: true,
  });

  const doc = {
    nodeType: 9,
    referrer: '',
    activeElement: null,
    createElement: (t) => new NodeEl(t, doc),
    createElementNS: (_ns, t) => new NodeEl(t, doc),
    createTextNode: (v) => new TextEl(v, doc),
    createComment: (v) => new CommentEl(v, doc),
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  doc.body = new NodeEl('body', doc);
  doc.documentElement = new NodeEl('html', doc);

  const parsedHash = String(hash || '#/');
  const hashPathPart = parsedHash.replace(/^#/, '') || '/';
  const [pathnameOnly, searchOnly] = hashPathPart.split('?');

  const locationObj = {
    origin,
    hash: parsedHash,
    pathname: pathnameOnly || '/',
    search: searchOnly ? `?${searchOnly}` : '',
    href: `${origin}/${parsedHash}`,
  };

  const win = {
    document: doc,
    navigator: nav,
    localStorage: storage,
    location: locationObj,
    history: {
      replaceState(_s, _t, url) {
        if (typeof url === 'string' && url.includes('#')) {
          locationObj.hash = url.slice(url.indexOf('#'));
        }
      },
      pushState(_s, _t, url) {
        if (typeof url === 'string' && url.includes('#')) {
          locationObj.hash = url.slice(url.indexOf('#'));
        }
      },
    },
    matchMedia: (q) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    getComputedStyle: () => ({
      getPropertyValue: () => '',
    }),
    ResizeObserver: class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    HTMLIFrameElement: class HTMLIFrameElement {},
    Node: NodeEl,
    Element: NodeEl,
    HTMLElement: NodeEl,
    URL: globalThis.URL,
    Blob: globalThis.Blob,
    confirm: (msg) => {
      confirmCalls.push(String(msg));
      return Boolean(onConfirm(msg));
    },
    alert: (msg) => {
      alertCalls.push(String(msg));
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const type = typeof evt === 'string' ? evt : evt?.type;
      const set = windowListeners.get(type);
      if (!set) return true;
      for (const fn of [...set]) {
        fn(typeof evt === 'string' ? { type } : evt);
      }
      return true;
    },
  };

  doc.defaultView = win;
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = storage;
  globalThis.HTMLIFrameElement = win.HTMLIFrameElement;
  globalThis.Node = NodeEl;
  globalThis.Element = NodeEl;
  globalThis.HTMLElement = NodeEl;
  globalThis.ResizeObserver = win.ResizeObserver;
  globalThis.getComputedStyle = win.getComputedStyle;
  globalThis.requestAnimationFrame = win.requestAnimationFrame;
  globalThis.cancelAnimationFrame = win.cancelAnimationFrame;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const setOnlineStatus = (nextOnline) => {
    nav.onLine = Boolean(nextOnline);
    win.dispatchEvent({ type: nextOnline ? 'online' : 'offline' });
  };

  return {
    window: win,
    document: doc,
    navigator: nav,
    localStorage: storage,
    confirmCalls,
    alertCalls,
    clipboardWrites,
    setOnlineStatus,
  };
}

// ---------------------------------------------------------------------------
// 2. Stateful In-Memory Firebase / Auth Test Double + Audit Log
// ---------------------------------------------------------------------------

function deepClone(obj) {
  if (obj === undefined) return undefined;
  return JSON.parse(JSON.stringify(obj));
}

function getByPath(obj, dottedPath) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, dottedPath)) {
    return obj[dottedPath];
  }
  const parts = String(dottedPath).split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function setByPath(obj, dottedPath, value) {
  const parts = String(dottedPath).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object' || Array.isArray(cur[key])) {
      cur[key] = {};
    }
    cur = cur[key];
  }
  const leaf = parts[parts.length - 1];
  if (value && typeof value === 'object' && value.__cbFieldOp === 'deleteField') {
    delete cur[leaf];
  } else {
    cur[leaf] = value;
  }
}

function applyFieldTransforms(target, incoming) {
  const out = deepClone(target) || {};
  for (const [key, rawVal] of Object.entries(incoming || {})) {
    const applyLeaf = (existingVal, val) => {
      if (val && typeof val === 'object' && val.__cbFieldOp) {
        if (val.__cbFieldOp === 'serverTimestamp') {
          return Date.now();
        }
        if (val.__cbFieldOp === 'increment') {
          return (Number(existingVal) || 0) + Number(val.amount || 0);
        }
        if (val.__cbFieldOp === 'arrayUnion') {
          const base = Array.isArray(existingVal) ? [...existingVal] : [];
          for (const item of val.items) {
            const serialized = JSON.stringify(item);
            if (!base.some((x) => JSON.stringify(x) === serialized)) {
              base.push(deepClone(item));
            }
          }
          return base;
        }
        if (val.__cbFieldOp === 'arrayRemove') {
          const base = Array.isArray(existingVal) ? [...existingVal] : [];
          const removeSet = new Set(val.items.map((x) => JSON.stringify(x)));
          return base.filter((x) => !removeSet.has(JSON.stringify(x)));
        }
        if (val.__cbFieldOp === 'deleteField') {
          return val;
        }
      }
      if (
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        !(val instanceof Date)
      ) {
        if (key.includes('.')) {
          return applyFieldTransforms(
            existingVal && typeof existingVal === 'object' ? existingVal : {},
            val
          );
        }
        return applyFieldTransforms({}, val);
      }
      return deepClone(val);
    };

    if (key.includes('.')) {
      const prev = getByPath(out, key);
      const next = applyLeaf(prev, rawVal);
      setByPath(out, key, next);
    } else {
      const prev = out[key];
      const next = applyLeaf(prev, rawVal);
      if (next && typeof next === 'object' && next.__cbFieldOp === 'deleteField') {
        delete out[key];
      } else {
        out[key] = next;
      }
    }
  }
  return out;
}

function deepMergeWithTransforms(existing, incoming) {
  const base = deepClone(existing) || {};
  for (const [k, v] of Object.entries(incoming || {})) {
    if (v && typeof v === 'object' && v.__cbFieldOp) {
      const patched = applyFieldTransforms(base, { [k]: v });
      base[k] = patched[k];
    } else if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      base[k] &&
      typeof base[k] === 'object' &&
      !Array.isArray(base[k])
    ) {
      base[k] = deepMergeWithTransforms(base[k], v);
    } else {
      base[k] = deepClone(v);
    }
  }
  return base;
}

function createFreshFirebaseState({
  configured = true,
  currentUser = null,
  docs = {},
  failWrites = false,
  failReads = false,
  popupUser = null,
  popupError = null,
} = {}) {
  const store = new Map();
  for (const [docPath, data] of Object.entries(docs || {})) {
    if (data !== undefined && data !== null) {
      store.set(docPath, deepClone(data));
    }
  }

  return {
    configured: Boolean(configured),
    apps: [],
    currentUser: currentUser ? deepClone(currentUser) : null,
    authListeners: new Set(),
    autoIdSeq: 1,
    store,
    failWrites,
    failReads,
    popupUser,
    popupError,
    audit: {
      reads: [],
      queries: [],
      writes: [],
      deletes: [],
      transactions: [],
      batches: [],
      authCalls: [],
    },
  };
}

function getFirebaseState() {
  if (!globalThis.__CB_E2E_FIREBASE__) {
    globalThis.__CB_E2E_FIREBASE__ = createFreshFirebaseState();
  }
  return globalThis.__CB_E2E_FIREBASE__;
}

function setEnvFlags(configured) {
  globalThis.__CB_E2E_ENV__ = configured
    ? {
        VITE_FIREBASE_API_KEY: 'test-api-key',
        VITE_FIREBASE_AUTH_DOMAIN: 'consistent-being-test.firebaseapp.com',
        VITE_FIREBASE_PROJECT_ID: 'consistent-being-test',
        VITE_FIREBASE_STORAGE_BUCKET: 'consistent-being-test.appspot.com',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '1234567890',
        VITE_FIREBASE_APP_ID: '1:1234567890:web:test',
        MODE: 'test',
        DEV: false,
        PROD: false,
      }
    : {
        VITE_FIREBASE_API_KEY: '',
        VITE_FIREBASE_AUTH_DOMAIN: '',
        VITE_FIREBASE_PROJECT_ID: '',
        VITE_FIREBASE_STORAGE_BUCKET: '',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '',
        VITE_FIREBASE_APP_ID: '',
        MODE: 'test',
        DEV: false,
        PROD: false,
      };
}

export function resetFirebaseDouble(options = {}) {
  const configured = options.configured !== false;
  const st = createFreshFirebaseState({ ...options, configured });
  globalThis.__CB_E2E_FIREBASE__ = st;
  setEnvFlags(configured);
  return st;
}

export function emitAuthState(user) {
  const st = getFirebaseState();
  st.currentUser = user ? deepClone(user) : null;
  for (const cb of [...st.authListeners]) {
    cb(st.currentUser);
  }
}

export function getFirebaseAuditLog() {
  return getFirebaseState().audit;
}

export function getFirestoreStoreSnapshot() {
  const out = {};
  for (const [k, v] of getFirebaseState().store.entries()) {
    out[k] = deepClone(v);
  }
  return out;
}

function matchesWhere(docData, w) {
  const val = getByPath(docData, w.field);
  switch (w.op) {
    case '==':
      return val === w.value;
    case '!=':
      return val !== w.value;
    case '>':
      return val > w.value;
    case '>=':
      return val >= w.value;
    case '<':
      return val < w.value;
    case '<=':
      return val <= w.value;
    case 'in':
      return Array.isArray(w.value) && w.value.includes(val);
    case 'not-in':
      return Array.isArray(w.value) && !w.value.includes(val);
    case 'array-contains':
      return Array.isArray(val) && val.includes(w.value);
    case 'array-contains-any':
      return (
        Array.isArray(val) &&
        Array.isArray(w.value) &&
        w.value.some((x) => val.includes(x))
      );
    default:
      return false;
  }
}

function makeDocSnap(docPath, docData, docRef) {
  const exists = docData !== undefined && docData !== null;
  const parts = docPath.split('/');
  const id = parts[parts.length - 1];
  return {
    id,
    ref: docRef || { __type: 'doc', path: docPath, id },
    exists: () => exists,
    data: () => (exists ? deepClone(docData) : undefined),
  };
}

function resolveDocRef(first, ...segments) {
  const st = getFirebaseState();
  if (first && first.__type === 'collection') {
    const id =
      segments.length > 0 && segments[0]
        ? segments.join('/')
        : `auto-${st.autoIdSeq++}`;
    const docPath = `${first.path}/${id}`;
    const idParts = docPath.split('/');
    return {
      __type: 'doc',
      path: docPath,
      id: idParts[idParts.length - 1],
    };
  }
  const cleanSegs = segments.map((s) => String(s)).filter(Boolean);
  if (cleanSegs.length % 2 === 1) {
    // Collection + auto-id
    const colPath = cleanSegs.join('/');
    const id = `auto-${st.autoIdSeq++}`;
    return { __type: 'doc', path: `${colPath}/${id}`, id };
  }
  const docPath = cleanSegs.join('/');
  const idParts = docPath.split('/');
  return {
    __type: 'doc',
    path: docPath,
    id: idParts[idParts.length - 1] || '',
  };
}

function buildVirtualFirebaseApi() {
  const firebaseApp = {
    initializeApp(config) {
      const st = getFirebaseState();
      const app = { name: '[DEFAULT]', options: deepClone(config) };
      st.apps = [app];
      return app;
    },
    getApps() {
      return getFirebaseState().apps;
    },
    getApp() {
      const apps = getFirebaseState().apps;
      if (apps.length === 0) throw new Error('No Firebase App');
      return apps[0];
    },
  };

  class GoogleAuthProvider {
    constructor() {
      this.providerId = 'google.com';
      this.customParams = {};
    }
    setCustomParameters(params) {
      this.customParams = { ...this.customParams, ...(params || {}) };
    }
  }

  const firebaseAuth = {
    browserLocalPersistence: { type: 'LOCAL' },
    GoogleAuthProvider,
    getAuth(app) {
      return {
        app,
        get currentUser() {
          return getFirebaseState().currentUser;
        },
      };
    },
    setPersistence: async () => {},
    onAuthStateChanged(_auth, cb) {
      const st = getFirebaseState();
      st.authListeners.add(cb);
      queueMicrotask(() => {
        if (st.authListeners.has(cb)) {
          cb(st.currentUser);
        }
      });
      return () => {
        st.authListeners.delete(cb);
      };
    },
    async signInWithPopup(_auth, provider) {
      const st = getFirebaseState();
      st.audit.authCalls.push({ op: 'signInWithPopup', providerId: provider?.providerId });
      if (st.popupError) {
        throw st.popupError;
      }
      const user = st.popupUser || {
        uid: 'google-user-1',
        email: 'lifter@consistentbeing.test',
        displayName: 'Consistent Lifter',
        photoURL: 'https://example.com/avatar.png',
      };
      emitAuthState(user);
      return { user: deepClone(user), providerId: provider?.providerId || 'google.com' };
    },
    async signOut() {
      const st = getFirebaseState();
      st.audit.authCalls.push({ op: 'signOut' });
      emitAuthState(null);
    },
  };

  class Timestamp {
    constructor(seconds, nanoseconds = 0) {
      this.seconds = seconds;
      this.nanoseconds = nanoseconds;
    }
    toMillis() {
      return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6);
    }
    toDate() {
      return new Date(this.toMillis());
    }
    static now() {
      const ms = Date.now();
      return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6);
    }
    static fromMillis(ms) {
      return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6);
    }
  }

  const doSetDoc = (docRef, data, opts = {}) => {
    const st = getFirebaseState();
    if (st.failWrites) {
      throw new Error(typeof st.failWrites === 'string' ? st.failWrites : 'Simulated Firestore write failure');
    }
    const existing = st.store.get(docRef.path);
    const next = opts?.merge
      ? deepMergeWithTransforms(existing || {}, data)
      : applyFieldTransforms({}, data);
    st.store.set(docRef.path, next);
    st.audit.writes.push({
      op: 'setDoc',
      path: docRef.path,
      collection: docRef.path.split('/')[0],
      id: docRef.id,
      merge: Boolean(opts?.merge),
      data: deepClone(next),
    });
  };

  const doUpdateDoc = (docRef, data) => {
    const st = getFirebaseState();
    if (st.failWrites) {
      throw new Error(typeof st.failWrites === 'string' ? st.failWrites : 'Simulated Firestore write failure');
    }
    if (!st.store.has(docRef.path)) {
      const err = new Error(`No document to update: ${docRef.path}`);
      err.code = 'not-found';
      throw err;
    }
    const existing = st.store.get(docRef.path);
    const next = applyFieldTransforms(existing, data);
    st.store.set(docRef.path, next);
    st.audit.writes.push({
      op: 'updateDoc',
      path: docRef.path,
      collection: docRef.path.split('/')[0],
      id: docRef.id,
      data: deepClone(next),
    });
  };

  const doDeleteDoc = (docRef) => {
    const st = getFirebaseState();
    if (st.failWrites) {
      throw new Error(typeof st.failWrites === 'string' ? st.failWrites : 'Simulated Firestore delete failure');
    }
    st.store.delete(docRef.path);
    st.audit.deletes.push({
      op: 'deleteDoc',
      path: docRef.path,
      collection: docRef.path.split('/')[0],
      id: docRef.id,
    });
  };

  const doGetDoc = (docRef) => {
    const st = getFirebaseState();
    if (st.failReads) {
      throw new Error(typeof st.failReads === 'string' ? st.failReads : 'Simulated Firestore read failure');
    }
    st.audit.reads.push({
      op: 'getDoc',
      path: docRef.path,
      collection: docRef.path.split('/')[0],
      id: docRef.id,
    });
    return makeDocSnap(docRef.path, st.store.get(docRef.path), docRef);
  };

  const doGetDocs = (target) => {
    const st = getFirebaseState();
    if (st.failReads) {
      throw new Error(typeof st.failReads === 'string' ? st.failReads : 'Simulated Firestore query failure');
    }
    const colPath = target.path;
    const wheres = target.wheres || [];
    const orderBys = target.orderBys || [];
    const limitN = target.limit ?? null;

    st.audit.queries.push({
      collection: colPath,
      wheres: wheres.map((w) => ({ field: w.field, op: w.op, value: deepClone(w.value) })),
      orderBys: orderBys.map((o) => ({ field: o.field, dir: o.dir })),
      limit: limitN,
    });
    st.audit.reads.push({
      op: 'getDocs',
      path: colPath,
      collection: colPath,
    });

    const prefix = `${colPath}/`;
    let entries = [];
    for (const [docPath, docData] of st.store.entries()) {
      if (!docPath.startsWith(prefix)) continue;
      const rest = docPath.slice(prefix.length);
      if (rest.includes('/')) continue; // direct children only
      if (wheres.every((w) => matchesWhere(docData, w))) {
        entries.push({ docPath, docData });
      }
    }

    if (orderBys.length > 0) {
      entries.sort((a, b) => {
        for (const o of orderBys) {
          const av = getByPath(a.docData, o.field);
          const bv = getByPath(b.docData, o.field);
          if (av === bv) continue;
          const cmp = av < bv ? -1 : 1;
          return o.dir === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
    }

    if (typeof limitN === 'number' && limitN >= 0) {
      entries = entries.slice(0, limitN);
    }

    const docs = entries.map(({ docPath, docData }) =>
      makeDocSnap(docPath, docData)
    );

    return {
      empty: docs.length === 0,
      size: docs.length,
      docs,
      forEach(fn) {
        docs.forEach(fn);
      },
    };
  };

  const firebaseFirestore = {
    Timestamp,
    persistentLocalCache: (cfg) => ({ type: 'persistentLocalCache', cfg }),
    persistentMultipleTabManager: () => ({ type: 'persistentMultipleTabManager' }),
    initializeFirestore: (app, cfg) => ({ __type: 'db', app, cfg }),
    getFirestore: (app) => ({ __type: 'db', app }),
    collection(_dbOrDoc, ...segments) {
      return { __type: 'collection', path: segments.map(String).join('/') };
    },
    doc: resolveDocRef,
    where(field, op, value) {
      return { __type: 'where', field, op, value };
    },
    orderBy(field, dir = 'asc') {
      return { __type: 'orderBy', field, dir };
    },
    limit(n) {
      return { __type: 'limit', n };
    },
    query(target, ...constraints) {
      const base =
        target.__type === 'query'
          ? target
          : {
              __type: 'query',
              path: target.path,
              wheres: [],
              orderBys: [],
              limit: null,
            };
      const next = {
        __type: 'query',
        path: base.path,
        wheres: [...base.wheres],
        orderBys: [...base.orderBys],
        limit: base.limit,
      };
      for (const c of constraints) {
        if (!c) continue;
        if (c.__type === 'where') next.wheres.push(c);
        else if (c.__type === 'orderBy') next.orderBys.push(c);
        else if (c.__type === 'limit') next.limit = c.n;
      }
      return next;
    },
    serverTimestamp: () => ({ __cbFieldOp: 'serverTimestamp' }),
    arrayUnion: (...items) => ({ __cbFieldOp: 'arrayUnion', items }),
    arrayRemove: (...items) => ({ __cbFieldOp: 'arrayRemove', items }),
    increment: (amount) => ({ __cbFieldOp: 'increment', amount }),
    deleteField: () => ({ __cbFieldOp: 'deleteField' }),
    async getDoc(ref) {
      return doGetDoc(ref);
    },
    async getDocs(q) {
      return doGetDocs(q);
    },
    async setDoc(ref, data, opts) {
      doSetDoc(ref, data, opts);
    },
    async updateDoc(ref, data) {
      doUpdateDoc(ref, data);
    },
    async deleteDoc(ref) {
      doDeleteDoc(ref);
    },
    async addDoc(colRef, data) {
      const ref = resolveDocRef(colRef);
      doSetDoc(ref, data, {});
      return ref;
    },
    writeBatch() {
      const ops = [];
      return {
        set(ref, data, opts) {
          ops.push({ type: 'set', ref, data, opts });
        },
        update(ref, data) {
          ops.push({ type: 'update', ref, data });
        },
        delete(ref) {
          ops.push({ type: 'delete', ref });
        },
        async commit() {
          if (ops.length > 500) {
            throw new Error(`Firestore batch limit exceeded: ${ops.length} > 500`);
          }
          const st = getFirebaseState();
          st.audit.batches.push({ count: ops.length, ops: ops.map((o) => ({ type: o.type, path: o.ref.path })) });
          for (const op of ops) {
            if (op.type === 'set') doSetDoc(op.ref, op.data, op.opts);
            else if (op.type === 'update') doUpdateDoc(op.ref, op.data);
            else if (op.type === 'delete') doDeleteDoc(op.ref);
          }
        },
      };
    },
    async runTransaction(_db, updateFn) {
      const st = getFirebaseState();
      const txLog = { reads: [], writes: [], deletes: [] };
      const tx = {
        async get(ref) {
          txLog.reads.push(ref.path);
          return doGetDoc(ref);
        },
        set(ref, data, opts) {
          txLog.writes.push(ref.path);
          doSetDoc(ref, data, opts);
        },
        update(ref, data) {
          txLog.writes.push(ref.path);
          doUpdateDoc(ref, data);
        },
        delete(ref) {
          txLog.deletes.push(ref.path);
          doDeleteDoc(ref);
        },
      };
      const result = await updateFn(tx);
      st.audit.transactions.push(txLog);
      return result;
    },
  };

  return {
    'firebase/app': firebaseApp,
    'firebase/auth': firebaseAuth,
    'firebase/firestore': firebaseFirestore,
    'virtual:pwa-register': {
      registerSW: () => () => {},
    },
  };
}

globalThis.__CB_E2E_FIREBASE_API__ = buildVirtualFirebaseApi();
setEnvFlags(true);

// ---------------------------------------------------------------------------
// 3. Node registerHooks Service / JSX Loader (no Vite overhead for pure/service tests)
// ---------------------------------------------------------------------------

let hooksInstalled = false;
let moduleEpoch = 1;

function makeVirtualModuleSource(specifier) {
  const api = globalThis.__CB_E2E_FIREBASE_API__[specifier];
  const keys = Object.keys(api).filter((k) => k !== 'default');
  return [
    `const api = globalThis.__CB_E2E_FIREBASE_API__[${JSON.stringify(specifier)}];`,
    ...keys.map((k) => `export const ${k} = api[${JSON.stringify(k)}];`),
    `export default api;`,
  ].join('\n');
}

function ensureRegisterHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const srcRootUrlPrefix = pathToFileURL(path.join(REPO_ROOT, 'src')).href;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        specifier === 'firebase/app' ||
        specifier === 'firebase/auth' ||
        specifier === 'firebase/firestore' ||
        specifier === 'virtual:pwa-register'
      ) {
        return { shortCircuit: true, url: `cb-virtual:${specifier}` };
      }
      if (
        context.parentURL &&
        context.parentURL.includes('cbEpoch=') &&
        (specifier.startsWith('./') || specifier.startsWith('../'))
      ) {
        const epochMatch = /[?&]cbEpoch=(\d+)/.exec(context.parentURL);
        const cleanParent = context.parentURL.split('?')[0];
        const resolved = nextResolve(specifier, { ...context, parentURL: cleanParent });
        if (epochMatch && resolved.url.startsWith(srcRootUrlPrefix)) {
          const sep = resolved.url.includes('?') ? '&' : '?';
          return { ...resolved, url: `${resolved.url}${sep}cbEpoch=${epochMatch[1]}` };
        }
        return resolved;
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith('cb-virtual:')) {
        const specifier = url.slice('cb-virtual:'.length);
        return {
          shortCircuit: true,
          format: 'module',
          source: makeVirtualModuleSource(specifier),
        };
      }
      if (url.startsWith('file:')) {
        const cleanUrl = url.split('?')[0];
        if (cleanUrl.endsWith('.css')) {
          return { shortCircuit: true, format: 'module', source: 'export default {};' };
        }
        if (cleanUrl.startsWith(srcRootUrlPrefix)) {
          const filePath = fileURLToPath(cleanUrl);
          const raw = fs.readFileSync(filePath, 'utf8');
          const transformed = esbuild.transformSync(raw, {
            loader: cleanUrl.endsWith('.jsx') ? 'jsx' : 'js',
            jsx: 'automatic',
            format: 'esm',
            sourcefile: filePath,
          });
          const code = transformed.code.replace(
            /\bimport\.meta\.env\b/g,
            '(globalThis.__CB_E2E_ENV__ || {})'
          );
          return { shortCircuit: true, format: 'module', source: code };
        }
      }
      return nextLoad(url, context);
    },
  });
}

export async function loadRepoModule(relPath, { fresh = false } = {}) {
  ensureRegisterHooks();
  const absPath = path.isAbsolute(relPath) ? relPath : path.join(REPO_ROOT, relPath);
  let url = pathToFileURL(absPath).href;
  if (fresh) {
    moduleEpoch += 1;
    url = `${url}?cbEpoch=${moduleEpoch}`;
  }
  return import(url);
}

// ---------------------------------------------------------------------------
// 4. Shared Vite SSR + Interactive React Test Renderer
// ---------------------------------------------------------------------------

const viteServers = new Map(); // key: 'configured' | 'unconfigured'

function createViteVirtualPlugin(configured) {
  const srcPrefix = path.join(REPO_ROOT, 'src').replace(/\\/g, '/').toLowerCase();
  return {
    name: 'cb-e2e-virtual-firebase',
    enforce: 'pre',
    resolveId(id) {
      if (
        id === 'firebase/app' ||
        id === 'firebase/auth' ||
        id === 'firebase/firestore' ||
        id === 'virtual:pwa-register'
      ) {
        return `\0cb-virtual:${id}`;
      }
      return null;
    },
    load(id) {
      if (id.startsWith('\0cb-virtual:')) {
        const specifier = id.slice('\0cb-virtual:'.length);
        return makeVirtualModuleSource(specifier);
      }
      return null;
    },
    transform(code, id) {
      const normalized = id.replace(/\\/g, '/').toLowerCase();
      if (normalized.startsWith(srcPrefix) && code.includes('import.meta.env')) {
        const envLiteral = configured
          ? JSON.stringify({
              VITE_FIREBASE_API_KEY: 'test-api-key',
              VITE_FIREBASE_AUTH_DOMAIN: 'consistent-being-test.firebaseapp.com',
              VITE_FIREBASE_PROJECT_ID: 'consistent-being-test',
              VITE_FIREBASE_STORAGE_BUCKET: 'consistent-being-test.appspot.com',
              VITE_FIREBASE_MESSAGING_SENDER_ID: '1234567890',
              VITE_FIREBASE_APP_ID: '1:1234567890:web:test',
              MODE: 'test',
              DEV: false,
              PROD: false,
            })
          : JSON.stringify({
              VITE_FIREBASE_API_KEY: '',
              VITE_FIREBASE_AUTH_DOMAIN: '',
              VITE_FIREBASE_PROJECT_ID: '',
              VITE_FIREBASE_STORAGE_BUCKET: '',
              VITE_FIREBASE_MESSAGING_SENDER_ID: '',
              VITE_FIREBASE_APP_ID: '',
              MODE: 'test',
              DEV: false,
              PROD: false,
            });
        return {
          code: code.replace(/\bimport\.meta\.env\b/g, envLiteral),
          map: null,
        };
      }
      return null;
    },
  };
}

export async function getViteSsr({ firebaseConfigured = true } = {}) {
  const key = firebaseConfigured ? 'configured' : 'unconfigured';
  if (viteServers.has(key)) {
    return viteServers.get(key);
  }
  const viteMod = await import(pathToFileURL(path.join(REPO_ROOT, 'node_modules/vite/dist/node/index.js')).href);
  const server = await viteMod.createServer({
    root: REPO_ROOT,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    plugins: [createViteVirtualPlugin(firebaseConfigured)],
    ssr: {
      noExternal: ['firebase', 'firebase/app', 'firebase/auth', 'firebase/firestore'],
    },
  });
  viteServers.set(key, server);
  return server;
}

export async function closeViteSsr() {
  for (const server of viteServers.values()) {
    await server.close();
  }
  viteServers.clear();
}

process.once('beforeExit', () => {
  for (const server of viteServers.values()) {
    server.close().catch(() => {});
  }
  viteServers.clear();
});

export async function loadSsrModule(relPath, { firebaseConfigured = true } = {}) {
  const server = await getViteSsr({ firebaseConfigured });
  const normalized = relPath.startsWith('/') ? relPath : `/${relPath.replace(/\\/g, '/')}`;
  return server.ssrLoadModule(normalized);
}

/**
 * Render a real `.jsx` component with Vite SSR (`renderToStaticMarkup`).
 * Automatically installs browser shims and resets the Firebase test double unless `preserveFirebase` is true.
 */
export async function renderComponentSsr(
  relPath,
  {
    route = '/',
    props = {},
    wrapRouter = true,
    wrapAppState = false,
    routePattern = null,
    firebaseConfigured = true,
    isOnline = true,
    localStorageSeed = {},
    seedDocs = {},
    currentUser = null,
    preserveFirebase = false,
  } = {}
) {
  const shims = installBrowserShims({
    isOnline,
    localStorageSeed,
    hash: `#${route}`,
  });
  if (!preserveFirebase) {
    resetFirebaseDouble({
      configured: firebaseConfigured,
      currentUser,
      docs: seedDocs,
    });
  }

  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MemoryRouter, Routes, Route } = await import('react-router-dom');

  const compMod = await loadSsrModule(relPath, { firebaseConfigured });
  const Component = compMod.default;
  if (!Component) {
    throw new Error(`Module ${relPath} has no default export`);
  }

  let element = React.createElement(Component, props);

  if (routePattern) {
    element = React.createElement(
      Routes,
      null,
      React.createElement(Route, { path: routePattern, element })
    );
  }

  if (wrapAppState) {
    const ctxMod = await loadSsrModule('src/context/AppStateContext.jsx', {
      firebaseConfigured,
    });
    element = React.createElement(ctxMod.AppStateProvider, null, element);
  }

  if (wrapRouter) {
    element = React.createElement(MemoryRouter, { initialEntries: [route] }, element);
  }

  const html = renderToStaticMarkup(element);
  return { html, shims, audit: getFirebaseAuditLog() };
}

/**
 * Mount a real `.jsx` component or `<App />` with `AppStateProvider` using `react-dom/client` `createRoot` + `act`,
 * allowing `useEffect`, `onAuthStateChanged`, online/offline transitions, DOM clicks, and context actions to execute live.
 */
export async function mountInteractiveApp({
  componentPath = 'src/App.jsx',
  props = {},
  route = '/',
  routePattern = null,
  firebaseConfigured = true,
  isOnline = true,
  localStorageSeed = {},
  seedDocs = {},
  currentUser = null,
  settleMs = 30,
  preserveFirebase = false,
} = {}) {
  const shims = installBrowserShims({
    isOnline,
    localStorageSeed,
    hash: `#${route}`,
  });
  if (!preserveFirebase) {
    resetFirebaseDouble({
      configured: firebaseConfigured,
      currentUser,
      docs: seedDocs,
    });
  }

  const React = (await import('react')).default;
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Routes, Route } = await import('react-router-dom');

  const ctxMod = await loadSsrModule('src/context/AppStateContext.jsx', {
    firebaseConfigured,
  });
  const compMod = await loadSsrModule(componentPath, { firebaseConfigured });
  const Component = compMod.default;
  if (!Component) {
    throw new Error(`Module ${componentPath} has no default export`);
  }

  let latestCtx = null;
  function ContextProbe() {
    latestCtx = ctxMod.useAppState();
    return null;
  }

  const container = shims.document.createElement('div');
  shims.document.body.appendChild(container);
  const root = createRoot(container);

  const renderTree = (nextProps = props) => {
    let targetEl = React.createElement(Component, nextProps);
    if (routePattern) {
      targetEl = React.createElement(
        Routes,
        null,
        React.createElement(Route, { path: routePattern, element: targetEl })
      );
    }
    return React.createElement(
      MemoryRouter,
      { initialEntries: [route] },
      React.createElement(
        ctxMod.AppStateProvider,
        null,
        React.createElement(ContextProbe),
        targetEl
      )
    );
  };

  const settle = async (ms = settleMs) => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  };

  await act(async () => {
    root.render(renderTree());
  });
  await settle();

  return {
    container,
    shims,
    get html() {
      return container.innerHTML;
    },
    get text() {
      return container.textContent;
    },
    get ctx() {
      return latestCtx;
    },
    async run(fn) {
      let ret;
      await act(async () => {
        ret = await fn(latestCtx);
      });
      await settle();
      return ret;
    },
    async rerender(nextProps = props) {
      await act(async () => {
        root.render(renderTree(nextProps));
      });
      await settle();
    },
    async settle(ms = settleMs) {
      await settle(ms);
    },
    async clickButtonByText(substr) {
      const btn = container
        .querySelectorAll('button')
        .find((b) => b.textContent.includes(substr));
      if (!btn) {
        throw new Error(`Button matching "${substr}" not found in DOM`);
      }
      await act(async () => {
        btn.click();
      });
      await settle();
      return btn;
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// 5. In-Process `firestore.rules` Semantic Parser & Evaluator
// ---------------------------------------------------------------------------

function stripRulesComments(src) {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (!inDouble && ch === "'" && src[i - 1] !== '\\') {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (!inSingle && ch === '"' && src[i - 1] !== '\\') {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '/' && next === '/') {
        while (i < src.length && src[i] !== '\n') i += 1;
        out += '\n';
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function findMatchingBrace(str, openIdx) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = openIdx; i < str.length; i += 1) {
    const ch = str[i];
    if (!inDouble && ch === "'" && str[i - 1] !== '\\') inSingle = !inSingle;
    else if (!inSingle && ch === '"' && str[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
  }
  throw new Error('Unbalanced braces in firestore.rules');
}

function parseTopStatements(body) {
  const functions = {};
  const matches = [];
  const allows = [];

  let i = 0;
  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i])) i += 1;
    if (i >= body.length) break;

    if (body.startsWith('function ', i)) {
      const headerMatch = /^function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{/.exec(
        body.slice(i)
      );
      if (!headerMatch) throw new Error(`Invalid function syntax near: ${body.slice(i, i + 40)}`);
      const fnName = headerMatch[1];
      const params = headerMatch[2]
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const braceOpen = i + headerMatch[0].length - 1;
      const braceClose = findMatchingBrace(body, braceOpen);
      const fnBody = body.slice(braceOpen + 1, braceClose).trim();
      functions[fnName] = { name: fnName, params, body: fnBody };
      i = braceClose + 1;
      continue;
    }

    if (body.startsWith('match ', i)) {
      const headerMatch = /^match\s+([^{]+)\{/.exec(body.slice(i));
      if (!headerMatch) throw new Error(`Invalid match syntax near: ${body.slice(i, i + 40)}`);
      const pattern = headerMatch[1].trim();
      const braceOpen = i + headerMatch[0].length - 1;
      const braceClose = findMatchingBrace(body, braceOpen);
      const innerBody = body.slice(braceOpen + 1, braceClose);
      const parsedInner = parseTopStatements(innerBody);
      matches.push({ pattern, ...parsedInner });
      i = braceClose + 1;
      continue;
    }

    if (body.startsWith('allow ', i)) {
      const semiIdx = body.indexOf(';', i);
      if (semiIdx < 0) throw new Error(`Missing semicolon in allow near: ${body.slice(i, i + 40)}`);
      const stmt = body.slice(i, semiIdx).trim();
      const allowMatch = /^allow\s+([^:]+):\s*if\s+([\s\S]+)$/.exec(stmt);
      if (!allowMatch) throw new Error(`Invalid allow rule: ${stmt}`);
      const ops = allowMatch[1]
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      const condition = allowMatch[2].trim();
      allows.push({ ops, condition, raw: stmt });
      i = semiIdx + 1;
      continue;
    }

    // Skip unknown top directives like rules_version / service
    const nextSemi = body.indexOf(';', i);
    const nextBrace = body.indexOf('{', i);
    if (nextSemi >= 0 && (nextBrace < 0 || nextSemi < nextBrace)) {
      i = nextSemi + 1;
    } else if (nextBrace >= 0) {
      i = findMatchingBrace(body, nextBrace) + 1;
    } else {
      break;
    }
  }

  return { functions, matches, allows };
}

function tokenizeRulesExpr(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let val = '';
      i += 1;
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          val += expr[i + 1];
          i += 2;
        } else {
          val += expr[i];
          i += 1;
        }
      }
      i += 1;
      tokens.push({ type: 'string', value: val });
      continue;
    }
    // Check path literal `/databases/...` when preceded by `(` or `,`
    if (ch === '/' && expr.startsWith('/databases/', i)) {
      let pathStr = '';
      let parenDepth = 0;
      while (i < expr.length) {
        const c = expr[i];
        if (c === '(') parenDepth += 1;
        else if (c === ')') {
          if (parenDepth === 0) break;
          parenDepth -= 1;
        } else if (parenDepth === 0 && /[\s,;]/.test(c)) {
          break;
        }
        pathStr += c;
        i += 1;
      }
      tokens.push({ type: 'path', value: pathStr });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('()<>[],.:!+-*/?'.includes(ch)) {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i];
        i += 1;
      }
      tokens.push({ type: 'number', value: Number(num) });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[A-Za-z0-9_$]/.test(expr[i])) {
        ident += expr[i];
        i += 1;
      }
      if (ident === 'true' || ident === 'false') {
        tokens.push({ type: 'boolean', value: ident === 'true' });
      } else if (ident === 'null') {
        tokens.push({ type: 'null', value: null });
      } else if (ident === 'in') {
        tokens.push({ type: 'op', value: 'in' });
      } else {
        tokens.push({ type: 'ident', value: ident });
      }
      continue;
    }
    throw new Error(`Unexpected token in rule expression: "${ch}" in ${expr}`);
  }
  return tokens;
}

class RulesExprEvaluator {
  constructor(tokens, ctx) {
    this.tokens = tokens;
    this.pos = 0;
    this.ctx = ctx;
  }
  peek(offset = 0) {
    return this.tokens[this.pos + offset] || null;
  }
  consume() {
    return this.tokens[this.pos++];
  }
  match(typeOrVal) {
    const t = this.peek();
    if (!t) return false;
    if (t.type === typeOrVal || t.value === typeOrVal) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  eval() {
    return this.evalTernary();
  }

  evalTernary() {
    const cond = this.evalOr();
    if (this.match('?')) {
      const a = this.evalTernary();
      if (!this.match(':')) throw new Error('Expected : in ternary');
      const b = this.evalTernary();
      return cond ? a : b;
    }
    return cond;
  }

  evalOr() {
    let left = this.evalAnd();
    while (this.peek()?.value === '||') {
      this.consume();
      const right = this.evalAnd();
      left = Boolean(left || right);
    }
    return left;
  }

  evalAnd() {
    let left = this.evalEq();
    while (this.peek()?.value === '&&') {
      this.consume();
      const right = this.evalEq();
      left = Boolean(left && right);
    }
    return left;
  }

  evalEq() {
    let left = this.evalRel();
    while (this.peek()?.value === '==' || this.peek()?.value === '!=') {
      const op = this.consume().value;
      const right = this.evalRel();
      left = op === '==' ? left === right : left !== right;
    }
    return left;
  }

  evalRel() {
    let left = this.evalAdd();
    while (['<', '<=', '>', '>=', 'in'].includes(this.peek()?.value)) {
      const op = this.consume().value;
      const right = this.evalAdd();
      if (op === 'in') {
        left = Array.isArray(right)
          ? right.includes(left)
          : right && typeof right === 'object'
            ? Object.prototype.hasOwnProperty.call(right, String(left))
            : false;
      } else if (op === '<') left = left < right;
      else if (op === '<=') left = left <= right;
      else if (op === '>') left = left > right;
      else if (op === '>=') left = left >= right;
    }
    return left;
  }

  evalAdd() {
    let left = this.evalUnary();
    while (this.peek()?.value === '+' || this.peek()?.value === '-') {
      const op = this.consume().value;
      const right = this.evalUnary();
      if (op === '+') {
        left = typeof left === 'string' || typeof right === 'string'
          ? `${left ?? ''}${right ?? ''}`
          : Number(left) + Number(right);
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  }

  evalUnary() {
    if (this.match('!')) {
      return !this.evalUnary();
    }
    if (this.match('-')) {
      return -Number(this.evalUnary());
    }
    return this.evalPostfix();
  }

  evalPostfix() {
    let val = this.evalPrimary();
    while (true) {
      if (this.match('.')) {
        const propTok = this.consume();
        const prop = propTok.value;
        if (this.match('(')) {
          const args = [];
          if (this.peek()?.value !== ')') {
            do {
              args.push(this.eval());
            } while (this.match(','));
          }
          if (!this.match(')')) throw new Error(`Expected ) after .${prop}(...)`);
          val = this.invokeMethod(val, prop, args);
        } else {
          val = val && typeof val === 'object' ? val[prop] : undefined;
        }
      } else if (this.match('[')) {
        const idx = this.eval();
        if (!this.match(']')) throw new Error('Expected ]');
        val = val && typeof val === 'object' ? val[idx] : undefined;
      } else if (this.match('(')) {
        // Direct function call (val is function name string from primary ident)
        const args = [];
        if (this.peek()?.value !== ')') {
          do {
            args.push(this.eval());
          } while (this.match(','));
        }
        if (!this.match(')')) throw new Error('Expected ) after function call');
        val = this.invokeGlobalFn(val, args);
      } else {
        break;
      }
    }
    return val;
  }

  evalPrimary() {
    const t = this.peek();
    if (!t) throw new Error('Unexpected end of expression');

    if (this.match('(')) {
      const inner = this.eval();
      if (!this.match(')')) throw new Error('Expected )');
      return inner;
    }

    if (this.match('[')) {
      const items = [];
      if (this.peek()?.value !== ']') {
        do {
          items.push(this.eval());
        } while (this.match(','));
      }
      if (!this.match(']')) throw new Error('Expected ]');
      return items;
    }

    this.consume();
    if (
      t.type === 'string' ||
      t.type === 'number' ||
      t.type === 'boolean' ||
      t.type === 'null'
    ) {
      return t.value;
    }
    if (t.type === 'path') {
      return this.resolveRulePath(t.value);
    }
    if (t.type === 'ident') {
      // If followed by '(', return name for invokeGlobalFn
      if (this.peek()?.value === '(') {
        return t.value;
      }
      if (Object.prototype.hasOwnProperty.call(this.ctx.vars, t.value)) {
        return this.ctx.vars[t.value];
      }
      return undefined;
    }
    throw new Error(`Unexpected token: ${JSON.stringify(t)}`);
  }

  resolveRulePath(rawPath) {
    // Interpolate $(var) segments inside `/databases/$(database)/documents/...`
    const interpolated = rawPath.replace(/\$\(([^)]+)\)/g, (_m, innerExpr) => {
      const subTokens = tokenizeRulesExpr(innerExpr);
      const subVal = new RulesExprEvaluator(subTokens, this.ctx).eval();
      return String(subVal ?? '');
    });
    const docPrefix = /^\/databases\/[^/]+\/documents\/(.+)$/.exec(interpolated);
    return docPrefix ? docPrefix[1] : interpolated;
  }

  invokeGlobalFn(name, args) {
    if (name === 'exists') {
      const docPath = args[0];
      return Boolean(this.ctx.dbDocs[docPath]);
    }
    if (name === 'get') {
      const docPath = args[0];
      const data = this.ctx.dbDocs[docPath];
      return data ? { id: docPath.split('/').pop(), data: deepClone(data) } : null;
    }
    if (name === 'getAfter') {
      const docPath = args[0];
      const data = this.ctx.dbDocs[docPath];
      return data ? { id: docPath.split('/').pop(), data: deepClone(data) } : null;
    }
    if (name === 'math') return Math;
    const fnDef = this.ctx.functions[name];
    if (!fnDef) {
      throw new Error(`Unknown Firestore rules function: ${name}`);
    }
    const localVars = { ...this.ctx.vars };
    fnDef.params.forEach((p, idx) => {
      localVars[p] = args[idx];
    });
    return evalRuleFunctionBody(fnDef.body, { ...this.ctx, vars: localVars });
  }

  invokeMethod(obj, method, args) {
    if (method === 'get' && obj && typeof obj === 'object') {
      const [key, fallback] = args;
      return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : fallback;
    }
    if (method === 'size') {
      if (typeof obj === 'string' || Array.isArray(obj)) return obj.length;
      if (obj && typeof obj === 'object') return Object.keys(obj).length;
      return 0;
    }
    if (method === 'matches' && typeof obj === 'string') {
      return new RegExp(`^(?:${args[0]})$`).test(obj);
    }
    if (method === 'keys' && obj && typeof obj === 'object') {
      return Object.keys(obj);
    }
    if (method === 'hasAny' && (Array.isArray(obj) || (obj && typeof obj === 'object'))) {
      const list = Array.isArray(obj) ? obj : Object.keys(obj);
      return Array.isArray(args[0]) && args[0].some((k) => list.includes(k));
    }
    if (method === 'hasAll' && (Array.isArray(obj) || (obj && typeof obj === 'object'))) {
      const list = Array.isArray(obj) ? obj : Object.keys(obj);
      return Array.isArray(args[0]) && args[0].every((k) => list.includes(k));
    }
    if (method === 'hasOnly' && (Array.isArray(obj) || (obj && typeof obj === 'object'))) {
      const list = Array.isArray(obj) ? obj : Object.keys(obj);
      return Array.isArray(args[0]) && list.every((k) => args[0].includes(k));
    }
    if (method === 'trim' && typeof obj === 'string') return obj.trim();
    if (method === 'lower' && typeof obj === 'string') return obj.toLowerCase();
    if (method === 'upper' && typeof obj === 'string') return obj.toUpperCase();
    return undefined;
  }
}

function evalRuleFunctionBody(body, ctx) {
  const stmts = body
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const localCtx = { ...ctx, vars: { ...ctx.vars } };
  for (const stmt of stmts) {
    if (stmt.startsWith('let ')) {
      const m = /^let\s+([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/.exec(stmt);
      if (!m) throw new Error(`Invalid let statement in rule function: ${stmt}`);
      localCtx.vars[m[1]] = new RulesExprEvaluator(
        tokenizeRulesExpr(m[2]),
        localCtx
      ).eval();
      continue;
    }
    if (stmt.startsWith('return ')) {
      const expr = stmt.slice('return '.length).trim();
      return Boolean(
        new RulesExprEvaluator(tokenizeRulesExpr(expr), localCtx).eval()
      );
    }
    // Fallback bare expression
    return Boolean(new RulesExprEvaluator(tokenizeRulesExpr(stmt), localCtx).eval());
  }
  return false;
}

function matchPathPattern(pattern, targetSegments) {
  const patSegs = pattern.split('/').filter(Boolean);
  if (patSegs.length !== targetSegments.length) return null;
  const captures = {};
  for (let i = 0; i < patSegs.length; i += 1) {
    const p = patSegs[i];
    const t = targetSegments[i];
    const varMatch = /^\{([A-Za-z_]\w*)(?:=\*\*)?\}$/.exec(p);
    if (varMatch) {
      captures[varMatch[1]] = t;
    } else if (p !== t) {
      return null;
    }
  }
  return captures;
}

function expandOpMatches(ruleOps, targetOp) {
  const set = new Set(ruleOps);
  if (set.has(targetOp)) return true;
  if ((targetOp === 'get' || targetOp === 'list' || targetOp === 'read') && set.has('read')) {
    return true;
  }
  if (
    (targetOp === 'create' ||
      targetOp === 'update' ||
      targetOp === 'delete' ||
      targetOp === 'write') &&
    set.has('write')
  ) {
    return true;
  }
  return false;
}

export function loadFirestoreRulesEvaluator(rulesPath = path.join(REPO_ROOT, 'firestore.rules')) {
  const raw = fs.readFileSync(rulesPath, 'utf8');
  const clean = stripRulesComments(raw);
  const parsedRoot = parseTopStatements(clean);

  // Locate `match /databases/{database}/documents`
  let dbNode = null;
  for (const m of parsedRoot.matches) {
    if (m.pattern.includes('/databases/')) {
      dbNode = m;
      break;
    }
    for (const sub of m.matches || []) {
      if (sub.pattern.includes('/databases/')) {
        dbNode = sub;
        break;
      }
    }
  }
  if (!dbNode) {
    throw new Error('Could not find match /databases/{database}/documents in firestore.rules');
  }

  const collectionNames = new Set(
    (dbNode.matches || []).map((m) => m.pattern.replace(/^\/+/, '').split('/')[0])
  );

  // Check for unsafe `if true` wildcards anywhere
  const unsafeWildcards = [];
  const scanAllows = (node) => {
    for (const a of node.allows || []) {
      if (a.condition.trim() === 'true') {
        unsafeWildcards.push(a.raw);
      }
    }
    for (const m of node.matches || []) scanAllows(m);
  };
  scanAllows(dbNode);

  function evaluate(op, docPath, { auth = null, resourceData = null, requestResourceData = null, dbDocs = {} } = {}) {
    const cleanPath = String(docPath || '').replace(/^\/+/, '');
    const segments = cleanPath.split('/').filter(Boolean);

    const walk = (node, remainingSegs, inheritedFns, inheritedVars) => {
      const fns = { ...inheritedFns, ...(node.functions || {}) };
      for (const m of node.matches || []) {
        const patSegs = m.pattern.replace(/^\/+/, '').split('/').filter(Boolean);
        if (remainingSegs.length < patSegs.length) continue;
        const prefixSegs = remainingSegs.slice(0, patSegs.length);
        const captures = matchPathPattern(patSegs.join('/'), prefixSegs);
        if (!captures) continue;

        const nextVars = { ...inheritedVars, ...captures };
        const nextRemaining = remainingSegs.slice(patSegs.length);

        if (nextRemaining.length === 0) {
          const ruleFns = { ...fns, ...(m.functions || {}) };
          for (const allow of m.allows || []) {
            if (!expandOpMatches(allow.ops, op)) continue;
            const ctx = {
              functions: ruleFns,
              dbDocs,
              vars: {
                ...nextVars,
                database: '(default)',
                request: {
                  auth: auth ? deepClone(auth) : null,
                  resource: requestResourceData
                    ? { data: deepClone(requestResourceData) }
                    : { data: null },
                },
                resource: resourceData
                  ? { data: deepClone(resourceData) }
                  : null,
              },
            };
            const tokens = tokenizeRulesExpr(allow.condition);
            let allowed = false;
            try {
              allowed = Boolean(new RulesExprEvaluator(tokens, ctx).eval());
            } catch {
              allowed = false;
            }
            if (allowed) {
              return { allowed: true, matchedRule: allow.raw };
            }
          }
        } else {
          const nested = walk(m, nextRemaining, fns, nextVars);
          if (nested.allowed) return nested;
        }
      }
      return { allowed: false, matchedRule: null };
    };

    return walk(dbNode, segments, { ...parsedRoot.functions, ...(dbNode.functions || {}) }, {
      database: '(default)',
    });
  }

  return {
    raw,
    collectionNames,
    unsafeWildcards,
    evaluate,
  };
}

// ---------------------------------------------------------------------------
// 6. Real Vite Build & PWA Artifact Verifier
// ---------------------------------------------------------------------------

let cachedBuildResult = null;

export function runViteBuildAndInspect({ force = false } = {}) {
  if (cachedBuildResult && !force) return cachedBuildResult;

  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const res = spawnSync(process.execPath, [viteBin, 'build'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120000,
  });

  const distDir = path.join(REPO_ROOT, 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');
  const manifestPath = path.join(distDir, 'manifest.webmanifest');
  const swPath = path.join(distDir, 'sw.js');
  const assetsDir = path.join(distDir, 'assets');

  const assetJsFiles = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir)
        .filter((f) => f.endsWith('.js'))
        .map((f) => path.join(assetsDir, f))
    : [];

  const bundleJs = assetJsFiles
    .map((fp) => fs.readFileSync(fp, 'utf8'))
    .join('\n');

  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : null;

  const result = {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    distDir,
    hasIndexHtml: fs.existsSync(indexHtmlPath),
    indexHtml: fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '',
    hasManifest: fs.existsSync(manifestPath),
    manifest,
    hasSw: fs.existsSync(swPath),
    swContent: fs.existsSync(swPath) ? fs.readFileSync(swPath, 'utf8') : '',
    assetJsFiles,
    bundleJs,
  };

  cachedBuildResult = result;
  return result;
}

// ---------------------------------------------------------------------------
// 7. Deterministic Fixture Builders
// ---------------------------------------------------------------------------

export function makeWorkoutSession({
  sessionId = 'sess-1',
  date = '2026-10-06',
  splitKey = 'push',
  splitDay = 'Push',
  exercises = [
    {
      name: 'Flat Barbell Bench Press',
      targetReps: '6-8',
      sets: [
        { setNumber: 1, weight: 100, reps: 6 },
        { setNumber: 2, weight: 100, reps: 6 },
      ],
    },
  ],
  cardio = null,
  hiddenFromFriends = false,
  updatedAt = 1700000000000,
  ...extra
} = {}) {
  return {
    sessionId,
    date,
    splitKey,
    splitDay,
    exercises,
    cardio,
    hiddenFromFriends: Boolean(hiddenFromFriends),
    updatedAt,
    ...extra,
  };
}

export function makeCardioEntry({
  id = 'cardio-1',
  date = '2026-10-06',
  type = 'Run',
  duration = 25,
  distance = 4.2,
  sessionId = null,
  updatedAt = 1700000000000,
} = {}) {
  return {
    id,
    date,
    type,
    duration,
    distance,
    ...(sessionId ? { sessionId } : {}),
    updatedAt,
  };
}

export function makeWeightEntry({
  id = 'bw-1',
  date = '2026-10-06',
  weight = 75,
  updatedAt = 1700000000000,
} = {}) {
  return { id, date, weight, updatedAt };
}

export function makeAttendanceEntry({
  id = 'att-1',
  date = '2026-10-06',
  timestamp = 1700000000000,
  updatedAt = 1700000000000,
} = {}) {
  return { id, date, timestamp, updatedAt };
}

export function makeUserState({
  userProfile = {},
  workoutHistory = [],
  cardioHistory = [],
  weightHistory = [],
  attendanceHistory = [],
  customExercises = [],
  completedSplitWeeks = [],
  activeDraft = null,
} = {}) {
  return {
    userProfile: {
      displayName: 'Alex',
      currentLevel: 2,
      currentXP: 250,
      xpToNextLevel: 400,
      streakWeeks: 2,
      unit: 'kg',
      currentWeight: 75,
      goalWeight: 78,
      goal: 'Consistent Strength Progression',
      activeSplitKey: 'preset-pplul',
      customSplit: null,
      favoriteExercises: ['Flat Barbell Bench Press', 'Barbell Squat', 'Barbell Deadlift'],
      handle: null,
      friendCode: 'CB-TEST01',
      bio: '',
      privacy: {
        hideWorkouts: false,
        hidePRs: false,
        hideCardio: false,
        hideBodyweight: false,
        hideStreak: false,
      },
      badges: [],
      ...userProfile,
    },
    workoutHistory,
    cardioHistory,
    weightHistory,
    attendanceHistory,
    customExercises,
    completedSplitWeeks,
    activeDraft,
  };
}

export function makePublicProfile({
  uid = 'u2',
  displayName = 'Friend',
  handle = 'friend_user',
  friendCode = 'CB-FRND02',
  bio = 'Training consistently',
  unit = 'kg',
  currentLevel = 3,
  currentXP = 500,
  rankTier = 'Bronze Lifter',
  streakWeeks = 4,
  workoutCount = 12,
  topPRs = [],
  privacy = {},
  badges = [],
  updatedAt = 1700000000000,
} = {}) {
  return {
    uid,
    displayName,
    photoURL: null,
    handle,
    friendCode,
    bio,
    unit,
    currentLevel,
    currentXP,
    rankTier,
    streakWeeks,
    workoutCount,
    topPRs,
    privacy: {
      hideWorkouts: false,
      hidePRs: false,
      hideCardio: false,
      hideBodyweight: false,
      hideStreak: false,
      ...privacy,
    },
    badges,
    updatedAt,
  };
}
