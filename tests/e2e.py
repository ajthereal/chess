"""python3 tests/e2e.py [gate|table|apart|offline|lessons|public|wizard|computer|all]"""
import os, faulthandler, json, re, shutil, sys, tempfile, traceback
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import server

ROOT = server.ROOT
SHOTS = ROOT / 'shots'
PUBLISH = ['index.html', 'chess.js', 'coach.js', 'store.js', 'cloud.js', 'pieces.js', 'wizard.js', 'three.min.js', 'stockfish.js', 'sw.js', 'manifest.webmanifest', 'README.md', 'CLAUDE.md',
           'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'fonts/lilita-one-latin-400-normal.woff2',
           'fonts/nunito-latin-600-normal.woff2', 'fonts/nunito-latin-800-normal.woff2', 'licenses/stockfish-GPLv3.txt', 'licenses/fonts-OFL.txt', 'licenses/three-MIT.txt']
srv = server.start()
ORIGIN = f'http://127.0.0.1:{srv.server_address[1]}'
BASE = ORIGIN + '/index.html'
errors, passed, failed, outside = [], [], [], []
expect.set_options(timeout=15000)


def sq(name):
    return (8 - int(name[1])) * 8 + 'abcdefgh'.index(name[0])


def new_page(browser, mock, label, size=(820, 1180), local=None, url=BASE, sw=False, agent=None):
    """local: items put into localStorage before the first load."""
    ctx = browser.new_context(viewport={'width': size[0], 'height': size[1]}, has_touch=True,
                              service_workers='allow' if sw else 'block', **({'user_agent': agent} if agent else {}))
    switches = mock.attach(ctx)
    if local:
        ctx.add_init_script(f"if(!sessionStorage.getItem('seeded')){{for(const [k,v] of Object.entries({json.dumps(local)}))localStorage.setItem(k,v);sessionStorage.setItem('seeded',1)}}")
    page = ctx.new_page()
    page.on('console', lambda m: m.type == 'error' and errors.append(f'{label}: {m.text}'))
    page.on('pageerror', lambda e: errors.append(f'{label}: {e}'))
    page.on('request', lambda r: None if r.url.startswith('http://127.0.0.1') or server.HOST.match(r.url) or r.url.startswith(('data:', 'blob:')) else outside.append(r.url))
    page.goto(url)
    return ctx, page, switches


def joined(mock, family, side):
    return {'duelchess.code': family.code, 'duelchess1': json.dumps({'docs': {}, 'queue': {}, 'synced': {}, 'local': {'device': side}})}


def shot(page, name):
    page.evaluate('document.fonts.ready')
    page.wait_for_timeout(350)
    size = page.viewport_size
    page.screenshot(path=str(SHOTS / f"{name}-{size['width']}x{size['height']}.png"))


def shots_all(page, name):
    old = page.viewport_size
    for w, h in [(820, 1180), (1180, 820), (390, 844)]:
        page.set_viewport_size({'width': w, 'height': h})
        page.wait_for_timeout(250)
        shot(page, name)
        over = page.evaluate('document.documentElement.scrollWidth - innerWidth')
        assert over <= 0, f'{name} {w}: sideways scroll {over}'
    page.set_viewport_size(old)


def tap(page, a, b=None, scope='#boardbox'):
    page.click(f'{scope} .sq[data-sq="{sq(a)}"]')
    if b:
        page.click(f'{scope} .sq[data-sq="{sq(b)}"]')


def piece(page, square, scope='#boardbox'):
    loc = page.locator(f'{scope} .pc[data-sq="{square}"]:not(.pop)')
    return loc.get_attribute('data-piece') if loc.count() else ''


def moves(page, *seq):
    for m in seq:
        tap(page, m[:2], m[2:4])
        page.wait_for_timeout(60)


def act(page, name, scope=''):
    page.locator(f'{scope} [data-act="{name}"]:visible').first.click()


def pick(page, key, value):
    page.click(f'#sheet [data-key="{key}"][data-value="{value}"]')


def state(page):
    return page.evaluate("JSON.parse(localStorage.getItem('duelchess1'))")


def games(page):
    return {p[6:]: d for p, d in state(page)['docs'].items() if p.startswith('games/')}


def until(page, what, test, seconds=20):
    for _ in range(int(seconds * 10)):
        if test():
            return
        page.wait_for_timeout(100)
    raise AssertionError('never happened: ' + what)


def check(name, fn):
    try:
        fn()
        passed.append(name)
        print('PASS', name, flush=True)
    except Exception as e:
        failed.append(name)
        print('FAIL', name, '->', str(e).split('\n')[0][:300], flush=True)
        traceback.print_exc(limit=3)


def home(page):
    page.goto(BASE)
    expect(page.locator('#s-home')).to_be_visible()


def open_sheet(page):
    expect(page.locator('#s-home')).to_be_visible()
    (page.locator('#bNew') if page.locator('#bNew').is_visible() else page.locator('#bPlay')).click()


def new_game(page, where='table', white=None, tc=None):
    if page.locator('#s-home:visible').count() == 0:
        home(page)
    open_sheet(page)
    pick(page, 'where', where)
    if white:
        pick(page, 'white', white)
    if tc is not None:
        pick(page, 'min', tc)
    act(page, 'start', '#sheet')


def resign(page, side):
    act(page, 'menu', '#s-play')
    button = page.locator(f'#sheet [data-do="resign"][data-p="{side}"]')
    button.click()
    expect(button).to_have_text('Tap again to resign')
    button.click()


