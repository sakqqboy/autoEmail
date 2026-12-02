import http from 'node:http';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gatewayUrl} from '../src/dev-gateway-client.mjs';
import {patchMaxBytes,patchRoot} from '../src/patch-format.mjs';

const routes = new Set(['GET /api/v1/health', 'GET /api/v1/version']);
for (const action of ['enroll','heartbeat','accept','reject','credential-complete']) {
  routes.add('POST /api/v1/network-monitor-control/'+action);
}
for (const path of ['/api/v1/scanner-attendance/collector', '/api/v1/network-monitor/office-collector']) {
  routes.add('GET ' + path);
  routes.add('POST ' + path + '/heartbeat');
  routes.add('POST ' + path + '/batches');
}

const patchFile=/^(latest\.json|tcf-data-service-dev-\d{1,5}\.\d{1,5}\.\d{1,5}\.asar)$/;
async function servePatch(res,dir,name){
 let file;
 try{
  file=await open(join(dir,name),'r');
  const stat=await file.stat();
  const manifest=name==='latest.json';
  if(!stat.isFile()||stat.size<1||stat.size>(manifest?4500:patchMaxBytes))throw Error('Invalid update asset.');
  res.writeHead(200,{'Content-Type':manifest?'application/json':'application/octet-stream',
    'Content-Length':stat.size,'Cache-Control':'no-store'});
  const stream=file.createReadStream();
  res.on('close',()=>stream.destroy());
  stream.on('error',()=>res.destroy());
  stream.pipe(res);
 }catch{
  if(file)await file.close().catch(()=>{});
  if(!res.headersSent){res.writeHead(404);res.end();}else res.destroy();
 }
}

export function gatewayAllowsPeer(transport, peer, path, host) {
  if (transport === 'vpn') {
    return peer === '192.168.1.20' || peer === host && path === '/api/v1/health';
  }
  return /^192\.168\.1\.\d+$/.test(peer || '');
}

export function gatewayHandler(upstreamPort = 9060,updateDir) {
  return (req, res) => {
    const fail = status => { res.writeHead(status, {'Connection':'close'}); res.end(); };
    if(req.url?.startsWith(patchRoot)){
      const name=req.url.slice(patchRoot.length);
      if(!updateDir||req.method!=='GET'||!patchFile.test(name))return fail(404);
      if(Number(req.headers['content-length'])||req.headers['transfer-encoding'])return fail(400);
      void servePatch(res,updateDir,name);
      return;
    }
    if (!routes.has(req.method + ' ' + req.url)) return fail(404);
    const headers = {};
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.headers['x-collector-version']) headers['x-collector-version'] = req.headers['x-collector-version'];
    if (req.url.startsWith('/api/v1/network-monitor-control/') && req.headers['x-collector-control-key']) {
      headers['x-collector-control-key'] = req.headers['x-collector-control-key'];
    }
    if (req.method === 'POST') {
      const length = req.headers['content-length'];
      if (!length || !/^\d+$/.test(length)) return fail(411);
      if (Number(length) > 16 * 1024 * 1024) return fail(413);
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415);
      headers['content-length'] = length;
      headers['content-type'] = 'application/json';
    } else if (Number(req.headers['content-length']) || req.headers['transfer-encoding']) return fail(400);
    const upstream = http.request({hostname:'127.0.0.1', port:upstreamPort, path:req.url, method:req.method, headers}, reply => {
      res.writeHead(reply.statusCode, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
      reply.on('error', () => res.destroy());
      reply.pipe(res);
    });
    upstream.setTimeout(20000, () => upstream.destroy());
    upstream.on('error', () => { if (res.headersSent) res.destroy(); else if (!res.destroyed) fail(502); });
    res.on('close', () => upstream.destroy());
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = join(process.env.LOCALAPPDATA, 'TCF Connect DEV Gateway');
  const transport = process.argv.includes('--vpn') ? 'vpn' : 'lan';
  const identityDir = transport === 'vpn' ? join(dir,'vpn') : dir;
  const settings = JSON.parse(readFileSync(join(identityDir,'client.json'), 'utf8'));
  const address = new URL(gatewayUrl(settings.host,transport));
  const forward = gatewayHandler(9060,join(dir,'data-service-updates'));
  const server = https.createServer({key:readFileSync(join(identityDir,'server.key')), cert:settings.certificate,
    minVersion:'TLSv1.2', requestTimeout:25000, headersTimeout:10000}, (req, res) => {
    if (!gatewayAllowsPeer(transport,req.socket.remoteAddress,req.url,settings.host) ||
        transport === 'vpn' && (req.url?.startsWith('/api/v1/network-monitor-control/') ||
          req.socket.remoteAddress === settings.host && req.method !== 'GET')) {
      res.writeHead(403); res.end(); return;
    }
    forward(req, res);
  });
  server.listen(Number(address.port), address.hostname);
}
