import { W, H, RES, MODE, PLAYER_COLORS, PALETTES, CATS, MOVES, SPECIALS, TOOLS, POWERUPS, aim, DIFFICULTY } from '../config.js';
import { skin, frame } from '../sprites.js';
import { speaker } from '../dialog.js';
import { MODES } from '../team.js';
import { currentCampaign, campaignInfo } from '../save.js';
import { consume, held, SOURCES } from '../input.js';
import { isRemote } from '../net.js';
import { sfx, settings, setVolume, toggleMute, needsUnlock } from '../sound.js';
import { ICON } from '../fx.js';
import { state, resetState, run, TITLE_MENU } from '../state.js';
import { ROOMS, AREAS } from '../maps.js';

const st = { fontFamily: 'system-ui, sans-serif', fontSize: '16px', color: '#ffffff', stroke: '#1c1630',
             strokeThickness: 4, resolution: RES };

// Everything pinned to the screen. Runs on top of the current room and survives room changes.
export class Hud extends Phaser.Scene {
  constructor() { super('hud'); }

  create() {
    aim(this.cameras.main);
    // One panel per player, four across the top (two each side of the centre buttons): P-number and hearts above,
    // the equipped special with its charge bar and the equipped tool with uses left below.
    this.gauges = this.add.graphics();
    this.rows = [10, 222, 530, 742].map((x, i) => {
      const y = 8, icon = { ...st, fontSize: '14px' };
      return { x, y, tag: this.add.text(x, y, 'P' + (i + 1), { ...st, fontStyle: 'bold', color: PLAYER_COLORS[i].css }),
               label: this.add.text(x + 28, y, '', st), special: this.add.text(x, y + 23, '', icon),
               picture: this.add.image(x, y + 34, 'slash').setOrigin(0, 0.5).setVisible(false),      // for specials whose icon is a drawing
               tool: this.add.text(0, y + 23, '', icon), left: this.add.text(0, y + 23, '', icon),
               toolPic: this.add.image(0, y + 34, 'slash').setOrigin(0, 0.5).setVisible(false), hearts: [],
               mate: this.add.text(0, y + 27, '', { ...st, fontSize: '11px', strokeThickness: 3, color: '#d9d2f2' }).setVisible(false),
               paws: this.add.text(x + 200, y + 1, '', { ...st, fontSize: '13px', fontStyle: 'bold', color: '#ffe066', strokeThickness: 3 }).setOrigin(1, 0).setVisible(false) };
    });
    this.setPlayers([]);
    this.combo = this.add.text(14, 84, '', { ...st, fontSize: '26px', fontStyle: 'bold', color: '#ffe066', strokeThickness: 6 }).setVisible(false);
    this.comboShown = 0;
    // A page that loses focus stops receiving the controller. Say so, instead of leaving the cats frozen.
    this.focusHint = this.add.text(W / 2, 300, 'Tap the screen to give the controller back to the game',
      { ...st, fontSize: '22px', fontStyle: 'bold', color: '#ffe066', strokeThickness: 6 }).setOrigin(0.5).setVisible(false);
    this.bossBar = this.add.graphics();
    this.bossName = this.add.text(W / 2, 50, '', { ...st, fontSize: '15px', fontStyle: 'bold' }).setOrigin(0.5, 0);
    this.score = this.add.text(W - 12, 56, '', { ...st, fontSize: '14px', align: 'right' }).setOrigin(1, 0);
    this.banner = this.add.text(W / 2, 120, '', { ...st, fontSize: '40px', fontStyle: 'bold', strokeThickness: 7, align: 'center' })
      .setOrigin(0.5).setAlpha(0);
    this.shade = this.add.rectangle(W / 2, H / 2, W, H, 0x100c20, 0.6).setVisible(false);
    this.shade.setFillStyle(0x100c20, 0.82);
    this.pausedText = this.add.text(W / 2, 84, 'PAUSED', { ...st, fontSize: '34px', fontStyle: 'bold', strokeThickness: 7 }).setOrigin(0.5).setVisible(false);
    this.pausedHint = this.add.text(W / 2, 524, 'Start or P: carry on      Hold Start or R: start over      D-pad: sound      M: mute', { ...st, fontSize: '16px', color: '#ffe066' }).setOrigin(0.5).setVisible(false);
    // The pause screen doubles as the manual. Tools, specials and pick-ups are read from config, so new ones show up here.
    const up = MODE === 'brawler';
    const pages = [
      ['CONTROLLER', [
        'Move: stick or d-pad' + (up ? ' (up and down too)' : ''),
        'Jump: bottom button', 'Attack: left button', 'Special: right button', 'Tool: top button',
        'Swap cat: Select', 'Next tool: Select + top', 'Next special: Select + right',
        'Pause: Start', '',
        'KEYBOARD', up ? 'WASD move   Space jump' : 'A D move   W jump', 'F attack   G special   H tool', 'Q swap   E next tool   T next special']],
      ['MOVES', [
        'Combo: keep pressing attack', 'Tail somersault: attack in the air',
        ...(up ? Object.values(MOVES).map(m => m.name + ': ' + m.how) : []), '',
        'THE CATS  (pick two; Select swaps)', ...Object.values(CATS).map(c => c.name + ': ' + c.blurb), '',
        'THE STREET', 'Clear every wave to open the doors.',
        ...(up ? ['Wall doors: walk up. Benji smashes crates.'] : [])]],
      ['TOOLS  (uses refill in each street)', [
        ...Object.values(TOOLS).map(t => t.icon + '  ' + t.name + ' \u00D7' + t.uses + ': ' + t.tip), '',
        'SPECIALS  (the bar must be full)',
        ...Object.values(SPECIALS).map(s => s.icon + '  ' + s.name + ': ' + s.tip), '',
        'PICK-UPS',
        ...Object.values(POWERUPS).filter(u => !u.tool && !u.special).map(u => u.icon + '  ' + u.name.replace(/!$/, '') +
          (u.time ? ': double damage for ' + u.time / 1000 + ' s' : u === POWERUPS.bell ? ': blocks one hit' : ''))]]];
    this.manual = pages.flatMap(([head, lines], i) => {
      const x = 34 + i * 306;
      return [this.add.text(x, 112, head, { ...st, fontSize: '15px', fontStyle: 'bold', color: '#ffe066' }),
              this.add.text(x, 136, lines.join('\n'), { ...st, fontSize: '12px', strokeThickness: 3, lineSpacing: 3, wordWrap: { width: 292 } })];
    });
    this.manual.forEach(o => o.setVisible(false));
    // Sound settings on the pause screen: up/down picks Music or Effects, left/right changes it. Tapping the arrows works too.
    this.audioRow = 0; this.audioStick = {};
    this.audioLines = ['music', 'effects'].map((key, i) => {
      const x = 104, y = 76 + i * 22, label = this.add.text(x, y, '', { ...st, fontSize: '15px' }).setOrigin(1, 0.5);
      const arrow = (text, dir) => this.add.text(0, y, text, { ...st, fontSize: '16px', color: '#ffe066' }).setOrigin(0.5)
        .setInteractive({ useHandCursor: true }).on('pointerdown', () => { this.audioRow = i; this.nudgeVolume(dir); });
      const bar = this.add.text(x + 30, y, '', { ...st, fontSize: '13px' }).setOrigin(0, 0.5);
      const less = arrow('\u25C0', -1).setX(x + 16), more = arrow('\u25B6', 1);
      return { key, label, bar, more, objs: [label, bar, less, more] };
    });
    this.audioObjs = this.audioLines.flatMap(l => l.objs);
    this.audioObjs.forEach(o => o.setVisible(false));
    this.drawAudio();
    this.paused = false;
    this.title = this.add.text(W / 2, 104, 'BENJI & LUNA', { ...st, fontSize: '54px', fontStyle: 'bold', strokeThickness: 8 }).setOrigin(0.5);
    const platformer = [
      'Controller buttons by position: bottom jump   left attack   right special   top tool',
      'Select swaps cat   Select + top: next tool   Select + right: next special',
      'Keyboard 1: A D move   W jump   F attack   G special   H tool   Q swap   E next tool   T next special',
      'Keyboard 2: \u2190 \u2192 move   \u2191 jump   , attack   . special   / tool   Right Shift swap   \' next tool   ; next special'];
    const brawler = [
      'Controller buttons by position: bottom jump   left attack   right special   top tool',
      'Select swaps cat   Select + top: next tool   Select + right: next special',
      'Keyboard 1: W A S D move   Space jump   F attack   G special   H tool   Q swap   E next tool   T next special',
      'Keyboard 2: arrows move   Enter jump   , attack   . special   / tool   Right Shift swap   \' next tool   ; next special'];
    this.help = this.add.text(W / 2, 150,
      'Press a button to join (up to 4 cats)\n' + (MODE === 'brawler' ? brawler : platformer).join('\n') + '\n' +
      'Keep pressing attack for a combo. Attack in the air for a tail somersault.\n' +
      'Touch: buttons at the bottom of the screen\n' +
      'Pause: Start or P      Start over: R, hold Start, or tap \u21BB twice      Sound: M      Hitboxes: `',
      { ...st, fontSize: '14px', align: 'center', lineSpacing: 6 }).setOrigin(0.5, 0);
  }

