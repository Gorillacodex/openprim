import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = resolve(fileURLToPath(new URL('.', import.meta.url)), 'prepare-lefthook.mjs');

// Strip GIT_* so Git commands in fixtures resolve the fixture repository.
const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
);

function run(cwd, env = {}) {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd,
    encoding: 'utf8',
    env: { ...baseEnv, ...env },
  });
}

function tempDir(name) {
  return mkdtempSync(join(tmpdir(), `prepare-lefthook-${name}-`));
}

function gitIn(cwd, ...args) {
  execFileSync('git', args, { cwd, stdio: 'pipe', env: baseEnv });
}

function fakeLefthook(dir, body) {
  const bin = join(dir, 'fakebin');
  mkdirSync(bin);
  const path = join(bin, 'lefthook');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return bin;
}

test('skips outside any git repository', () => {
  const dir = tempDir('nogit');
  const res = run(dir, { GIT_CEILING_DIRECTORIES: dir });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; not inside a git repository/);
});

test('skips when .git is a bare repository (bare-root layout)', () => {
  const dir = tempDir('bare');
  gitIn(dir, 'init', '--bare', '.git');
  const res = run(dir);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; bare repository/);
});

test('skips when not inside a git work tree', () => {
  const dir = tempDir('not-work-tree');
  gitIn(dir, 'init', '-q');
  const res = run(join(dir, '.git'));
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; not inside a git work tree/);
});

test('skips inside a linked git worktree', () => {
  const dir = tempDir('worktree');
  const main = join(dir, 'main');
  mkdirSync(main);
  gitIn(main, 'init', '-q');
  gitIn(
    main,
    '-c', 'user.email=t@t', '-c', 'user.name=t',
    'commit', '--allow-empty', '-q', '-m', 'init',
  );
  gitIn(main, 'worktree', 'add', '-q', join(dir, 'wt'), 'HEAD');
  const res = run(join(dir, 'wt'));
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; linked git worktree/);
});

test('runs lefthook install in a primary checkout', () => {
  const dir = tempDir('primary');
  gitIn(dir, 'init', '-q');
  const marker = join(dir, 'marker');
  const bin = fakeLefthook(dir, `echo ran > "${marker}"`);
  const res = run(dir, { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(res.status, 0);
  assert.doesNotMatch(res.stdout, /skipping/);
  assert.equal(execFileSync('cat', [marker], { encoding: 'utf8' }).trim(), 'ran');
});

test('skips when lefthook is not executable', () => {
  const dir = tempDir('eacces');
  gitIn(dir, 'init', '-q');
  const bin = join(dir, 'fakebin');
  mkdirSync(bin);
  const gitPath = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const gitShim = join(bin, 'git');
  writeFileSync(gitShim, `#!/bin/sh\nexec "${gitPath}" "$@"\n`);
  chmodSync(gitShim, 0o755);
  const lefthookPath = join(bin, 'lefthook');
  writeFileSync(lefthookPath, '#!/bin/sh\n');
  chmodSync(lefthookPath, 0o644);
  const res = run(dir, { PATH: bin });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; hooks directory is not writable/);
});

test('skips when lefthook reports a read-only filesystem', () => {
  const dir = tempDir('read-only');
  gitIn(dir, 'init', '-q');
  const bin = fakeLefthook(dir, "echo 'read-only file system' >&2; exit 1");
  const res = run(dir, { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; hooks directory is not writable/);
});

test('skips when lefthook reports a non-writable hooks directory', () => {
  const dir = tempDir('not-writable');
  gitIn(dir, 'init', '-q');
  const bin = fakeLefthook(dir, "echo 'not writable' >&2; exit 1");
  const res = run(dir, { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /skipping lefthook install; hooks directory is not writable/);
});

test('propagates a genuine lefthook failure', () => {
  const dir = tempDir('fail');
  gitIn(dir, 'init', '-q');
  const bin = fakeLefthook(dir, 'echo boom >&2; exit 3');
  const res = run(dir, { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(res.status, 3);
  assert.match(res.stderr, /boom/);
});
