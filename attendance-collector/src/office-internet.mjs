import {execFile} from 'node:child_process';
import {lookup} from 'node:dns/promises';
import {readFileSync} from 'node:fs';
import {get} from 'node:https';
import os from 'node:os';
import {promisify} from 'node:util';
import {effectiveRoute, officeRoute, routes} from './office-lan.mjs';

const execute = promisify(execFile);
const routeScript = readFileSync(new URL('./internet-route-table.py', import.meta.url), 'utf8');
const cloudflare = 'speed.cloudflare.com';
const microsoft = 'www.msftconnecttest.com';
let pythonAvailable = true;

async function readTable() {
  if (pythonAvailable) {
    try {
      const {stdout} = await execute('python.exe', ['-I', '-S', '-c', routeScript],
        {windowsHide:true, timeout:5000, maxBuffer:256000});
      return JSON.parse(stdout);
    } catch { pythonAvailable = false; }
  }
  return routes();
}

export function officeEgress(table, links, trustedNetworks, destinations = []) {
  const office = officeRoute('192.168.1.163', links, table, {mode:'auto', trustedNetworks});
  if (office?.transport !== 'direct') return null;
  const allowed = ['0.0.0.0', ...destinations].every(ip => {
    const route = effectiveRoute(ip, table);
    return route?.PhysicalAdapter && route.InterfaceAlias === office.interfaceAlias &&
      trustedNetworks.some(network => network.subnet === '192.168.1.0/24' && network.gatewayIp === route.NextHop);
  });
  return allowed ? office.source : null;
}

// Pin both the resolved destination and the local address. TLS still verifies the provider hostname.
function transfer(host, path, address, source, limit, timeout) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const request = get({hostname:address, servername:host, path, localAddress:source, family:4, agent:false,
      headers:{Host:host, 'Cache-Control':'no-cache','Accept-Encoding':'identity'}, signal:AbortSignal.timeout(timeout)}, res => {
      if (![200,204].includes(res.statusCode)) {
        res.destroy(); reject(new Error('Measurement endpoint unavailable')); return;
      }
      let bytes = 0;
      res.on('data', chunk => { bytes += chunk.length; if (bytes > limit) res.destroy(new Error('Response exceeded limit')); });
      res.once('error', reject);
      res.once('end', () => resolve({bytes, elapsed:performance.now() - start}));
    });
    request.once('error', reject);
  });
}

async function resolveV4(host) {
  let deadline;
  try {
    return await Promise.race([lookup(host,{family:4}).then(value => value.address),
      new Promise((_,reject) => { deadline=setTimeout(() => reject(new Error('DNS timed out')),4000); })]);
  } finally { clearTimeout(deadline); }
}

export function internetSampler({trustedNetworks, table=readTable, links=os.networkInterfaces,
  resolve=resolveV4, request=transfer, now=Date.now, hostname=os.hostname}) {
  let nextSpeed = 0;
  return async () => {
    const before = await table();
    const source = officeEgress(before, links(), trustedNetworks());
    if (!source) return null;
    const addresses = await Promise.all([cloudflare,microsoft].map(host => resolve(host).catch(() => null)));
    const destinations = addresses.filter(Boolean);
    if (officeEgress(before, links(), trustedNetworks(), destinations) !== source) return null;
    const reads = await Promise.all([cloudflare,microsoft].map((host,i) => addresses[i]
      ? request(host,i === 0 ? '/__down?bytes=0' : '/connecttest.txt',addresses[i],source,4096,6000).catch(() => null)
      : null));
    const passed = reads.filter(result => result && result.elapsed <= 10000);
    let downloadMbps = null;
    if (passed.length && addresses[0] && now() >= nextSpeed) {
      nextSpeed = now() + 60000;
      const speed = await request(cloudflare,'/__down?bytes=1000000',addresses[0],source,1000000,12000).catch(() => null);
      if (speed?.bytes === 1000000 && speed.elapsed > 0) downloadMbps = Math.min(100000,Math.round(800000 / speed.elapsed) / 100);
    }
    if (officeEgress(await table(),links(),trustedNetworks(),destinations) !== source) return null;
    const at = new Date(now()).toISOString();
    return {ip:source,hostname:hostname(),samples:[{at,reachable:passed.length > 0,
      latencyMs:passed.length ? Math.round(Math.min(...passed.map(r=>r.elapsed))) : null,downloadMbps}]};
  };
}
