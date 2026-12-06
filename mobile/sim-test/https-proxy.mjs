// HTTPS in front of the demo server for the simulator test. NEXT's session cookie is Secure (as in production),
// and the iPhone's web view won't keep a Secure cookie from plain http, so the test app talks to this instead.
// The certificate is made per run by the workflow and trusted only inside that run's simulator.
// Usage: node https-proxy.mjs <listen-port> <target-port> <cert.pem> <key.pem>
import https from 'node:https';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const [listen, target, cert, key] = process.argv.slice(2);
https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
  const up = http.request({
    host: '127.0.0.1', port: Number(target), method: req.method, path: req.url,
    headers: { ...req.headers, 'x-forwarded-proto': 'https' },
  }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(Number(listen), '127.0.0.1', () => console.log(`[https-proxy] https://localhost:${listen} -> http://127.0.0.1:${target}`));
