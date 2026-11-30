// Online play through the arcade (github.com/ideaoforder/arcade). Off unless the arcade's lobby opened this page
// with ?session=…; then this device is either
//   the host: runs the game as always. Remote players' controllers arrive as extra input sources (net-…), so they
//             join with a button press like anyone on the couch. The screen goes to guests ~30 times a second
//             (src/screen.js), along with every sound.
//   a guest:  loads the art but runs no game: it draws the host's screen (the Mirror scene) and sends its own
//             controllers' input to the host.
// The arcade's server relays (guest → host, host → guests) and enforces the session's settings.
import { SOURCES } from './input.js';
import { soundTap, sfx, blip, music, stopMusic } from './sound.js';
import { Capture, hookHost } from './screen.js';
import { state } from './state.js';

const q = new URLSearchParams(location.search);
export const NET = { role: q.get('session') ? (q.get('host') === '1' ? 'host' : 'guest') : null,
  stats: { ticks: 0, snaps: 0, bytes: 0, inputs: 0, guests: 0, sounds: 0 } };   // host sends, guest receives
window.__net = NET;                                        // for tests and the console
export const isRemote = src => src.startsWith('net-');

const OP_INPUT = 1, OP_SCREEN = 2, OP_PART = 3, OP_HELLO = 4;   // HELLO: a guest's mirror is up; send the whole picture
const PART = 40000;                                        // longer snapshots go in parts (the server takes ≤ 64 KB a message)

const SNAP_MS = 33, KEYFRAME_EVERY = 150;                  // ~30 a second; a full picture every ~5 s as a safety net
const GAME = 'benji-and-luna';

if (NET.role === 'host') hookHost();                      // before anything loads, so every image's URL is known
if (NET.role) document.body.classList.add('net-' + NET.role);

export async function startNet(game) {
  const bar = statusBar();
  let session;
  try {
    const { arcade, sessionFromUrl } = await import('/arcade/net.js');
    const me = await arcade();
    bar.say('Connecting…');
    session = await me.join(sessionFromUrl());
  } catch (e) {
    console.error(e);
    bar.fail(NET.role === 'guest' ? `Couldn't join: ${e.message || e}` : `Playing offline: ${e.message || e}`);
    return;
  }
  NET.session = session;
  session.on('state', s => bar.show(session, s));
  session.on('disconnected', () => bar.say('Reconnecting…'));
  session.on('ended', reason => bar.ended(reason));
  if (session.state) bar.show(session, session.state);
  if (NET.role === 'host') host(game, session); else guest(game, session);
}

// ---------- host ----------
function host(game, s) {
  // source key → { r: latest input or null, held: { field: [value, last host frame to show it] } }
  // A tap can be pressed and released between two of the host's frames; anything pressed or pushed stays so for at
  // least one host frame, so the game always sees it.
  const remote = new Map();
  const capture = new Capture(game);
  let sounds = [], guests = new Set(), full = true, wasPlaying = null;

  soundTap.fn = (fn, args) => { if (guests.size) sounds.push([fn, args]); };

  s.on('data', ({ op, from, json }) => {
    if (op === OP_HELLO) { full = true; return; }
    if (op !== OP_INPUT) return;
    NET.stats.inputs++;
    const sources = json(), prefix = 'net-' + from.session_id.slice(0, 8) + '-';
    for (const [key, v] of remote) if (key.startsWith(prefix) && !(key.slice(prefix.length) in sources)) v.r = null;   // unplugged
    for (const src in sources) {
      const key = prefix + src;
      let v = remote.get(key);
      if (!v) {
        v = { r: null, held: {} };
        remote.set(key, v);
        SOURCES[key] = () => {
          if (!v.r) return null;
          const out = { ...v.r }, f = game.loop.frame;
          for (const k in v.held) if (!out[k] && v.held[k][1] >= f) out[k] = v.held[k][0];
          return out;
        };
      }
      const r = sources[src];
      for (const k in r) if (r[k]) v.held[k] = [r[k], game.loop.frame + 1];   // shown through the host's next frame
      v.r = r;
    }
  });

  s.on('connected', () => { full = true; });              // back after a drop: guests need the whole picture again
  s.on('state', st => {
    const now = new Set(st.players.filter(p => !p.host).map(p => p.session_id));
    for (const id of now) if (!guests.has(id)) full = true;                       // someone new needs the whole picture
    for (const id of guests) if (!now.has(id)) {                                  // gone: their controllers go quiet
      const prefix = 'net-' + id.slice(0, 8) + '-';
      for (const [key, v] of remote) if (key.startsWith(prefix)) v.r = null;
    }
    guests = now;
  });

  // After each drawn frame, at most every SNAP_MS: the picture is always a finished frame.
  let lastSnap = 0;
  game.events.on('postrender', () => {
    const now = performance.now();
    if (now - lastSnap < SNAP_MS - 4) return;
    lastSnap = now;
    NET.stats.ticks++; NET.stats.guests = guests.size;
    if (!s.connected) return;
    const playing = state.party.length > 0;                  // drop-in only matters once a game is under way
    if (playing !== wasPlaying) { playing ? s.start() : s.lobby(); wasPlaying = playing; }
    if (!guests.size) { full = true; return; }
    const snap = capture.capture(full || capture.seq % KEYFRAME_EVERY === 0);
    full = false;
    if (sounds.length) { snap.snd = sounds; sounds = []; }
    const text = JSON.stringify(snap);
    NET.stats.snaps++; NET.stats.bytes += text.length;
    if (text.length <= PART) s.send(OP_SCREEN, text);
    else for (let i = 0, n = Math.ceil(text.length / PART); i < n; i++) s.send(OP_PART, `${snap.n}|${i}|${n}|` + text.slice(i * PART, (i + 1) * PART));
  });
}

