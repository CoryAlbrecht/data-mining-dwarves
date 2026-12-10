# Themes, Device ladders and Campaigns are YAML files an Install can override

Device ladders (`config/devices/`), Themes (`config/themes/`, a `.yaml` and a `.css` each, with
their fonts) and Campaigns (`config/campaigns/`) move out of TypeScript into YAML files. The repo
ships the stock files and the image carries them; an Install may add or replace files in its own
`/config`. The server reads them once at startup, refuses to start on an invalid file (naming it),
hashes their contents into the Mine identity, and serves them to the client the way
[ADR 0006](0006-tunables-served-at-runtime.md) serves Tunables, so a change is an Update. The game's
content is meant to grow far past what fits in code: ladders of hundreds of models, a dozen display
eras, standard and seasonal Campaigns. Authors who are not programmers should be able to write them,
and an Install should be able to run its own.

## Considered Options

- **Repo data compiled into the build**: rejected. Simpler, but every new ladder, Theme or
  Campaign would need a release, and an Install could not run its own Campaign.
- **One big config file**: rejected. One ladder per file lets several ladders of a type
  (`CPUs.yaml`, `CPU-x86.yaml`) coexist, with a Theme naming the one it uses.

## Consequences

- Any edit to a file the game uses changes the Mine identity, so cached Mines no longer match.
- An Install's Theme CSS and fonts apply in every player's page. They are trusted like the rest
  of the Install's config, and the strict same-origin CSP
  ([ADR 0004](0004-strict-same-origin-csp.md)) still applies.
