// Tests run on the code's tunable defaults and the stock config files, whatever DMD_* overrides
// or CONFIG_DIR the shell or the env files set. This runs before each test file imports the
// shared package. tunables.ts registers nothing on its own.
import { installConfig } from '../packages/shared/src/gameConfig.ts';
import { loadConfig } from '../packages/shared/src/node/loadConfig.ts';
import { OVERRIDE_PREFIX } from '../packages/shared/src/tunables.ts';

for (const key of Object.keys(process.env)) {
  if (key.startsWith(OVERRIDE_PREFIX)) delete process.env[key];
}
delete process.env.CONFIG_DIR;
installConfig(loadConfig());
