// Online play: what's on the host's screen, sent to guests and drawn again there.
//
// The host doesn't explain the game to guests; it describes the picture. capture() walks every active scene's
// display list (images, sprites, text, shapes, graphics, tile sprites, containers) and returns what changed since
// the last call. On a guest, the Mirror scene applies those changes to copies of the same objects. Anything the
// game draws, in any scene, reaches guests without game-specific netcode.
//
// The wire format is one JSON object per snapshot:
//   { n: seq, full?: 1, sc: [[sceneKey, camera, ids?]...], o: { id: {props} }, gone: [ids], tex: { key: [url, fw, fh] },
//     sty: { styleId: style },
//     fx: [[sceneKey, 'shake'|'fadeIn'|..., args]], snd: [[fn, args]] }
// `ids` (render order) is only sent when it changed. Props use the short names in PROPS.

import { skin } from './sprites.js';
import { CATS, PALETTES } from './config.js';

// ---------- which properties to copy, per object type ----------
// [short name, property, how to set it on the mirror copy (default: assign)]
const COMMON = [['x', 'x'], ['y', 'y'], ['sx', 'scaleX'], ['sy', 'scaleY'], ['r', 'rotation'], ['a', 'alpha'], ['v', 'visible'],
  ['bm', 'blendMode', (o, v) => o.setBlendMode(v)], ['sfx', 'scrollFactorX'], ['sfy', 'scrollFactorY']];
const ORIGIN = [['ox', 'originX', (o, v) => o.setOrigin(v, o.originY)], ['oy', 'originY', (o, v) => o.setOrigin(o.originX, v)]];
const FLIP = [['fx', 'flipX'], ['fy', 'flipY']];
const TINT = [['ti', 'tintTopLeft', (o, v) => o.setTint(v)], ['tm', 'tintMode', (o, v) => o.setTintMode(v)]];
const TEX = [['k', 'texture.key', null], ['f', 'frame.name', null]];   // applied together, see setTexture()
const SHAPE = [['fc', 'fillColor', (o, v) => o.setFillStyle(v, o.fillAlpha)], ['fa', 'fillAlpha', (o, v) => o.setFillStyle(o.fillColor, v)],
  ['if', 'isFilled'], ['sc', 'strokeColor'], ['lw', 'lineWidth'], ['sa', 'strokeAlpha'], ['is', 'isStroked']];
const SIZE = [['w', 'width', (o, v) => o.setSize(v, o.height)], ['h', 'height', (o, v) => o.setSize(o.width, v)]];

export const PROPS = {
  Image: [...COMMON, ...ORIGIN, ...FLIP, ...TINT, ...TEX],
  Sprite: [...COMMON, ...ORIGIN, ...FLIP, ...TINT, ...TEX],
  Text: [...COMMON, ...ORIGIN, ...FLIP, ...TINT, ['st', 'style', (o, v) => o.setStyle(v)], ['tx', 'text', (o, v) => o.setText(v)],
    ['ls', 'lineSpacing', (o, v) => o.setLineSpacing(v)]],
  Rectangle: [...COMMON, ...ORIGIN, ...SIZE, ...SHAPE],
  Ellipse: [...COMMON, ...ORIGIN, ...SIZE, ...SHAPE],
  Arc: [...COMMON, ...ORIGIN, ...SHAPE, ['ra', 'radius', (o, v) => o.setRadius(v)], ['a0', 'startAngle', (o, v) => o.setStartAngle(v)],
    ['a1', 'endAngle', (o, v) => o.setEndAngle(v)]],
  Triangle: [...COMMON, ...ORIGIN, ...SHAPE, ['tri', 'geom', (o, v) => o.setTo(...v)]],
  Graphics: [...COMMON, ['cb', 'commandBuffer', (o, v) => { o.commandBuffer = v.slice(); }]],
  TileSprite: [...COMMON, ...ORIGIN, ...FLIP, ...TINT, ...TEX, ...SIZE, ['tpx', 'tilePositionX'], ['tpy', 'tilePositionY'],
    ['tsx', 'tileScaleX'], ['tsy', 'tileScaleY']],
  Container: [...COMMON]
};
const SMOOTH = ['x', 'y', 'r', 'a'];
// What a freshly made copy already has, so a new object needn't send it (origins differ by type, so they always go).
const DEFAULTS = { x: 0, y: 0, sx: 1, sy: 1, r: 0, a: 1, v: true, bm: 0, sfx: 1, sfy: 1, fx: false, fy: false, ti: 16777215, tm: 0,
  ls: 0, tpx: 0, tpy: 0, tsx: 1, tsy: 1, if: true, is: false, sa: 1, lw: 1, sc: 16777215, fa: 1 };        // interpolated on guests; the rest snap

