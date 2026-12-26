# Six Love — Jamaican Dominoes

A 3D dominoes table played by Jamaican rules, built with three.js, with online tables on Cloudflare.

- **Game types:** partner or cut-throat, with six-love or first-to-six scoring.
- **Rules:** double-six set, seven tiles each, anticlockwise, no drawing. Double six poses the first game, after a draw and after the score goes back to love.
- **Online:** private tables by code or link, or public tables anyone can join from the lobby list.
- **Play:** tap a tile to play it; drag to tilt the camera, pinch or scroll to zoom.

## Layout

- `public/` — the game: `index.html`, `engine.js` (rules), `game.js` (table, input, bots). No build step.
- `src/worker.js` — Cloudflare Worker. Serves `public/` and runs one Durable Object per table code, plus one that lists the public tables. The server deals, runs the bots and only sends each player their own hand.
- `wrangler.jsonc` — Worker configuration.

## Deploy

In the Cloudflare dashboard: Workers & Pages → Create → import this repository. Keep the default deploy command (`npx wrangler deploy`). Every push to `main` redeploys.

Locally: `npx wrangler dev`, or `npx wrangler deploy` after `npx wrangler login`.

Opened as plain static files (for example on GitHub Pages) the game plays against bots only. To give a static copy online tables, set `window.SIX_LOVE_SERVER` in `public/index.html` to the Worker URL.
