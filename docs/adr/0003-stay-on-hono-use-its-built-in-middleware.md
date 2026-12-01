# Stay on Hono; use its built-in middleware

The API server stays on Hono. Security headers come from Hono's `secureHeaders()` (its port of
helmet), request and error logging from a small Hono middleware and `onError` handler writing
through winston. `helmet`, `cors` and `morgan` are absent on purpose: they are Express middleware
and do not mount on Hono. Hono earns its place: tests call the app in memory with `app.request`,
no port or supertest needed; handlers take and return web-standard `Request` and `Response`, so
the same app can run on Node, Bun, Deno or an edge runtime; and it ships the cors, secure-headers
and logger middleware a small API needs. The cost is Express's larger ecosystem: an Express-only
package has to be replaced by a Hono built-in or a few lines of our own.

CORS is off. The client and the API share one origin (Vite proxies `/api` in dev; in production
one Hono process is to serve both, once it serves the built client), so the browser's same-origin policy is already the strictest
setting, and no other website can call the leaderboard or store from a visitor's browser. If a
second origin ever needs the API, add `hono/cors` with an explicit allow-list of origins, never a
wildcard.

## Considered Options

- **Switch to Express and use helmet, cors and morgan**: rejected. It means rewriting every route
  and the in-memory API tests (Express needs a listening server or supertest), and giving up the
  web-standard handlers, to gain middleware Hono already has.
- **Mount Express middleware on Hono through an adapter**: rejected. The adapters fake Node's
  `req`/`res` around a web `Request`, a layer that breaks in subtle ways and ties the app to
  Node, for headers and logs Hono produces natively.
