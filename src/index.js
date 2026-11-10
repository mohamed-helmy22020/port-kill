const { spawnSync } = require('child_process');
const readline = require('readline');

const VERSION = '1.0.0';
const isWin = process.platform === 'win32';

function usage() {
  console.log(`portkill - kill processes using given port(s)

Usage:
  portkill [options] <port|range>...

Ports can be numbers, ranges (3000-3005), or comma-separated lists.

Options:
  -p, --port <port>    port or range (repeatable)
  -l, --list           list matching processes only
  -f, --force          send SIGKILL instead of SIGTERM
  -y, --yes            skip confirmation prompt
  -n, --dry-run        show what would be killed, but do not kill
  -s, --signal <sig>   signal to send (default: TERM)
  --tcp                only TCP
  --udp                only UDP
  --timeout <ms>       grace period before escalating to SIGKILL (default: 2000)
  -h, --help           show this help
  -v, --version        show version

Examples:
  portkill 3000
  portkill 3000 8080 9000
  portkill 3000-3010
  portkill -l 5432
  portkill -f -y 8080`);
}

function parseArgs(argv) {
  const opts = { ports: [], list: false, force: false, yes: false, dryRun: false, signal: null, tcp: false, udp: false, timeout: 2000 };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') { usage(); process.exit(0); }
    else if (a === '-v' || a === '--version') { console.log(VERSION); process.exit(0); }
    else if (a === '-l' || a === '--list') opts.list = true;
    else if (a === '-f' || a === '--force') opts.force = true;
    else if (a === '-y' || a === '--yes') opts.yes = true;
    else if (a === '-n' || a === '--dry-run') opts.dryRun = true;
    else if (a === '-p' || a === '--port') opts.ports.push(argv[++i]);
    else if (a === '-s' || a === '--signal') opts.signal = argv[++i];
    else if (a === '--tcp') opts.tcp = true;
    else if (a === '--udp') opts.udp = true;
    else if (a === '--timeout') opts.timeout = parseInt(argv[++i], 10) || 2000;
    else if (a.startsWith('-')) { console.error('Unknown option: ' + a); process.exit(2); }
    else rest.push(a);
  }
  return Object.assign(opts, { ports: opts.ports.concat(rest) });
}

function expandPorts(specs) {
  const out = new Set();
  for (const spec of specs) {
    for (const part of String(spec).split(',')) {
      const t = part.trim();
      if (!t) continue;
      const m = t.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) {
        const lo = Math.min(+m[1], +m[2]), hi = Math.max(+m[1], +m[2]);
        for (let p = lo; p <= hi; p++) if (p >= 1 && p <= 65535) out.add(p);
      } else if (/^\d+$/.test(t) && +t >= 1 && +t <= 65535) {
        out.add(+t);
      } else {
        console.error('Invalid port spec: ' + t);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

function run(cmd, args) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout || '' };
  } catch (e) {
    return { status: 1, stdout: '' };
  }
}

function add(result, port, pid, proto, state) {
  if (!result.has(port)) result.set(port, []);
  const list = result.get(port);
  if (!list.some(x => x.pid === pid && x.proto === proto)) list.push({ pid, proto, state: state || '' });
}

