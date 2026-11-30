/*
 * anisail.js — AnimeSail (anisail.com) read-only client
 *
 * Endpoint evidence (observed):
 *  - WordPress. GET / , /page/N , /?s=q , /genres/<slug>/ , /rilisan-anime-terbaru/
 *  - /wp-content/cache/homepage-cache.json -> {hash,html}
 *  - /wp-content/cache/popular_anime.json -> {ids,data:[{id,view}],md5}
 *  - Detail  : /anime/<slug>/ -> h1, thumb, genres, episode links
 *  - Episode : /<slug>-episode-N/ -> #pembed[data-default] + select.mirror option[data-em]
 *              (base64 dari <iframe src="...">)
 *  - Server langsung: miiiixdrop.net (packer JS -> MDCore.wurl = mp4 signed),
 *              mp4upload.com/embed-*.html (mp4 langsung).
 *  - Server lain butuh sesi browser / Turnstile -> embed URL dikembalikan apa adanya.
 *    TIDAK ada captcha solver / credential forging.
 *
 * Cara kerja transport:
 *  - Browser : semua request lewat proxy same-origin  /api/anisail?path=<path-sumber>
 *              (menghindari CORS; lihat api/anisail.js).
 *  - Node    : langsung ke sumber (curl, fallback fetch) — dipakai untuk CLI.
 *
 * Konfigurasi opsional (sebelum script ini dimuat):
 *   window.ANISAIL_CONFIG = { origin: 'https://anisail.com', proxy: '/api/anisail' };
 *
 * Module: CommonJS di Node, window.Anisail di browser.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Anisail = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var G = typeof globalThis !== 'undefined' ? globalThis : {};
  var CFG = G.ANISAIL_CONFIG || {};
  var IS_NODE = typeof process !== 'undefined' && !!process.versions && !!process.versions.node;

  // Origin sumber: dipakai untuk menyelesaikan URL relatif & mengenali link milik sumber.
  var ORIGIN = String(CFG.origin || (IS_NODE && process.env && process.env.ANISAIL_BASE) || 'https://anisail.com')
    .replace(/\/+$/, '');
  var PROXY = String(CFG.proxy || '/api/anisail');
  var BASE = IS_NODE ? ORIGIN : PROXY;
  var ORIGIN_HOST = hostOf(ORIGIN);
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  var EP_RE = /-episode-\d+/i;

  // ---------------------------------------------------------------- errors
  function httpError(res) {
    var status = res && res.status;
    var msg = '';
    var body = res && res.body;
    if (typeof body === 'string' && body.charAt(0) === '{') {
      try {
        var j = JSON.parse(body);
        msg = j.message || '';
      } catch (_) {}
    }
    if (!msg) {
      if (status === 404) msg = 'Halaman tidak ditemukan di sumber (404).';
      else if (status === 403 || status === 429 || status === 503) {
        msg = 'Sumber membatasi akses server (HTTP ' + status + '). Coba lagi beberapa saat lagi.';
      } else if (status >= 500) msg = 'Server sumber bermasalah (HTTP ' + status + ').';
      else msg = 'Gagal mengambil data (HTTP ' + status + ').';
    }
    var e = new Error(msg);
    e.status = status;
    return e;
  }

  function networkError(err) {
    var e;
    if (err && err.name === 'AbortError') e = new Error('Waktu tunggu habis. Coba lagi.');
    else if (err && err.name === 'TypeError') e = new Error('Tidak bisa menghubungi server. Periksa koneksi internet.');
    else e = err instanceof Error ? err : new Error(String(err));
    e.cause = err;
    return e;
  }

  function must(r) {
    if (!r || !r.ok) throw httpError(r);
    return r;
  }

  // Hasil akhir request: untuk opts.json -> objek hasil parse (error jika bukan JSON).
  function finish(res, opts) {
    if (opts && opts.json) {
      if (!res.ok) throw httpError(res);
      try {
        return JSON.parse(res.body);
      } catch (_) {
        throw new Error('Respons dari sumber bukan JSON (kemungkinan halaman error / diblokir).');
      }
    }
    return res;
  }

  // ---------------------------------------------------------------- urls
  function hostOf(u) {
    try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch (_) { return ''; }
  }

  function isUpstreamHost(h) {
    h = String(h || '').toLowerCase().replace(/^www\./, '');
    return !!h && !!ORIGIN_HOST && (h === ORIGIN_HOST || h.slice(-(ORIGIN_HOST.length + 1)) === '.' + ORIGIN_HOST);
  }

  // URL/slug/path apa pun milik sumber -> '/path?query'. Host asing -> null.
  function toUpstreamPath(url) {
    var s = String(url == null ? '' : url).trim();
    if (/^\/\//.test(s)) s = 'https:' + s;
    if (/^https?:\/\//i.test(s)) {
      var u;
      try { u = new URL(s); } catch (_) { return null; }
      if (!isUpstreamHost(u.hostname)) return null;
      return u.pathname + u.search;
    }
    if (s.charAt(0) !== '/') s = '/' + s;
    return s;
  }

  function withSlash(p) {
    var i = p.search(/[?#]/);
    var pathPart = i < 0 ? p : p.slice(0, i);
    var rest = i < 0 ? '' : p.slice(i);
    if (pathPart.slice(-1) !== '/' && pathPart.split('/').pop().indexOf('.') < 0) pathPart += '/';
    return pathPart + rest;
  }

  // ---------------------------------------------------------------- transport
  function browserRequest(url, opts, timeout) {
    var path = toUpstreamPath(url);
    if (path === null) {
      return Promise.reject(new Error('Alamat di luar sumber tidak bisa dibuka dari browser (CORS).'));
    }
    var target = PROXY + '?path=' + encodeURIComponent(path);
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeout) : null;
    var init = {
      headers: { Accept: opts.json ? 'application/json, text/plain, */*' : 'text/html,application/xhtml+xml,*/*;q=0.8' }
    };
    if (ctrl) init.signal = ctrl.signal;
    return fetch(target, init).then(function (r) {
      return r.text().then(function (text) {
        return { ok: r.ok, status: r.status, body: text, url: path };
      });
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return finish(res, opts);
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw networkError(err);
    });
  }

  function nodeFetch(target, headers, opts, timeout) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeout) : null;
    var init = { headers: headers, redirect: 'follow' };
    if (ctrl) init.signal = ctrl.signal;
    return fetch(target, init).then(function (r) {
      return r.text().then(function (text) {
        return { ok: r.ok, status: r.status, body: text, url: r.url || target };
      });
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return finish(res, opts);
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw networkError(err);
    });
  }

  function nodeRequest(url, opts, timeout) {
    var target = /^https?:\/\//i.test(url) ? url : ORIGIN + (String(url).charAt(0) === '/' ? url : '/' + url);
    var headers = Object.assign({
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
      'Referer': ORIGIN + '/'
    }, opts.headers || {});

    if (opts.forceFetch !== true) {
      var res = null;
      try {
        var cp = require('child_process');
        var args = ['-sL', '--compressed', '--max-time', String(Math.ceil(timeout / 1000)),
          '-w', '\n__ANISAIL_CODE__%{http_code}'];
        Object.keys(headers).forEach(function (k) { args.push('-H', k + ': ' + headers[k]); });
        args.push(target);
        var out = cp.execFileSync('curl', args, {
          encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeout + 3000,
          stdio: ['ignore', 'pipe', 'ignore']
        });
        var idx = out.lastIndexOf('\n__ANISAIL_CODE__');
        var body = idx >= 0 ? out.slice(0, idx) : out;
        var code = idx >= 0 ? parseInt(out.slice(idx + 17), 10) : 200;
        res = { ok: code >= 200 && code < 400, status: code, body: body, url: target };
      } catch (e) {
        // curl tidak terpasang -> pakai fetch bawaan Node
        if (!(e && e.code === 'ENOENT')) {
          var err = new Error('request gagal: ' + e.message);
          err.cause = e;
          throw err;
        }
      }
      if (res) return finish(res, opts);
    }
    return nodeFetch(target, headers, opts, timeout);
  }

  function request(url, opts) {
    opts = opts || {};
    var timeout = opts.timeout || 20000;
    return IS_NODE ? nodeRequest(url, opts, timeout) : browserRequest(url, opts, timeout);
  }

  // Node: bisa sinkron. Browser: Promise. Semua helper memakai await => aman di dua dunia.
  function get(url, opts) {
    var r;
    try { r = request(url, opts); } catch (e) { return Promise.reject(e); }
    return (r && typeof r.then === 'function') ? r : Promise.resolve(r);
  }

  function json(url, opts) {
    return get(url, Object.assign({}, opts || {}, { json: true }));
  }

  // ---------------------------------------------------------------- utilities
  function abs(path, base) {
    try { return new URL(path, base || ORIGIN + '/').href; } catch (_) { return path; }
  }
  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (_) { return s; }
  }
  function slugFrom(input) {
    var s = String(input || '').trim();
    if (/^https?:\/\//i.test(s)) {
      try { s = new URL(s).pathname; } catch (_) {}
    }
    s = s.replace(/[?#].*$/, '');
    var m = s.match(/\/anime\/([^/]+)\/?/i);
    if (m) return safeDecode(m[1]);
    m = s.match(/\/([^/]+?)(?:\/)?$/);
    if (m) return safeDecode(m[1]);
    return s.replace(/^\/+|\/+$/g, '');
  }
  function seriesSlugGuess(slug) {
    return String(slug || '').replace(/-episode-\d+.*$/i, '');
  }
  function decodeB64(v) {
    try {
      var s = String(v || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      while (s.length % 4) s += '=';
      if (IS_NODE) return Buffer.from(s, 'base64').toString('utf8');
      var bin = atob(s), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (_) { return ''; }
  }
  function htmlUnescape(s) {
    return String(s || '')
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&#x27;|&apos;/gi, "'").replace(/&nbsp;/gi, ' ')
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d); })
      .replace(/&amp;/gi, '&');
  }
  function stripTags(s) {
    return htmlUnescape(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  }

  function iframeUrl(b64) {
    var html = decodeB64(b64);
    var m = html.match(/<iframe[^>]*\ssrc=["']([^"']+)["']/i) ||
      html.match(/\ssrc=["']([^"']+)["']/i);
    return m ? htmlUnescape(m[1]) : '';
  }

  // Dean Edwards packer decoder (dipakai miiiixdrop.net)
  function unpackPacked(script) {
    var src = String(script || '');
    var m = src.match(/\}\(\s*'((?:[^'\\]|\\[\s\S])*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:[^'\\]|\\[\s\S])*)'/);
    if (!m) return src;
    var p = m[1].replace(/\\(['\\])/g, '$1');
    var a = parseInt(m[2], 10), c = parseInt(m[3], 10);
    var k = m[4].split('|');
    function e(n) {
      return (n < a ? '' : e(parseInt(n / a, 10))) +
        ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
    }
    while (c--) {
      if (k[c]) {
        var word = k[c];
        p = p.replace(new RegExp('\\b' + e(c) + '\\b', 'g'), function () { return word; });
      }
    }
    return p;
  }

  // ---------------------------------------------------------------- parsing
  // Ambil URL gambar dari tag <img>, termasuk lazy-load (data-src) dan srcset.
  function imgSrcFromTag(tag) {
    if (!tag) return null;
    var m = tag.match(/\sdata-(?:lazy-)?src=["']([^"']+)["']/i) ||
      tag.match(/\sdata-original=["']([^"']+)["']/i);
    var src = m ? m[1] : null;
    if (!src) {
      m = tag.match(/\ssrc=["']([^"']+)["']/i);
      if (m && !/^data:/i.test(m[1])) src = m[1];
    }
    if (!src) {
      m = tag.match(/\s(?:data-)?srcset=["']\s*([^\s"',]+)/i);
      if (m) src = m[1];
    }
    return src ? abs(htmlUnescape(src)) : null;
  }

  function parseCards(html) {
    var out = [], seen = {};
    var re = /<article\b[^>]*>([\s\S]*?)<\/article>/gi, m;
    while ((m = re.exec(html || ''))) {
      var block = m[1];
      var a = block.match(/<a\s[^>]*href=["']([^"']+)["'][^>]*title=["']([^"']*)["']/i) ||
        block.match(/<a\s[^>]*href=["']([^"']+)["'][^>]*>/i);
      if (!a) continue;
      var href = htmlUnescape(a[1]);
      if (seen[href]) continue;
      seen[href] = 1;
      var h2 = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
      var id = (m[0].match(/data-id=["'](\d+)["']/) || [])[1] || null;
      out.push({
        id: id,
        title: htmlUnescape(a[2] || '') || (h2 ? stripTags(h2[1]) : ''),
        url: abs(href),
        thumbnail: imgSrcFromTag((block.match(/<img\b[^>]*>/i) || [])[0]),
        slug: slugFrom(href)
      });
    }
    return out;
  }

  var GENRE_LINK_RE = /<a\b[^>]*href=["'](?:https?:\/\/[^"'\/]*)?\/genres\/([^"'\/?#]+)\/?["'][^>]*>([\s\S]{0,120}?)<\/a>/gi;

  function parseGenreLinks(html, limit) {
    var out = [], m;
    var re = new RegExp(GENRE_LINK_RE.source, 'gi');
    while ((m = re.exec(html || ''))) {
      var slug = safeDecode(m[1]);
      var name = stripTags(m[2]);
      if (!name || out.some(function (g) { return g.slug === slug; })) continue;
      out.push({ slug: slug, name: name });
      if (limit && out.length > limit) break;
    }
    return out;
  }

  // Isi sebuah <div> (seimbang terhadap div bersarang) mulai setelah tag pembukanya.
  function blockAfter(html, openRe) {
    var m = openRe.exec(html);
    if (!m) return '';
    var start = m.index + m[0].length;
    var depth = 1, re = /<(\/?)div\b[^>]*>/gi, t;
    re.lastIndex = start;
    while ((t = re.exec(html))) {
      depth += t[1] ? -1 : 1;
      if (depth === 0) return html.slice(start, t.index);
      if (t.index - start > 30000) break;
    }
    return html.slice(start, start + 6000);
  }

  function parseSeries(html, pageUrl) {
    html = html || '';
    var h1 = (html.match(/<h1[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
      html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];

    var infoTag = (html.match(/<div[^>]*class=["'][^"']*serial-info[^"']*["'][^>]*>[\s\S]{0,800}?(<img\b[^>]*>)/i) || [])[1] ||
      (html.match(/(<img\b[^>]*class=["'][^"']*wp-post-image[^"']*["'][^>]*>)/i) || [])[1];
    var og = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || [])[1];
    var thumbnail = imgSrcFromTag(infoTag) || (og ? abs(htmlUnescape(og)) : null);

    // Wilayah info utama (supaya genre/episode di sidebar tidak ikut terbawa).
    var region = blockAfter(html, /<div[^>]*class=["'][^"']*serial-info[^"']*["'][^>]*>/i);
    var genres = [];
    var found = parseGenreLinks(region || '', 0);
    if (!found.length) {
      var all = parseGenreLinks(html, 12);
      if (all.length <= 12) found = all; // >12 berarti itu menu/sidebar genre, bukan genre anime ini
    }
    genres = found.map(function (g) { return g.name; });

    var slug = slugFrom(pageUrl);
    var eps = [], seen = {};
    var ere = /<a\b[^>]*href=["']([^"']+-episode-\d+[^"']*)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi, em;
    while ((em = ere.exec(html))) {
      var u = abs(htmlUnescape(em[1]));
      if (seen[u]) continue;
      seen[u] = 1;
      var num = (u.match(/episode-(\d+)/i) || [])[1] || null;
      eps.push({
        episode: num ? parseInt(num, 10) : null,
        title: stripTags(em[2]) || (num ? 'Episode ' + num : ''),
        url: u
      });
    }
    // Buang episode anime lain (mis. widget "rilisan terbaru" di sidebar) bila bisa dikenali.
    var own = eps.filter(function (e) {
      var s = slugFrom(e.url);
      return slug && s.indexOf(slug + '-episode-') === 0;
    });
    if (own.length) eps = own;
    eps.sort(function (x, y) { return (x.episode || 0) - (y.episode || 0); });

    var synopsis = '';
    if (region) {
      var ps = region.match(/<p[^>]*>([\s\S]*?)<\/p>/gi) || [];
      for (var i = 0; i < ps.length; i++) {
        var t = stripTags(ps[i].replace(/<p[^>]*>|<\/p>/gi, ''));
        if (t.length > 40 && !/nonton streaming|download gratis/i.test(t)) { synopsis = t; break; }
      }
    }
    if (!synopsis) {
      var md = (html.match(/<meta[^>]+(?:name=["']description["']|property=["']og:description["'])[^>]+content=["']([^"']+)["']/i) || [])[1];
      if (md) synopsis = stripTags(md);
    }

    return {
      title: h1 ? stripTags(h1) : null,
      slug: slug,
      url: pageUrl,
      thumbnail: thumbnail,
      genres: genres,
      synopsis: synopsis || null,
      episodes: eps,
      total_episodes: eps.length
    };
  }

  function parseEpisode(html, pageUrl) {
    html = html || '';
    var h1 = (html.match(/<h1[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
      html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
    var postId = (html.match(/id=["']post-(\d+)/i) || [])[1] || null;

    var seriesUrl = null, seriesSlug = null, seriesName = null;
    var sre = /<a\b[^>]*href=["']((?:https?:\/\/[^"'\/]*)?\/anime\/([^"'\/?#]+)\/?)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi, sm;
    while ((sm = sre.exec(html))) {
      if (sm[2] === 'page') continue;
      seriesUrl = abs(htmlUnescape(sm[1]));
      seriesSlug = safeDecode(sm[2]);
      seriesName = stripTags(sm[3]) || null;
      break;
    }

    var def = (html.match(/id=["']pembed["'][\s\S]{0,400}?data-default=["']([^"']+)["']/i) ||
      html.match(/data-default=["']([A-Za-z0-9+/=_-]+)["']/i) || [])[1] || null;
    var servers = [];
    if (def) servers.push({ label: 'default', embed: iframeUrl(def), html: decodeB64(def) });
    var sel = html.match(/<select\b[^>]*class=["'][^"']*mirror[^"']*["'][^>]*>([\s\S]*?)<\/select>/i);
    if (sel) {
      var ore = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi, om;
      while ((om = ore.exec(sel[1]))) {
        var b64 = (om[1].match(/data-em=["']([^"']+)["']/i) || [])[1];
        if (!b64) continue;
        servers.push({
          label: stripTags(om[2]),
          embed: iframeUrl(b64),
          html: decodeB64(b64)
        });
      }
    }
    var seen = {}, uniq = [];
    servers.forEach(function (s) {
      if (!s.embed || seen[s.embed]) return;
      seen[s.embed] = 1;
      uniq.push(s);
    });
    var num = (String(pageUrl).match(/episode-(\d+)/i) || [])[1] || null;
    return {
      title: h1 ? stripTags(h1) : null,
      url: pageUrl,
      postId: postId,
      series: seriesName,
      seriesSlug: seriesSlug,
      seriesUrl: seriesUrl,
      episode: num ? parseInt(num, 10) : null,
      servers: uniq
    };
  }

  // ---------------------------------------------------------------- resolvers
  // Catatan: resolver mengambil halaman server pihak ketiga, jadi hanya jalan di Node/server.
  // Di browser akan gagal karena CORS dan hasilnya dicatat di field `note`.
  async function resolveMiiiixdrop(embed) {
    var r = await get(embed, { headers: { 'Referer': 'https://miiiixdrop.net/' }, timeout: 20000 });
    if (!r.ok) return null;
    var unpacked = unpackPacked(r.body);
    var m = unpacked.match(/MDCore\.wurl\s*=\s*["']([^"']+)["']/i) ||
      unpacked.match(/(?:wurl|file)\s*=\s*["']([^"']+\.mp4[^"']*)["']/i);
    if (!m) return null;
    var u = htmlUnescape(m[1]);
    if (/^\/\//.test(u)) u = 'https:' + u;
    return abs(u, embed);
  }

  async function resolveMp4upload(embed) {
    var r = await get(embed, { headers: { 'Referer': 'https://mp4upload.com/' }, timeout: 20000 });
    if (!r.ok) return null;
    var m = r.body.match(/(?:https?:)?\/\/[a-z0-9.:-]+\/d\/[^"'\s<>]+\.mp4/i);
    if (!m) return null;
    var u = m[0];
    if (/^\/\//.test(u)) u = 'https:' + u;
    return abs(u, embed);
  }

  function nestedUrl(embed) {
    try {
      var q = new URL(embed).searchParams.get('url');
      return q ? decodeURIComponent(q) : null;
    } catch (_) { return null; }
  }

  async function resolveNested(embed) {
    var inner = nestedUrl(embed);
    if (!inner) return null;
    var h = hostOf(inner);
    if (h === 'pixeldrain.com') {
      var id = (inner.match(/pixeldrain\.com\/[df]\/([A-Za-z0-9]+)/) || [])[1];
      if (!id) return inner;
      try {
        var info = await json('https://pixeldrain.com/api/file/' + id + '/info', { timeout: 15000 });
        if (info && info.success) return 'https://pixeldrain.com/api/file/' + id;
      } catch (_) {}
      return inner;
    }
    if (h === 'vikingfile.com') {
      try {
        var r = await get(inner, { timeout: 15000 });
        var m = r.body && r.body.match(/(?:https?:)?\/\/[a-z0-9.:-]+\/[^"'\s<>]+\.mp4/i);
        if (m) return abs(m[0], inner);
      } catch (_) {}
      return inner;
    }
    return inner;
  }

  async function resolveServer(server, opts) {
    opts = opts || {};
    var embed = server.embed || server;
    var host = hostOf(embed);
    var out = {
      label: server.label || null,
      embed: embed,
      host: host,
      direct: null,
      note: null
    };
    try {
      if (/miiiixdrop\.net$/.test(host)) {
        out.direct = await resolveMiiiixdrop(embed);
      } else if (/mp4upload\.com$/.test(host)) {
        out.direct = await resolveMp4upload(embed);
      } else if (/animesail\.(?:xyz|com)$/.test(host) && /\/utils\/player\/popup\//.test(embed)) {
        out.direct = await resolveNested(embed);
        // URL hasil nested (pixeldrain/vikingfile/dropbox/buzzheavier) = halaman sumber,
        // bukan file mp4 signed. Ditandai supaya tidak disangka stream langsung.
        if (out.direct && !/(^|\.)mxcontent\.net$|\.mp4upload\.com$/.test(hostOf(out.direct))) {
          out.note = 'URL sumber (bukan file mp4 langsung)';
        }
      } else {
        out.note = 'butuh sesi browser / verifikasi situs server — embed dikembalikan apa adanya';
      }
    } catch (e) {
      out.note = 'resolver gagal: ' + e.message;
    }
    if (!out.direct && !out.note) out.note = 'tidak ada URL langsung yang terekspos';
    return out;
  }

  // ---------------------------------------------------------------- high level
  async function getHome(page) {
    var path = page && page > 1 ? '/page/' + page + '/' : '/';
    var r = must(await get(path, { timeout: 25000 }));
    return {
      page: page || 1,
      cards: parseCards(r.body),
      hasNext: /class=["']hpage["'][\s\S]{0,300}?\/page\/\d+/.test(r.body)
    };
  }

  async function getHomeCache() {
    var d = await json('/wp-content/cache/homepage-cache.json', { timeout: 20000 });
    return { hash: d.hash || null, cards: parseCards(d.html || ''), html: d.html || '' };
  }

  async function getPopular() {
    return json('/wp-content/cache/popular_anime.json', { timeout: 15000 });
  }

  async function search(q, page) {
    var path = '/?s=' + encodeURIComponent(q || '') + (page > 1 ? '&paged=' + page : '');
    var r = must(await get(path, { timeout: 25000 }));
    var results = parseCards(r.body);
    return { query: q, page: page || 1, results: results, total: results.length };
  }

  // Daftar genre bawaan, dipakai hanya kalau sumber tidak menampilkan daftar genre yang bisa dibaca.
  var FALLBACK_GENRES = ['action', 'adventure', 'comedy', 'drama', 'ecchi', 'fantasy', 'harem', 'horror',
    'isekai', 'martial-arts', 'mecha', 'music', 'mystery', 'psychological', 'romance', 'school',
    'sci-fi', 'seinen', 'shoujo', 'shounen', 'slice-of-life', 'sports', 'supernatural', 'thriller']
    .map(function (s) {
      return { slug: s, name: s.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ') };
    });

  async function getGenres() {
    var pages = ['/genre/', '/', '/rilisan-anime-terbaru/'];
    for (var i = 0; i < pages.length; i++) {
      try {
        var r = await get(pages[i], { timeout: 20000 });
        if (!r.ok) continue;
        var found = parseGenreLinks(r.body, 0);
        if (found.length) return found;
      } catch (_) { /* coba halaman berikutnya */ }
    }
    return FALLBACK_GENRES.slice();
  }

  async function getGenre(slug, page) {
    var path = '/genres/' + encodeURIComponent(slug) + '/' + (page > 1 ? 'page/' + page + '/' : '');
    var r = await get(path, { timeout: 25000 });
    if (r.status === 404) throw new Error('Genre "' + slug + '" tidak ditemukan di sumber.');
    must(r);
    return { genre: slug, page: page || 1, cards: parseCards(r.body) };
  }

  async function getLatest(page) {
    var path = '/rilisan-anime-terbaru/' + (page > 1 ? 'page/' + page + '/' : '');
    var r = must(await get(path, { timeout: 25000 }));
    return { page: page || 1, cards: parseCards(r.body) };
  }

  async function getSchedule() {
    var r = must(await get('/jadwal-tayang/', { timeout: 25000 }));
    return { cards: parseCards(r.body), html: r.body };
  }

  async function fetchSeries(slug) {
    var path = '/anime/' + encodeURIComponent(slug) + '/';
    var r = must(await get(path, { timeout: 25000 }));
    var s = parseSeries(r.body, path);
    s.slug = slug;
    s.url = ORIGIN + path;
    return s;
  }

  // Kartu "rilisan terbaru" sering menuju halaman EPISODE, bukan halaman anime.
  // Cari halaman anime dari episode itu; kalau tidak ketemu, tampilkan episode tersebut saja.
  async function seriesFromEpisode(raw, slug) {
    var epPath = (/[\/]/.test(raw) || /^https?:/i.test(raw)) ? toUpstreamPath(raw) : null;
    if (!epPath) epPath = '/' + encodeURIComponent(slug) + '/';
    epPath = withSlash(epPath);

    var r = await get(epPath, { timeout: 25000 });
    var tried = {};
    var candidates = [];
    if (r.ok) {
      var ep = parseEpisode(r.body, epPath);
      if (ep.seriesSlug) candidates.push(ep.seriesSlug);
    }
    var guess = seriesSlugGuess(slug);
    if (guess && guess !== slug) candidates.push(guess);

    for (var i = 0; i < candidates.length; i++) {
      if (tried[candidates[i]]) continue;
      tried[candidates[i]] = 1;
      try { return await fetchSeries(candidates[i]); } catch (_) { /* coba kandidat lain */ }
    }

    must(r);
    var e2 = parseEpisode(r.body, epPath);
    var name = e2.series || (guess || slug).replace(/-/g, ' ');
    return {
      title: name,
      slug: guess || slug,
      url: ORIGIN + epPath,
      thumbnail: null,
      genres: [],
      synopsis: null,
      episodes: [{ episode: e2.episode, title: e2.title || ('Episode ' + (e2.episode || '')), url: ORIGIN + epPath }],
      total_episodes: 1,
      fromEpisode: true
    };
  }

  async function getSeries(input) {
    var raw = String(input == null ? '' : input).trim();
    var slug = slugFrom(raw);
    if (!slug) throw new Error('Anime tidak dikenali.');
    if (EP_RE.test(slug)) return seriesFromEpisode(raw, slug);
    return fetchSeries(slug);
  }

  async function getEpisode(input) {
    var p = toUpstreamPath(input);
    if (p === null) throw new Error('Alamat episode di luar sumber.');
    p = withSlash(p);
    var r = must(await get(p, { timeout: 25000 }));
    return parseEpisode(r.body, ORIGIN + p);
  }

  // ambil SEMUA server episode + resolusi stream langsung (full mp4) sebisanya
  async function getStreams(input, opts) {
    opts = opts || {};
    var ep = await getEpisode(input);
    var list = ep.servers.slice();
    var results = new Array(list.length);
    var idx = 0;
    var concurrency = Math.min(opts.concurrency || 4, list.length || 1);
    async function worker() {
      while (idx < list.length) {
        var i = idx++;
        results[i] = await resolveServer(list[i], opts);
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    var direct = results.filter(function (s) { return !!s.direct; });
    return {
      title: ep.title,
      url: ep.url,
      series: ep.series,
      episode: ep.episode,
      servers: results,
      direct_count: direct.length,
      best: direct.length ? direct[0].direct : null
    };
  }

  // ---------------------------------------------------------------- CLI
  async function main(argv) {
    var cmd = (argv[0] || 'home').toLowerCase();
    var a = argv.slice(1);
    switch (cmd) {
      case 'home': return getHome(parseInt(a[0], 10) || 1);
      case 'cache': return getHomeCache();
      case 'popular': return getPopular();
      case 'search': return search(a.join(' '));
      case 'genres': return getGenres();
      case 'genre': return getGenre(a[0], parseInt(a[1], 10) || 1);
      case 'latest': return getLatest(parseInt(a[0], 10) || 1);
      case 'schedule': return getSchedule();
      case 'series': return getSeries(a[0]);
      case 'episode': return getEpisode(a[0]);
      case 'stream':
      case 'streams': return getStreams(a[0]);
      case 'resolve': return resolveServer({ embed: a[0] });
      case 'unpack': return { code: unpackPacked(a[0]) };
      default: return { error: 'unknown command', commands: ['home', 'cache', 'popular', 'search',
        'genres', 'genre', 'latest', 'schedule', 'series', 'episode', 'streams', 'resolve'] };
    }
  }

  if (IS_NODE && typeof require === 'function' && typeof module === 'object' && require.main === module) {
    main(process.argv.slice(2)).then(function (d) {
      console.log(JSON.stringify(d, null, 2));
    }).catch(function (e) {
      console.error(JSON.stringify({ ok: false, error: e.message }));
      process.exitCode = 1;
    });
  }

  return {
    BASE: BASE,
    ORIGIN: ORIGIN,
    request: request,
    toUpstreamPath: toUpstreamPath,
    getHome: getHome,
    getHomeCache: getHomeCache,
    getPopular: getPopular,
    search: search,
    getGenres: getGenres,
    getGenre: getGenre,
    getLatest: getLatest,
    getSchedule: getSchedule,
    getSeries: getSeries,
    getEpisode: getEpisode,
    getStreams: getStreams,
    resolveServer: resolveServer,
    resolveMiiiixdrop: resolveMiiiixdrop,
    resolveMp4upload: resolveMp4upload,
    unpackPacked: unpackPacked,
    parseCards: parseCards,
    parseSeries: parseSeries,
    parseEpisode: parseEpisode,
    iframeUrl: iframeUrl,
    slugFrom: slugFrom,
    main: main
  };
});
