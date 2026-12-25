// Who may talk to the builder (NEW-001, G-08). The server can run programs and git, so a web page must not reach it.
//  - the Host header must name this computer and this port (stops DNS rebinding)
//  - an Origin header, when sent, must be the builder's own
//  - every /api/ request carries the token of this server run, which only the builder's own page is given
// It protects against web pages. It does not protect against other programs running as you: they can read the page.
import crypto from 'crypto';

export const TOKEN = process.env.SANSQRIT_BUILDER_TOKEN || crypto.randomBytes(32).toString('hex');
const sha = v => crypto.createHash('sha256').update(String(v)).digest();

export function refusal(req, port) {
  const host = req.headers.host || '';
  if (![`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(host)) return 'unknown host';
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://${host}`) return 'other origin';
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) return null;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return 'other site';
  const sent = req.headers['x-builder-token'] || url.searchParams.get('token') || '';
  return crypto.timingSafeEqual(sha(sent), sha(TOKEN)) ? null : 'missing or wrong token';
}

/** Check every request before any route sees it, however the listeners are arranged. */
export function protect(server) {
  const emit = server.emit;
  server.emit = function (event, req, res) {
    if (event === 'request') {
      const why = refusal(req, server.address().port);
      if (why) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'refused: ' + why }));
        return true;
      }
    }
    return emit.apply(this, arguments);
  };
}

/** The builder's page, told the token and made to send it with its own API calls. */
export function withToken(html) {
  const script = `<script>(()=>{const t=${JSON.stringify(TOKEN)},own=u=>typeof u==='string'&&u.startsWith('/api/');
const f=window.fetch.bind(window);window.fetch=(u,o={})=>own(u)?f(u,{...o,headers:{...(o.headers||{}),'x-builder-token':t}}):f(u,o);
const E=window.EventSource;window.EventSource=function(u,o){return new E(own(u)?u+(u.includes('?')?'&':'?')+'token='+t:u,o)};})();</script>`;
  const at = html.search(/<head[^>]*>/i);
  if (at < 0) return script + html;
  const end = html.indexOf('>', at) + 1;
  return html.slice(0, end) + script + html.slice(end);
}
