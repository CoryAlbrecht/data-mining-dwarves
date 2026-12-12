# The Docker image

The canonical way to run and host Data Mining Dwarves: one container that serves the game and its
API on one port. Everything an Install keeps (settings, certificates, later its save data) lives
in one read/write volume at `/config`. Everything used to build the image lives here in `docker/`.

| File | What it is |
| --- | --- |
| `Dockerfile` | Multi-stage `node:24-alpine` build: the build stage runs `npm ci` and `npm run build`; the runtime stage holds production dependencies, the built client and the server source, with `tini` as PID 1. |
| `Dockerfile.dockerignore` | What the build context leaves out. BuildKit reads it because of its name. |
| `entrypoint.sh` | Checks `/config`, creates `/config/.env` on first start, then launches the server through dotenvx. |
| `env-files.sh` | The env-file list, shared by the entrypoint and the health check. |
| `healthcheck.sh` | The `HEALTHCHECK`: asks the server's `/api/health`, over HTTPS when TLS is on. |
| `compose.yaml` | The reference way to run it. |

## Build

From the repo root:

```sh
npm run docker:build
# or directly:
docker build -f docker/Dockerfile -t data-mining-dwarves .
```

## Run

With Compose (or the `npm run docker:*` shortcuts), from the repo root:

```sh
mkdir -p docker/config && sudo chown 1000:1000 docker/config
npm run docker:start        # docker compose -f docker/compose.yaml up -d
npm run docker:stop         # docker compose -f docker/compose.yaml down (keeps /config)
```

Or with `--build` to rebuild first: `docker compose -f docker/compose.yaml up -d --build`
(or `npm run docker:start -- --build`).

That serves the game on <http://localhost:8787/>. `DWARVES_PORT=9000` picks another host port
(e.g. `DWARVES_PORT=9000 npm run docker:start`), `DWARVES_CONFIG=/srv/dwarves` another settings
directory, and `DWARVES_UID` / `DWARVES_GID` the user the server runs as (see below). The container
restarts unless you stop it (`restart: unless-stopped`), and Docker marks it unhealthy when
`/api/health` stops answering.

Without Compose:

```sh
docker run -d --name dwarves --restart unless-stopped -p 8787:8787 \
  -v /srv/dwarves:/config data-mining-dwarves
```

A named volume (`-v dwarves-config:/config`) needs no `chown`: Docker gives it the image's
ownership.

Logs go to stdout: read them with `docker logs dwarves` (or `docker compose -f docker/compose.yaml
logs`). `docker stop` stops the server cleanly.

### `/config` must belong to the server's user

By default the server runs as the image's `node` user, uid 1000, gid 1000. `/config`, and
everything in it, must be writable by the user the server runs as. If it is not (a host
directory owned by someone else, or a read-only mount), the container stops at once and says so:

```
dmd: /config is not writable by uid 1000, gid 1000.
```

Fix it on the host with `sudo chown -R 1000:1000 <host dir>`.

Or keep the directory yours and run the server as its owner instead. Any uid and gid work:

```sh
# Compose: the directory DWARVES_CONFIG names (docker/config by default) belongs to you
mkdir -p docker/config
DWARVES_UID=$(id -u) DWARVES_GID=$(id -g) docker compose -f docker/compose.yaml up -d --build

# Without Compose: /srv/dwarves belongs to you
docker run -d --name dwarves --restart unless-stopped --user "$(id -u):$(id -g)" \
  -p 8787:8787 -v /srv/dwarves:/config data-mining-dwarves
```

Files the server creates in `/config` then belong to you on the host. This needs a host
directory: a named volume takes the image's 1000:1000 ownership, so another user can't write to
it.

Docker can't map uid 1000 inside the container to another uid outside, except daemon-wide with
`userns-remap`. Podman can, per container: `podman run --userns=keep-id:uid=1000,gid=1000 …` runs
the server as uid 1000 inside and as you outside.

## Settings

On first start the container copies the settings template to `/config/.env`. It lists every
server setting and every tunable, commented out with its default. It is never overwritten, so
your edits survive new images.