function read(o, prop) {
  if (prop === 'texture.key') return o.texture ? o.texture.key : null;
  if (prop === 'frame.name') return o.frame ? o.frame.name : null;
  if (prop === 'style') return o.style.toJSON();
  if (prop === 'geom') return [o.geom.x1, o.geom.y1, o.geom.x2, o.geom.y2, o.geom.x3, o.geom.y3];
  const v = o[prop];
  return typeof v === 'number' ? Math.round(v * 100) / 100 : v;     // 2 decimals: plenty on screen, much smaller on the wire
}
const same = (a, b) => a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b));

// ---------- host: textures and camera effects to pass on ----------
const textureUrls = {};       // key → [url, frameWidth?, frameHeight?], from every image the game loads
let hooked = false;
const pendingFx = [];
export function hookHost() {
  if (hooked) return; hooked = true;
  const L = Phaser.Loader.LoaderPlugin.prototype, done = L.fileProcessComplete;
  L.fileProcessComplete = function (file) {
    if ((file.type === 'image' || file.type === 'spritesheet') && typeof file.url === 'string')
      textureUrls[file.key] = file.config && file.config.frameWidth ? [file.url, file.config.frameWidth, file.config.frameHeight] : [file.url];
    return done.apply(this, arguments);
  };
  const C = Phaser.Cameras.Scene2D.Camera.prototype;
  for (const fn of ['shake', 'flash', 'fade', 'fadeIn', 'fadeOut']) {
    const orig = C[fn];
    C[fn] = function (...args) {
      const key = this.scene && this.scene.sys.settings.key;
      if (key && this === this.scene.cameras.main) pendingFx.push([key, fn, args.filter(a => typeof a !== 'function')]);
      return orig.apply(this, args);
    };
  }
}
// Texture keys made in the browser from a recipe: cat colours (src/sprites.js, skin()).
const isSkin = key => { const i = key.indexOf('-'); return i > 0 && CATS[key.slice(0, i)] && PALETTES[key.slice(i + 1)]; };

// ---------- host: capture ----------
export class Capture {
  constructor(game) {
    this.game = game;
    this.ids = new WeakMap(); this.next = 1;
    this.sent = new Map();       // id → last props sent
    this.order = {};             // scene → ids string last sent
    this.texSent = new Set();
    this.styles = new Map();     // style JSON → id; each style goes out once, as its difference from Phaser's defaults
    this.seq = 0;
  }
  styleId(style, out) {
    const json = JSON.stringify(style);
    let id = this.styles.get(json);
    if (!id) {
      id = this.styles.size + 1; this.styles.set(json, id);
      const diff = {}, base = defaultStyle(this.game);
      for (const k in style) if (JSON.stringify(style[k]) !== JSON.stringify(base[k])) diff[k] = style[k];
      (out.sty ||= {})[id] = diff;
    }
    return id;
  }
  id(o) { let i = this.ids.get(o); if (!i) { i = this.next++; this.ids.set(o, i); } return i; }

  // Everything from scratch (a guest joined, or every few seconds as a safety net).
  reset() { this.sent.clear(); this.order = {}; this.texSent.clear(); this.styles.clear(); }