  // list: [{ n, hp, max, down, status, special: { icon, charge: 0..1 }, tool: { icon, left } | null }], in player order.
  // (The platformer still sends { label, color } instead of n/hp/max; that is shown as plain text.)
  setPlayers(list, joinable = true) {      // joinable: show 'press a button to join' in the next free slot
    const g = this.gauges; g.clear();
    this.rows.forEach((row, i) => {
      const p = list[i];
      for (const k of ['tag', 'label', 'special', 'tool', 'left']) row[k].setVisible(!!p && (k === 'tag' || k === 'label' || k === 'special' || !!p.tool));
      row.mate.setVisible(false);
      row.tag.setAlpha(1); row.label.setAlpha(1);
      row.paws.setVisible(!!p && p.paws !== undefined).setText(p && p.paws !== undefined ? '\uD83D\uDC3E' + p.paws : '');    // this player's own paws
      if (!p) {
        row.picture.setVisible(false); row.toolPic.setVisible(false); row.hearts.forEach(h => h.setVisible(false));
        if (joinable && i === list.length && list.length && MODE === 'brawler') {             // the next free slot: anyone can still join
          row.tag.setVisible(true).setAlpha(0.55); row.label.setVisible(true).setAlpha(0.7).setX(row.x + 28).setFontSize(13).setText('press a button to join');
        }
        return;
      }
      if (p.picking) {                                 // still choosing a team: see the picker below the row
        for (const k of ['special', 'tool', 'left']) row[k].setVisible(false);
        row.picture.setVisible(false); row.toolPic.setVisible(false); row.hearts.forEach(h => h.setVisible(false));
        row.label.setX(row.x + 28).setText('picking...').setFontSize(14); return;
      }
      const color = p.color || PLAYER_COLORS[i].hex;
      const drawnHearts = this.textures.exists('icons') && !p.label && !p.down;
      row.hearts.forEach(h => h.setVisible(false));
      if (p.label) {                                   // just a line of text (the climb, the platformer)
        row.tag.setVisible(false); row.label.setX(row.x).setText(p.label).setFontSize(14);
        if (!p.special) { for (const k of ['special', 'tool', 'left']) row[k].setVisible(false); row.picture.setVisible(false); row.toolPic.setVisible(false); return; }
      }
      else if (drawnHearts) {                          // a row of drawn hearts, smaller when there are many
        const size = p.max > 7 ? 12 : 14, gap = size + 1;
        for (let k = 0; k < p.max; k++) {
          const h = row.hearts[k] || (row.hearts[k] = this.add.image(0, 0, 'icons', ICON.heart).setOrigin(0, 0.5));
          h.setFrame(k < p.hp ? ICON.heart : ICON.heartEmpty).setDisplaySize(size, size).setPosition(row.x + 28 + k * gap, row.y + 10).setVisible(true);
        }
        row.label.setX(row.x + 28 + p.max * gap + 2).setText(p.status || '').setFontSize(14);
      } else row.label.setX(row.x + 28).setText((p.down ? 'netted!' : '\u2665'.repeat(p.hp) + '\u2661'.repeat(Math.max(0, p.max - p.hp))) + (p.status ? ' ' + p.status : ''))
        .setFontSize(p.max > 9 ? 13 : 16);
      if (!p.special) {                                // nothing bought yet: no special gauge, the tool (if any) where it would be
        row.special.setVisible(false); row.picture.setVisible(false); row.toolPic.setVisible(false);
        if (!p.tool) { row.tool.setVisible(false); row.left.setVisible(false); this.showMate(row, p, row.x); return; }
      }
      const ready = p.special ? p.special.charge >= 1 : false, w = 44, h = 8, by = row.y + 30;
      let bx = row.x - w - 14;                         // with no special the tool sits at the start of the row
      if (p.special) {
        const iconed = this.textures.exists('icons') && p.special.frame !== undefined, drawn = iconed || !!p.special.image;
        row.special.setText(p.special.icon).setAlpha(ready ? 1 : 0.45).setVisible(!drawn);
        row.picture.setVisible(drawn).setAlpha(ready ? 1 : 0.45);
        if (iconed) row.picture.setTexture('icons', p.special.frame).setDisplaySize(20, 20);
        else if (drawn) row.picture.setTexture(p.special.image).setDisplaySize(26, 14);
        bx = row.x + (drawn ? (iconed ? 21 : 26) : row.special.width) + 5;
        g.fillStyle(0x1c1630, 1); g.fillRect(bx - 2, by - 2, w + 4, h + 4);
        g.fillStyle(0xffffff, 0.18); g.fillRect(bx, by, w, h);
        g.fillStyle(ready ? color : 0xffffff, ready ? 1 : 0.5); g.fillRect(bx, by, w * p.special.charge, h);
      }
      row.toolPic.setVisible(false);
      if (!p.tool) { if (p.special) this.showMate(row, p, bx + w + 14); return; }
      const x = bx + w + 14, toolIcon = this.textures.exists('icons') && p.tool.frame !== undefined;
      row.tool.setText(p.tool.icon).setX(x).setAlpha(p.tool.left ? 1 : 0.35).setVisible(!toolIcon);
      if (toolIcon) row.toolPic.setTexture('icons', p.tool.frame).setDisplaySize(20, 20).setX(x).setAlpha(p.tool.left ? 1 : 0.35).setVisible(true);
      row.left.setText('\u00D7' + p.tool.left).setX(x + (toolIcon ? 21 : row.tool.width) + 3).setAlpha(p.tool.left ? 1 : 0.45);
      this.showMate(row, p, row.left.x + row.left.width + 10);
    });
  }

