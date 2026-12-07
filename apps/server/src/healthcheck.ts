// The health check: exits 0 when the server on this machine answers GET /api/health with ok, 1
// otherwise. Run it with the same env files as the server (the Docker HEALTHCHECK does, through
// dotenvx), so it finds the same port and knows whether that port speaks HTTPS.
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { listenPort } from './listenPort.ts';
import { tlsFiles } from './tlsFiles.ts';

const TIMEOUT_MS = 5_000;

function check(): Promise<string> {
  const port = listenPort(process.env);
  // The certificate is issued for the Install's public name, not 127.0.0.1, and may be
  // self-signed: this only asks whether the server is up, so it does not verify it.
  const request = tlsFiles(process.env) ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: '/api/health', rejectUnauthorized: false, timeout: TIMEOUT_MS },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => {
          const ok = res.statusCode === 200 && (JSON.parse(body) as { ok?: unknown }).ok === true;
          if (ok) resolve(body);
          else reject(new Error(`/api/health answered ${res.statusCode}: ${body}`));
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`no answer within ${TIMEOUT_MS} ms`)));
    req.on('error', reject);
    req.end();
  });
}

try {
  console.log(await check());
} catch (error) {
  console.error(`unhealthy: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
