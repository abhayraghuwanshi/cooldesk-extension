import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { variants } from './tauri-variants.mjs';
const requestedModes = process.argv.slice(2);
const modes = requestedModes.length === 1 && requestedModes[0] === 'all'
  ? Object.keys(variants)
  : requestedModes;

if (modes.length !== 1 && requestedModes[0] !== 'all' || modes.some((mode) => !variants[mode])) {
  console.error('Usage: node scripts/build-tauri-mode.mjs desktop');
  process.exit(2);
}

// Mac builds bundle CoolDesk's own ffmpeg (tauri.macos.conf.json): make it once.
if (process.platform === 'darwin') {
  const ffmpeg = spawnSync('bash', [fileURLToPath(new URL('./build-ffmpeg.sh', import.meta.url))], { stdio: 'inherit' });
  if (ffmpeg.status !== 0) process.exit(ffmpeg.status ?? 1);
}

const npm = process.platform === 'win32' ? 'npx.cmd' : 'npx';
for (const mode of modes) {
  const variant = variants[mode];
  const args = ['tauri', 'build'];
  if (variant.config) args.push('--config', variant.config);
  if (!process.env.CI && !process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
    console.log('Local build: skipping updater artifacts because no signing key is configured.');
    args.push('--config', JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
  }

  const targetDir = fileURLToPath(new URL(`../src-tauri/target/${mode}`, import.meta.url));
  console.log(`\nBuilding CoolDesk ${mode} in ${targetDir}…`);
  const result = spawnSync(npm, args, {
    shell: process.platform === 'win32',
    stdio: 'inherit',
    env: {
      ...process.env,
      CARGO_TARGET_DIR: targetDir,
      VITE_SIDECAR_PORT: variant.port,
      VITE_STANDALONE_SURFACE: variant.surface ?? mode,
      COOL_DESK_SIDECAR_PORT: variant.port,
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