  // The partner waiting on the bench: name and hearts, dimmed while resting from a netting.
  showMate(row, p, x) {
    if (!p.partner) return;
    const m = p.partner, crew = m.hp === null;                 // mode B: hearts are shared, so just who is next
    const hp = crew ? '' : m.hp > 0 ? ' \u2665' + m.hp : ' zz', fit = name => row.mate.setText('\u21C4' + name + hp);
    fit(m.name); if (x + row.mate.width > row.x + 206) fit(m.name.slice(0, 3));      // never into the next player's row
    row.mate.setX(x).setAlpha(crew || m.hp > 0 ? 1 : 0.5).setVisible(true);
  }

  // A player's team picker, under their row: the cat on offer, what it is good at, and who is picked so far.
  // info: { key, chosen: [keys], slot } or null to close.
  showPicker(slot, info) {
    this.pickers = this.pickers || {};
    let k = this.pickers[slot];
    if (!info) { if (k) k.objs.forEach(o => o.setVisible(false)); return; }
    const x = this.rows[slot].x, y = 50, col = PLAYER_COLORS[slot];
    if (!k) {
      const t = (dx, dy, size, extra = {}) => this.add.text(x + dx, y + dy, '', { ...st, fontSize: size, ...extra });
      k = this.pickers[slot] = {
        bg: this.add.rectangle(x - 4, y, 206, 232, 0x1c1630, 0.9).setOrigin(0, 0).setStrokeStyle(3, col.hex, 1),
        head: t(6, 6, '14px', { fontStyle: 'bold', color: col.css }),
        cat: this.add.image(x + 99, y + 112, 'slash').setOrigin(0.5, 1),
        less: t(10, 80, '22px', { color: '#ffe066' }), more: t(176, 80, '22px', { color: '#ffe066' }),
        name: t(99, 116, '18px', { fontStyle: 'bold' }).setOrigin(0.5, 0),
        blurb: t(99, 140, '12px', { strokeThickness: 3, align: 'center', wordWrap: { width: 190 } }).setOrigin(0.5, 0),
        picked: t(99, 170, '12px', { strokeThickness: 3, color: '#9ad6a0', align: 'center', wordWrap: { width: 190 } }).setOrigin(0.5, 0),
        hint: t(99, 210, '11px', { strokeThickness: 3, color: '#ffe066' }).setOrigin(0.5, 0)
      };
      k.less.setText('\u25C0'); k.more.setText('\u25B6');
      k.objs = [k.bg, k.head, k.cat, k.less, k.more, k.name, k.blurb, k.picked, k.hint];
    }
    const c = CATS[info.key], tex = skin(this, info.key, info.colour), crew = info.mode === 'B';
    if (this.textures.exists(tex)) { k.cat.setTexture(tex, 0); k.cat.setScale(Math.min(1.25, 76 / k.cat.frame.height)); }
    if (info.stage === 'colour') {                         // mode B, after the cats: the colour they all wear
      k.head.setText('P' + (slot + 1) + '  pick your colour');
      k.name.setText(PALETTES[info.colour].name); k.blurb.setText('all your cats wear it');
      k.hint.setText('attack: this one    special: back');
    } else {
      k.head.setText('P' + (slot + 1) + (crew ? '  pick cats (' + info.chosen.length + ' of up to ' + info.max + ')' : '  pick cat ' + (info.chosen.length + 1) + ' of 2'));
      k.name.setText(c.name); k.blurb.setText(c.blurb);
      k.hint.setText(crew ? (info.chosen.length ? 'attack: add   jump: done   special: undo' : 'attack: pick    special: undo') : 'attack: pick    special: undo');
    }
    k.picked.setText(info.chosen.length ? 'Picked: ' + info.chosen.map(key => CATS[key].name).join(', ') : '');
    k.objs.forEach(o => o.setVisible(true));
  }

