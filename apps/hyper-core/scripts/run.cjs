// Set selectors before Nx starts: Nx dotenv loading must never select credentials.
const { spawn } = require('node:child_process');
const { resolve } = require('node:path');
const [mode, environment] = process.argv.slice(2);
if (!['development', 'staging', 'production'].includes(environment) || !['serve', 'start', 'worker', 'build'].includes(mode)) throw new Error('Usage: node apps/hyper-core/scripts/run.cjs <serve|start|worker|build> <development|staging|production>');
const env = { ...process.env, APP_ENV: environment, NODE_ENV: environment === 'development' ? 'development' : 'production', NX_LOAD_DOT_ENV_FILES: 'false', NX_DAEMON: 'false' };
const root = resolve(__dirname, '../../..');
env.HYPER_CORE_APP_ROOT = resolve(root, 'apps/hyper-core');
const command = process.execPath;
let args;
if (['serve', 'build'].includes(mode)) {
  let nx;
  try {
    nx = require.resolve('nx/bin/nx.js');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    console.error('The Nx CLI is missing. Install workspace dependencies from the repository root with npm ci --include=dev, then retry the Hyper Core build.');
    process.exit(1);
  }
  args = [nx, mode, 'hyper-core', `--configuration=${environment === 'development' ? 'development' : 'production'}`];
} else {
  args = [resolve(root, `dist/${mode === 'start' ? 'main' : mode}.js`)];
}
const child = spawn(command, args, { cwd: root, env, stdio: 'inherit' });
const signals = { SIGINT: 130, SIGTERM: 143 };
for (const signal of Object.keys(signals)) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? signals[signal] ?? 1;
});
