# Notes for the next developer

## Files
- `index.html` markup, styles and UI. `chess.js` rules. `coach.js` engine, analysis and lesson words. `store.js` saved data, offline queue, conflict rules. `cloud.js` game server (three RPCs and a Realtime "changed" ping). `pieces.js` art. `wizard.js` the Wizard 3D board (same interface as `Board`, loaded only when a Wizard game opens). `stockfish.js` and `three.min.js` (three.js r188) third party, do not edit.
- `sw.js` offline copy. `manifest.webmanifest` must not get a `start_url`: the Home Screen app has to open the address that carries the family code.

## Data
Sides are the ids `blue` and `coral`.
- `games/{id}`: v, mode `table`|`apart`, startedAt, endedAt, updatedAt, white, moves (UCI), result `blue`|`coral`|`draw`|null, how, tc, clock {blue, coral}, plies, note, review, lesson, skin (`wizard` for the 3D board; absent means the classic board); apart games add startedBy, undoAsk, drawAsk, say, seen. `lesson.notes` written by hand {headline, blue:{well,work,habit}, coral:{...}, talk:{question,answer}} replaces the standard text.
- `practice/{gameId-ply}`: player, gameId, ply, theme, tries, hints, solvedAt.
- `settings/family`: names, level (`simple`|`full`), usualWinner, note {text, from} (the New Year note shown once on a device after coral wins a Wizard game; empty fields mean the standard words). `settings/main`: preferences.

Rules that must hold: a finished game never changes its moves or result; only the side to move adds moves; the move list is written only on top of the revision it was checked against.

## Public repository
No family codes, no real names, no relationships anywhere in this folder. Names live in `settings/family` on the server.

## Test
    node --test tests/unit.test.js
    python3 tests/e2e.py
The browser tests use a mock server (`tests/server.py`); they never reach the real one.

## Publishing
Bump `VERSION` in `sw.js` with every change, and add new files to its lists.