  // The party's golden paws, under the street name.
  setPaws(n) {
    if (!this.pawText) {
      this.pawIcon = this.textures.exists('icons') ? this.add.image(0, 85, 'icons', ICON.paw).setDisplaySize(18, 18) : null;
      this.pawText = this.add.text(W - 12, 76, '', { ...st, fontSize: '16px', fontStyle: 'bold', color: '#ffe066' }).setOrigin(1, 0);
    }
    const on = state.party.length > 0 && n !== null;          // null: hidden (each player's paws are in their row)
    this.pawText.setText((this.pawIcon ? '' : '\uD83D\uDC3E ') + n).setVisible(on);
    if (this.pawIcon) this.pawIcon.setX(W - 24 - this.pawText.width).setVisible(on);
  }

  // Party hit counter: shown from 3 hits up, pops when it grows.
  setCombo(n) {
    this.combo.setVisible(n >= 3);
    if (n >= 3 && n !== this.comboShown) {
      this.combo.setText(n + ' HITS'); this.combo.setScale(1.3);
      this.tweens.killTweensOf(this.combo); this.tweens.add({ targets: this.combo, scale: 1, duration: 140 });
    }
    this.comboShown = n;
  }

  // boss: { name, hp: 0..1, raging } or null
  setBoss(boss) {
    const g = this.bossBar; g.clear(); this.bossName.setVisible(!!boss);
    if (!boss) return;
    this.bossName.setText(boss.name);
    const w = 380, x = W / 2 - w / 2, y = 74;
    g.fillStyle(0x1c1630, 1); g.fillRect(x - 3, y - 3, w + 6, 16);
    g.fillStyle(0xffffff, 0.18); g.fillRect(x, y, w, 10);
    g.fillStyle(boss.raging ? 0xff5a5a : 0xffb84a, 1); g.fillRect(x, y, w * Math.max(0, boss.hp), 10);
  }