# ---------------------------------------------------------------- first run
def gate(browser):
    mock = server.Server()
    family = mock.family()

    def wrong_then_right():
        ctx, page, switches = new_page(browser, mock, 'gate', size=(390, 844))
        expect(page.locator('#s-gate')).to_contain_text('Enter your family code')
        shots_all(page, 'gate-code')
        page.fill('#code', 'nope')
        act(page, 'submitCode', '#s-gate')
        expect(page.locator('.err')).to_have_text("That code didn't match. Check it and try again.")
        page.fill('#code', server.new_code())
        page.press('#code', 'Enter')
        expect(page.locator('.err')).to_have_text("That code didn't match. Check it and try again.")
        shot(page, 'gate-wrong')
        switches['down'] = True
        page.fill('#code', family.code)
        act(page, 'submitCode', '#s-gate')
        expect(page.locator('.err')).to_have_text("Can't reach the game server. Check the internet.")
        switches['down'] = False
        page.fill('#code', '  ' + family.code.lower().replace('-', ' ') + ' ')
        act(page, 'submitCode', '#s-gate')
        expect(page.locator('#s-gate')).to_contain_text('Who plays on this device?')
        shots_all(page, 'gate-who')
        assert page.url.endswith('#f=' + family.code), page.url
        page.click('[data-act="seat"][data-p="coral"]')
        expect(page.locator('#s-home')).to_be_visible()
        page.reload()
        expect(page.locator('#s-home')).to_be_visible()
        assert state(page)['local']['device'] == 'coral'
        assert switches['keys'] == {(next(iter(switches['keys']))[0], None)}, 'key in apikey only'
        ctx.close()

    def link():
        ctx, page, _ = new_page(browser, mock, 'link', url=BASE + '#f=' + family.code.replace('-', '').lower())
        expect(page.locator('#s-gate')).to_contain_text('Who plays on this device?')
        page.click('[data-act="seat"][data-p="both"]')
        expect(page.locator('#s-home')).to_be_visible()
        assert page.url.endswith('#f=' + family.code)
        # Back walks through the screens and the address keeps the code
        act(page, 'games', '#s-home')
        expect(page.locator('#s-page')).to_be_visible()
        assert page.url.endswith('#f=' + family.code)
        page.go_back()
        expect(page.locator('#s-home')).to_be_visible()
        assert page.url.endswith('#f=' + family.code)
        ctx.close()

    def bad_link():
        ctx, page, _ = new_page(browser, mock, 'badlink', url=BASE + '#f=' + server.new_code())
        expect(page.locator('.err')).to_have_text("That code didn't match. Check it and try again.")
        ctx.close()

    def ios_hint():
        ctx, page, _ = new_page(browser, mock, 'ios', size=(390, 844), local=joined(mock, family, 'blue'),
                                agent='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')
        expect(page.locator('#hint')).to_contain_text('Tap Share, then Add to Home Screen.')
        shot(page, 'home-ios-hint')
        act(page, 'hideHint', '#hint')
        page.reload()
        expect(page.locator('#s-home')).to_be_visible()
        expect(page.locator('#hint')).to_be_hidden()
        ctx.close()

    def local_then_code():
        fresh = mock.family()
        ctx, page, _ = new_page(browser, mock, 'local', size=(390, 844))
        act(page, 'local', '#s-gate')
        expect(page.locator('#save')).to_have_text('Saved on this device only')
        act(page, 'play', '#s-home')
        expect(page.locator('#sheet [data-value="apart"]')).to_be_disabled()
        expect(page.locator('#sheet')).to_contain_text('Playing apart needs the family code on this device')
        shot(page, 'newgame-nocode')
        pick(page, 'white', 'blue')
        pick(page, 'min', 0)
        act(page, 'start', '#sheet')
        moves(page, 'f2f3', 'e7e5', 'g2g4', 'd8h4')
        expect(page.locator('#result h2').first).to_have_text('Coral wins by checkmate!')
        act(page, 'home', '#result [data-for="blue"]')
        act(page, 'settings', '#s-home')
        shot(page, 'menu')
        act(page, 'names', '#sheet')
        page.fill('#name-blue', 'Rook <b>')
        page.fill('#name-coral', 'Comet')
        pick(page, 'usual', 'coral')
        shot(page, 'names')
        act(page, 'saveNames', '#sheet')
        expect(page.locator('#nameCoral')).to_have_text('Comet')
        expect(page.locator('#nameBlue')).to_have_text('Rook b')
        act(page, 'play', '#s-home')
        pick(page, 'min', 5)
        expect(page.locator('#sheet')).to_contain_text('Give Rook b more time')
        act(page, 'close', '#sheet')
        assert not fresh.docs
        act(page, 'settings', '#s-home')
        act(page, 'addCode', '#sheet')
        page.fill('#code', fresh.code)
        act(page, 'submitCode', '#s-gate')
        page.click('[data-act="seat"][data-p="both"]')
        until(page, 'upload', lambda: len(fresh.games()) == 1 and fresh.get('settings/family'))
        assert list(fresh.games().values())[0]['result'] == 'coral'
        assert fresh.get('settings/family')['names']['coral'] == 'Comet'
        expect(page.locator('#save')).to_have_text('Saved')
        act(page, 'settings', '#s-home')
        act(page, 'copyLink', '#sheet')
        expect(page.locator('#link')).to_have_value(BASE + '#f=' + fresh.code)
        ctx.close()

    check('gate: wrong code, no server, forgiving entry, who plays', wrong_then_right)
    check('gate: link code, Back keeps the code in the address', link)
    check('gate: wrong link code', bad_link)
    check('gate: iOS Home Screen hint', ios_hint)
    check('gate: play without a code, then add it and upload', local_then_code)
    errors[:] = [e for e in errors if not (e.startswith('gate:') and 'ERR_INTERNET_DISCONNECTED' in e)]   # the cut-off step


