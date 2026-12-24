// From the repository root: node docs/images/src/render.mjs
// Requires local Chrome or Edge and Leelawadee UI. No npm dependencies.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = import.meta.dirname;
const images = dirname(source);
const browser = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(file => file && existsSync(file));
if (!browser) throw new Error('Set CHROME_PATH to Chrome or Edge.');

const profile = mkdtempSync(join(images, '.flow-render-'));
try {
  for (const name of ['flow-applicant', 'flow-staff']) {
    const file = name + '.png';
    execFileSync(browser, [
      '--headless', '--disable-gpu', '--disable-lcd-text', '--disable-background-networking', '--no-first-run',
      // Only opt in when running inside an isolated build environment.
      ...(process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : []),
      '--user-data-dir=' + profile, '--force-device-scale-factor=1', '--window-size=1920,1080',
      '--screenshot=' + join(profile, file),
      pathToFileURL(join(source, name + '.html')).href,
    ], {
      windowsHide: true, timeout: 30000, stdio: 'pipe',
      env: { ...process.env, TMP: profile, TEMP: profile, TMPDIR: profile },
    });
    const png = readFileSync(join(profile, file));
    if (png.toString('ascii', 1, 4) !== 'PNG' ||
        png.readUInt32BE(16) !== 1920 || png.readUInt32BE(20) !== 1080) {
      throw new Error('Unexpected image format or dimensions for ' + file);
    }
    writeFileSync(join(images, file), png);
    console.log(file, '1920 × 1080');
  }
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