  // ---------- dialog ----------
  // A story section (src/dialog.js): the game waits while a box at the bottom shows one line at a time, with the
  // speaker's picture; any button moves on. `talkers` () -> [{ cat, n }]: the cats out right now, player order.
  story(lines, talkers, done) {
    if (!lines.length) { if (done) done(); return; }
    if (!this.storyBox) {
      const y = 404;
      this.storyBox = {
        bg: this.add.rectangle(W / 2, y, 920, 124, 0x1a1030, 0.94).setOrigin(0.5, 0).setStrokeStyle(3, 0xffe066).setDepth(995),
        pic: this.add.sprite(110, y + 116, 'slash').setOrigin(0.5, 1).setDepth(996),
        name: this.add.text(200, y + 12, '', { ...st, fontSize: '18px', fontStyle: 'bold', color: '#ffe066' }).setDepth(996),
        text: this.add.text(200, y + 40, '', { ...st, fontSize: '20px', wordWrap: { width: 700 }, lineSpacing: 4 }).setDepth(996),
        more: this.add.text(W - 40, y + 112, '\u25B6 press a button', { ...st, fontSize: '12px', color: '#ffe066' }).setOrigin(1, 1).setDepth(996)
      };
      this.storyBox.bg.setInteractive().on('pointerdown', () => { this.storyTap = true; });
    }
    this.storyQueue = [...lines]; this.storyTalkers = talkers; this.storyDone = done; this.storyOn = true; this.storyPrev = {};
    for (const src in SOURCES) { const r = SOURCES[src](); this.storyPrev[src] = r || {}; }        // a button already down does not skip
    this.setPaused(true, true); this.shade.setAlpha(0.35);
    this.storyNext();
  }

