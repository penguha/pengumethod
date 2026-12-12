// Pengu Checker backend (Vercel Routing Middleware, lives in the project root, no folders).
// Runs only for /tt/lookup?url=... : resolves short links (vt./vm.tiktok.com) and reads the video data on the server.
// Phones are never sent to tiktok.com directly: a mobile browser user-agent makes TikTok redirect to another origin,
// which the browser blocks (that was the "Load failed" error). Here we always ask TikTok like a desktop browser.
export const config = { matcher: ['/tt/lookup'] };

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const ID_RE = /\/(?:video|photo)\/(\d+)/;
const okHost = h => /(^|\.)tiktok\.com$/i.test(h);

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

function pickLink(text) {
  const m = String(text || '').match(/https?:\/\/[^\s"'<>]+/i);
  const raw = m ? m[0] : String(text || '').trim();
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    return okHost(u.hostname) ? u : null;
  } catch (e) { return null; }
}

// Follows redirects by hand (TikTok hosts only), keeps cookies, stops early once a video URL shows up.
async function hop(start, jar, stopAtVideo) {
  let url = start;
  for (let i = 0; i < 8; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 9000);
    let r;
    try {
      r = await fetch(url, {
        redirect: 'manual',
        signal: ctl.signal,
        headers: {
          'user-agent': UA,
          'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
          ...(jar.length ? { cookie: jar.join('; ') } : {})
        }
      });
    } finally { clearTimeout(timer); }
    const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    for (const c of set) jar.push(c.split(';')[0]);
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      const next = new URL(loc, url);
      if (!okHost(next.hostname) || next.protocol !== 'https:') throw new Error('outside');
      url = next;
      if (stopAtVideo && ID_RE.test(url.pathname)) return { url, res: null };
      continue;
    }
    return { url, res: r };
  }
  throw new Error('redirects');
}

export default async function middleware(request) {
  try {
    const link = pickLink(new URL(request.url).searchParams.get('url'));
    if (!link) return json({ error: 'Paste a TikTok video link.' }, 400);
    const jar = [];
    let target = link;
    let m = target.pathname.match(ID_RE);
    if (!m) {
      target = (await hop(link, jar, true)).url;
      m = target.pathname.match(ID_RE);
      if (!m) return json({ error: 'This link does not point to a TikTok video.' }, 422);
    }
    const id = m[1];
    const { res: r } = await hop(new URL('https://www.tiktok.com' + target.pathname), jar, false);
    if (!r) return json({ error: 'TikTok did not answer.' }, 502);
    if (r.status === 404) return json({ id, status: 404 });
    const html = await r.text();
    const hit = html.match(/<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    if (!hit) return json({ id, unknown: true });
    const scope = (JSON.parse(hit[1]).__DEFAULT_SCOPE__) || {};
    return json({ id, data: { __DEFAULT_SCOPE__: { 'webapp.video-detail': scope['webapp.video-detail'] || null } } });
  } catch (e) {
    return json({ error: 'Could not reach TikTok. Try again in a moment.' }, 502);
  }
}
