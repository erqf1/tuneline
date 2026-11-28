// Bündelt die Oberfläche (src/renderer/dist/app.js) und das Lesen der Musik-Angaben (src/dist/meta.js, music-metadata)
import { build } from 'esbuild';

const dev = process.argv.includes('--dev');
const common = { bundle: true, minify: !dev, sourcemap: dev ? 'inline' : false, legalComments: 'none', logLevel: 'warning' };

await build({ ...common, entryPoints: ['src/renderer/js/app.js'], format: 'iife', target: 'chrome130', outfile: 'src/renderer/dist/app.js' });
// Discord-Bot: discord.js und @discordjs/voice gebündelt; Verschlüsselungs-/Opus-Pakete sind optional, davey ist nativ
await build({ ...common, entryPoints: ['tools/bot-entry.js'], format: 'cjs', platform: 'node', target: 'node22', outfile: 'src/dist/bot.js',
  external: ['@snazzah/davey', 'zlib-sync', 'bufferutil', 'utf-8-validate', '@discordjs/opus', 'opusscript', 'node-opus', 'sodium-native', 'sodium', 'libsodium-wrappers', 'tweetnacl', '@stablelib/xchacha20poly1305', '@noble/ciphers', 'ffmpeg-static', 'electron'] });
await build({ ...common, entryPoints: ['tools/meta-entry.js'], format: 'cjs', platform: 'node', target: 'node22', outfile: 'src/dist/meta.js' });
