// Runs the game server and the Vite client together; stopping one stops both.
import { spawn } from 'node:child_process';

const run = (ws) => spawn('npm', ['run', 'dev', '-w', ws], { stdio: 'inherit' });
const kids = [run('apps/server'), run('apps/client')];
const stop = () => { for (const k of kids) k.kill('SIGTERM'); };
for (const k of kids) k.on('exit', (code) => { stop(); process.exitCode ??= code ?? 0; });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
