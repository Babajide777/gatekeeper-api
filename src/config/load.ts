import { ConfigError, loadConfig, type Config } from './env.js';

/**
 * For process entry points (API, worker): load config from the environment or
 * exit with a readable message. The logger depends on config, so a config
 * failure goes straight to stderr.
 */
export function loadConfigOrExit(): Config {
  try {
    return loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
}