function findProcesses(ports, tcp, udp) {
  const result = new Map();
  const protos = [];
  if (tcp || (!tcp && !udp)) protos.push('tcp');
  if (udp || (!tcp && !udp)) protos.push('udp');

  if (isWin) {
    const r = run('netstat', ['-ano']);
    for (const line of r.stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(TCP|UDP)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(\d+))?/i);
      if (!m) continue;
      const proto = m[1].toLowerCase();
      if (!protos.includes(proto)) continue;
      const local = m[2], pid = proto === 'tcp' ? m[5] : m[4];
      const pm = local.match(/:(\d+)$/);
      if (!pm || !ports.includes(+pm[1])) continue;
      add(result, +pm[1], pid, proto, proto === 'tcp' ? m[4] : '');
    }
    return result;
  }

  if (run('which', ['lsof']).status === 0) {
    for (const port of ports) {
      for (const proto of protos) {
        const flag = proto === 'tcp' ? 'TCP' : 'UDP';
        const r = run('lsof', ['-nP', '-i' + flag + ':' + port, '-t']);
        for (const pid of r.stdout.split(/\s+/).filter(Boolean)) add(result, port, pid, proto);
      }
    }
    return result;
  }

  if (run('which', ['ss']).status === 0) {
    const r = run('ss', ['-tunap']);
    for (const line of r.stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(tcp|udp)\s+(\S+)\s+\d+\s+\d+\s+(\S+)\s+(\S+)\s*(.*)$/i);
      if (!m) continue;
      const proto = m[1].toLowerCase();
      if (!protos.includes(proto)) continue;
      const pm = m[3].match(/:(\d+)$/);
      const pidm = (m[5] || '').match(/pid=(\d+)/);
      if (!pm || !pidm || !ports.includes(+pm[1])) continue;
      add(result, +pm[1], pidm[1], proto, m[2]);
    }
    return result;
  }

  const r = run('netstat', ['-tunap']);
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.trim().match(/^(tcp|udp)\S*\s+\d+\s+\d+\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/i);
    if (!m) continue;
    const proto = m[1].toLowerCase().replace(/6$/, '');
    if (!protos.includes(proto)) continue;
    const pm = m[2].match(/:(\d+)$/);
    const pidm = (m[5] || '').match(/(\d+)\//);
    if (!pm || !pidm || !ports.includes(+pm[1])) continue;
    add(result, +pm[1], pidm[1], proto, m[4]);
  }
  return result;
}

function processInfo(pid) {
  if (isWin) {
    const r = run('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH']);
    const m = (r.stdout.trim().split(/\r?\n/)[0] || '').match(/^"([^"]+)"/);
    return m ? m[1] : '';
  }
  return run('ps', ['-p', pid, '-o', 'comm=,args=']).stdout.trim();
}

function killPid(pid, signal) {
  if (isWin) {
    const args = (signal === 'KILL' || signal === '9') ? ['/F', '/PID', pid] : ['/PID', pid];
    return run('taskkill', args).status === 0;
  }
  let s = signal;
  if (!/^\d+$/.test(s) && !s.startsWith('SIG')) s = 'SIG' + s.toUpperCase();
  try { process.kill(+pid, s); return true; } catch (e) { return false; }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function confirm(msg) {
  if (!process.stdin.isTTY) return Promise.resolve(true);
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise(resolve => rl.question(msg + ' [y/N] ', a => { rl.close(); resolve(/^y(es)?$/i.test(a.trim())); }));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ports = expandPorts(opts.ports);
  if (!ports.length) { console.error('No valid ports specified.'); usage(); process.exit(2); }

  console.log('Scanning ports: ' + ports.join(', '));
  const found = findProcesses(ports, opts.tcp, opts.udp);
  const entries = [];
  for (const port of ports) for (const e of (found.get(port) || [])) entries.push(Object.assign({ port }, e));

  if (!entries.length) { console.log('No processes found using those ports.'); return; }

  const pids = [...new Set(entries.map(e => e.pid))];
  const info = new Map(pids.map(p => [p, processInfo(p)]));

  console.log('PORT    PROTO  PID      PROCESS');
  console.log('-----------------------------------------');
  for (const e of entries) console.log(String(e.port).padEnd(8) + e.proto.padEnd(7) + e.pid.padEnd(9) + (info.get(e.pid) || ''));

  if (opts.list) return;
  if (opts.dryRun) { console.log('\nDry run: no processes killed.'); return; }
  if (!opts.yes && !(await confirm('Kill ' + pids.length + ' process(es)?'))) { console.log('Aborted.'); return; }

  const signal = opts.force ? 'KILL' : (opts.signal || 'TERM');
  console.log('Sending ' + signal + ' to ' + pids.length + ' process(es)...');
  for (const pid of pids) console.log('  pid ' + pid + ': ' + (killPid(pid, signal) ? 'signaled' : 'failed'));

  if (!opts.force && !opts.signal) {
    await sleep(opts.timeout);
    const remaining = pids.filter(pid => { try { process.kill(+pid, 0); return true; } catch (e) { return false; } });
    if (remaining.length) {
      console.log('Escalating ' + remaining.length + ' process(es) to SIGKILL...');
      for (const pid of remaining) killPid(pid, 'KILL');
    }
  }
  console.log('Done.');
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
