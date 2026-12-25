// G-22 / NEW-011: 50 seeded circuits through the builder's register, compared with the Python library's reference
// arithmetic, and one with entanglement across shards that are not neighbours.
// Run: node tests/test_parity.js   (PYTHON names the interpreter that has sansqrit installed)
import { execFileSync } from 'child_process';
import { QuantumRegister } from '../src/engine/quantum.js';

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
let seed = 46;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const pick = n => Math.floor(rnd() * n);
const distinct = (n, k) => { const s = []; while (s.length < k) { const q = pick(n); if (!s.includes(q)) s.push(q); } return s; };
const ONE = ['H', 'X', 'Y', 'Z', 'S', 'Sdg', 'T', 'Tdg', 'SX'], ROT = ['Rx', 'Ry', 'Rz', 'P'],
  TWO = ['CNOT', 'CZ', 'CY', 'SWAP', 'iSWAP'], TROT = ['RZZ', 'RXX', 'RYY', 'CP', 'CRz'];

const circuits = [];
for (let c = 0; c < 50; c++) {
  // every fifth circuit is wider than one shard of ten qubits and entangles across shards
  const wide = c % 5 === 4, n = wide ? 14 : 2 + pick(5), ops = [];
  const used = wide ? [0, 1, 10, 11, 12, 13] : [...Array(n).keys()];
  for (let g = 0; g < 14; g++) {
    const kind = pick(used.length > 2 ? 5 : 4), angle = [Math.round((rnd() * 6 - 3) * 1e6) / 1e6];
    const q = k => distinct(used.length, k).map(i => used[i]);
    if (kind === 0) ops.push([ONE[pick(ONE.length)], q(1), []]);
    else if (kind === 1) ops.push([ROT[pick(ROT.length)], q(1), angle]);
    else if (kind === 2) ops.push([TWO[pick(TWO.length)], q(2), []]);
    else if (kind === 3) ops.push([TROT[pick(TROT.length)], q(2), angle]);
    else ops.push(['Toffoli', q(3), []]);
  }
  circuits.push({ n, ops });
}

const failures = [];
const expected = JSON.parse(execFileSync(python, ['-c', `
import json,sys,numpy as np
from sansqrit.quantum.matrices import gate_matrix
from sansqrit.quantum.simulator import plain_apply
out=[]
for c in json.load(sys.stdin):
    n=c["n"]; psi=np.zeros(1<<n,dtype=complex); psi[0]=1
    for name,q,p in c["ops"]:
        psi=plain_apply(psi,n,gate_matrix("Phase" if name=="P" else name,p),tuple(q))
    out.append({"".join("1" if i>>b&1 else "0" for b in range(n)):float(abs(psi[i])**2) for i in np.flatnonzero(np.abs(psi)**2>1e-10)})
print(json.dumps(out))
`], { input: JSON.stringify(circuits), encoding: 'utf8', maxBuffer: 1 << 27 }));

circuits.forEach(({ n, ops }, c) => {
  try {
    const reg = new QuantumRegister('q', n);
    for (const [name, q, p] of ops) reg[name](...q, ...p);
    const got = reg.probabilities(1 << 20), want = expected[c];
    let worst = 0;
    for (const k of new Set([...Object.keys(got), ...Object.keys(want)])) worst = Math.max(worst, Math.abs((got[k] || 0) - (want[k] || 0)));
    if (worst > 1e-6) failures.push({ circuit: c, qubits: n, difference: Number(worst.toFixed(4)) });
  } catch (e) { failures.push({ circuit: c, qubits: n, error: e.message.slice(0, 120) }); }
});

const far = new QuantumRegister('q', 25);
far.X(10); far.H(0); far.CNOT(0, 20);
if (Object.keys(far.probabilities(16)).some(s => s[10] !== '1' || s[0] !== s[20])) failures.push({ circuit: 'far shards' });

console.log(JSON.stringify({ engine: process.env.SANSQRIT_BUILDER_ENGINE || 'python', circuits: circuits.length + 1, failures: failures.length, first: failures.slice(0, 8) }));
process.exit(failures.length ? 1 : 0);