// ---------- guest ----------
function guest(game, s) {
  const mirror = () => game.scene.getScene('mirror');
  const play = { sfx, blip, music, stopMusic };

  let parts = null;                                       // a long snapshot arriving in pieces
  const screen = snap => {
    NET.stats.snaps++; NET.stats.sounds += (snap.snd || []).length;
    const m = mirror();
    if (m && m.sys.isActive()) m.receive(snap);
    for (const [fn, args] of snap.snd || []) try { play[fn] && play[fn](...args); } catch (e) {}
  };
  s.on('data', ({ op, text, json }) => {
    if (op === OP_SCREEN) return screen(json());
    if (op !== OP_PART) return;
    const t = text(), [seq, i, n] = t.split('|', 3), body = t.slice(seq.length + i.length + n.length + 3);
    if (!parts || parts.seq !== seq) parts = { seq, got: [], left: +n };
    if (parts.got[+i] === undefined) { parts.got[+i] = body; parts.left--; }
    if (!parts.left) { const whole = parts.got.join(''); parts = null; screen(JSON.parse(whole)); }
  });

  // Once the mirror is running (and after any reconnect), ask the host for the whole picture.
  let greeted = false;
  s.on('connected', () => { greeted = false; const m = mirror(); if (m) m.synced = false; });

  // This device's controllers, every frame; sent when something changed (and now and then regardless).
  let last = '', lastAt = 0;
  game.events.on('prestep', () => {
    if (!s.connected) return;
    const m = mirror();
    if (!greeted && m && m.sys.isActive()) { greeted = true; s.send(OP_HELLO, '{}'); }
    const mine = {};
    for (const src in SOURCES) { if (isRemote(src)) continue; const r = SOURCES[src](); if (r) mine[src] = r; }
    const text = JSON.stringify(mine), now = performance.now();
    if (text === last && now - lastAt < 250) return;
    last = text; lastAt = now;
    s.send(OP_INPUT, text);
  });
}

// ---------- the little status line in the corner ----------
function statusBar() {
  const el = document.createElement('div');
  el.id = 'net';
  el.innerHTML = '<span></span><button type="button"></button>';
  document.body.appendChild(el);
  const text = el.querySelector('span'), btn = el.querySelector('button');
  let over = false;                                         // once it's over, nothing else changes the message
  const lobby = `/arcade/lobby.html?game=${GAME}`;
  btn.hidden = true;
  return {
    say(t) { if (!over) text.textContent = t; },
    fail(t) { text.textContent = t; btn.textContent = 'Lobby'; btn.hidden = false; btn.onclick = () => (location.href = lobby); },
    show(session, st) {
      if (over) return;
      const others = st.players.filter(p => p.name !== session.arcade.name && !p.host).map(p => p.name);
      const withWhom = others.length ? ` · with ${[...new Set(others)].join(', ')}` : '';
      if (st.host_away) text.textContent = `Waiting for ${st.host}…`;
      else if (session.isHost) text.textContent = 'Hosting' + (withWhom || ' · waiting for players');
      else text.textContent = `${st.host}'s game` + withWhom;
      btn.hidden = false;
      btn.textContent = session.isHost ? 'End' : 'Leave';
      btn.onclick = async () => {
        if (session.isHost) { if (!confirm('End the game for everyone?')) return; session.end(); }
        else await session.leave();
        location.href = lobby;
      };
    },
    ended(reason) {
      over = true;
      el.classList.add('over');
      text.textContent = `Game over: ${reason}`;
      btn.hidden = false; btn.textContent = 'Lobby'; btn.onclick = () => (location.href = lobby);
    }
  };
}