  storyNext() {
    const b = this.storyBox, line = this.storyQueue.shift();
    if (!line) {                                       // done: the game carries on
      Object.values(b).forEach(o => o.setVisible(false)); this.storyOn = false; this.shade.setAlpha(1);
      this.setPaused(false); const d = this.storyDone; this.storyDone = null; if (d) d(); return;
    }
    const who = speaker(line.who, this.storyTalkers || (() => []));
    Object.values(b).forEach(o => o.setVisible(true));
    b.name.setText(who.name); b.text.setText(line.text); this.storyAt = performance.now();
    const tex = this.portrait(who);
    b.pic.setVisible(!!tex);
    if (tex) { b.pic.setTexture(tex.key, tex.frame); b.pic.setScale(Math.min(1.4, 110 / b.pic.frame.height, 160 / b.pic.frame.width)); b.pic.setFlipX(!!tex.flip); }
    b.name.setX(tex ? 200 : 60); b.text.setX(tex ? 200 : 60);
    sfx('cycle');
  }

  // The picture for a speaker: a cat in its player's colour, a boss or officer standing, the helicopter.
  portrait(who) {
    if (who.cat) {
      const e = state.party.find(q => q.team && q.team.includes(who.cat));
      const key = skin(this, who.cat, e ? e.colour : 'classic');
      return { key, frame: frame(who.cat, 'idle', 0) || 0 };
    }
    const n = who.name.toLowerCase().replace(/^the /, '').replace(/\s+/g, '');
    if (n === 'helicopter' && this.textures.exists('fly-heli-body')) return { key: 'fly-heli-body', frame: 0, flip: true };
    const off = n === 'officer' ? 'officer-uniform' : 'officer-' + n;
    if (this.textures.exists(off)) return { key: off, frame: frame(off, 'idle', 0) || 0 };
    return null;
  }

  storyInput() {
    let go = this.storyTap; this.storyTap = false;
    for (const src in SOURCES) {
      const r = SOURCES[src](), prev = this.storyPrev[src] || {};
      if (r && ['jump', 'attack', 'special', 'tool', 'swap'].some(k => r[k] && !prev[k])) go = true;
      this.storyPrev[src] = r || {};
    }
    if (go && performance.now() - this.storyAt > 300) this.storyNext();
  }

  // A quick bubble over someone's head (a bark), at a screen position.
  bubble(text, x, y) {
    const t = this.add.text(Phaser.Math.Clamp(x, 120, W - 120), Math.max(70, y), text, { ...st, fontSize: '15px', color: '#1c1630', backgroundColor: '#fff8e8',
      stroke: '#fff8e8', strokeThickness: 0, padding: { x: 8, y: 5 }, align: 'center', wordWrap: { width: 240 } }).setOrigin(0.5, 1).setDepth(990);
    this.tweens.add({ targets: t, y: t.y - 10, duration: 300 });
    this.tweens.add({ targets: t, alpha: 0, delay: 2200, duration: 400, onComplete: () => t.destroy() });
  }

