// What runs as root when your agent starts. The real scripts, with stand-ins for the few commands that need root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const LOCKED = readFileSync(fileURLToPath(new URL('../agent/managed/config.yaml', import.meta.url)), 'utf8');
const opts = { skip: process.platform === 'win32' && 'these scripts are for Linux' };
/** Runs a copy of a start script as if by root, in a folder of its own: nothing on your computer is touched, also not a real Hermes.
 *  Gives back what it changed the owner of and where it handed over. */
function boot(name, env, prepare = () => {}) {
  const box = mkdtempSync(`${tmpdir()}/boot-`); const said = `${box}/said`; mkdirSync(`${box}/bin`); writeFileSync(said, '');
  const fake = (cmd, does) => writeFileSync(`${box}/bin/${cmd}`, `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  fake('id', 'echo 0'); fake('stat', 'echo 10000'); for (const cmd of ['chown', 's6-setuidgid']) fake(cmd, `echo "${cmd} $*" >> '${said}'`);
  try {
    const home = `${box}/data`; mkdirSync(home); const services = `${box}/services`; prepare({ home, services });
    const script = `${box}/${name}`; writeFileSync(script, readFileSync(fileURLToPath(new URL(`../agent/boot/${name}`, import.meta.url)), 'utf8').replaceAll('/etc/hermes', `${box}/etc`).replaceAll('/run/hermes-service', services)); mkdirSync(`${box}/etc`); writeFileSync(`${box}/etc/config.yaml`, LOCKED);
    const r = spawnSync('sh', [script], { encoding: 'utf8', env: { PATH: `${box}/bin:${process.env.PATH}`, HERMES_HOME: home, S6_PROFILE_GATEWAY_SCANDIR: services, TR_APP_URL: 'x', AGENT_KEY: 'x', API_SERVER_KEY: 'x', HERMES_DASHBOARD_SESSION_TOKEN: 'x', ...env } });
    return { said: readFileSync(said, 'utf8').replaceAll(box, '').trim().split('\n'), touched: readdirSync(home), status: r.status, config: readFileSync(`${box}/etc/config.yaml`, 'utf8') };
  } finally { rmSync(box, { recursive: true, force: true }); }
}

test('nothing in your agent’s own folder is written as root', opts, () => {
  // It was: a link planted there made this script write over the part that asks you first, at the next start.
  const r = boot('00-total-recall', {});
  assert.deepEqual(r.touched, [], 'root leaves that folder alone');
  assert.match(r.said.at(-1), /^s6-setuidgid hermes .*00-total-recall$/, 'and hands the rest over to your agent’s own rights');
});

test('Hermes’ own start script belongs to root, and Hermes can still restart itself', opts, () => {
  // It didn't: a command could change it, or put a second one next to it, and was then taken for Hermes.
  const r = boot('03-total-recall', {}, ({ services }) => { for (const d of ['gateway-default/supervise', 'gateway-default/event', 'gateway-default/log/supervise', '.s6-svscan']) mkdirSync(`${services}/${d}`, { recursive: true }); for (const f of ['run', 'finish', 'log/run', 'supervise/control']) writeFileSync(`${services}/gateway-default/${f}`, ''); });
  const mine = r.said.filter((l) => l.includes('root:root')).flatMap((l) => l.split(' ').filter((w) => w.startsWith('/'))).sort();
  assert.deepEqual(mine, ['/services', '/services/gateway-default', '/services/gateway-default/finish', '/services/gateway-default/log', '/services/gateway-default/log/run', '/services/gateway-default/run']);
  assert.ok(r.said.includes('chown hermes:hermes /services/.s6-svscan'), 'the folders s6 works in stay your agent’s');
});

test('one press is one question: with its own computer the judge leaves it to the hold over there, and only then', opts, () => {
  assert.equal(boot('00-total-recall', {}).config, LOCKED); assert.equal(boot('00-total-recall', { BROWSER_CDP_URL: 'http://chrome.example:9222' }).config, LOCKED, 'another browser holds nothing');
  const now = boot('00-total-recall', { BROWSER_CDP_URL: 'http://computer.railway.internal:9223' }).config; const added = now.split('\n').filter((l) => !LOCKED.split('\n').includes(l));
  assert.equal(added.length, 3); assert.ok(added.every((l) => l.startsWith('    '))); assert.match(now, /temporary folders\.\n {4}APPROVE a browser_exec script[\s\S]*ESCALATE it when it uploads a file[\s\S]*still count\.\n {2}timeout: 1800/);
  assert.equal(now.split('\n').filter((l) => !added.includes(l)).join('\n'), LOCKED, 'and nothing else changed');
});