# ---------------------------------------------------------------- one table
def table(browser):
    mock = server.Server()
    family = mock.family()
    ctx, page, _ = new_page(browser, mock, 'table', local=joined(mock, family, 'both'))

    def home_and_sheet():
        expect(page.locator('#fact')).to_have_text('Your first finished game goes on the board')
        shots_all(page, 'home-empty')
        for name in ['games', 'lessons']:
            act(page, name, '#s-home')
            shot(page, name + '-empty')
            act(page, 'home', '#s-page')
        act(page, 'play', '#s-home')
        expect(page.locator('#sheet [data-value="table"]')).to_have_attribute('aria-pressed', 'true')
        shots_all(page, 'newgame')
        page.set_viewport_size({'width': 390, 'height': 844})
        assert page.evaluate('[...document.querySelectorAll("#sheet .seg button")].every(b => b.scrollWidth <= b.clientWidth)'), 'a choice overflows its pill'
        page.set_viewport_size({'width': 820, 'height': 1180})
        pick(page, 'white', 'blue')
        pick(page, 'min', 10)
        pick(page, 'extra', 5)
        act(page, 'start', '#sheet')
        expect(page.locator('#p-bot [data-clock="blue"]')).to_have_text('10:00')
        expect(page.locator('#p-top [data-clock="coral"]')).to_have_text('15:00')
        assert 'rot' in page.get_attribute('#p-top', 'class')
        assert page.locator('#boardbox .pc.turned').count() == 16

    def play_to_mate():
        moves(page, 'e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4')
        expect(page.locator('#p-top')).to_contain_text('Your move')
        tap(page, 'g8')
        assert page.locator('#boardbox .sq.t').count() == 3
        assert page.locator('#p-top .moves').count() == 1 and page.locator('[data-act="moves"]').count() == 0, 'move list shown on an iPad'
        shots_all(page, 'play')
        tap(page, 'g8', 'f6')
        page.wait_for_timeout(100)
        a = page.locator(f'#boardbox .sq[data-sq="{sq("h5")}"]').bounding_box()
        b = page.locator(f'#boardbox .sq[data-sq="{sq("f7")}"]').bounding_box()
        page.mouse.move(a['x'] + 20, a['y'] + 20)
        page.mouse.down()
        page.mouse.move(b['x'] + 20, b['y'] + 20, steps=8)
        page.mouse.up()
        expect(page.locator('#result .rhalf')).to_have_count(2)
        expect(page.locator('#result h2').first).to_have_text('Blue wins by checkmate!')
        page.wait_for_timeout(2700)
        expect(page.locator('#result [data-king]')).to_have_count(1)
        shots_all(page, 'result')

    def lesson_and_puzzle():
        act(page, 'lesson', '#result [data-for="blue"]')
        expect(page.locator('[data-section="coral"] .puzzlebtn').first).to_be_visible(timeout=90000)
        expect(page.locator('[data-section="coral"] [data-part="work"]')).to_contain_text('moved your knight to f6 (Nf6)')
        shots_all(page, 'lesson')
        page.locator('#s-page').evaluate('e => e.scrollTop = 99999')
        shot(page, 'lesson-bottom')
        act(page, 'answer', '#s-page')
        expect(page.locator('#answer')).not_to_be_empty()
        game_id, g = list(games(page).items())[0]
        m = [x for x in g['review']['moments'] if x['side'] == 'b'][-1]
        page.locator(f'[data-section="coral"] [data-act="puzzle"][data-ply="{m["ply"]}"]').click()
        expect(page.locator('#s-page')).to_contain_text('Black to move')
        assert 'a7a6' not in m['good']
        tap(page, 'a7', 'a6', '#zboard')
        expect(page.locator('#pmsg')).to_contain_text('Try again', timeout=40000)
        act(page, 'hint', '#s-page')
        shots_all(page, 'puzzle')
        good = m['good'][0]
        tap(page, good[:2], good[2:4], '#zboard')
        expect(page.locator('#pmsg')).to_contain_text('★')
        shot(page, 'puzzle-solved')
        saved = state(page)['docs'][f"practice/{game_id}-{m['ply']}"]
        assert saved['solvedAt'] and saved['tries'] == 2 and saved['hints'] == 1, saved
        act(page, 'puzzleBack', '#s-page')
        expect(page.locator('[data-section="coral"]')).to_contain_text('Solved')
        act(page, 'lessons', '#s-page')
        shots_all(page, 'lessons')

    def record():
        home(page)
        expect(page.locator('#scoreBlue')).to_have_text('1')
        shots_all(page, 'home-data')
        for _ in range(3):
            page.wait_for_timeout(6100)
            assert not re.search('Longest|Fastest', page.inner_text('#fact')), 'nothing to compare after one game'
        act(page, 'games', '#s-home')
        expect(page.locator('.gamerow')).to_have_count(1)
        expect(page.locator('.gamerow')).to_contain_text('Blue won by checkmate')
        shots_all(page, 'games')
        page.click('.gamerow')
        expect(page.locator('#evalbar')).to_be_visible()
        act(page, 'first', '#s-page')
        act(page, 'next', '#s-page')
        expect(page.locator('#rsay')).to_contain_text('Pawn to e4')
        page.locator('.marks button').first.click()
        shots_all(page, 'review')
        page.set_viewport_size({'width': 390, 'height': 844})
        expect(page.locator('#rboard .co').first).to_be_hidden()
        expect(page.locator('#rboard .edge.files')).to_be_visible()
        page.set_viewport_size({'width': 820, 'height': 1180})
        expect(page.locator('#rboard .co').first).to_be_visible()
        page.fill('#note', 'Watch f7 <b>x</b>')
        page.wait_for_timeout(2500)
        home(page)
        act(page, 'games', '#s-home')
        page.click('.gamerow')
        expect(page.locator('#note')).to_have_value('Watch f7 <b>x</b>')
        until(page, 'server copy', lambda: any(d['result'] == 'blue' and d['review'] and d['note'] for d in family.games().values()))

    def hand_written_notes():
        game_id = list(family.games())[0]
        mock.rpc('chess_write', {'p_code': family.code, 'p_path': 'games/' + game_id, 'p_op': 'update', 'p_if_rev': None,
                                   'p_data': {'lesson': {'plies': 7, 'notes': {'headline': 'Written by hand', 'coral': {'work': 'Guard the f7 square.'}}}}})
        mock.changed(family.topic)
        page.wait_for_timeout(600)
        act(page, 'lesson', '#s-page')
        expect(page.locator('#s-page')).to_contain_text('Written by hand')
        expect(page.locator('[data-section="coral"] [data-part="work"]')).to_have_text('Guard the f7 square.')

    def continue_after_reload():
        home(page)
        new_game(page, white='blue', tc=5)
        moves(page, 'd2d4', 'd7d5', 'c2c4', 'e7e6')
        page.wait_for_timeout(2200)
        home(page)
        expect(page.locator('#bPlay')).to_have_text('Continue game')
        act(page, 'play', '#s-home')
        assert piece(page, 'c4') == 'P'
        expect(page.locator('[data-act="pause"]')).to_have_text('Resume')
        tap(page, 'b1', 'c3')
        assert piece(page, 'b1') == 'N', 'no moving while paused'
        act(page, 'pause', '#s-play')
        tap(page, 'b1', 'c3')
        assert piece(page, 'c3') == 'N'
        act(page, 'undo', '#s-play')
        assert piece(page, 'b1') == 'N' and not piece(page, 'c3')

    def resign_draw_delete():
        other, second, _ = new_page(browser, mock, 'table2', local=joined(mock, family, 'both'))
        resign(page, 'coral')
        expect(page.locator('#result h2').first).to_have_text('Blue wins by resignation!')
        act(page, 'rematch', '#result [data-for="blue"]')
        assert piece(page, 'e2') == 'P'
        moves(page, 'e2e4', 'e7e5')
        act(page, 'menu', '#s-play')
        page.click('#sheet [data-do="draw"]')
        page.click('#sheet [data-do="draw"]')
        expect(page.locator('#result h2').first).to_contain_text('draw by agreement')
        page.wait_for_timeout(2700)
        shot(page, 'result-draw')
        act(page, 'home', '#result [data-for="blue"]')
        expect(page.locator('#draws')).to_have_text('1 draw')
        expect(page.locator('#scoreBlue')).to_have_text('2')
        act(second, 'games', '#s-home')
        expect(second.locator('.gamerow')).to_have_count(3)
        act(page, 'games', '#s-home')
        page.click('[data-filter="draw"]')
        expect(page.locator('.gamerow')).to_have_count(1)
        page.click('.gamerow')
        d = page.locator('[data-do="delete"]')
        d.click()
        d.click()
        page.click('[data-filter="all"]')
        expect(page.locator('.gamerow')).to_have_count(2)
        expect(second.locator('.gamerow')).to_have_count(2)
        assert len(family.games()) == 2
        other.close()

    def coral_white_and_promotion():
        home(page)
        new_game(page, white='coral', tc=0)
        e2 = page.locator(f'#boardbox .sq[data-sq="{sq("e2")}"]').bounding_box()
        e7 = page.locator(f'#boardbox .sq[data-sq="{sq("e7")}"]').bounding_box()
        assert e2['y'] < e7['y'], "coral's white pawns are at the top"
        assert 'turn' in page.get_attribute('#p-top', 'class')
        moves(page, 'a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'b8c6')
        shots_all(page, 'play-captures')
        tap(page, 'b7', 'a8')
        expect(page.locator('#sheet')).to_contain_text('Choose a piece')
        assert 'rot' in page.get_attribute('#sheet', 'class')
        shot(page, 'promotion')
        page.click('#sheet [data-uci="b7a8q"]')
        assert piece(page, 'a8') == 'Q'

    def engine_missing():
        other, p, _ = new_page(browser, mock, 'noengine', local=joined(mock, mock.family(), 'both'))
        other.route('**/stockfish.js', lambda r: r.fulfill(content_type='application/javascript', body='throw new Error("no engine")'))
        before = len(errors)
        new_game(p, white='blue', tc=0)
        moves(p, 'f2f3', 'e7e5', 'g2g4', 'd8h4')
        act(p, 'lesson', '#result [data-for="blue"]')
        expect(p.locator('#s-page')).to_contain_text("The move checker didn't start on this device", timeout=40000)
        expect(p.locator('[data-act="retryAnalysis"]')).to_be_visible()
        del errors[before:]   # the deliberately broken worker reports itself
        other.close()

    check('table: empty home and new game sheet', home_and_sheet)
    check('table: blunder, drag to mate, result', play_to_mate)
    check('table: lesson, puzzle wrong then right', lesson_and_puzzle)
    check('table: record, review, note, reload', record)
    check('table: hand written lesson notes win', hand_written_notes)
    check('table: continue after reload, pause, undo', continue_after_reload)
    check('table: resign, rematch, draw, delete reaches the other device', resign_draw_delete)
    check('table: coral as White, captures, promotion', coral_white_and_promotion)
    check('table: engine fails with a message and Try again', engine_missing)
    ctx.close()


# ---------------------------------------------------------------- two devices
def apart(browser):
    mock = server.Server()
    family = mock.family()
    actx, a, asw = new_page(browser, mock, 'blue', size=(390, 844), local=joined(mock, family, 'blue'))
    bctx, b, bsw = new_page(browser, mock, 'coral', local=joined(mock, family, 'coral'))

    def doc():
        return max(family.games().values(), key=lambda d: d['startedAt'])

    def both(square, value):
        for p in (a, b):
            expect(p.locator(f'#boardbox .pc[data-sq="{square}"]:not(.pop)')).to_have_attribute('data-piece', value)

    def start(white='blue', tc=None):
        home(a)
        open_sheet(a)
        expect(a.locator('#sheet [data-value="apart"]')).to_have_attribute('aria-pressed', 'true')
        pick(a, 'white', white)
        if tc is not None:
            pick(a, 'min', tc)
        act(a, 'start', '#sheet')

    def start_and_join():
        home(b)
        start()
        expect(b.locator('#banner')).to_contain_text('Blue started a game with you')
        shot(b, 'apart-banner')
        act(b, 'join', '#banner')
        expect(b.locator('#s-play')).to_be_visible()
        until(b, 'join recorded', lambda: 'coral' in doc()['seen'])
        y = lambda p, name: p.locator(f'#boardbox .sq[data-sq="{sq(name)}"]').bounding_box()['y']
        assert y(a, 'e2') > y(a, 'e7') and y(b, 'e7') > y(b, 'e2'), 'own pieces at the bottom'
        assert a.locator('.pc.turned, .panel.rot').count() == 0 and b.locator('.pc.turned, .panel.rot').count() == 0

    def wrong_side():
        tap(b, 'e7', 'e5')
        expect(b.locator('#toast')).to_have_text('Waiting for Blue')
        assert piece(b, 'e7') == 'p' and doc()['moves'] == []

    def alternate():
        moves(a, 'e2e4')
        both('e4', 'P')
        expect(b).to_have_title('Your move')
        moves(b, 'e7e5')
        both('e5', 'p')
        expect(a).to_have_title('Your move')
        assert doc()['moves'] == ['e2e4', 'e7e5']
        assert asw['joins'] and bsw['joins'], 'channel joined'

    def phrases():
        a.click('[data-text="Nice move"]')
        expect(b.locator('.bubble')).to_have_text('Nice move')
        shot(a, 'apart-play')
        shot(b, 'apart-play')

    def take_back():
        act(b, 'askUndo', '#s-play')
        expect(a.locator('.ask')).to_contain_text('Coral wants to take back a move')
        shot(a, 'apart-ask')
        q, yes, no = (a.locator(f'.ask {x}').bounding_box() for x in ('span', '[data-act="allow"]', '[data-act="refuse"]'))
        assert yes['y'] >= q['y'] + q['height'] and yes['y'] == no['y'] and abs(yes['width'] - no['width']) < 2, (q, yes, no)
        act(a, 'refuse', '#s-play')
        expect(b.locator('#toast')).to_have_text('Not this time')
        assert doc()['moves'] == ['e2e4', 'e7e5']
        act(b, 'askUndo', '#s-play')
        act(a, 'allow', '#s-play')
        both('e7', 'p')
        assert doc()['moves'] == ['e2e4'] and doc()['undoAsk'] is None
        moves(b, 'e7e5')
        both('e5', 'p')

    def draw_offer():
        act(a, 'menu', '#s-play')
        act(a, 'offerDraw', '#sheet')
        expect(b.locator('.ask')).to_contain_text('Blue offers a draw')
        act(b, 'declineDraw', '#s-play')
        expect(a.locator('#toast')).to_have_text('Draw declined')
        assert doc()['result'] is None

    def polling_only():
        for s in (asw, bsw):
            s['nosocket'] = True
        mock.cut(asw), mock.cut(bsw)
        asw['down'] = bsw['down'] = False
        joins = asw['joins'] + bsw['joins']
        moves(a, 'g1f3')
        both('f3', 'N')
        moves(b, 'b8c6')
        both('c6', 'n')
        assert asw['joins'] + bsw['joins'] == joins, 'no channel'
        for s in (asw, bsw):
            s['nosocket'] = False

    def server_down():
        mock.cut(asw)
        moves(a, 'd1e2')
        expect(a.locator('#net')).to_have_text('Not sent yet, trying again')
        b.wait_for_timeout(800)
        assert len(doc()['moves']) == 4
        shot(a, 'apart-offline')
        asw['down'] = False
        both('e2', 'Q')
        assert doc()['moves'] == ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd1e2'], doc()['moves']
        expect(a.locator('#net')).to_have_text('Move sent')

    def reload():
        moves(b, 'g8f6')
        both('f6', 'n')
        b.reload()
        expect(b.locator('#s-home')).to_be_visible()
        expect(b.locator('#bPlay')).to_have_text('Waiting for Blue')
        moves(a, 'd2d3')
        expect(b.locator('#bPlay')).to_have_text('Your move')
        shot(b, 'apart-home')
        act(b, 'play', '#s-home')
        both('d3', 'P')

    def resign_offline_finished():
        # blue resigns with no connection while coral is about to mate: the checkmate must stand
        home(b)
        start('blue')
        act(b, 'join', '#banner')
        moves(a, 'f2f3')
        both('f3', 'P')
        moves(b, 'e7e5')
        both('e5', 'p')
        moves(a, 'g2g4')
        both('g4', 'P')
        mock.cut(asw)
        resign(a, 'blue')
        expect(a.locator('#result h2')).to_have_text('Coral wins by resignation!')
        moves(b, 'd8h4')
        expect(b.locator('#result h2')).to_have_text('Coral wins by checkmate!')
        until(b, 'mate saved', lambda: doc()['result'] == 'coral')
        asw['down'] = False
        expect(a.locator('#result h2')).to_have_text('Coral wins by checkmate!', timeout=40000)
        a.wait_for_timeout(1500)
        assert doc()['how'] == 'checkmate' and len(doc()['moves']) == 4, doc()

    def resign_offline_other_winner():
        # both finish it differently: whoever reaches the server first is kept
        home(b)
        start('blue')
        act(b, 'join', '#banner')
        moves(a, 'e2e4')
        both('e4', 'P')
        mock.cut(asw)
        resign(a, 'blue')
        resign(b, 'coral')
        until(b, 'coral resigned', lambda: doc()['result'] == 'blue')
        asw['down'] = False
        expect(a.locator('#result h2')).to_have_text('Blue wins by resignation!', timeout=40000)
        a.wait_for_timeout(1500)
        assert doc()['result'] == 'blue'

    def mate_and_lesson():
        home(b)
        start('blue')
        act(b, 'join', '#banner')
        for i, m in enumerate(['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7']):
            moves(b if i % 2 else a, m)
            (b if i % 2 == 0 else a).wait_for_function(f"(() => {{ const d = JSON.parse(localStorage.getItem('duelchess1')).docs; return Object.entries(d).some(([k, g]) => k.startsWith('games/') && g.moves.length === {i + 1} && g.moves[{i}] === '{m}'); }})()")
        for p in (a, b):
            expect(p.locator('#result h2')).to_have_text('Blue wins by checkmate!')
            expect(p.locator('#result .rhalf')).to_have_count(1)
            assert p.locator('#result .rot').count() == 0
        a.wait_for_timeout(2700)
        shot(a, 'apart-result')
        act(b, 'lesson', '#result')
        act(a, 'lesson', '#result')
        for p in (b, a):
            expect(p.locator('[data-section="coral"] .puzzlebtn').first).to_be_visible(timeout=90000)
        home(a)
        act(a, 'games', '#s-home')
        expect(a.locator('.gamerow').first).to_contain_text('Apart')

    def draw_accept():
        home(b)
        start('blue')
        act(b, 'join', '#banner')
        moves(a, 'e2e4')
        both('e4', 'P')
        act(a, 'menu', '#s-play')
        act(a, 'offerDraw', '#sheet')
        act(b, 'acceptDraw', '#s-play')
        for p in (a, b):
            expect(p.locator('#result h2')).to_contain_text('draw by agreement')
        until(b, 'draw saved', lambda: doc()['result'] == 'draw')

    def convert_and_clock():
        home(a)
        new_game(a, 'table', white='blue', tc=0)
        moves(a, 'c2c4')
        act(a, 'menu', '#s-play')
        act(a, 'toApart', '#sheet')
        expect(a.locator('#net')).to_be_visible()
        home(b)
        act(b, 'join', '#banner')
        moves(b, 'e7e5')
        both('e5', 'p')
        act(b, 'menu', '#s-play')
        act(b, 'toTable', '#sheet')
        expect(b.locator('#p-top')).to_have_class(re.compile('rot'))
        home(b)
        start('blue', tc=5)
        act(b, 'join', '#banner')
        moves(a, 'e2e4')
        both('e4', 'P')
        b.wait_for_timeout(2500)
        assert b.inner_text('[data-clock="coral"]') in ('4:57', '4:58'), b.inner_text('[data-clock="coral"]')
        assert a.inner_text('[data-clock="blue"]') == '5:00'
        shot(a, 'apart-clock')
        a.set_viewport_size({'width': 844, 'height': 390})
        a.wait_for_timeout(300)
        shot(a, 'apart-landscape')
        a.set_viewport_size({'width': 390, 'height': 844})

    for name, fn in [('apart: start and join', start_and_join), ('apart: wrong side blocked', wrong_side), ('apart: moves both ways, channel joined', alternate),
                     ('apart: phrases', phrases), ('apart: take back refused and allowed', take_back), ('apart: draw offer declined', draw_offer),
                     ('apart: channel dead, polling only', polling_only), ('apart: server down during a move, then back', server_down),
                     ('apart: reload mid-game', reload), ('apart: offline resign cannot overwrite a checkmate', resign_offline_finished),
                     ('apart: two different endings, first one stands', resign_offline_other_winner), ('apart: mate, shared lesson', mate_and_lesson),
                     ('apart: draw accepted', draw_accept), ('apart: convert modes and clock', convert_and_clock)]:
        check(name, fn)
    errors[:] = [e for e in errors if 'ERR_INTERNET_DISCONNECTED' not in e and 'WebSocket' not in e]
    actx.close()
    bctx.close()


# ---------------------------------------------------------------- service worker
def offline(browser):
    def cached_and_updated():
        folder = Path(tempfile.mkdtemp()) / 'chess'
        for f in PUBLISH:
            (folder / f).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(ROOT / f, folder / f)
        site = server.start(folder)
        url = f'http://127.0.0.1:{site.server_address[1]}/'
        mock = server.Server()
        family = mock.family()
        ctx, page, switches = new_page(browser, mock, 'sw', size=(390, 844), local=joined(mock, family, 'both'), url=url, sw=True)
        page.evaluate('navigator.serviceWorker.ready')
        page.wait_for_function('!!navigator.serviceWorker.controller')
        # an update reaches the next open
        index = folder / 'index.html'
        index.write_text(index.read_text().replace('<title>Duel Chess</title>', '<title>Duel Chess</title><meta name="build" content="two">'))
        page.reload()
        assert page.locator('meta[name=build]').count() == 1, 'new version on next open'
        # now with no network at all
        site.shutdown()
        site.server_close()
        mock.cut(switches)
        ctx.set_offline(True)
        page.reload()
        expect(page.locator('#s-home')).to_be_visible()
        assert page.locator('meta[name=build]').count() == 1
        page.locator('#bPlay').click()
        pick(page, 'where', 'table')
        pick(page, 'white', 'blue')
        pick(page, 'min', 0)
        act(page, 'start', '#sheet')
        moves(page, 'f2f3', 'e7e5', 'g2g4', 'd8h4')
        expect(page.locator('#result h2').first).to_have_text('Coral wins by checkmate!')
        act(page, 'lesson', '#result [data-for="blue"]')
        expect(page.locator('[data-section="blue"] [data-part="work"]')).to_be_visible(timeout=90000)
        assert page.evaluate('document.fonts.check(\'20px "Lilita One"\')')
        manifest = json.loads((ROOT / 'manifest.webmanifest').read_text())
        assert 'start_url' not in manifest
        ctx.close()

    check('offline: reload and play from the service worker, updates arrive', cached_and_updated)
    errors[:] = [e for e in errors if not (e.startswith('sw:') and ('ERR_' in e or 'WebSocket' in e))]


# ---------------------------------------------------------------- two real games, two lessons
def lessons(browser):
    mock = server.Server()
    family = mock.family()
    ctx, page, _ = new_page(browser, mock, 'lessons', local=joined(mock, family, 'both'))

    def read(title, played, end):
        home(page)
        new_game(page, white='blue', tc=0)
        moves(page, *played.split())
        if end:
            resign(page, end)
        act(page, 'lesson', '#result [data-for="blue"]')
        expect(page.locator('[data-section="blue"] [data-part="work"]')).to_be_visible(timeout=120000)
        act(page, 'answer', '#s-page')
        text = page.locator('#s-page .wrap').inner_text()
        text = re.sub(r'\n+', '\n', re.sub(r'Puzzle \d: move \d+\n+(Try it|★ Solved)', '', text))
        print(f'\n===== {title} =====\n{text}\n', flush=True)
        return {p: (page.inner_text(f'[data-section="{p}"] [data-part="well"]'), page.inner_text(f'[data-section="{p}"] [data-part="work"]')) for p in ('coral', 'blue')}

    def two():
        one = read('GAME 1', 'e2e4 e7e5 d1h5 b8c6 f1c4 g8f6 h5f7', None)
        two_ = read('GAME 2', 'e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 d2d4 b8c6 g1f3 c8g4 d4d5 c6e5 f3e5 g4d1 f1b5 c7c6 d5c6', 'coral')
        for p in ('coral', 'blue'):
            assert one[p][0] != two_[p][0] and one[p][1] != two_[p][1], p

    check('lessons: two real games read differently', two)
    ctx.close()


# ---------------------------------------------------------------- the Wizard 3D board
NOTE_START = 'Happy New Year! Playing chess with you is one of my favourite things.'


def wtap(page, name):
    xy = page.evaluate(f'__wizardSquareXY({sq(name)})')
    page.mouse.click(xy['x'], xy['y'])


def wmoves(page, *seq, wait=True):
    for m in seq:
        wtap(page, m[:2])
        page.wait_for_timeout(80)
        wtap(page, m[2:4])
        page.wait_for_timeout(80)
        if wait:
            until(page, 'animation over', lambda: not page.evaluate('window.__wizardInfo && __wizardInfo().busy'), 30)


def current_moves(page):
    st = state(page)
    g = st['docs'].get('games/' + str(st['local'].get('current'))) or st['local'].get('draft') or {}
    return g.get('moves')


def wizard_game(page, where='table', white='blue', who=None):
    if page.locator('#s-home:visible').count() == 0:
        home(page)
    open_sheet(page)
    pick(page, 'where', where)
    if who:
        pick(page, 'who', who)
    pick(page, 'white', white)
    pick(page, 'skin', 'wizard')
    pick(page, 'min', 0)
    act(page, 'start', '#sheet')
    # polled on a timer: frame-based polling can stall behind software 3D drawing
    page.wait_for_function('!!document.querySelector("#boardbox canvas, #boardbox .board")', polling=100, timeout=30000)
    assert page.locator('#boardbox canvas').count() == 1, 'no 3D board: ' + page.inner_text('#toast')
    page.wait_for_function('typeof window.__wizardSquareXY === "function"', polling=100)


def wizard(browser):
    mock = server.Server()
    family = mock.family()
    ctx, page, _ = new_page(browser, mock, 'wizard', local=joined(mock, family, 'both'))
    # software drawing is slow: draw only on changes, so screenshots don't queue behind candle frames
    ctx.add_init_script('window.__wizardStill = true')
    page.evaluate('window.__wizardStill = true')
    loaded = []
    page.on('request', lambda r: 'three.min.js' in r.url and loaded.append(r.url))
    report = {}

    def classic_first():
        new_game(page, white='blue', tc=0)
        expect(page.locator('#boardbox .board')).to_have_count(1)
        moves(page, 'e2e4')
        assert not loaded, 'a classic game loaded three.js'
        home(page)

    def table_play():
        before = len(errors)
        wizard_game(page)
        assert page.locator('#boardbox .board').count() == 0
        assert loaded, 'three.js loaded for the Wizard board'
        assert page.evaluate('getComputedStyle(document.querySelector("#sheet")).display') == 'none'
        assert page.evaluate('__wizardInfo().pieces') == 32
        g = page.evaluate("JSON.parse(localStorage.getItem('duelchess1')).local.draft")
        assert g['skin'] == 'wizard', g
        assert page.evaluate('__wizardInfo().icons') == 32, 'piece symbols show by default'
        wtap(page, 'e2')
        page.wait_for_timeout(300)
        shot(page, 'wizard-select')
        wtap(page, 'e4')
        until(page, 'move done', lambda: not page.evaluate('__wizardInfo().busy'))
        wmoves(page, 'd7d5')
        assert len(errors) == before, errors[before:]

    def capture():
        # with cinematic captures off, the capture plays where it stands, with no camera move
        act(page, 'menu', '#s-play')
        expect(page.locator('#sheet [data-act="wizardCinema"]')).to_have_text('Cinematic captures: on')
        act(page, 'wizardCinema', '#sheet')
        expect(page.locator('#sheet [data-act="wizardCinema"]')).to_have_text('Cinematic captures: off')
        act(page, 'close', '#sheet')
        page.evaluate('window.__wizardSlow = 6')
        wtap(page, 'e4')
        page.wait_for_timeout(80)
        wtap(page, 'd5')
        page.wait_for_timeout(200)
        assert page.evaluate('__wizardInfo().busy'), 'the capture animates'
        assert page.evaluate('__wizardInfo().cinema') is None, 'no camera move with cinematic captures off'
        page.wait_for_timeout(5200)            # slowed down: the blow lands and the statue breaks
        report['fps while animating'] = page.evaluate('window.__wizardFps')
        assert page.evaluate('__wizardInfo().cinema') is None
        shot(page, 'wizard-capture')
        page.evaluate('window.__wizardSlow = 1')
        until(page, 'capture over', lambda: not page.evaluate('__wizardInfo().busy'), 40)
        assert page.evaluate('__wizardInfo().pieces') == 31
        assert list(games(page).values())[0]['moves'][-3:] == ['e2e4', 'd7d5', 'e4d5']

    def check_and_thunder():
        wmoves(page, 'd8d5', 'b1c3')
        wtap(page, 'd5')
        page.wait_for_timeout(80)
        wtap(page, 'e5')
        report['flash'] = page.evaluate('__wizardInfo().flash')
        expect(page.locator('#p-bot .warn')).to_have_text('Check! Your king is under attack.')
        assert report['flash'], 'lightning on check'
        until(page, 'check over', lambda: not page.evaluate('__wizardInfo().busy'), 30)
        page.evaluate('window.__wizardStill = false; window.dispatchEvent(new Event("resize"))')
        page.wait_for_timeout(2500)
        report['fps idle, candles'] = page.evaluate('window.__wizardFps')
        report['draw calls'] = page.evaluate('__wizardInfo().calls')
        page.evaluate('window.__wizardStill = true')
        page.wait_for_timeout(400)
        shots_all(page, 'wizard-table')

    def interrupted():
        # a new position mid-animation snaps cleanly: no ghost or doubled pieces
        page.evaluate('window.__wizardSlow = 8')
        wmoves(page, 'f1e2', wait=False)
        page.wait_for_timeout(300)
        act(page, 'undo', '#s-play')
        page.evaluate('window.__wizardSlow = 1')
        page.wait_for_timeout(300)
        assert not page.evaluate('__wizardInfo().busy')
        assert page.evaluate('__wizardInfo().pieces') == 30
        wmoves(page, 'f1e2')
        assert page.evaluate('__wizardInfo().pieces') == 30

    def back_to_classic():
        act(page, 'menu', '#s-play')
        act(page, 'home', '#sheet')
        expect(page.locator('#s-home')).to_be_visible()
        assert page.locator('#boardbox canvas').count() == 0, 'the 3D board is freed when leaving'
        open_sheet(page)
        pick(page, 'skin', 'classic')
        pick(page, 'white', 'blue')
        act(page, 'start', '#sheet')
        expect(page.locator('#boardbox .board')).to_have_count(1)
        assert page.locator('#boardbox canvas').count() == 0
        assert not page.evaluate('typeof window.__wizardSquareXY === "function"')
        moves(page, 'd2d4')
        assert piece(page, 'd4') == 'P'
        home(page)
        open_sheet(page)
        expect(page.locator('#sheet [data-key="skin"][data-value="classic"]')).to_have_attribute('aria-pressed', 'true')
        act(page, 'close', '#sheet')

    def symbols_toggle():
        wizard_game(page)
        assert page.evaluate('__wizardInfo().icons') == 32
        act(page, 'menu', '#s-play')
        expect(page.locator('#sheet [data-act="wizardIcons"]')).to_have_text('Piece symbols: on')
        act(page, 'wizardIcons', '#sheet')
        expect(page.locator('#sheet [data-act="wizardIcons"]')).to_have_text('Piece symbols: off')
        until(page, 'symbols hidden', lambda: page.evaluate('__wizardInfo().icons') == 0)
        shot(page, 'wizard-no-symbols')
        act(page, 'wizardIcons', '#sheet')
        until(page, 'symbols back', lambda: page.evaluate('__wizardInfo().icons') == 32)
        # cinematic captures back on for the next tests (they were turned off above)
        act(page, 'wizardCinema', '#sheet')
        expect(page.locator('#sheet [data-act="wizardCinema"]')).to_have_text('Cinematic captures: on')
        act(page, 'close', '#sheet')
        # outside a game the same two switches are in the settings menu
        home(page)
        act(page, 'settings', '#s-home')
        expect(page.locator('#sheet [data-act="iconsSettings"]')).to_have_text('Wizard board, piece symbols: on')
        act(page, 'cinemaSettings', '#sheet')
        expect(page.locator('#sheet [data-act="cinemaSettings"]')).to_have_text('Wizard board, cinematic captures: off')
        act(page, 'cinemaSettings', '#sheet')
        expect(page.locator('#sheet [data-act="cinemaSettings"]')).to_have_text('Wizard board, cinematic captures: on')
        act(page, 'close', '#sheet')

    def cinematic():
        before = len(errors)
        wizard_game(page)
        wmoves(page, 'e2e4', 'd7d5')
        page.evaluate('window.__wizardSlow = 6')
        wtap(page, 'e4')
        page.wait_for_timeout(80)
        wtap(page, 'd5')
        until(page, 'the camera flies down', lambda: (page.evaluate('__wizardInfo().cinema') or {}).get('w', 0) > .5, 30)
        info = page.evaluate('__wizardInfo()')
        assert info['cinema']['kind'] == 'capture' and info['busy'], info
        # the game itself moves on at once: coral's turn, the move saved, while the 3D view still films
        expect(page.locator('#p-top .badge')).to_have_text('Your move')
        until(page, 'move saved', lambda: current_moves(page) == ['e2e4', 'd7d5', 'e4d5'])
        shot(page, 'wizard-cinema')
        # a tap anywhere skips to the end: play view back, nothing chosen, no move
        box = page.locator('#boardbox canvas').bounding_box()
        page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] * .3)
        until(page, 'skipped', lambda: page.evaluate('__wizardInfo().cinema') is None, 10)
        page.evaluate('window.__wizardSlow = 1')
        assert not page.evaluate('__wizardInfo().busy')
        assert page.evaluate('__wizardInfo().pieces') == 31
        page.wait_for_timeout(500)
        assert page.evaluate('__wizardInfo().sel') == -1, 'the skipping tap chose nothing'
        assert current_moves(page) == ['e2e4', 'd7d5', 'e4d5']
        # a full one plays to the end and comes back to the play view
        wmoves(page, 'd8d5')
        assert page.evaluate('__wizardInfo().cinema') is None and page.evaluate('__wizardInfo().pieces') == 30
        assert len(errors) == before, errors[before:]

    def checkmate():
        before = len(errors)
        wizard_game(page, white='coral')   # blue mates: a coral win here would use up the New Year note
        wmoves(page, 'f2f3', 'e7e5', 'g2g4')
        wtap(page, 'd8')
        page.wait_for_timeout(80)
        wtap(page, 'h4')
        seen = set()
        for _ in range(300):
            c = page.evaluate('__wizardInfo().cinema')
            if c:
                seen.add(c['kind'])
            if not page.evaluate('__wizardInfo().busy'):
                break
            page.wait_for_timeout(100)
        assert 'mate' in seen, seen
        assert page.evaluate('__wizardInfo().fallen') == 1, 'the mated king lies on the board'
        expect(page.locator('#result h2').first).to_have_text('Blue wins by checkmate!')
        shot(page, 'wizard-mate')
        act(page, 'home', '#result')
        assert len(errors) == before, errors[before:]

    def note():
        wizard_game(page, white='coral')
        wmoves(page, 'e2e4', 'f7f6', 'd2d4', 'g7g5', 'd1h5')
        expect(page.locator('#result h2').first).to_have_text('Coral wins by checkmate!')
        expect(page.locator('#letter')).to_be_visible(timeout=8000)
        expect(page.locator('#letter .words')).to_contain_text(NOTE_START)
        expect(page.locator('#letter .sig')).to_have_text('\u2014 Blue')
        assert 'rot' in page.get_attribute('#letter', 'class'), 'the note faces coral at one table'
        page.wait_for_timeout(900)
        shot(page, 'wizard-note')
        act(page, 'closeNote', '#letter')
        expect(page.locator('#letter')).to_be_hidden()
        assert state(page)['local']['wizardNoteShown'] is True
        # a second win: no note
        home(page)
        wizard_game(page, white='coral')
        wmoves(page, 'e2e4', 'f7f6', 'd2d4', 'g7g5', 'd1h5')
        expect(page.locator('#result h2').first).to_have_text('Coral wins by checkmate!')
        page.wait_for_timeout(4000)
        expect(page.locator('#letter')).to_be_hidden()

    def note_editor():
        home(page)
        act(page, 'settings', '#s-home')
        act(page, 'names', '#sheet')
        expect(page.locator('#note-text')).to_have_value(re.compile('^' + re.escape(NOTE_START)))
        page.fill('#note-text', 'Great year <b>kid</b>!')
        page.fill('#note-from', 'Me')
        act(page, 'previewNote', '#sheet')
        expect(page.locator('#letter .words')).to_have_text('Great year <b>kid</b>!')
        assert 'rot' not in (page.get_attribute('#letter', 'class') or '')
        shots_all(page, 'wizard-note-preview')
        act(page, 'closeNote', '#letter')
        act(page, 'saveNames', '#sheet')
        until(page, 'note saved', lambda: (family.get('settings/family') or {}).get('note', {}).get('from') == 'Me')
        f = family.get('settings/family')
        assert f['note']['text'] == 'Great year <b>kid</b>!' and f['names']['blue'] == 'Blue', f

    def apart_both_devices():
        actx, a, _ = new_page(browser, mock, 'wizard-blue', local=joined(mock, family, 'blue'))
        bctx, b, _ = new_page(browser, mock, 'wizard-coral', local=joined(mock, family, 'coral'))
        for c, p in ((actx, a), (bctx, b)):
            p.on('console', lambda m: m.type == 'warning' and 'Wizard' in m.text and print('   ', m.text, flush=True))
            c.add_init_script('window.__wizardStill = true')
            p.evaluate('window.__wizardStill = true')
        home(b)
        wizard_game(a, where='apart')
        act(b, 'join', '#banner')
        expect(b.locator('#boardbox canvas')).to_have_count(1)
        wmoves(a, 'e2e4')
        expect(b.locator('#p-bot .badge')).to_have_text('Your move')
        until(b, 'move seen', lambda: not b.evaluate('__wizardInfo().busy'))
        wmoves(b, 'e7e5')
        a.wait_for_timeout(2500)
        shots_all(a, 'wizard-apart-blue')
        shot(b, 'wizard-apart-coral')
        actx.close()
        bctx.close()

    def no_webgl():
        nctx, n, _ = new_page(browser, mock, 'wizard-broken', local=joined(mock, family, 'both'))
        nctx.route('**/three.min.js', lambda r: r.fulfill(status=404, body='gone'))
        before = len(errors)
        if n.locator('#s-home:visible').count() == 0:
            home(n)
        open_sheet(n)
        pick(n, 'where', 'table')
        pick(n, 'skin', 'wizard')
        act(n, 'start', '#sheet')
        expect(n.locator('#toast')).to_have_text("The Wizard board couldn't start on this device, so this game uses the normal board.")
        expect(n.locator('#boardbox .board')).to_have_count(1)
        moves(n, 'e2e4')
        assert piece(n, 'e4') == 'P'
        del errors[before:]   # the deliberately missing file reports itself
        nctx.close()

    check('wizard: a classic game never loads three.js', classic_first)
    check('wizard: same table, 3D board, taps move pieces', table_play)
    check('wizard: capture swings and shatters', capture)
    check('wizard: check brings lightning', check_and_thunder)
    check('wizard: a new position mid-animation snaps cleanly', interrupted)
    check('wizard: back to a classic game, 3D board freed', back_to_classic)
    check('wizard: piece symbols and cinematic captures switch on and off', symbols_toggle)
    check('wizard: a filmed capture, skipped by a tap', cinematic)
    check('wizard: checkmate topples the king, then the result', checkmate)
    check('wizard: the New Year note after a coral win, once', note)
    check('wizard: note editor and preview', note_editor)
    check('wizard: apart, both devices show the 3D board', apart_both_devices)
    check('wizard: no 3D on the device falls back with a message', no_webgl)
    print('wizard numbers:', report, flush=True)
    ctx.close()