  capture(full = false) {
    if (full) this.reset();
    const out = { n: ++this.seq, sc: [], o: {} }, seen = new Set(), tex = {};
    if (full) out.full = 1;
    const walk = (list, parent) => {
      const ids = [];
      for (const o of list) {
        const P = PROPS[o.type]; if (!P) continue;          // particles, zones, … the game uses none
        const id = this.id(o); ids.push(id); seen.add(id);
        const last = this.sent.get(id), rec = {};
        let changed = false;
        if (!last) { rec.t = o.type; if (parent) rec.p = parent; changed = true; }
        const now = last ? { ...last } : {};
        for (const [k, prop] of P) {
          const v = k === 'st' ? this.styleId(read(o, prop), out) : read(o, prop);
          if (last ? !same(v, last[k]) : DEFAULTS[k] !== v) { rec[k] = v; changed = true; }
          now[k] = v;
        }
        if (rec.k && !this.texSent.has(rec.k) && !isSkin(rec.k) && textureUrls[rec.k]) { tex[rec.k] = textureUrls[rec.k]; this.texSent.add(rec.k); }
        if (o.type === 'Container') {
          const kids = walk(o.list, id), s = kids.join();
          if (!last || last.ch !== s) { rec.ch = kids; now.ch = s; changed = true; }
        }
        if (changed) { out.o[id] = rec; this.sent.set(id, now); }
      }
      return ids;
    };
    // Every scene that's drawn, in draw order: paused ones too (the host's pause menu shows over the game).
    for (const s of this.game.scene.scenes) {
      if (!s.sys.isVisible() || !(s.sys.isActive() || s.sys.isPaused())) continue;
      s.children.depthSort();
      const key = s.sys.settings.key, ids = walk(s.children.list, 0), cam = s.cameras.main;
      const entry = [key, [round(cam.scrollX), round(cam.scrollY), cam.zoom, cam.backgroundColor.alpha ? cam.backgroundColor.color : null]];
      const ord = ids.join();
      if (this.order[key] !== ord) { entry.push(ids); this.order[key] = ord; }
      out.sc.push(entry);
    }
    const gone = [];
    for (const id of this.sent.keys()) if (!seen.has(id)) { gone.push(id); this.sent.delete(id); }
    if (gone.length) out.gone = gone;
    if (Object.keys(tex).length) out.tex = tex;
    if (pendingFx.length) out.fx = pendingFx.splice(0);
    return out;
  }
}
const round = v => Math.round(v * 100) / 100;
let baseStyle = null;
function defaultStyle(game) {
  if (!baseStyle) { const s = game.scene.getScenes(true)[0], t = s.add.text(0, 0, ''); baseStyle = t.style.toJSON(); t.destroy(); }
  return baseStyle;
}

// ---------- guest: the mirror ----------
// One MirrorLayer scene per host scene (so each has its own camera, like on the host), stacked in the host's order.
// They're in the game's scene list from the start (see layersFor), because scenes added later only start a frame on.
export class MirrorLayer extends Phaser.Scene {
  constructor(key) { super('mirror-' + key); this.hostKey = key; }
}
export const layersFor = keys => keys.map(k => new MirrorLayer(k));

const make = {
  Image: (s) => s.add.image(0, 0, '__DEFAULT'),
  Sprite: (s) => s.add.image(0, 0, '__DEFAULT'),          // frames come from the host, so no animations needed
  Text: (s) => s.add.text(0, 0, ''),
  Rectangle: (s, r) => s.add.rectangle(0, 0, r.w || 1, r.h || 1),
  Ellipse: (s, r) => s.add.ellipse(0, 0, r.w || 1, r.h || 1),
  Arc: (s, r) => s.add.circle(0, 0, r.ra || 1),
  Triangle: (s, r) => s.add.triangle(0, 0, ...(r.tri || [0, 0, 0, 0, 0, 0])),
  Graphics: (s) => s.add.graphics(),
  TileSprite: (s, r) => s.add.tileSprite(0, 0, r.w || 1, r.h || 1, '__DEFAULT'),
  Container: (s) => s.add.container(0, 0)
};

