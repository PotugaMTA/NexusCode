/** WebFetch: retrieve a URL, reduce HTML to readable text, cap the size. */
import { truncateText } from '../core/messages.ts';
import { fetchPublicDocument } from '../core/public-http.ts';
import type { Tool, ToolResult } from './types.ts';

const MAX_BYTES = 2_000_000;
const MAX_TEXT = 60_000;
const TIMEOUT_MS = 30_000;

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  hellip: '…', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', middot: '·',
};

function decodeEntities(text: string): string {
  const codePoint = (value: number) => value > 0 && value <= 0x10ffff &&
    !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : '\uFFFD';
  return text
    .replace(/&#(\d+);/g, (_, code) => codePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => codePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match);
}

/** Very small HTML->text conversion: good enough for docs and articles. */
export function htmlToText(html: string): string {
  let text = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<h([1-6])[^>]*>/gi, (_, level) => `\n${'#'.repeat(Number(level))} `)
    .replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  text = text.replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

export const webFetchTool: Tool<{ url: string; prompt?: string }> = {
  name: 'WebFetch',
  description:
    'Fetch a URL and return its readable text content (HTML is converted to text). Use it to read docs, issues ' +
    'or release notes. Local and private addresses are refused. Large pages are truncated.',
  category: 'net',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Absolute http(s) URL.' },
      prompt: { type: 'string', description: 'Optional note about what you are looking for.' },
    },
    required: ['url'],
  },
  title: (input) => `Fetch ${input.url}`,
  async run(ctx, input): Promise<ToolResult> {
    let url: URL;
    try {
      url = new URL(String(input.url ?? '').trim());
    } catch {
      return { isError: true, output: `Not a valid URL: ${input.url}`, summary: 'bad url' };
    }
    if (!/^https?:$/.test(url.protocol)) {
      return { isError: true, output: 'Only http and https URLs can be fetched.', summary: 'bad protocol' };
    }
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
    ctx.onProgress?.(`fetching ${url.hostname}`);

    let response: Awaited<ReturnType<typeof fetchPublicDocument>>;
    try {
      response = await fetchPublicDocument(url, signal, MAX_BYTES);
    } catch (error) {
      const message = (error as Error).name === 'TimeoutError'
        ? `Timed out after ${TIMEOUT_MS / 1000}s.`
        : (error as Error).message;
      return { isError: true, output: `Could not fetch ${url.origin}${url.pathname}: ${message}`, summary: 'fetch failed' };
    }
    const { contentType, buffer } = response;
    url = response.url;
    let body = buffer.toString('utf8');
    if (/html|xml/i.test(contentType)) body = htmlToText(body);
    else if (!/text|json|javascript|typescript|yaml/i.test(contentType)) {
      return {
        isError: true,
        output: `Unsupported content type: ${contentType}.`,
        summary: 'unsupported type',
      };
    }

    const text = truncateText(body, MAX_TEXT);
    return {
      output: `URL: ${url.href}\nStatus: ${response.status}\nContent-Type: ${contentType}\n\n${text}`,
      summary: `${(buffer.byteLength / 1024).toFixed(0)} KB`,
      display: { kind: 'text', lines: [`${url.hostname} · ${contentType}`, ...text.split('\n').slice(0, 2)] },
    };
  },
};