# ---------------------------------------------------------------- against the computer
BLACK_HOME = ' '.join(sorted(f + r for f in 'abcdefgh' for r in '78'))


def black_squares(page):
    return page.evaluate("[...document.querySelectorAll('#boardbox .pc:not(.pop)')].filter(e => e.dataset.piece === e.dataset.piece.toLowerCase()).map(e => e.dataset.sq).sort().join(' ')")


def computer_game(page, human='blue', colour='white', level='beginner', skin='classic'):
    if page.locator('#s-home:visible').count() == 0:
        home(page)
    open_sheet(page)
    pick(page, 'where', 'computer')
    pick(page, 'human', human)
    pick(page, 'colour', colour)
    pick(page, 'level', level)
    pick(page, 'skin', skin)
    act(page, 'start', '#sheet')


def computer_replied(page, level='Beginner', timeout=30000):
    """the computer has moved and it is the human's turn again"""
    expect(page.locator('#p-top .badge')).to_have_count(0, timeout=timeout)
    expect(page.locator('#p-bot .lastmove')).to_contain_text(f'Computer \u00b7 {level}:', timeout=timeout)
    expect(page.locator('#p-bot .badge')).to_have_text('Your move')


def computer(browser):
    mock = server.Server()
    family = mock.family()
    ctx, page, _ = new_page(browser, mock, 'computer', local=joined(mock, family, 'both'))

    def sheet():
        open_sheet(page)
        pick(page, 'where', 'computer')
        expect(page.locator('#sheet [data-key="where"][data-value="computer"]')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('#sheet')).to_contain_text('Who is playing?')
        expect(page.locator('#sheet')).to_contain_text('Your colour')
        expect(page.locator('#sheet [data-key="level"]')).to_have_count(5)
        expect(page.locator('#sheet [data-key="human"]')).to_have_count(2)
        expect(page.locator('#sheet [data-key="human"][data-value="blue"]')).to_have_attribute('aria-pressed', 'true')
        for key in ('min', 'inc', 'extra', 'flip', 'white'):
            expect(page.locator(f'#sheet [data-key="{key}"]')).to_have_count(0)
        expect(page.locator('#sheet [data-key="skin"]')).to_have_count(2)
        expect(page.locator('#sheet [data-key="sound"]')).to_have_count(2)
        # each player keeps a level of their own
        pick(page, 'human', 'coral')
        pick(page, 'level', 'easy')
        pick(page, 'human', 'blue')
        expect(page.locator('#sheet [data-key="level"][data-value="beginner"]')).to_have_attribute('aria-pressed', 'true')
        pick(page, 'human', 'coral')
        expect(page.locator('#sheet [data-key="level"][data-value="easy"]')).to_have_attribute('aria-pressed', 'true')
        pick(page, 'human', 'blue')
        shots_all(page, 'newgame-computer')
        page.set_viewport_size({'width': 390, 'height': 844})
        assert page.evaluate('[...document.querySelectorAll("#sheet .seg button")].every(b => b.scrollWidth <= b.clientWidth)'), 'a choice overflows its pill'
        page.set_viewport_size({'width': 820, 'height': 1180})
        act(page, 'close', '#sheet')

    def play_and_reply():
        computer_game(page)
        expect(page.locator('#p-top .pname')).to_have_text('Computer \u00b7 Beginner')
        expect(page.locator('#p-bot .pname')).to_have_text('Blue')
        assert 'rot' not in page.get_attribute('#p-top', 'class'), 'the computer panel is not turned'
        assert page.locator('#boardbox .pc.turned').count() == 0
        y = lambda name: page.locator(f'#boardbox .sq[data-sq="{sq(name)}"]').bounding_box()['y']
        assert y('e2') > y('e7'), 'the board faces the human'
        g = page.evaluate("JSON.parse(localStorage.getItem('duelchess1')).local.draft")
        assert g['mode'] == 'computer' and g['bot'] == {'side': 'coral', 'level': 'beginner'} and g['tc']['min'] == 0, g
        moves(page, 'e2e4')
        expect(page.locator('#p-top .badge')).to_have_text('Thinking\u2026')
        tap(page, 'd2')
        expect(page.locator('#toast')).to_have_text('The computer is thinking')
        shot(page, 'computer-thinking')
        computer_replied(page)
        assert piece(page, 'e4') == 'P'
        assert black_squares(page) != BLACK_HOME, 'a black piece moved'
        page.wait_for_timeout(1200)
        assert black_squares(page).count(' ') == 15, 'one reply, no second move'
        shots_all(page, 'computer-play')

    def undo_to_my_turn():
        act(page, 'undo', '#s-play')
        assert piece(page, 'e2') == 'P' and not piece(page, 'e4')
        assert black_squares(page) == BLACK_HOME, 'the reply was taken back too'
        expect(page.locator('#p-bot .badge')).to_have_text('Your move')
        page.wait_for_timeout(1500)
        expect(page.locator('#p-top .badge')).to_have_count(0)
        assert black_squares(page) == BLACK_HOME, 'no thinking on the human turn'
        expect(page.locator('#s-play [data-act="undo"]')).to_be_disabled()

    def resign_and_record():
        moves(page, 'd2d4')
        computer_replied(page)
        act(page, 'menu', '#s-play')
        expect(page.locator('#sheet [data-do="draw"], #sheet [data-act="offerDraw"], #sheet [data-act="toApart"], #sheet [data-act="flip"]')).to_have_count(0)
        act(page, 'close', '#sheet')
        resign(page, 'blue')
        expect(page.locator('#result h2')).to_have_text('Computer \u00b7 Beginner wins by resignation!')
        expect(page.locator('#result p')).to_contain_text('You resigned')
        expect(page.locator('#result .rhalf')).to_have_count(1)
        page.wait_for_timeout(2700)
        shots_all(page, 'computer-result')
        act(page, 'home', '#result')
        expect(page.locator('#scoreBlue')).to_have_text('0')
        expect(page.locator('#scoreCoral')).to_have_text('0')
        expect(page.locator('#draws')).to_have_text('')
        act(page, 'games', '#s-home')
        expect(page.locator('.gamerow')).to_have_count(1)
        expect(page.locator('.gamerow')).to_contain_text('vs Computer')
        expect(page.locator('.gamerow')).to_contain_text('Computer \u00b7 Beginner won by resignation')
        expect(page.locator('#botRecord')).to_have_text('Against the computer: Blue won 0 of 1.')
        shots_all(page, 'computer-games')
        page.click('[data-filter="coral"]')
        expect(page.locator('.gamerow')).to_have_count(0)
        page.click('[data-filter="computer"]')
        expect(page.locator('.gamerow')).to_have_count(1)
        page.click('.gamerow')
        expect(page.locator('#s-page')).to_contain_text('Blue White, Computer \u00b7 Beginner Black')
        until(page, 'saved to the server', lambda: any(d.get('mode') == 'computer' and d['result'] == 'coral' for d in family.games().values()))

    def black_goes_second_and_rematch():
        computer_game(page, human='coral', colour='black', level='easy')
        computer_replied(page, 'Easy')
        y = lambda name: page.locator(f'#boardbox .sq[data-sq="{sq(name)}"]').bounding_box()['y']
        assert y('e7') > y('e2'), 'Black at the bottom'
        expect(page.locator('#p-bot .pname')).to_have_text('Coral')
        expect(page.locator('#s-play [data-act="undo"]')).to_be_disabled()
        moves(page, 'e7e5')
        expect(page.locator('#p-top .badge')).to_have_text('Thinking\u2026')
        computer_replied(page, 'Easy')
        expect(page.locator('#s-play [data-act="undo"]')).to_be_enabled()
        resign(page, 'coral')
        expect(page.locator('#result h2')).to_have_text('Computer \u00b7 Easy wins by resignation!')
        act(page, 'rematch', '#result')
        expect(page.locator('#p-top .pname')).to_have_text('Computer \u00b7 Easy')
        g = page.evaluate("JSON.parse(localStorage.getItem('duelchess1')).local.draft")
        assert g['white'] == 'coral' and g['bot'] == {'side': 'blue', 'level': 'easy'}, g
        expect(page.locator('#p-bot .badge')).to_have_text('Your move')
        assert black_squares(page) == BLACK_HOME
        home(page)
        act(page, 'games', '#s-home')
        expect(page.locator('#botRecord')).to_have_text('Against the computer: Coral won 0 of 1, Blue won 0 of 1.')

    def engine_fails_then_resumes():
        fctx, f, _ = new_page(browser, mock, 'computer-noengine', local=joined(mock, mock.family(), 'both'))
        fctx.route('**/stockfish.js', lambda r: r.fulfill(content_type='application/javascript', body='throw new Error("no engine")'))
        before = len(errors)
        computer_game(f)
        moves(f, 'e2e4')
        expect(f.locator('#p-top')).to_contain_text("The computer couldn't think of a move. Tap Try again.", timeout=40000)
        expect(f.locator('#p-top [data-act="botRetry"]')).to_be_visible()
        shots_all(f, 'computer-failed')
        f.wait_for_timeout(2200)
        home(f)
        expect(f.locator('#bPlay')).to_have_text('Continue game')
        act(f, 'play', '#s-home')
        assert piece(f, 'e4') == 'P'
        expect(f.locator('#p-top')).to_contain_text("The computer couldn't think of a move.", timeout=40000)
        fctx.unroute('**/stockfish.js')
        act(f, 'botRetry', '#s-play')
        expect(f.locator('#p-top .badge')).to_have_text('Thinking\u2026')
        computer_replied(f)
        del errors[before:]   # the deliberately broken worker reports itself
        fctx.close()

    def wizard_smoke():
        wctx, w, _ = new_page(browser, mock, 'computer-wizard', local=joined(mock, family, 'both'))
        wctx.add_init_script('window.__wizardStill = true')
        w.evaluate('window.__wizardStill = true')
        before = len(errors)
        computer_game(w, skin='wizard')
        w.wait_for_function('!!document.querySelector("#boardbox canvas, #boardbox .board")', polling=100, timeout=30000)
        assert w.locator('#boardbox canvas').count() == 1, 'no 3D board: ' + w.inner_text('#toast')
        w.wait_for_function('typeof window.__wizardSquareXY === "function"', polling=100)
        assert 'rot' not in w.get_attribute('#p-top', 'class')
        wmoves(w, 'e2e4')
        computer_replied(w)
        until(w, 'animation over', lambda: not w.evaluate('__wizardInfo().busy'), 30)
        assert w.evaluate('__wizardInfo().pieces') == 32
        shots_all(w, 'computer-wizard')
        # the computer (coral's slot) wins a Wizard game: the New Year note is only for games between the two players
        resign(w, 'blue')
        expect(w.locator('#result h2')).to_have_text('Computer \u00b7 Beginner wins by resignation!')
        w.wait_for_timeout(3500)
        expect(w.locator('#letter')).to_be_hidden()
        assert not state(w)['local'].get('wizardNoteShown')
        assert len(errors) == before, errors[before:]
        wctx.close()

    check('computer: new game sheet', sheet)
    check('computer: Beginner as White, thinking, reply', play_and_reply)
    check('computer: undo takes back the reply too', undo_to_my_turn)
    check('computer: resign, not counted between the two, vs Computer in the list', resign_and_record)
    check('computer: as Black it moves first; rematch swaps colours', black_goes_second_and_rematch)
    check('computer: engine fails with Try again, resumes after reload', engine_fails_then_resumes)
    check('computer: Wizard board, no New Year note', wizard_smoke)
    ctx.close()


