import { W, H, RES, GRAVITY } from './config.js';
import { Boot } from './scenes/boot.js';
import { Room } from './scenes/room.js';
import { Hud } from './scenes/hud.js';
import { Brawl } from './brawl/scene.js';
import { Climb } from './climb/scene.js';
import { Cart } from './cart/scene.js';
import { Fly } from './fly/scene.js';
import { NET, startNet } from './net.js';
import { Mirror, layersFor } from './screen.js';

// Online, a guest runs no game of its own: Boot loads the art, then Mirror draws the host's scenes (src/net.js).
const HOST_SCENES = ['room', 'brawl', 'climb', 'cart', 'fly', 'hud'];
const scenes = NET.role === 'guest' ? [Boot, new Mirror(HOST_SCENES), ...layersFor(HOST_SCENES)] : [Boot, Room, Brawl, Climb, Cart, Fly, Hud];

window.__game = new Phaser.Game({
  type: Phaser.AUTO, parent: 'game', width: W * RES, height: H * RES, backgroundColor: '#1c1630',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  physics: { default: 'arcade', arcade: { gravity: { y: GRAVITY } } },
  scene: scenes
});
if (NET.role) startNet(window.__game);

// A mistake in one frame must never stop the whole game: an error thrown inside a frame would end the browser's
// animation loop and leave the picture frozen. Log it (window.__errors keeps the last few, for testing) and carry on.
window.__errors = [];
const step = window.__game.step;
window.__game.step = function (time, delta) {
  try { step.call(this, time, delta); }
  catch (e) { console.error(e); window.__errors.push(String(e && e.stack || e)); if (window.__errors.length > 20) window.__errors.shift(); }
};
