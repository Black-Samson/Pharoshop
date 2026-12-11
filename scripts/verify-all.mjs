// Runs every verification group in order, into one folder (default runs/mine, never proof/):
//   snapshot → warmup → policy (deploy + direct) → boundaries → control → report → edges → verify-proof
// Dry run by default: nothing is sent. With --broadcast, each group sends for real, and each step is
// previewed first and stops at the first surprise (see the individual scripts).
// Run: npm run verify:all                  (dry run)
//      npm run verify:all -- --broadcast   (sends; about 0.004 PHRS from C, 0.0005 from A, nothing from B)
//      add --out DIR to choose the folder
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const BROADCAST = argv.includes('--broadcast');
const OUT = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'runs/mine';
if (OUT.replace(/\/$/, '') === 'proof') { console.error('verify:all never writes into proof/ (our published proof). Use --out runs/<name>.'); process.exit(1); }
const B = BROADCAST ? ['--broadcast'] : [];
const done = (stage) => {
  const f = `${OUT}/proof.json`;
  return existsSync(f) && Boolean(JSON.parse(readFileSync(f, 'utf8')).stages?.[stage]?.complete);
};

const steps = [
  ['snapshot', () => (existsSync(`${OUT}/snapshot-initial.json`) ? null : ['scripts/snapshot-accounts.mjs', '--path', `${OUT}/snapshot-initial.json`])],
  ['warmup', () => ['scripts/warmup.mjs', '--out', OUT, ...B]],
  ['policy: deploy', () => ['scripts/verify-boundaries.mjs', '--stage', 'deploy', '--out', OUT, ...B]],
  ['policy: direct', () => (done('deploy') ? ['scripts/verify-boundaries.mjs', '--stage', 'direct', '--out', OUT, ...B] : 'needs a sent deploy stage')],
  ['boundaries', () => ['scripts/verify-boundaries.mjs', '--stage', 'boundaries', '--out', OUT, ...B]],
  ['control', () => (!BROADCAST || done('boundaries') ? ['scripts/verify-boundaries.mjs', '--stage', 'control', '--out', OUT, ...B] : 'needs the boundaries stage first')],
  ['report', () => (done('control') ? ['scripts/verify-boundaries.mjs', '--stage', 'report', '--out', OUT] : 'needs the control stage')],
  ['edges', () => (done('deploy') ? ['scripts/verify-edges.mjs', '--file', `${OUT}/proof.json`] : ['scripts/verify-edges.mjs'])],
  ['verify-proof', () => (done('control') ? ['scripts/verify-proof.mjs', '--file', `${OUT}/proof.json`, '--warmup', `${OUT}/warmup.json`] : ['scripts/verify-proof.mjs'])],
];

console.log(`verify:all ${BROADCAST ? 'BROADCAST' : '(dry run, nothing is sent)'} into ${OUT}/\n`);
const summary = [];
for (const [name, make] of steps) {
  const cmd = make();
  if (cmd === null || typeof cmd === 'string') {
    summary.push([name, cmd === null ? 'skipped (already done)' : `skipped (${cmd})`]);
    continue;
  }
  console.log(`\n══════ ${name} ══════`);
  const r = spawnSync(process.execPath, cmd, { stdio: 'inherit', env: process.env });
  summary.push([name, r.status === 0 ? 'ok' : `${BROADCAST ? 'stopped' : 'problem'} (exit ${r.status})`]);
  if (r.status !== 0 && BROADCAST) break; // a dry run keeps going so you see every problem at once
}
console.log('\n══════ summary ══════');
for (const [name, s] of summary) console.log(`  ${name.padEnd(16)} ${s}`);
const edgesOnOurs = !done('deploy');
if (edgesOnOurs) console.log('\n(edges and verify-proof ran against our published deployment, because this folder has no sent deploy yet.)');
process.exit(summary.some(([, s]) => s.startsWith('stopped') || s.startsWith('problem')) ? 1 : 0);
