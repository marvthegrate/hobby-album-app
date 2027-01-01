// Commits content/ and pushes it. Cloudflare builds and deploys whenever GitHub gets a push.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UserError } from './store.js';

const run = promisify(execFile);

// Git sends uploads larger than this (1 MB by default) in chunks, which some connections
// break off with "RPC failed; HTTP 401". Photos pass 1 MB easily, so allow 150 MB.
const POST_BUFFER = `http.postBuffer=${150 * 1024 * 1024}`;

async function git(root, ...args) {
  const { stdout } = await run('git', args, {
    cwd: root,
    timeout: 180_000,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    // Fail with a message instead of waiting for a password nobody can see.
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes',
    },
  });
  return stdout.trim();
}

const tryGit = (root, ...args) => git(root, ...args).catch(() => null);

export async function publishStatus(root) {
  // The prefix is empty only when this folder is itself the top of a repository.
  if ((await tryGit(root, 'rev-parse', '--show-prefix')) !== '') return { ready: false, reason: 'no-repo' };
  if (!(await tryGit(root, 'remote', 'get-url', 'origin'))) return { ready: false, reason: 'no-remote' };
  // Without an upstream branch nothing has been pushed yet.
  const ahead = await tryGit(root, 'rev-list', '--count', '@{upstream}..HEAD');
  const changed = await git(root, 'status', '--porcelain', '--', 'content');
  return { ready: true, pending: Boolean(changed) || ahead !== '0' };
}

let running = false;

export async function publish(root) {
  const status = await publishStatus(root);
  if (!status.ready) throw new UserError('Connect this folder to GitHub first. The README has the steps.');
  if (running) throw new UserError('Already publishing.', 409);
  running = true;
  try {
    await git(root, 'add', '-A', '--', 'content');
    if (await git(root, 'status', '--porcelain', '--', 'content')) {
      await git(root, 'commit', '-m', 'Update hobby albums', '--', 'content');
    }
    await git(root, '-c', POST_BUFFER, 'push', '-u', 'origin', 'HEAD');
  } catch (err) {
    const detail = (err.stderr || err.message).trim();
    throw new UserError(`Git couldn't publish. Your changes are safe on this computer.\n\n${detail}`, 502);
  } finally {
    running = false;
  }
  return publishStatus(root);
}
