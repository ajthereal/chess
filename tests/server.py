"""A static file server, and a stand-in for the game server: the three RPCs with the same rules
(revisions, conflicts, tombstones, locks) and a tiny Phoenix-style channel, routed in Playwright."""
import json, re, secrets, threading, time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOST = re.compile(r'(https|wss)://[a-z0-9]+\.supabase\.co/')
PATH = re.compile(r'^(games|practice|settings)/[A-Za-z0-9_-]{1,80}$')
ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def new_code():
    return '-'.join(''.join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3))


class Family:
    def __init__(self):
        self.code, self.topic = new_code(), 'family-' + secrets.token_hex(6)
        self.rev, self.docs, self.locks, self.writes = 0, {}, {}, []   # path -> [data|None, rev]

    def get(self, path):
        entry = self.docs.get(path)
        return entry[0] if entry else None

    def games(self):
        return {p[6:]: d for p, (d, _) in self.docs.items() if p.startswith('games/') and d}


class Server:
    def __init__(self):
        self.families, self.sockets, self.calls = {}, [], []

    def family(self):
        f = Family()
        self.families[f.code] = f
        return f

    # ---------- RPCs ----------
    def rpc(self, fn, a):
        self.calls.append(fn)
        f = self.families.get(a.get('p_code'))
        if not f:
            return {'error': 'bad_code'}
        if fn == 'chess_pull':
            docs = [{'path': p, 'data': d, 'rev': r} for p, (d, r) in f.docs.items() if r > a['p_since']]
            return {'topic': f.topic, 'docs': sorted(docs, key=lambda x: x['rev'])}
        path = a.get('p_path', '')
        if not PATH.match(path):
            return {'error': 'invalid_argument'}
        if fn == 'chess_lock':
            holder, expires = f.locks.get(path, (None, 0))
            if holder not in (None, a['p_holder']) and expires > time.time():
                return {'acquired': False}
            f.locks[path] = (a['p_holder'], time.time() + a['p_ttl_ms'] / 1000)
            return {'acquired': True}
        op, data, if_rev = a['p_op'], a.get('p_data'), a.get('p_if_rev')
        old, rev = f.docs.get(path, [None, 0])
        exists = old is not None
        if if_rev is not None and ((if_rev == 0 and exists) or (if_rev != 0 and (not exists or rev != if_rev))):
            return {'error': 'conflict', 'data': old, 'rev': rev}
        if op in ('update', 'delete') and not exists:
            return {'error': 'missing'}
        if data is not None and len(json.dumps(data)) > 200_000:
            return {'error': 'full'}
        new = None if op == 'delete' else dict(old, **data) if op == 'update' else data
        f.rev += 1
        f.docs[path] = [new, f.rev]
        f.writes.append((op, path, sorted(data) if data else None))
        self.changed(f.topic)
        return {'ok': True, 'rev': f.rev, 'data': new}

    # ---------- the channel ---------
    def changed(self, topic, sender=None):
        frame = json.dumps({'topic': 'realtime:' + topic, 'event': 'broadcast', 'ref': None,
                            'payload': {'type': 'broadcast', 'event': 'changed', 'payload': {}}})
        for s in list(self.sockets):
            if s['topic'] == topic and s['ws'] is not sender:
                try:
                    s['ws'].send(frame)
                except Exception:
                    self.sockets.remove(s)

    def socket(self, ctx_state, ws):
        if ctx_state['down'] or ctx_state['nosocket']:
            ws.on_message(lambda raw: None)   # open but dead (closing from inside the handler hangs Playwright)
            return
        entry = {'ws': ws, 'topic': None, 'ctx': ctx_state}
        self.sockets.append(entry)

        def message(raw):
            if ctx_state['down'] or entry not in self.sockets:
                return
            m = json.loads(raw)
            reply = {'topic': m['topic'], 'event': 'phx_reply', 'ref': m.get('ref'), 'payload': {'status': 'ok', 'response': {}}}
            if m['event'] == 'phx_join':
                entry['topic'] = m['topic'].split(':', 1)[1]
                ctx_state['joins'] += 1
                ws.send(json.dumps(reply))
            elif m['event'] == 'heartbeat':
                ws.send(json.dumps(reply))
            elif m['event'] == 'broadcast':
                self.changed(entry['topic'], ws)
        ws.on_message(message)

    # ---------- wiring into a browser context ----------
    def attach(self, context):
        """Returns switches: set down=True to cut this device off, nosocket=True to leave only polling."""
        state = {'down': False, 'nosocket': False, 'joins': 0, 'keys': set()}

        def http(route):
            if state['down']:
                return route.abort('internetdisconnected')
            request = route.request
            headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST,OPTIONS'}
            if request.method == 'OPTIONS':
                return route.fulfill(status=204, headers=headers)
            state['keys'].add((request.headers.get('apikey'), request.headers.get('authorization')))
            out = self.rpc(request.url.rsplit('/', 1)[1], json.loads(request.post_data))
            route.fulfill(status=200, headers=headers, content_type='application/json', body=json.dumps(out))
        context.route(HOST, http)
        context.route_web_socket(HOST, lambda ws: self.socket(state, ws))
        return state

    def cut(self, state):
        state['down'] = True
        self.sockets = [s for s in self.sockets if s['ctx'] is not state]


class Static(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{'.webmanifest': 'application/manifest+json', '.js': 'application/javascript'})

    def log_message(self, *args):
        pass


def start(directory=ROOT):
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=str(directory)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
