// Helper script to run electron-builder with Chinese mirrors
const { spawn } = require('child_process');
const path = require('path');
const { stopBuildLeftovers } = require('./build-leftovers');

// Stop programs of an earlier build that lock dist/. The installed app is left running.
stopBuildLeftovers(path.join(__dirname, '..'));

// Set mirrors for China
process.env.ELECTRON_MIRROR = process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';
process.env.ELECTRON_BUILDER_BINARIES_MIRROR = process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/';

const builderCliPath = require.resolve('electron-builder/out/cli/cli.js');
const args = process.argv.slice(2);

console.log('Electron Mirror:', process.env.ELECTRON_MIRROR);
console.log('Builder Binaries Mirror:', process.env.ELECTRON_BUILDER_BINARIES_MIRROR);
console.log('Running electron-builder with args:', args.join(' '));

const child = spawn(process.execPath, [builderCliPath, ...args], {
  stdio: 'inherit',
  env: process.env,
});

child.on('close', (code) => {
  process.exit(code);
});
