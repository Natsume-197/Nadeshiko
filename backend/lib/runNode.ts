import { spawn } from 'node:child_process';

interface Limits {
  /** One that has not ended by then is killed. */
  timeoutMs: number;
  /** Kills it as well. */
  signal?: AbortSignal;
}

/**
 * Runs `node <args>` in a process of its own until it ends. Whatever goes wrong in there (an error, a crash of native
 * code, no memory left, a script that hangs) ends there and comes back as an error. npm is not in between: it takes
 * 70 MB more and, when it is killed, the script goes on without it.
 */
export function runNode(args: readonly string[], { timeoutMs, signal }: Limits): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      stdio: 'inherit',
      timeout: timeoutMs,
      signal,
      killSignal: 'SIGKILL',
    });
    child.on('error', reject);
    child.on('exit', (code, killedBy) => {
      if (code === 0) resolve();
      else reject(new Error(`${args.at(-1)} ended with ${killedBy ?? code}`));
    });
  });
}