export class Mirror extends Phaser.Scene {
  constructor(keys) {
    super('mirror');
    this.keys = keys;                 // the host's scene keys, e.g. ['brawl', 'hud']
    this.byId = new Map();            // id → mirror object
    this.queue = [];                  // snapshots waiting for the layers to start
    this.interval = 33; this.lastAt = 0;
    this.waiting = new Map();         // texture key → objects waiting for it
    this.loading = new Set();
    this.styles = {};                 // style id → style (differences from Phaser's defaults)
  }

  create() {
    this.cameras.main.setVisible(false);       // this scene directs; the layers draw
    for (const k of this.keys) this.scene.launch('mirror-' + k);
  }

  layer(key) { const L = this.scene.get('mirror-' + key); return L && L.sys.isActive() ? L : null; }
  get ready() { return this.keys.every(k => this.layer(k)); }

  // A snapshot from the host. Deltas build on each other, so none may be skipped: queue until the layers run.
  receive(snap) {
    if (!snap.full && !this.synced) return;     // changes mean nothing until we've had a whole picture
    if (snap.full) { this.queue.length = 0; this.synced = true; }   // a full one replaces whatever was waiting
    this.queue.push(snap);
    if (this.ready) this.flush();
  }
  flush() { while (this.queue.length) this.apply(this.queue.shift()); }

  apply(snap) {
    const now = performance.now();
    if (this.lastAt) this.interval = Math.min(100, Math.max(16, this.interval * 0.8 + (now - this.lastAt) * 0.2));
    this.lastAt = now;
    if (snap.full) this.clear();
    if (snap.tex) this.loadTextures(snap.tex);
    if (snap.sty) Object.assign(this.styles, snap.sty);

    const sceneOf = new Map();                 // new top-level objects: which layer they're in
    for (const [key, cam, ids] of snap.sc) {
      const L = this.layer(key); if (!L) continue;
      if (ids) for (const id of ids) sceneOf.set(id, L);
      const c = L.cameras.main;
      L.camFrom = L.camTarget ? [c.scrollX, c.scrollY] : cam;
      L.camTarget = cam;
    }
    // Create what's new (a container before its children), then set everything.
    let todo = Object.keys(snap.o).map(Number).filter(id => !this.byId.has(id)), progress = true;
    while (todo.length && progress) {
      progress = false;
      todo = todo.filter(id => {
        const r = snap.o[id], parent = r.p ? this.byId.get(r.p) : null;
        const L = r.p ? (parent && parent.scene) : sceneOf.get(id);
        if (!L || !make[r.t]) return !!r.p && !parent;        // keep waiting only for a parent made this round
        const o = make[r.t](L, r); o.__t = r.t; o.__smooth = {}; o.__v = true;
        this.byId.set(id, o); progress = true; return false;
      });
    }
    for (const id in snap.o) { const o = this.byId.get(+id); if (o) this.set(o, snap.o[id]); }
    for (const id of snap.gone || []) { const o = this.byId.get(id); if (o) { o.destroy(); this.byId.delete(id); } }

    for (const id in snap.o) {                 // containers: their children, in order
      const ch = snap.o[id].ch, c = this.byId.get(+id);
      if (!ch || !c) continue;
      c.removeAll(false);
      for (const k of ch) { const o = this.byId.get(k); if (o) c.add(o); }
    }
    for (const [, , ids] of snap.sc) if (ids) ids.forEach((id, i) => { const o = this.byId.get(id); if (o && !o.parentContainer) o.setDepth(i); });
    for (const key of this.keys) { const L = this.layer(key); if (L) L.cameras.main.setVisible(snap.sc.some(e => e[0] === key)); }
    snap.sc.forEach(([key]) => this.scene.bringToTop('mirror-' + key));
    for (const [key, fn, args] of snap.fx || []) { const L = this.layer(key), c = L && L.cameras.main; if (c && c[fn]) c[fn](...args); }
  }

