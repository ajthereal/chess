/* The shared game server: the same small db interface store.js uses, backed by three Supabase RPCs
   and a Realtime channel that only says "something changed". Browser global `Cloud`, or require() in node. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Cloud = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const URL_BASE = 'https://vixnqsnafiwlhqwtohoc.supabase.co';
  /* public by design: it only allows calling the three functions below, each of which needs the code */
  const KEY = 'sb_publishable_6nVNtNC2vglWGH4o7_G5Kw_ISEMzSql';
  const TIMEOUT = 12000, FAST = 4000, SLOW = 30000, HEARTBEAT = 25000;

  /* Typed text or a whole link, in any case and spacing, to the dashed form; null if it is not 12 letters and digits. */
  function normalise(text) {
    let t = String(text || '');
    const link = t.match(/#f=([^&\s]+)/i);
    if (link) t = link[1];
    t = t.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return t.length === 12 ? `${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8)}` : null;
  }

  const fail = (code, extra) => Object.assign(new Error(code), { code }, extra);
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
  const copy = x => JSON.parse(JSON.stringify(x));

  function create(code) {
    const mirror = new Map();           /* path -> {data (null = deleted), rev} */
    const listeners = [];
    let since = 0, topic = null, loaded = false, broken = false;
    let current = null, queued = null, timer = null, failures = 0, fast = false, closed = false;
    let socket = null, joined = false, beat = null, awaiting = false, attempts = 0, reconnect = null, ref = 0;
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

    async function rpc(fn, args) {
      const abort = new AbortController();
      const limit = setTimeout(() => abort.abort(), TIMEOUT);
      let out;
      try {
        const res = await fetch(`${URL_BASE}/rest/v1/rpc/${fn}`, {
          method: 'POST', signal: abort.signal, cache: 'no-store',
          headers: { apikey: KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({ p_code: code }, args))
        });
        if (!res.ok) throw fail('unavailable', { status: res.status });
        out = await res.json();
      } catch (e) { throw fail('unavailable', { status: e.status }); }
      finally { clearTimeout(limit); }
      if (out && out.error === 'bad_code') throw fail('bad_code');
      return out;
    }

    function apply(path, data, rev) {
      const old = mirror.get(path);
      if (old && old.rev >= rev) return false;
      mirror.set(path, { data: data || null, rev });
      return true;
    }

    const snapDoc = (path, entry) => {
      const data = entry && entry.data;
      return {
        id: path.slice(path.indexOf('/') + 1), exists: !!data, rev: entry ? entry.rev : 0,
        data: () => (data ? freeze(copy(data)) : undefined), metadata: { fromCache: false }
      };
    };
    function tell(l) {
      const docs = [...mirror].filter(([p, e]) => e.data && p.startsWith(l.name + '/')).map(([p, e]) => snapDoc(p, e));
      try { l.next({ docs, metadata: { fromCache: false } }); } catch (e) { console.warn(e); }
    }
    const emit = () => listeners.forEach(tell);

    function schedule() {
      clearTimeout(timer);
      if (closed || !visible()) return;
      const wait = failures ? Math.min(SLOW, 1000 * 2 ** (failures - 1)) : fast ? FAST : SLOW;
      timer = setTimeout(() => pull().catch(() => {}), wait);
    }

    async function run() {
      try {
        const out = await rpc('chess_pull', { p_since: since });
        if (!out || !Array.isArray(out.docs)) throw fail('unavailable');
        let changed = !loaded || broken;
        for (const d of out.docs) {
          if (apply(d.path, d.data, d.rev)) changed = true;
          since = Math.max(since, d.rev);
        }
        loaded = true; broken = false; failures = 0;
        if (out.topic && out.topic !== topic) { topic = out.topic; openSocket(); }
        if (changed) emit();
      } catch (e) {
        failures++; broken = true;
        listeners.forEach(l => { if (l.error) try { l.error(e); } catch (err) { console.warn(err); } });
        throw e;
      } finally { schedule(); }
    }
    /* Resolves after a pull that started after this call, so nothing is missed. */
    function pull() {
      if (!current) {
        current = run().finally(() => { current = null; });
        return current;
      }
      if (!queued) queued = current.catch(() => {}).then(() => { queued = null; return pull(); });
      return queued;
    }

    /* ---------- the "something changed" channel; play never depends on it ---------- */
    const send = (to, event, payload) => {
      try { if (socket && socket.readyState === 1) socket.send(JSON.stringify({ topic: to, event, payload, ref: String(++ref) })); }
      catch (e) { /* reconnects on close */ }
    };
    function dropSocket() {
      clearInterval(beat); clearTimeout(reconnect);
      joined = false;
      if (socket) { socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null; try { socket.close(); } catch (e) { /* gone */ } }
      socket = null;
    }
    function retrySocket() {
      dropSocket();
      if (!closed) reconnect = setTimeout(openSocket, Math.min(30000, 1000 * 2 ** attempts++));
    }
    function openSocket() {
      dropSocket();
      if (closed || !topic || typeof WebSocket === 'undefined') return;
      try { socket = new WebSocket(`${URL_BASE.replace('https', 'wss')}/realtime/v1/websocket?apikey=${KEY}&vsn=1.0.0`); }
      catch (e) { retrySocket(); return; }
      socket.onopen = () => {
        send('realtime:' + topic, 'phx_join', { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false } });
        awaiting = false;
        beat = setInterval(() => {
          if (awaiting) { retrySocket(); return; }
          awaiting = true;
          send('phoenix', 'heartbeat', {});
        }, HEARTBEAT);
      };
      socket.onmessage = e => {
        let m;
        try { m = JSON.parse(e.data); } catch (err) { return; }
        if (m.topic === 'phoenix') awaiting = false;
        else if (m.event === 'phx_reply' && !joined && m.payload && m.payload.status === 'ok') { joined = true; attempts = 0; pull().catch(() => {}); }
        else if (m.event === 'broadcast') pull().catch(() => {});
        else if (m.event === 'phx_error' || m.event === 'phx_close') retrySocket();
      };
      socket.onclose = socket.onerror = retrySocket;
    }
    const broadcast = () => { if (joined) send('realtime:' + topic, 'broadcast', { type: 'broadcast', event: 'changed', payload: {} }); };

    async function write(path, op, data, ifRev) {
      const out = await rpc('chess_write', { p_path: path, p_op: op, p_data: data, p_if_rev: ifRev === undefined ? null : ifRev });
      if (!out || !out.ok) {
        const why = (out && out.error) || 'unavailable';
        if (why === 'missing' && op === 'delete') return;
        throw fail(why, { rev: out && out.rev });
      }
      if (apply(path, op === 'delete' ? null : out.data, out.rev)) emit();
      broadcast();
    }

    function wake() {
      if (closed || !visible()) return;
      failures = 0;
      if (topic && !joined) { attempts = 0; openSocket(); }
      pull().catch(() => {});
    }
    if (typeof addEventListener === 'function') {
      addEventListener('online', wake);
      addEventListener('pageshow', wake);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake);
    }

    return {
      code,
      pull,
      setFast(on) { if (fast === !!on) return; fast = !!on; if (!current) schedule(); },
      close() { closed = true; clearTimeout(timer); dropSocket(); },
      doc: path => ({
        async get() { await pull(); return snapDoc(path, mirror.get(path)); },
        set: (data, o) => write(path, 'set', data, o && o.ifRev),
        update: (data, o) => write(path, 'update', data, o && o.ifRev),
        delete: () => write(path, 'delete', null),
        /* the lock is kept under the game's own path; it does not touch the game */
        acquire: async o => rpc('chess_lock', { p_path: path.replace(/^locks\//, 'games/'), p_holder: o.holder, p_ttl_ms: o.ttlMs })
      }),
      collection: name => ({
        onSnapshot(next, error) {
          const l = { name, next, error };
          listeners.push(l);
          if (loaded) tell(l);
          else if (!current) pull().catch(() => {});
          return () => listeners.splice(listeners.indexOf(l), 1);
        }
      })
    };
  }

  return { create, normalise };
});