The server reads these env files, highest priority first. For each name, the first place that
sets it wins:

1. the container's own environment (`docker run -e`, Compose `environment:`)
2. `/config/*.local.env`, in name order (`a.local.env` before `b.local.env`)
3. `/config/.env`
4. `/app/.env`, the image's defaults: `NODE_ENV=production`, `PORT=8787`, `CONFIG_DIR=/config`

A missing file is skipped. `*.local.env` files are handy for keeping your changes apart from the
template, e.g. `tls.local.env` for the TLS settings below.

### Changing a tunable

Edit `/config/.env` (or a `*.local.env`), uncomment the line and change its value, then restart
the container (`docker restart dwarves`). No rebuild: the server reads tunables when it starts and
hands them to the game, and players who already have the game open get an Update. A `DMD_*` name
that is not a tunable stops the server at startup, naming it.

`PORT` changes the port inside the container: change the port mapping to match.

### Your own Device ladders

The image carries the game's stock Device ladders, one YAML file per ladder, from the repo's
`config/devices/`. To change one, put a file of the same name in `/config/devices/` (e.g.
`/config/devices/CPUs.yaml`, starting from a copy of the stock file), then restart. A file there
replaces the stock file of that name; a new name adds a ladder, which the server checks and a
Theme may then use. An invalid file stops the server at startup, naming the file and the
device. A changed ladder in use is a new Mine identity: players get the new Mines as an Update.
What the files hold: `docs/FORMULAS.md` §7 and §8.

### Your own Themes and LANs

A Theme is a look for a run of Mines: `config/themes/<id>.yaml` (its glyphs, inks, Mine names and
the Device ladders and tiers its Mines use) and `<id>.css` (its look), with its fonts in
`config/themes/fonts/`. `config/procedural.yaml` lists the LANs in order, each with its Theme and
number of Mines. Override any of these the same way: a file of the same name in `/config/themes/`,
`/config/themes/fonts/` or `/config/procedural.yaml`, then restart. A Theme's CSS and fonts load
in every player's page, so they are trusted like the rest of `/config`; ship only fonts whose
licence lets you share them, and record it in the Theme's `fonts:` list. An invalid file stops the
server at startup, naming it. A change to a Theme in use, or to the LAN list, is a new Mine
identity. What the files hold: "Themes" in `docs/DESIGN.md`.

### Dev mode, for testing the image

Set `NODE_ENV=development` (e.g. in `/config/dev.local.env`, or `docker run -e`) and restart to
turn on the game's dev URL flags, `?reset` and `?speed=N` (see the main README). The server also
logs readable text instead of JSON lines. Never use it for an Install that real players use:
`?reset` wipes the visitor's game.

## HTTPS

The game is a PWA, and browsers run its service worker (offline play, installing it, Updates)
only over HTTPS, or on `localhost`. Anywhere else, serve it over HTTPS: either behind a proxy that
terminates TLS, or from the container itself.

A proxy that terminates TLS must send `X-Forwarded-Proto: https` to the container, overwriting
(not passing through) any value the client sent. Without it the server takes the request for
plain HTTP and leaves out `upgrade-insecure-requests` and HSTS, with no warning. Every response
sends `Vary: X-Forwarded-Proto`, so a cache in front keeps the HTTP and HTTPS variants apart
([ADR 0004](../docs/adr/0004-strict-same-origin-csp.md)).

For the container to serve HTTPS, put a PEM certificate (chain) and its private key in
`/config/tls/` (owned by the server's user, like the rest) and set both:

```sh
TLS_CERT_FILE=/config/tls/cert.pem
TLS_KEY_FILE=/config/tls/key.pem
```

in `/config/.env` or a `*.local.env`, then restart. The same port then speaks HTTPS only; there
is no plain-HTTP redirect. Setting only one of the two stops the server at startup. The files are
read once, when the server starts, so restart the container after renewing the certificate. The
health check follows the same settings, so the container stays healthy with TLS on.