  update() {
    if (this.storyOn) { this.storyInput(); return; }
    // Losing focus (on an iPad: a shoulder button) freezes the game where it is, so no one is netted while the
    // controller is away; it carries on by itself a moment after the tap that brings the controller back.
    const focused = document.hasFocus();
    this.focusHint.setVisible(!focused).setDepth(20);
    if (!focused && state.party.length && !this.paused) { this.setPaused(true, true); this.autoPaused = true; this.backAt = 0; }
    if (focused && this.autoPaused) {
      if (!this.backAt) { this.backAt = performance.now() + 700; this.showBanner('Ready...', 650); }
      else if (performance.now() > this.backAt) { this.autoPaused = false; this.setPaused(false); }
    }
    const quiet = needsUnlock() && document.hasFocus();
    if (!this.soundHint) this.soundHint = this.add.text(W / 2, 528, '\u{1F507} Click, tap or press a key to turn the sound on   (a controller button does not count)',
      { ...st, fontSize: '14px', color: '#ffe066' }).setOrigin(0.5, 1).setDepth(10);
    this.soundHint.setVisible(quiet && !this.paused);
    if (consume('KeyM')) this.showBanner(toggleMute() ? 'Sound off  (M)' : 'Sound on', 1000), this.drawAudio();
    if (this.paused) this.readAudioInput();
    const toggle = consume('KeyP', 9) | consume('Pause');                             // always read, so a press on the title is not saved up
    if (!state.party.length) {
      if (this.paused) this.setPaused(false);
      if (consume('KeyC') && this.titleArt) { this.helpOpen = !this.helpOpen; this.showTitle(this.titleOn); }
      return;
    }
    if (toggle) { this.autoPaused = false; this.setPaused(!this.paused); }          // Start / + on a controller
    else if (this.paused && (held(9, 1200) | consume('KeyR') | consume('Restart'))) {   // the game scene is asleep, so start over from here
      this.setPaused(false); resetState();
      if (['climb', 'cart', 'fly'].includes(this.gameKey)) { this.scene.stop(this.gameKey); this.scene.start('brawl', { room: AREAS[run.area].streets[0] }); }
      else this.scene.get(this.gameKey).scene.restart({ room: MODE === 'brawler' ? AREAS[run.area].streets[0] : ROOMS[0] });
    }
  }

  // Pausing puts the game scene to sleep: its update, tweens, animations and timers all stop. Phaser's scene clock
  // would jump forward by the length of the pause on waking (it follows the game clock), and every "until" time in
  // the game is measured on it, so the clock is wrapped once to leave paused time out.
  get gameKey() {
    for (const k of ['climb', 'cart', 'fly']) if (this.scene.isActive(k) || this.scene.isPaused(k)) return k;      // side-view rooms
    return MODE === 'brawler' ? 'brawl' : 'room';
  }
  setPaused(on, quiet = false) {
    const game = this.scene.get(this.gameKey), clock = game.time, loop = this.game.loop;
    if (clock.skipped === undefined) {
      const update = clock.update, events = game.sys.events; clock.skipped = 0;
      clock.update = function (time, delta) { update.call(this, time - this.skipped, delta); };
      events.off('update', update, clock); events.on('update', clock.update, clock);      // swap the listener already registered; restarts pick up the new one
    }
    if (on === this.paused) return;
    this.paused = on;
    if (on) { this.pausedAt = loop.time; this.scene.pause(this.gameKey); }
    else { clock.skipped += loop.time - this.pausedAt; this.scene.resume(this.gameKey); }
    this.shade.setVisible(on);
    for (const o of [this.pausedText, this.pausedHint, ...this.manual, ...this.audioObjs]) o.setVisible(on && !quiet);
    if (on) { this.audioStick = {}; for (const src in SOURCES) { const r = SOURCES[src](); if (r) this.audioStick[src] = { x: r.x || 0, y: r.y || 0 }; } this.drawAudio(); }
    sfx('pause');
  }

  // One push of a stick, d-pad or key moves one step; holding it does not repeat.
  readAudioInput() {
    for (const src in SOURCES) {
      if (isRemote(src)) continue;                       // the pause menu is the host's
      const r = SOURCES[src](); if (!r) continue;
      const was = this.audioStick[src] || { x: 0, y: 0 }, x = r.x || 0, y = r.y || 0;
      if (y && y !== was.y) { this.audioRow = (this.audioRow + 1) % this.audioLines.length; this.drawAudio(); }
      if (x && x !== was.x) this.nudgeVolume(x);
      this.audioStick[src] = { x, y };
    }
  }

  nudgeVolume(dir) {
    const key = this.audioLines[this.audioRow].key;
    if (settings.muted) toggleMute();
    setVolume(key, settings[key] + dir * 0.1);
    this.drawAudio(); if (key === 'effects') sfx('cycle');
  }