  set(o, r) {
    if ('k' in r || 'f' in r) this.setTexture(o, 'k' in r ? r.k : o.__k, 'f' in r ? r.f : o.__f);
    for (const [k, prop, setter] of PROPS[o.__t]) {
      if (!(k in r) || k === 'k' || k === 'f') continue;
      const v = r[k];
      if (k === 'v') { o.__v = v; o.setVisible(v && !o.__waiting); continue; }
      if (k === 'st') { o.setStyle(this.styles[v] || {}); continue; }
      if (SMOOTH.includes(k) && o.__seen) {                 // glide from where it is now to the new value
        const cur = o[prop];
        if (k !== 'a' && Math.abs(v - cur) > 160) { o[prop] = v; delete o.__smooth[k]; }   // a jump, not a move
        else o.__smooth[k] = [cur, v, prop, performance.now()];
        continue;
      }
      if (setter) setter(o, v); else o[prop] = v;
    }
    o.__seen = true;
  }

  setTexture(o, key, frame) {
    o.__k = key; o.__f = frame;
    if (!key) return;
    if (!this.textures.exists(key) && isSkin(key)) { const i = key.indexOf('-'); skin(this, key.slice(0, i), key.slice(i + 1)); }
    if (!this.textures.exists(key)) {                        // loads later (loadTextures); hidden till then
      o.__waiting = true; o.setVisible(false);
      if (!this.waiting.has(key)) this.waiting.set(key, new Set());
      this.waiting.get(key).add(o);
      return;
    }
    if (o.texture.key === key) { if (frame != null && o.frame.name !== frame) o.setFrame(frame); }
    else o.setTexture(key, frame ?? undefined);
    if (o.__waiting) { o.__waiting = false; o.setVisible(o.__v); }
  }

  loadTextures(tex) {
    let any = false;
    for (const key in tex) {
      if (this.textures.exists(key) || this.loading.has(key)) continue;
      const [url, fw, fh] = tex[key];
      if (fw) this.load.spritesheet(key, url, { frameWidth: fw, frameHeight: fh }); else this.load.image(key, url);
      this.loading.add(key); any = true;
    }
    if (!any) return;
    this.load.once('complete', () => {
      for (const [key, objs] of this.waiting) {
        if (!this.textures.exists(key)) continue;
        for (const o of objs) if (o.active) this.setTexture(o, key, o.__f);
        this.waiting.delete(key);
      }
    });
    this.load.start();
  }

  clear() {
    for (const o of this.byId.values()) o.destroy();
    this.byId.clear(); this.waiting.clear();
  }

  // Glide between snapshots: each value moves from where it was to where the host said, over one snapshot interval
  // (the camera too, from the last snapshot's arrival).
  update() {
    if (this.queue.length && this.ready) this.flush();
    const now = performance.now(), t = Math.min(1, (now - this.lastAt) / this.interval);
    for (const o of this.byId.values()) {
      for (const k in o.__smooth) {                       // each glide runs from its own start
        const [a, b, prop, t0] = o.__smooth[k], u = Math.min(1, (now - t0) / this.interval);
        o[prop] = a + (b - a) * u;
        if (u >= 1) delete o.__smooth[k];
      }
    }
    for (const key of this.keys) {
      const L = this.layer(key); if (!L || !L.camTarget) continue;
      const to = L.camTarget, from = L.camFrom, c = L.cameras.main;
      const lerp = i => Math.abs(to[i] - from[i]) > 200 ? to[i] : from[i] + (to[i] - from[i]) * t;
      c.setScroll(lerp(0), lerp(1)); c.setZoom(to[2]);
      if (to[3] != null) c.setBackgroundColor(to[3]);
    }
  }
}
