import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { variants } from './tauri-variants.mjs';

const mode = process.argv[2];
const variant = variants[mode];
if (!variant) {
  console.error('Usage: node scripts/dev-tauri-mode.mjs desktop');
  process.exit(2);
}

// Mac builds bundle CoolDesk's own ffmpeg (tauri.macos.conf.json): make it once.
if (process.platform === 'darwin') {
  const ffmpeg = spawnSync('bash', [fileURLToPath(new URL('./build-ffmpeg.sh', import.meta.url))], { stdio: 'inherit' });
  if (ffmpeg.status !== 0) process.exit(ffmpeg.status ?? 1);
}

const npm = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const args = ['tauri', 'dev'];
if (variant.config) args.push('--config', variant.config);

const result = spawnSync(npm, args, {
  shell: process.platform === 'win32',
  stdio: 'inherit',
  env: {
    ...process.env,
    CARGO_TARGET_DIR: fileURLToPath(new URL(`../src-tauri/target/${mode}`, import.meta.url)),
    COOL_DESK_SIDECAR_PORT: variant.port,
    VITE_SIDECAR_PORT: variant.port,
    VITE_STANDALONE_SURFACE: variant.surface ?? mode,
  },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
