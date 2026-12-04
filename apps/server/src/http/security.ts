// Protections for a server that only exists on localhost (inherited from v2):
// - A fixed Host blocks DNS rebinding (an external site resolving to 127.0.0.1);
// - writes require the X-Agent-Board header, which no website can send without a CORS preflight,
//   and a local Origin (the server never answers preflights, so the browser blocks the rest).

import fs from 'node:fs';

export const HOST = '127.0.0.1' as const; // not configurable: project rule

/**
 * Bind address. Only inside a detected container (TLDECK_IN_CONTAINER=1 plus the container marker file) does it
 * bind 0.0.0.0. There the boundary is the published port, which the compose file maps to 127.0.0.1 only;
 * the Host guard below still applies.
 */
export function listenHost(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = fs.existsSync): '127.0.0.1' | '0.0.0.0' {
  return env.TLDECK_IN_CONTAINER === '1' && (exists('/.dockerenv') || exists('/run/.containerenv')) ? '0.0.0.0' : HOST;
}

export interface GuardInput {
  method: string;
  host: string | undefined;
  origin: string | undefined;
  marker: string | undefined;
}

export function makeGuard(ports: number[]) {
  const portAlt = ports.map(String).join('|');
  const localHost = new RegExp(`^(127\\.0\\.0\\.1|localhost):(${portAlt})$`);
  const localOrigin = new RegExp(`^http://(127\\.0\\.0\\.1|localhost):(${portAlt})$`);

  return function allowed({ method, host, origin, marker }: GuardInput): boolean {
    if (!localHost.test(host ?? '')) return false;
    if (method === 'GET' || method === 'HEAD') return true;
    if (marker !== '1') return false;
    return !origin || localOrigin.test(origin);
  };
}
