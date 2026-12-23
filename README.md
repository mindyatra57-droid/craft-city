# Craft City

A small isometric city builder that runs in a phone browser and installs to the home
screen. Vanilla JavaScript and Canvas 2D, no dependencies, no build step: open
`index.html` and it runs.

## Play

Tap a tool at the bottom, then tap the map to build. Drag to pan, pinch to zoom,
hold and drag to paint a row of roads or zones.

- 48 x 48 tile map
- Roads, homes, shops, industry, power, water, parks, bulldoze
- Zones only grow next to a road, and only with power and water in reach
- Homes follow jobs, shops follow residents, industry follows the region
- Money: placement costs, daily upkeep, taxes from people and businesses
- Population, jobs, happiness (parks help, pollution hurts)
- Day and night cycle that changes the light, not just the clock
- Autosaves to localStorage every few seconds, with a fresh-start option

## Files

```
index.html            shell and HUD markup
css/style.css         HUD, toolbar, sheets
js/util.js            maths, seeded RNG, colour helpers, save encoding
js/art.js             procedural buildings, trees, glows
js/world.js           grid, simulation, money, services, save/load
js/render.js          camera, sprite cache, batched frame
js/ui.js              chips, meters, toolbar, sheets
js/main.js            input, clock, loop
sw.js                 offline shell
manifest.webmanifest  PWA manifest
icons/                app icons
```

## Debug hooks

`?demo=45&zoom=1&hour=21` builds a generated town for screenshots, and
`?bench=90` measures frame time. Neither writes a save.

## Android

`android/` holds a WebView wrapper and `.github/workflows/android.yml` builds a debug
APK on push to `main`. See the workflow for what it does.