  drawAudio() {
    this.audioLines.forEach((l, i) => {
      const v = Math.round(settings[l.key] * 10), on = i === this.audioRow;
      l.label.setText((on ? '\u25B8 ' : '') + (l.key === 'music' ? 'Music' : 'Effects')).setColor(on ? '#ffe066' : '#ffffff');
      l.bar.setText(settings.muted ? 'muted (M)' : '\u25A0'.repeat(v) + '\u25A1'.repeat(10 - v)).setAlpha(on ? 1 : 0.7);
      l.more.setX(l.bar.x + l.bar.width + 12);
    });
  }

  showTitle(on) {
    // The painted title screen (art/raw/title.png) fills the screen, logo and all. Without it: the drawn logo
    // (art/raw/logo.png) or the title text, over the street.
    const art = this.textures.exists('title');
    if (art && !this.titleArt) {
      this.titleArt = this.add.image(W / 2, H / 2, 'title').setDisplaySize(W, H).setDepth(-10);
      const corner = (x, ox, align) => this.add.text(x, 522, '', { ...st, fontSize: '14px', fontStyle: 'bold', color: '#ffe066', strokeThickness: 6, align, lineSpacing: 1 }).setOrigin(ox, 1);
      this.areaPick = corner(14, 0, 'left'); this.levelPick = corner(W - 14, 1, 'right');
      this.helpBack = this.add.rectangle(W / 2, 270, 900, 250, 0x1a1030, 0.85).setStrokeStyle(2, 0xffe066).setDepth(-1);
      this.helpHint = this.add.text(10, 8, 'C or tap: controls', { ...st, fontSize: '13px' }).setInteractive({ useHandCursor: true })
        .on('pointerdown', () => { this.helpOpen = !this.helpOpen; this.showTitle(true); });
    }
    if (!this.logo && !art && this.textures.exists('logo')) { this.logo = this.add.image(W / 2, 92, 'logo'); this.logo.setScale(Math.min(640 / this.logo.width, 100 / this.logo.height)); }
    this.titleOn = on; document.body.classList.toggle('title', on);
    this.title.setVisible(on && !art && !this.logo); if (this.logo) this.logo.setVisible(on);
    if (!this.areaLine) this.areaLine = this.add.text(W / 2, 462, '', { ...st, fontSize: '22px', fontStyle: 'bold', color: '#ffe066', strokeThickness: 6 }).setOrigin(0.5);
    const picks = on && MODE === 'brawler' && AREAS.length > 1, diff = (DIFFICULTY[run.difficulty] || DIFFICULTY.normal).name;
    // The title menu: area, difficulty, mode; up/down moves the cursor, left/right changes (src/brawl/scene.js).
    const M = MODES[run.mode] || MODES.A, c = currentCampaign(), info = campaignInfo(c);
    const text = {
      campaign: 'Campaign ' + (c + 1) + ': ' + (info ? info.paws + ' paws, ' + (AREAS[info.area] || AREAS[0]).name : 'new'),
      area: AREAS.length ? 'Start in: ' + AREAS[run.area].name : '', difficulty: diff, mode: 'Mode ' + run.mode + ': ' + M.name,
      erase: run.eraseArmed ? 'Erase campaign ' + (c + 1) + '? Push again' : 'Erase campaign ' + (c + 1)
    };
    const menu = TITLE_MENU.map((k, i) => (run.menuRow === i ? '\u25C0 ' + text[k] + ' \u25B6' : '    ' + text[k])).join('\n');
    const tip = { campaign: 'each saved separately', area: 'any area is open', difficulty: 'how tough it is',
                  mode: M.blurb, erase: 'wipes its paws and buys' }[TITLE_MENU[run.menuRow]];
    if (art) {
      this.titleArt.setVisible(on); this.helpHint.setVisible(on);
      this.help.setVisible(on && !!this.helpOpen).setY(160); this.helpBack.setVisible(on && !!this.helpOpen);
      this.areaLine.setVisible(false);
      this.areaPick.setVisible(picks).setText(menu);
      this.levelPick.setVisible(picks).setText(tip + '\nup / down: choose\nleft / right: change');
      return;
    }
    this.help.setVisible(on);
    this.areaLine.setVisible(picks);
    if (on && AREAS.length) this.areaLine.setText(menu + '\nup / down: choose   left / right: change');
  }

  // hold = ms before fading out; 0 keeps it up.
  showBanner(text, hold) {
    this.banner.setText(text).setAlpha(1);
    this.tweens.killTweensOf(this.banner);
    if (hold) this.tweens.add({ targets: this.banner, alpha: 0, delay: hold, duration: 500 });
  }
}
