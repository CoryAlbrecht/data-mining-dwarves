# Strict same-origin Content Security Policy

Every response from the server, the built client and the API alike, carries an enforced
Content Security Policy, set through `secureHeaders({ contentSecurityPolicy })` in
`apps/server/src/app.ts`:

```
default-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self';
img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'
```

When the server is running with TLS (`TLS_CERT_FILE` / `TLS_KEY_FILE`) or receives an HTTPS
request behind a reverse proxy (`X-Forwarded-Proto: https`), it also appends
`upgrade-insecure-requests` (along with `Strict-Transport-Security`). Over plain HTTP (e.g. a
container accessed via a LAN IP), those two are omitted so browsers do not upgrade subresources to
`https://` and fail with `ERR_SSL_PROTOCOL_ERROR`.

Everything the game loads comes from its own origin: scripts, styles, fonts, the service worker
and the manifest. Nothing runs inline, and nothing comes from another origin. The policy can be
this strict because the build already fits it: `index.html` has no inline script or style, the
service worker is registered from the bundled script (`apps/client/src/main.tsx`), all fonts are self-hosted files,
and the game calls no other origin. Small `data:` images are the one exception, as Vite may
inline them. Fonts are never inlined (`build.assetsInlineLimit` in `apps/client/vite.config.ts`),
because `font-src` falls back to `'self'`. React's `style={…}` props are fine: they set
properties through the DOM, which CSP does not govern.

A strict policy makes a cross-site scripting bug much harder to exploit: injected markup cannot
run inline script, load script from elsewhere or send the save anywhere. That matters for a game
that shows player names on a leaderboard. Keeping it strict also keeps the client honest: a
dependency that starts injecting inline styles or calling out to a CDN shows up as a violation in
the browser console instead of passing unnoticed.

Loosening the policy revisits this ADR. That covers `'unsafe-inline'` or `'unsafe-eval'`,
nonces or hashes for inline code, `data:` or `blob:` anywhere beyond `img-src`, and any outside
origin (fonts, analytics, a CDN, a second API). Record the new policy and the reason here, in the
same change.

## Considered Options

- **Hono's `secureHeaders()` defaults without a CSP** (what #115 shipped): rejected for
  production. The defaults set no `Content-Security-Policy`, leaving injected script unrestricted.
- **Report-only first, enforce later**: rejected. The build already passes the strict policy in a
  headless Chrome check, so a report-only period would only delay the protection, and there is no
  reporting endpoint to collect reports.
- **Allow `'unsafe-inline'` styles to be safe**: rejected. Nothing needs it today, and allowing it
  in advance would hide the first thing that does.
