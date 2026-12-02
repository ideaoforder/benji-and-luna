# Commissioner: two additional forms

Two untouched production source sheets extend the original open grabber rig:

- `art/raw/boss-commissioner-armoured.png`: purple-and-brass upper shell, broad shoulders and a closed teal canopy. The Commissioner's moustache and cap remain visible. Orange vents brighten during attacks; hurt cracks the canopy.
- `art/raw/boss-commissioner-overdrive.png`: extended piston legs, raised shoulder cooling plates, an open cracked canopy and orange joints. The original paw crest, purple chassis and brass feet connect it visually to the earlier forms.

Both face right and use flat magenta. Each has six rows: **idle4, walk4, windup2, swing2, hurt1, call2**. The summon row reaches toward/presses the red control. No separate projectiles, smoke or effects are included. No transformation animation or extra grab/throw row is included.

[Measured manifest](commissioner-forms-originals.json) records source dimensions, SHA-256 hashes, matching generator filenames, detected pose bounds and row counts. Both sheets pass the existing cutter's detection/count stage (15 poses apiece). Originals are byte-identical to the generator output. No runtime assets or gameplay have been changed.

Suggested starting heights are 240 for Armoured and 280 for Overdrive, against the original's 220. These are proposals, not changed gameplay settings. Align the feet across phases, then compare the officer's head and paw-crest dimensions to keep the pilot and core chassis consistent while the armor/legs enlarge. Use one scale per sheet; do not fit individual pose bounds independently. Check row-to-row chassis registration in the packed animation, especially the wider call and attack poses. All drawings fit within the canvas; use detected outlines rather than an equal grid.

Claude can import these as separate phase keys and decide phase thresholds, weak-point timing and collision bounds. Playtesting, animation alignment and phase-transition behavior remain pending. The artwork supplies pose sequences, not a tested boss implementation.
