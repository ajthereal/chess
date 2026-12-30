/* Saved data: every document is mirrored in localStorage, queued, and sent to the server when there is one.
   Browser global `Store`, or require() in node. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Store = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = 'duelchess1';
  const COLLECTIONS = ['games', 'practice', 'settings'];
  /* Fields that only make sense together with the move list they were made on. */
  const MOVE_FIELDS = ['moves', 'plies', 'clock', 'result', 'how', 'endedAt', 'undoAsk', 'drawAsk', 'review', 'lesson'];

  const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isPrefix = (a, b) => a.length <= b.length && a.every((x, i) => x === b[i]);
  /* A change to any of these is only written on top of the revision it was checked against. */
  const GUARDED = ['moves', 'result', 'undoAsk', 'drawAsk'];

  /* Would a queued change clash with `remote`? base = the move list the change was made on.
     A finished game never changes its moves or its result. */
  function moveConflict(remote, fields, base) {
    if (!remote) return false;
    if (remote.result) {
      return ('result' in fields && fields.result !== remote.result) || ('how' in fields && fields.how !== remote.how) ||
        (!!fields.moves && !same(remote.moves || [], fields.moves)) || !!fields.undoAsk || !!fields.drawAsk;
    }
    if (!fields.moves) return false;
    const theirs = remote.moves || [];
    if (same(theirs, fields.moves)) return false;
    const appending = isPrefix(base || [], fields.moves);
    if (appending) return !(isPrefix(base || [], theirs) && isPrefix(theirs, fields.moves));
    return !same(theirs, base);
  }

  function create(options) {
    const opts = options || {};
    let storage = null;
    try { storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null); } catch (e) { storage = null; }

    let data = { docs: {}, queue: {}, synced: {}, local: {} };
    try {
      const saved = storage && JSON.parse(storage.getItem(KEY));
      if (saved && typeof saved === 'object') data = Object.assign(data, saved);
    } catch (e) { /* start empty */ }

    const listeners = [];
    const timers = {}, sending = {}, retry = {};
    let db = null, seq = Date.now();
    const state = { db: 'loading', ready: false, timedOut: false, failed: false, error: '' };

    const persist = () => { try { if (storage) storage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* full or blocked */ } };
    const emit = (event) => listeners.forEach(fn => { try { fn(event); } catch (e) { console.warn(e); } });
    const collectionOf = path => path.split('/')[0];

    function enqueue(path, op, fields, base, delay) {
      const old = data.queue[path];
      let entry;
      if (op === 'delete') entry = { op };
      else if (op === 'set' || (old && old.op === 'set') || !data.synced[path]) entry = { op: 'set' };
      else {
        entry = { op: 'update', fields: Object.assign({}, old && old.fields, fields) };
        if (old && old.fields && old.fields.moves) entry.base = old.base;
        else if (fields.moves) entry.base = base;
      }
      entry.seq = ++seq;
      data.queue[path] = entry;
      persist();
      clearTimeout(timers[path]);
      timers[path] = setTimeout(() => send(path), delay || 0);
      emit({ type: 'status' });
    }

    function set(path, doc, o) {
      const old = data.docs[path];
      /* a document the server already has only ever receives the fields that changed */
      if (old && data.synced[path]) {
        const fields = {};
        for (const k of Object.keys(doc)) if (!same(doc[k], old[k])) fields[k] = doc[k];
        if (Object.keys(fields).length) update(path, fields, o);
        return;
      }
      data.docs[path] = copy(doc);
      enqueue(path, 'set', null, null, o && o.delay);
    }

    function update(path, fields, o) {
      const old = data.docs[path];
      if (!old) return;
      const base = o && o.base !== undefined ? o.base : old.moves;
      data.docs[path] = Object.assign({}, old, copy(fields));
      enqueue(path, 'update', copy(fields), copy(base), o && o.delay);
    }

    function remove(path) {
      delete data.docs[path];
      enqueue(path, 'delete', null, null, 0);
    }

    /* Give up the move-related parts of a queued change because the other device got there first. */
    function dropMoves(path, remote) {
      const entry = data.queue[path];
      if (entry && entry.op === 'set') delete data.queue[path];
      else if (entry && entry.fields) {
        MOVE_FIELDS.forEach(k => delete entry.fields[k]);
        delete entry.base;
        if (!Object.keys(entry.fields).filter(k => k !== 'updatedAt' && k !== 'seen').length) delete data.queue[path];
      }
      data.docs[path] = Object.assign({}, copy(remote), data.queue[path] && data.queue[path].fields);
      data.synced[path] = 1;
      persist();
      emit({ type: 'conflict', path });
      emit({ type: 'change', paths: [path] });
    }
    /* The other device deleted it. */
    function forgetDoc(path) {
      delete data.docs[path];
      delete data.queue[path];
      delete data.synced[path];
      persist();
      emit({ type: 'change', paths: [path] });
    }
    function later(path, ms) {
      clearTimeout(timers[path]);
      timers[path] = setTimeout(() => send(path), ms);
    }

    const clashes = {};
    async function send(path) {
      if (!db || sending[path] || !data.queue[path]) return;
      let entry = data.queue[path];
      const game = collectionOf(path) === 'games';
      sending[path] = true;
      try {
        const ref = db.doc(path);
        let ifRev = null;
        /* look before writing: a new document must not land on someone else's, and a game must not move backwards */
        if (entry.op === 'set' || (entry.op === 'update' && game && GUARDED.some(k => k in entry.fields))) {
          const snap = await ref.get();
          entry = data.queue[path];
          if (!entry || entry.op === 'delete') return;
          const remote = snap.exists ? snap.data() : null;
          if (entry.op === 'update') {
            if (!remote) { forgetDoc(path); return; }
            if (moveConflict(remote, entry.fields, entry.base)) { dropMoves(path, remote); return; }
            ifRev = snap.rev;
          } else if (remote) {
            /* settings never sent from here: what the server already has wins */
            if (!game || moveConflict(remote, data.docs[path], [])) { dropMoves(path, remote); return; }
            ifRev = snap.rev;
          } else ifRev = 0;
        }
        if (entry.op === 'delete') await ref.delete();
        else if (entry.op === 'set') {
          const sent = copy(data.docs[path]);
          await ref.set(sent, { ifRev });
          /* changes made meanwhile go as an update, so the other device's fields survive */
          const next = data.queue[path];
          if (next && next.seq !== entry.seq && next.op === 'set') {
            const fields = {};
            for (const k of Object.keys(data.docs[path])) if (!same(data.docs[path][k], sent[k])) fields[k] = copy(data.docs[path][k]);
            data.queue[path] = { op: 'update', fields, base: sent.moves, seq: next.seq };
            entry = { op: 'set', seq: entry.seq };
            later(path, 0);
          }
        }
        else {
          const fields = copy(entry.fields);
          await ref.update(fields, { ifRev });
          /* anything queued meanwhile was built on what we just sent */
          const next = data.queue[path];
          if (next && next.seq !== entry.seq && next.fields && next.fields.moves && fields.moves) next.base = fields.moves;
        }
        data.synced[path] = 1;
        if (entry.op === 'delete') delete data.synced[path];
        if (data.queue[path] && data.queue[path].seq === entry.seq) delete data.queue[path];
        retry[path] = clashes[path] = 0;
        state.failed = false;
        state.error = '';
        persist();
        emit({ type: 'sent', path });
      } catch (e) {
        const code = (e && e.code) || 'unavailable';
        if (code === 'missing') forgetDoc(path);
        else if (code === 'conflict' && (clashes[path] = (clashes[path] || 0) + 1) < 5) later(path, 0);   /* someone wrote in between: look again */
        else {
          state.failed = true;
          state.error = code;
          retry[path] = Math.min((retry[path] || 1000) * 2, 15000);
          later(path, retry[path]);
          if (code === 'full' || code === 'invalid_argument') emit({ type: 'refused', code });
        }
      } finally {
        sending[path] = false;
        emit({ type: 'status' });
        if (data.queue[path] && !retry[path]) later(path, 0);
      }
    }

    const flush = () => Object.keys(data.queue).forEach(path => { retry[path] = 0; send(path); });

    /* Merge one collection snapshot into the mirror. */
    function receive(name, snap) {
      const fromCache = !!(snap.metadata && snap.metadata.fromCache);
      const changed = [], seen = {};
      for (const d of snap.docs) {
        const path = `${name}/${d.id}`;
        let remote;
        try { remote = copy(d.data()); } catch (e) { continue; }
        if (!remote) continue;
        seen[path] = 1;
        if (opts.validate && !opts.validate(path, remote)) { emit({ type: 'invalid', path }); continue; }
        if (!fromCache) data.synced[path] = 1;
        const local = data.docs[path], pending = data.queue[path];
        let next = null;
        if (pending) {
          if (pending.op === 'delete') continue;
          if (pending.op === 'update') {
            if (!fromCache && moveConflict(remote, pending.fields, pending.base)) { dropMoves(path, remote); continue; }
            next = Object.assign(remote, pending.fields);
          } else if (local && (remote.updatedAt || 0) > (local.updatedAt || 0)) {
            delete data.queue[path];
            next = remote;
          }
        } else if (!local || !fromCache || (remote.updatedAt || 0) > (local.updatedAt || 0)) {
          next = remote;
        }
        if (next && !same(next, local)) { data.docs[path] = next; changed.push(path); }
      }
      if (!fromCache && snap.docs.length < 1000) {
        for (const path of Object.keys(data.docs)) {
          if (collectionOf(path) === name && !seen[path] && data.synced[path] && !data.queue[path]) {
            delete data.docs[path];
            delete data.synced[path];
            changed.push(path);
          }
        }
      }
      persist();
      if (changed.length) emit({ type: 'change', paths: changed });
    }

    function attach(handle) {
      db = handle;
      state.db = handle ? 'on' : 'off';
      if (!handle) { emit({ type: 'status' }); return; }
      const timeout = setTimeout(() => { if (!state.ready) { state.timedOut = true; emit({ type: 'status' }); } }, opts.timeout || 10000);
      for (const name of COLLECTIONS) {
        try {
          db.collection(name).onSnapshot(snap => {
            receive(name, snap);
            if (name === 'games' && !(snap.metadata && snap.metadata.fromCache)) {
              clearTimeout(timeout);
              state.ready = true;
              state.timedOut = false;
              emit({ type: 'status' });
            }
          }, err => {
            state.error = (err && err.code) || 'unavailable';
            state.timedOut = true;
            state.ready = false;
            emit({ type: 'status' });
          });
        } catch (e) { state.timedOut = true; }
      }
      flush();
      emit({ type: 'status' });
    }

    return {
      state,
      attach,
      /* before joining a different family: drop what came from the old one */
      forget() {
        for (const path of Object.keys(data.synced)) { delete data.docs[path]; delete data.queue[path]; }
        data.synced = {};
        persist();
      },
      set,
      update,
      remove,
      flush,
      on: fn => listeners.push(fn),
      get: path => data.docs[path],
      list: name => Object.keys(data.docs).filter(p => collectionOf(p) === name)
        .map(p => Object.assign({ id: p.slice(name.length + 1) }, data.docs[p])),
      pending: path => (path ? !!data.queue[path] : Object.keys(data.queue).length > 0),
      /* values that stay on this device */
      local: key => data.local[key],
      setLocal: (key, value) => { data.local[key] = value; persist(); }
    };
  }

  return { create, moveConflict, KEY };
});
