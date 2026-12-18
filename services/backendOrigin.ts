export function backendOrigin(value: string) {
  const url = new URL(value);
  const [first, second] = url.hostname.split('.').map(Number);
  const ipv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(url.hostname);
  const local = ['localhost', '[::1]'].includes(url.hostname)
    || (ipv4 && (first === 127 || first === 10 || (first === 192 && second === 168)
      || (first === 172 && second >= 16 && second <= 31)));
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    || url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    throw new Error('Backend URL must be an HTTPS origin or a local Wi-Fi HTTP origin, without credentials or a path.');
  }
  return url.origin;
}
