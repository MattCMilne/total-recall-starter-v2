// Installing an app on its computer: only while the owner is in control, and it is remembered for the next start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const opts = { skip: process.platform === 'win32' && 'this script is for Linux' };
const file = (name) => readFileSync(fileURLToPath(new URL(`../computer/${name}`, import.meta.url)), 'utf8');
/** The real script, as if root ran it, in a folder of its own. apt only writes down what it was asked. */
function install(args, { owner = false, env = {} } = {}) {
  const box = mkdtempSync(`${tmpdir()}/desk-`); const asked = `${box}/asked`; for (const d of ['bin', 'apps', 'gate']) mkdirSync(`${box}/${d}`); writeFileSync(asked, '');
  const fake = (cmd, does) => writeFileSync(`${box}/bin/${cmd}`, `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  fake('id', 'echo 0'); fake('apt-get', `echo "$*" >> '${asked}'`); fake('dpkg', 'exit 0'); fake('dpkg-deb', 'exit 1');
  if (owner) writeFileSync(`${box}/gate/owner`, '');
  try {
    writeFileSync(`${box}/install-app`, file('desktop/install-app').replaceAll('/data/apps', `${box}/apps`).replaceAll('/run/computer-gate', `${box}/gate`).replaceAll('/usr/local/share/applications', `${box}/menu`));
    const r = spawnSync('bash', [`${box}/install-app`, ...args], { encoding: 'utf8', input: '', env: { PATH: `${box}/bin:${process.env.PATH}`, ...env } });
    return { status: r.status, said: r.stdout, asked: readFileSync(asked, 'utf8'), names: existsSync(`${box}/apps/names`) ? readFileSync(`${box}/apps/names`, 'utf8') : '' };
  } finally { rmSync(box, { recursive: true, force: true }); }
}

test('nothing gets installed while your operator has the computer', opts, () => {
  for (const [args, env] of [[['gimp'], {}], [['--again'], { SUDO_USER: 'computer' }]]) { const r = install(args, { env }); assert.equal(r.status, 1); assert.match(r.said, /Only the owner can install an app/); assert.equal(r.asked, ''); assert.equal(r.names, ''); }
});
test('while you are in control an app installs, and is on the list for the next start', opts, () => {
  const r = install(['gimp'], { owner: true }); assert.equal(r.status, 0, r.said); assert.match(r.asked, /install -y gimp/); assert.equal(r.names, 'gimp\n'); assert.match(r.said, /stays after a restart/);
});
test('an option for apt or a file that is no app is not installed', opts, () => {
  for (const what of ['-oDPkg::Pre-Invoke::=id', 'a b', fileURLToPath(import.meta.url)]) { const r = install([what], { owner: true }); assert.equal(r.status, 1, what); assert.doesNotMatch(r.asked, /install/); assert.equal(r.names, ''); }
});
test('the browser has one set of flags, also when another app opens it', opts, () => {
  assert.match(file('desktop/chromium-flags'), /--remote-debugging-port=9222 --user-data-dir=\/data\/browser-profile/); assert.doesNotMatch(file('start'), /remote-debugging-port/);
});
