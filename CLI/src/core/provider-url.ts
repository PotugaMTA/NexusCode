/** Validate destinations before attaching credentials; never echo a rejected URL. */
export function validateProviderURL(value: string): string {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value))
    throw new Error('Invalid provider URL.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a complete provider URL, including https://.'); }
  if (url.username || url.password || url.search || url.hash)
    throw new Error('Provider URLs cannot contain credentials, query parameters or fragments. Use the API key field.');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    throw new Error('Providers require HTTPS. HTTP is allowed only on localhost, 127.0.0.1 or [::1].');
  return url.href.replace(/\/+$/, '');
}
