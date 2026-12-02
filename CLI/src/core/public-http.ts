/** Bounded document requests. DNS validation happens in the socket's lookup. */
import dns from 'node:dns';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001::', 23, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
blocked.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) return globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  return false;
}

function validateUrl(url: URL): void {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https URLs can be fetched.');
  if (url.username || url.password) throw new Error('URLs containing credentials are not allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      (isIP(host) && !isPublicAddress(host))) {
    throw new Error('Refusing local, private or reserved addresses.');
  }
}

// Returning validated records directly to the socket avoids a second DNS lookup
// between checking the address and connecting (DNS rebinding).
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true, verbatim: true }, (error, records) => {
    if (error) { callback(error, '', 4); return; }
    if (!records.length || records.some(({ address }) => !isPublicAddress(address))) {
      callback(new Error('Host did not resolve exclusively to public addresses.'), '', 4);
      return;
    }
    const family = options.family;
    const candidates = family === 4 || family === 6 ? records.filter((r) => r.family === family) : records;
    if (!candidates.length) { callback(new Error('No public address for the requested family.'), '', 4); return; }
    if (options.all) callback(null, candidates);
    else callback(null, candidates[0]!.address, candidates[0]!.family);
  });
};

function request(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    client.get(url, {
      signal, lookup: publicLookup, agent: false,
      headers: {
        'user-agent': 'NexusCode',
        accept: 'text/html,application/json,text/plain;q=0.9',
        'accept-encoding': 'identity',
      },
    }, resolve).once('error', reject);
  });
}

export async function fetchPublicDocument(input: URL, signal: AbortSignal, maxBytes: number) {
  let url = input;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    signal.throwIfAborted();
    validateUrl(url);
    const response = await request(url, signal);
    try {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        if (!location) throw new Error('Redirect response has no destination.');
        if (redirects === 5) throw new Error('Too many redirects (limit 5).');
        const next = new URL(location, url);
        if (url.protocol === 'https:' && next.protocol === 'http:') {
          throw new Error('Refusing HTTPS downgrade redirect.');
        }
        url = next;
        continue;
      }
      if (status < 200 || status >= 300) throw new Error(`HTTP ${status} ${response.statusMessage ?? ''}`);
      const contentType = response.headers['content-type'] ?? 'unknown';
      if (!/text|json|javascript|typescript|yaml|xml/i.test(contentType)) {
        throw new Error(`Unsupported content type: ${contentType}.`);
      }
      if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
        throw new Error('Compressed responses are unsupported; server must honor Accept-Encoding: identity.');
      }
      if (Number(response.headers['content-length']) > maxBytes) throw new Error('Response is too large (limit 2 MB).');
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > maxBytes) throw new Error('Response is too large (limit 2 MB).');
        chunks.push(bytes);
      }
      return { url, status, contentType, buffer: Buffer.concat(chunks, size) };
    } finally {
      response.destroy();
    }
  }
  throw new Error('Too many redirects.');
}