# ---------------------------------------------------------------- what gets published
def public(browser):
    def words():
        banned = re.compile(r'\b(' + '|'.join(['jay' + 'den', 'd' + 'ad', 's' + 'on', 'fat' + 'her']) + r')\b', re.I)
        code = re.compile(r'\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b')
        files = [ROOT / f for f in PUBLISH] + sorted((ROOT / 'tests').glob('*.*'))
        third = {'stockfish.js', 'stockfish-GPLv3.txt', 'three.min.js', 'three-MIT.txt'}
        bad = []
        for f in files:
            assert f.exists(), f
            if f.suffix in ('.png', '.woff2', '.pyc') or f.name in third:
                continue
            for n, line in enumerate(f.read_text().splitlines(), 1):
                hit = banned.search(line) or next((m for m in code.finditer(line) if m.group() != 'XXXX-XXXX-XXXX'), None)
                if hit:
                    bad.append(f'{f.relative_to(ROOT)}:{n} {hit.group()}')
        assert not bad, bad
        everything = ''.join((ROOT / f).read_text() for f in PUBLISH if f.endswith(('.html', '.js', '.json', '.webmanifest')) and f not in ('stockfish.js', 'three.min.js'))
        for word in ['window.claude', 'claude-share', 'claude:search', 'ajchess', 'fonts.googleapis', 'cdn.']:
            assert word not in everything, word
        listed = set(re.findall(r"'\./([^']+)'", (ROOT / 'sw.js').read_text()))
        need = {f for f in PUBLISH if not f.endswith(('.md', '.txt')) and f != 'sw.js'}
        assert need <= listed, need - listed

    check('public: no names, relations or codes; nothing left from the old host', words)


which = sys.argv[1] if len(sys.argv) > 1 else 'all'
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    for name, suite in [('public', public), ('gate', gate), ('table', table), ('apart', apart), ('offline', offline), ('lessons', lessons), ('wizard', wizard), ('computer', computer)]:
        if which in (name, 'all'):
            suite(browser)
    browser.close()
srv.shutdown()
if outside:
    failed.append('requests to other hosts: ' + ', '.join(sorted(set(outside))[:5]))
print(f'\n{len(passed)} passed, {len(failed)} failed: {failed}')
print(f'console errors: {len(errors)}')
for e in errors[:20]:
    print('  ', e[:300])
sys.exit(1 if failed or errors else 0)
