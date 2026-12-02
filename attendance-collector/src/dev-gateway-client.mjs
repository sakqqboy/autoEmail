import https from 'node:https';
import {isIPv4} from 'node:net';

export function gatewayUrl(host, transport = 'lan') {
  const prefix = transport === 'vpn' ? '192.168.2.' : '192.168.1.';
  if (!isIPv4(host) || !host.startsWith(prefix) || ['0','255'].includes(host.split('.').at(-1))) {
    throw new Error('The DEV gateway must have an address on its configured TCF network.');
  }
  return 'https://' + host + ':9443/api/v1';
}

function pinnedRequest(url, certificate, init) {
  return new Promise((resolve, reject) => {
      const request = https.request(url, {
        method: init.method, headers: init.headers, signal: init.signal,
        ca: certificate, minVersion: 'TLSv1.2', agent: false
      }, response => {
        const parts = [];
        let bytes = 0;
        response.on('data', part => {
          bytes += part.length;
          if (bytes > 8 * 1024 * 1024) response.destroy(new Error('DEV API response exceeds the size limit.'));
          else parts.push(part);
        });
        response.on('error', reject);
        response.on('end', () => {
          try {
            const body = [204,205,304].includes(response.statusCode) ? null : Buffer.concat(parts);
            resolve(new Response(body, {status: response.statusCode}));
          } catch (error) { reject(error); }
        });
      });
      request.on('error', reject);
      request.end(init.body);
  });
}

// The existing LAN URL remains the queue identity. Only the transport changes.
export function gatewayFetch({host, certificate, vpn}, externalFetch = fetch, request = pinnedRequest) {
  const lan = {mode:'lan',origin:new URL(gatewayUrl(host)).origin, certificate};
  const candidates = vpn ? [lan, {mode:'vpn',origin:new URL(gatewayUrl(vpn.host,'vpn')).origin,certificate:vpn.certificate}] : [lan];
  let selected, searching;
  async function select() {
    for (const candidate of candidates) {
      try {
        const check = await request(candidate.origin+'/api/v1/health',candidate.certificate,
          {signal:AbortSignal.timeout(1600)});
        const health = check.ok ? await check.json() : null;
        if (health?.data?.status === 'ok' && health.data.database === 'up') {
          return (selected = {candidate, until:Date.now()+30_000});
        }
      } catch { /* Try the other configured, certificate-pinned path. */ }
    }
    throw new Error('Neither DEV gateway is reachable. Pending records are retained.');
  }
  const send = (url, init = {}) => {
    if (url === 'https://tcgworkspace.com/api/auth/login') return externalFetch(url, init);
    const target = new URL(url);
    if (target.origin !== lan.origin || target.username || target.password) throw new Error('Unexpected DEV API destination.');
    if (!vpn) return request(url, certificate, init);
    return (async () => {
      const route = selected?.until > Date.now() ? selected :
        await (searching ??= select().finally(() => { searching = null; }));
      init.signal?.throwIfAborted();
      const {candidate} = route;
      try {
        const response = await request(candidate.origin+target.pathname+target.search,candidate.certificate,init);
        if (response.status >= 500 && selected === route) selected = null;
        return response;
      } catch (error) {
        if (selected === route) selected = null;
        // A POST may have reached DEV. The durable queue owns any replay.
        throw error;
      }
    })();
  };
  send.gatewayRoute = () => selected ? {mode:selected.candidate.mode, url:selected.candidate.origin+'/api/v1'} : null;
  return send;
}
