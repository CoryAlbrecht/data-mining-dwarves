# The game picks when a new service worker takes over

vite-plugin-pwa runs in `prompt` mode, not `autoUpdate`. A new deploy's service worker installs
and then waits; the client (`apps/client/src/state/update.ts`) decides when it takes over and
reloads the page in the same step: at the next resume, when the player taps ♽ in the HUD, or at
once when the server refuses a Mine because the Mine identity changed (409). Under `autoUpdate`,
the built `sw.js` called `skipWaiting()` and `clientsClaim()`, so the new worker took over pages
that were still running the old bundle and nothing reloaded them. Such a page could ask the new
worker for hashed font files that the new deploy no longer has, and its first reload after a 409
was served the old precached `index.html`, so it needed a second one (and an installed app has no
reload button). Waiting for a resume or a tap also means play is never interrupted unasked: a
page that stays visible keeps running its build until the player chooses.

The same change stops a waiting tab from starting the game by itself (the #90 single-tab guard):
when the running tab reloads into an Update, a waiting tab still on the old build could grab the
game lock first. Take over now always reloads before it takes the game.

Workbox keeps `clientsClaim`: it acts only when a worker activates, and after the first install
that happens only when the game asks, so it never puts a page under a new worker unasked; on a
first visit it lets the page that installed the worker hear the next take-over. The one page left
on an old build under a new worker is a tab that isn't running the game: it shows only "Already
mining in another tab", and its Take over reloads it onto the new build.

## Considered Options

- **Keep `autoUpdate` and reload on `controllerchange`**: rejected. The page would reload
  mid-play whenever a deploy landed, and between the take-over and the reload the old page still
  runs under the new worker.
- **Check for updates on navigation only** (the browser's own check): rejected. The game is a
  single page that may stay open, or installed and resumed, for days without a navigation.
