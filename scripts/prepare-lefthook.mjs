#!/usr/bin/env node
// pnpm `prepare` hook: install lefthook git hooks only in a real, writable,
// primary checkout. Bare repos, linked worktrees, exported trees, and
// read-only hook dirs skip cleanly; any other lefthook failure fails install.
import { execFileSync } from 'node:child_process';

function git(...args) {
  return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    .toString()
    .trim();
}

function skip(reason) {
  console.log(`prepare: skipping lefthook install; ${reason}`);
  process.exit(0);
}

let bare;
let insideWorkTree;
try {
  [bare, insideWorkTree] = git(
    'rev-parse',
    '--is-bare-repository',
    '--is-inside-work-tree',
  ).split('\n');
} catch {
  skip('not inside a git repository');
}
if (bare === 'true') skip('bare repository');
if (insideWorkTree !== 'true') skip('not inside a git work tree');
if (git('rev-parse', '--git-dir') !== git('rev-parse', '--git-common-dir')) {
  skip('linked git worktree');
}

try {
  execFileSync('lefthook', ['install'], { stdio: ['ignore', 'inherit', 'pipe'] });
} catch (error) {
  if (error?.code === 'EACCES') skip('hooks directory is not writable');
  const stderr = String(error?.stderr ?? '');
  if (
    error?.status !== undefined &&
    (stderr.includes('read-only file system') || stderr.includes('not writable'))
  ) {
    skip('hooks directory is not writable');
  }
  if (stderr) process.stderr.write(stderr);
  process.exit(typeof error?.status === 'number' ? error.status : 1);
}
