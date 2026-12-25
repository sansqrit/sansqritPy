// Owns the Python engine process. The builder's thread posts a request and waits; this thread does the waiting on Python.
import { spawn } from 'child_process';
import { workerData } from 'worker_threads';

const { flag, port, python } = workerData;
const child = spawn(python, ['-u', '-m', 'sansqrit.builder_a46', '--serve'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
let pending = false, dead = null, out = '', err = '';

function reply(text) {
  if (!pending) return;
  pending = false;
  port.postMessage(text);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
}
function died(why) {
  dead = JSON.stringify({ unavailable: why + ' ' + err.trim().split('\n').pop() });
  reply(dead);
}
child.stdout.setEncoding('utf8');
child.stdout.on('data', d => {
  out += d;
  const end = out.indexOf('\n');
  if (end >= 0) { const line = out.slice(0, end); out = out.slice(end + 1); reply(line); }
});
child.stderr.on('data', d => { err = (err + d).slice(-600); });
child.stdin.on('error', () => {});
child.on('error', e => died(e.message));
child.on('close', code => died('the engine stopped with code ' + code + '.'));
port.on('message', request => {
  pending = true;
  if (dead) reply(dead); else child.stdin.write(request + '\n');
});
