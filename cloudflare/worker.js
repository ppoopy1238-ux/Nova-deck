const MAX_REDIRECTS = 5;

const MAX_HTML_BYTES = 3_000_000;



const SEARCH_ENGINES = {

  ddg: q => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,

  google: q => `https://www.google.com/search?q=${encodeURIComponent(q)}`,

  bing: q => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,

  wiki: q => `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`

};
// CORS
function corsHeaders(request, env) {

  const origin = request.headers.get('Origin') || '';

  const allowedList = (env.SITE_ORIGIN || '')

    .split(',')

    .map(s => s.trim())

    .filter(Boolean);



  const ok =

    allowedList.includes('*') ||

    allowedList.includes(origin) ||

    /^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/i.test(origin) ||

    origin === 'https://script.google.com';



  const headers = new Headers({

    'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, OPTIONS',

    'Access-Control-Allow-Headers': 'Content-Type, Authorization',

    'Vary': 'Origin'

  });



  if (ok) {

    headers.set('Access-Control-Allow-Origin', origin);

  }



  return headers;

}
// Block private and local IP addresses.
function isPrivateIp(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const p = h.split('.').map(Number);
    if (p.some(n => n < 0 || n > 255)) return true;

    return p[0] === 0 ||
      p[0] === 10 ||
      p[0] === 127 ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && (p[1] === 0 || p[1] === 168)) ||
      (p[0] === 198 && (p[1] === 18 || p[1] === 19 || p[1] === 51)) ||
      (p[0] === 203 && p[1] === 0 && p[2] === 113) ||
      p[0] >= 224;
  }

  const ipv6 = h.includes(':');
  return h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    (ipv6 && (
      h === '::' ||
      h === '::1' ||
      h.startsWith('::ffff:') ||
      /^(fc|fd)/.test(h) ||
      /^fe[89ab]/.test(h) ||
      h.startsWith('ff')
    ));
}
// Login token helpers.
function b64url(bytes) {

  let s = '';



  for (const b of bytes) {

    s += String.fromCharCode(b);

  }



  return btoa(s)

    .replace(/\+/g, '-')

    .replace(/\//g, '_')

    .replace(/=+$/g, '');

}



function fromB64url(s) {

  const v = s.replace(/-/g, '+').replace(/_/g, '/') +

    '='.repeat((4 - s.length % 4) % 4);



  return Uint8Array.from(atob(v), c => c.charCodeAt(0));

}



async function signToken(payload, secret) {

  const key = await crypto.subtle.importKey(

    'raw',

    new TextEncoder().encode(secret),

    { name: 'HMAC', hash: 'SHA-256' },

    false,

    ['sign']

  );



  const body = b64url(

    new TextEncoder().encode(JSON.stringify(payload))

  );



  const sig = new Uint8Array(

    await crypto.subtle.sign(

      'HMAC',

      key,

      new TextEncoder().encode(body)

    )

  );



  return body + '.' + b64url(sig);

}



async function verifyToken(token, secret) {

  try {

    if (!token || !secret) return false;



    const parts = token.split('.');

    if (parts.length !== 2) return false;



    const payload = JSON.parse(

      new TextDecoder().decode(fromB64url(parts[0]))

    );



    const expected = await signToken(payload, secret);



    const a = new TextEncoder().encode(expected.split('.')[1]);

    const b = new TextEncoder().encode(parts[1]);



    if (a.length !== b.length) return false;



    let diff = 0;



    for (let i = 0; i < a.length; i++) {

      diff |= a[i] ^ b[i];

    }



    return diff === 0 &&

      Number.isFinite(payload.exp) &&

      payload.exp > Math.floor(Date.now() / 1000);

  } catch {

    return false;

  }

}



async function requireAuth(request, url, env) {

  return !!(await currentUser(request, url, env));

}
// Validate destination URLs.
function validateUrl(value, env) {

  let u;



  try {

    u = new URL(value);

  } catch {

    throw new Error('That is not a valid web address.');

  }



  if (!['http:', 'https:'].includes(u.protocol)) {

    throw new Error('Only HTTP and HTTPS addresses are supported.');

  }



  if (u.username || u.password) {

    throw new Error('Addresses containing usernames or passwords are not supported.');

  }



  const host = u.hostname.toLowerCase();



  if (

    isPrivateIp(host) ||

    host === 'localhost' ||

    host.endsWith('.localhost') ||

    host.endsWith('.local') ||

    host.endsWith('.internal')

  ) {

    throw new Error('Private and local network addresses are blocked.');

  }



  return u;

}
// Fetch a public URL and follow redirects.
async function fetchPublic(url, env) {

  let current = url;



  for (let i = 0; i <= MAX_REDIRECTS; i++) {

    validateUrl(current, env);



    const response = await fetch(current, {

      redirect: 'manual',

      headers: {

        'User-Agent': 'Mozilla/5.0 (compatible; NovaDeckProxy/1.0)',

        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/css,*/*;q=0.8'

      }

    });



    if ([301, 302, 303, 307, 308].includes(response.status)) {

      const location = response.headers.get('Location');



      if (!location) {

        return { response, finalUrl: current };

      }



      current = new URL(location, current).href;

      continue;

    }



    return { response, finalUrl: current };

  }



  throw new Error('The destination redirected too many times.');

}
// Build a proxied URL.
function proxyUrl(workerOrigin, target, token) {

  return `${workerOrigin}/browse?url=${encodeURIComponent(target)}&token=${encodeURIComponent(token || '')}`;

}
// Rewrite CSS URLs.
function rewriteCss(css, base, workerOrigin, token) {

  const rewrite = raw => {

    const value = raw.trim().replace(/^['"]|['"]$/g, '');



    if (!value || /^(data:|blob:|#|javascript:)/i.test(value)) {

      return raw;

    }



    try {

      return `url("${proxyUrl(

        workerOrigin,

        new URL(value, base).href,

        token

      )}")`;

    } catch {

      return raw;

    }

  };



  return css

    .replace(/url\(([^)]+)\)/gi, (_, value) => rewrite(value))

    .replace(

      /@import\s+(?:url\()?['"]?([^'"\s;)]+)['"]?\)?/gi,

      (_, value) =>

        `@import url("${proxyUrl(

          workerOrigin,

          new URL(value, base).href,

          token

        )}")`

    );

}
// Unwrap Bing click-tracking links.
function decodeBingDestination(target) {

  const host = target.hostname.toLowerCase();



  if (!(host === 'bing.com' || host.endsWith('.bing.com'))) {

    return target;

  }



  const encoded = target.searchParams.get('u');



  if (!encoded || !encoded.startsWith('a1')) {

    return target;

  }



  try {

    const payload = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/');

    const padded = payload +

      '='.repeat((4 - payload.length % 4) % 4);



    const decoded = atob(padded);



    if (/^https?:\/\//i.test(decoded)) {

      return new URL(decoded);

    }

  } catch {}



  return target;

}
// Clean HTML-encoded ampersands.
function cleanHtmlEncodedUrl(value) {

  return value

    .replace(/&amp;/gi, '&')

    .replace(/&#0*38;/gi, '&')

    .replace(/&#x0*26;/gi, '&');

}
// Rewrite responsive image URLs.
function rewriteSrcset(value, baseUrl, workerOrigin, token) {

  return value.split(',').map(candidate => {

    const item = candidate.trim();



    if (!item || /^data:/i.test(item)) {

      return candidate;

    }



    const match = item.match(/^(\S+)(\s+.*)?$/);



    if (!match) {

      return candidate;

    }



    try {

      const proxied = proxyUrl(

        workerOrigin,

        new URL(match[1], baseUrl).href,

        token

      );



      return `${proxied}${match[2] || ''}`;

    } catch {

      return candidate;

    }

  }).join(',');

}
// Rewrite HTML pages.
function rewriteHtml(

  response,

  baseUrl,

  workerOrigin,

  engine,

  rewriteSearchForms = false,

  token = ''

) {

  const headers = new Headers(response.headers);



  headers.delete('content-security-policy');

  headers.delete('content-security-policy-report-only');

  headers.delete('x-frame-options');

  headers.delete('set-cookie');

  headers.delete('content-length');

  headers.delete('content-encoding');

  headers.delete('transfer-encoding');



  headers.set('Cache-Control', 'no-store');

  headers.set('X-Content-Type-Options', 'nosniff');

  headers.set('Content-Type', 'text/html; charset=utf-8');



  const rewriteAttr = (element, attr) => {

    const value = element.getAttribute(attr);



    if (

      !value ||

      /^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(value)

    ) {

      return;

    }



    try {

      const absolute = new URL(value, baseUrl).href;



      element.setAttribute(

        attr,

        proxyUrl(workerOrigin, absolute, token)

      );

    } catch {}

  };



  const rewriter = new HTMLRewriter()



    .on('base', {

      element(e) {

        e.remove();

      }

    })



    .on('a', {

      element(e) {

        const href = e.getAttribute('href');



        if (!href) return;



        if (/^(#|mailto:|tel:|javascript:|data:|blob:)/i.test(href.trim())) {

          return;

        }



        try {

          const cleanedHref = cleanHtmlEncodedUrl(href.trim());

          let target = new URL(cleanedHref, baseUrl);
// Unwrap DuckDuckGo redirect links.
          if (

            target.hostname.toLowerCase().endsWith('duckduckgo.com') &&

            target.pathname.startsWith('/l/')

          ) {

            const real = target.searchParams.get('uddg');



            if (real) {

              target = new URL(real);

            }

          }
// Unwrap Bing tracking links.
          target = decodeBingDestination(target);



          if (!['http:', 'https:'].includes(target.protocol)) {

            return;

          }



          e.setAttribute(

            'href',

            proxyUrl(workerOrigin, target.href, token)

          );



          e.setAttribute('target', '_self');

          e.setAttribute('rel', 'noreferrer');

        } catch {
// Leave malformed links unchanged.
        }

      }

    })



    .on('img', {

      element(e) {

        rewriteAttr(e, 'src');

        rewriteAttr(e, 'data-src');



        const v = e.getAttribute('srcset');



        if (v) {

          e.setAttribute(

            'srcset',

            rewriteSrcset(v, baseUrl, workerOrigin, token)

          );

        }

      }

    })



    .on('script', {

      element(e) {

        rewriteAttr(e, 'src');

      }

    })



    .on('iframe', {

      element(e) {

        rewriteAttr(e, 'src');

      }

    })



    .on('source', {

      element(e) {

        rewriteAttr(e, 'src');



        const v = e.getAttribute('srcset');



        if (v) {

          e.setAttribute(

            'srcset',

            rewriteSrcset(v, baseUrl, workerOrigin, token)

          );

        }

      }

    })



    .on('video', {

      element(e) {

        rewriteAttr(e, 'src');

      }

    })



    .on('audio', {

      element(e) {

        rewriteAttr(e, 'src');

      }

    })



    .on('link', {

      element(e) {

        const rel = (e.getAttribute('rel') || '').toLowerCase();



        if (

          rel.includes('stylesheet') ||

          rel.includes('icon') ||

          rel.includes('preload')

        ) {

          rewriteAttr(e, 'href');

        }

      }

    });
// Send search forms back through NovaDeck.
  if (rewriteSearchForms) {

    rewriter.on('form', {

      element(e) {

        e.setAttribute(

          'action',

          `${workerOrigin}/search?engine=${encodeURIComponent(engine || 'ddg')}&token=${encodeURIComponent(token)}`

        );



        e.setAttribute('method', 'get');

        e.setAttribute('target', '_self');

      }

    });

  }



  const transformed = rewriter.transform(response);



  return new Response(transformed.body, {

    status: response.status,

    headers

  });

}
// JSON response helper.
function json(data, status = 200, headers = new Headers()) {

  const h = new Headers(headers);



  h.set('Content-Type', 'application/json; charset=utf-8');

  h.set('Cache-Control', 'no-store');



  return new Response(JSON.stringify(data), {

    status,

    headers: h

  });

}
// D1-backed account helpers.// Passwords are PBKDF2-SHA-256 hashes; plaintext is never stored.
function randomHex(bytes) {

  const a = crypto.getRandomValues(new Uint8Array(bytes));

  return [...a].map(x => x.toString(16).padStart(2, '0')).join('');

}



async function sha256Hex(value) {

  const digest = await crypto.subtle.digest(

    'SHA-256',

    new TextEncoder().encode(value)

  );



  return [...new Uint8Array(digest)]

    .map(x => x.toString(16).padStart(2, '0'))

    .join('');

}



async function hashPassword(password, salt, iterations = 100000) {

  const material = await crypto.subtle.importKey(

    'raw',

    new TextEncoder().encode(password),

    'PBKDF2',

    false,

    ['deriveBits']

  );



  const bits = await crypto.subtle.deriveBits(

    {

      name: 'PBKDF2',

      salt: new TextEncoder().encode(salt),

      iterations,

      hash: 'SHA-256'

    },

    material,

    256

  );



  return [...new Uint8Array(bits)]

    .map(x => x.toString(16).padStart(2, '0'))

    .join('');

}



// Return the matching PBKDF2 iteration count, or 0 if the password is wrong.
// 100,000 is the current format; 210,000 supports older deployed versions.
async function verifyPassword(password, salt, expected) {

  if (!salt || !expected) return 0;



  for (const iterations of [100000, 210000]) {

    const actual = await hashPassword(password, salt, iterations);



    if (actual.length !== expected.length) continue;



    let diff = 0;



    for (let i = 0; i < actual.length; i++) {

      diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);

    }



    if (diff === 0) return iterations;

  }



  return 0;

}



async function ensureBootstrapAdmin(env) {

  const found = await env.DB.prepare(

    "SELECT id FROM users WHERE role='admin' LIMIT 1"

  ).first();



  if (found) return;



  const username = String(

    env.ADMIN_USERNAME || env.LOGIN_USERNAME || ''

  ).trim();



  const password = String(

    env.ADMIN_PASSWORD || env.LOGIN_PASSWORD || ''

  );



  if (!username || password.length < 6) {

    throw new Error(

      'Set ADMIN_USERNAME and a ADMIN_PASSWORD (at least 6 characters) in Worker secrets before first login.'

    );

  }



  const salt = randomHex(16);

  const now = Math.floor(Date.now() / 1000);



  await env.DB.prepare(

    "INSERT OR IGNORE INTO users (id, username, password_hash, salt, role, status, created_at) VALUES (?, ?, ?, ?, 'admin', 'active', ?)"

  ).bind(

    crypto.randomUUID(),

    username,

    await hashPassword(password, salt),

    salt,

    now

  ).run();

}



async function currentUser(request, url, env) {

  const cookieToken = (request.headers.get('Cookie') || '')
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith('novadeck_game_session='));
  const token =

    url.searchParams.get('token') ||

    request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ||

    (cookieToken ? decodeURIComponent(cookieToken.slice('novadeck_game_session='.length)) : '') ||

    '';



  if (!await verifyToken(token, env.SESSION_SECRET || '')) {

    return null;

  }



  try {

    const payload = JSON.parse(

      new TextDecoder().decode(fromB64url(token.split('.')[0]))

    );



    if (!env.DB || !payload.sub) return null;



    return await env.DB.prepare(

      "SELECT id, username, role, status FROM users WHERE id = ? AND status = 'active'"

    ).bind(payload.sub).first();



  } catch {

    return null;

  }

}



async function recordLogin(env, userId, username, success, request) {

  const now = Math.floor(Date.now() / 1000);

  const ip = request.headers.get('CF-Connecting-IP') || '';



  const ipHint = ip

    ? ip.split('.').slice(0, 2).join('.') + '.x.x'

    : 'unknown';



  await env.DB.prepare(

    "INSERT INTO login_events (user_id, username, success, ip_hint, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)"

  ).bind(

    userId,

    String(username).slice(0, 80),

    success ? 1 : 0,

    ipHint,

    String(request.headers.get('User-Agent') || '').slice(0, 180),

    now

  ).run();

}



async function audit(env, userId, username, action, details) {

  await env.DB.prepare(

    "INSERT INTO audit_logs (user_id, username, action, details, created_at) VALUES (?, ?, ?, ?, ?)"

  ).bind(

    userId,

    username || 'system',

    action,

    String(details || '').slice(0, 500),

    Math.floor(Date.now() / 1000)

  ).run();

}

export default {

  async fetch(request, env) {

    const url = new URL(request.url);

    const cors = corsHeaders(request, env);



    if (request.method === 'OPTIONS') {

      return new Response(null, {

        status: 204,

        headers: cors

      });

    }
// Health check.
    if (

      url.pathname === '/health' &&

      ['GET', 'HEAD'].includes(request.method)

    ) {

      return json(

        { ok: true, service: 'NovaDeck proxy' },

        200,

        cors

      );

    }
// Public status endpoint for the website maintenance screen.
    if (

      url.pathname === '/status' &&

      ['GET', 'HEAD'].includes(request.method)

    ) {

      if (!env.DB) {

        return json({

          maintenance: false,

          message: '',

          announcement: ''

        }, 200, cors);

      }



      try {

        const rows = await env.DB.prepare(

          "SELECT key, value FROM settings WHERE key IN ('maintenance', 'maintenanceMessage', 'announcement')"

        ).all();



        const settings = Object.fromEntries(

          (rows.results || []).map(x => [x.key, x.value])

        );



        return json({

          maintenance: settings.maintenance === '1',

          message: settings.maintenanceMessage ||

            'NovaDeck is temporarily undergoing maintenance. Please check back soon.',

          announcement: settings.announcement || ''

        }, 200, cors);

      } catch {

        return json({ error: 'Could not read site status.' }, 503, cors);

      }

    }
// Enforce maintenance across all API and proxy routes.// Login and status remain available; authenticated admins bypass maintenance.
    if (env.DB && !['/health', '/status', '/auth/login', '/auth/me'].includes(url.pathname)) {

      const maintenance = await env.DB.prepare(

        "SELECT value FROM settings WHERE key = 'maintenance'"

      ).first().catch(() => null);



      if (maintenance?.value === '1') {

        const user = await currentUser(request, url, env);



        if (!user || user.role !== 'admin') {

          const setting = await env.DB.prepare(

            "SELECT value FROM settings WHERE key = 'maintenanceMessage'"

          ).first().catch(() => null);



          return json({

            maintenance: true,

            error: setting?.value ||

              'NovaDeck is temporarily undergoing maintenance. Please check back soon.'

          }, 503, cors);

        }

      }

    }
// Authentication, invitations, and account management.
    if (url.pathname === '/auth/register' && request.method === 'POST') {

      try {

        if (!env.DB) {

          return json({ error: 'D1 database binding DB is missing.' }, 503, cors);

        }



        const body = await request.json();

        const username = String(body.username || '').trim();

        const password = String(body.password || '');

        const inviteCode = String(body.inviteCode || '').trim();



        if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username)) {

          return json({

            error: 'Username must be 3–24 characters (letters, numbers, dot, underscore or dash).'

          }, 400, cors);

        }



        if (password.length < 6 || password.length > 200) {

          return json({

            error: 'Password must be at least 6 characters.'

          }, 400, cors);

        }



        if (!inviteCode) {

          return json({ error: 'An invitation code is required.' }, 400, cors);

        }



        const inviteHash = await sha256Hex(inviteCode);



        const invite = await env.DB.prepare(

          "SELECT * FROM invites WHERE code_hash = ? AND revoked = 0"

        ).bind(inviteHash).first();



        const now = Math.floor(Date.now() / 1000);



        if (

          !invite ||

          (invite.expires_at && invite.expires_at < now) ||

          invite.uses >= invite.max_uses

        ) {

          return json({

            error: 'Invitation code is invalid, expired, or already used.'

          }, 403, cors);

        }



        const existing = await env.DB.prepare(

          "SELECT id FROM users WHERE lower(username) = lower(?)"

        ).bind(username).first();



        if (existing) {

          return json({ error: 'That username is already taken.' }, 409, cors);

        }



        const salt = randomHex(16);

        const passwordHash = await hashPassword(password, salt);

        const id = crypto.randomUUID();



        await env.DB.prepare(

          "INSERT INTO users (id, username, password_hash, salt, role, status, created_at) VALUES (?, ?, ?, ?, 'user', 'active', ?)"

        ).bind(

          id,

          username,

          passwordHash,

          salt,

          now

        ).run();



        await env.DB.prepare(

          "UPDATE invites SET uses = uses + 1 WHERE id = ?"

        ).bind(invite.id).run();



        await audit(

          env,

          null,

          username,

          'account.registered',

          'Account created with invitation'

        );



        return json({

          ok: true,

          message: 'Account created. You can now sign in.'

        }, 201, cors);



      } catch (e) {

        return json({

          error: e.message || 'Could not create account.'

        }, 400, cors);

      }

    }
// Login.
    if (url.pathname === '/auth/login' && request.method === 'POST') {

      try {

        if (!env.DB || !env.SESSION_SECRET) {

          return json({

            error: 'Authentication is not configured. Add the D1 DB binding and SESSION_SECRET.'

          }, 503, cors);

        }



        await ensureBootstrapAdmin(env);



        const body = await request.json();

        const username = String(body.username || '').trim();

        const password = String(body.password || '');



        const user = await env.DB.prepare(

          "SELECT * FROM users WHERE lower(username) = lower(?)"

        ).bind(username).first();



        const matchedIterations = user && user.status === 'active'

          ? await verifyPassword(password, user.salt, user.password_hash)

          : 0;

        const valid = matchedIterations !== 0;



        // Upgrade legacy 210,000-iteration hashes to the current 100,000 format
        // after a successful login. The account and password remain unchanged.
        if (valid && matchedIterations !== 100000) {

          const upgradedSalt = randomHex(16);

          const upgradedHash = await hashPassword(password, upgradedSalt, 100000);



          await env.DB.prepare(

            "UPDATE users SET password_hash = ?, salt = ? WHERE id = ?"

          ).bind(upgradedHash, upgradedSalt, user.id).run();

        }



        // During maintenance, only administrator accounts may sign in.
        // Enforce this on the server, not just in the browser overlay.
        if (valid && user.role !== 'admin') {
          const maintenance = await env.DB.prepare(
            "SELECT value FROM settings WHERE key = 'maintenance'"
          ).first().catch(() => null);

          if (maintenance?.value === '1') {
            const setting = await env.DB.prepare(
              "SELECT value FROM settings WHERE key = 'maintenanceMessage'"
            ).first().catch(() => null);

            await recordLogin(env, user.id, username, false, request);

            return json({
              maintenance: true,
              error: setting?.value ||
                'NovaDeck is temporarily undergoing maintenance. Only administrators can sign in right now.'
            }, 503, cors);
          }
        }

        await recordLogin(

          env,

          user ? user.id : null,

          username,

          valid,

          request

        );



        if (!valid) {

          return json({

            error: user && user.status !== 'active'

              ? 'This account is suspended or disabled.'

              : 'Incorrect username or password.'

          }, 401, cors);

        }



        const now = Math.floor(Date.now() / 1000);



        await env.DB.prepare(

          "UPDATE users SET last_login = ? WHERE id = ?"

        ).bind(now, user.id).run();



        const token = await signToken({

          sub: user.id,

          username: user.username,

          role: user.role,

          exp: now + 60 * 60 * 12

        }, env.SESSION_SECRET);



        return json({

          ok: true,

          token,

          user: {

            id: user.id,

            username: user.username,

            role: user.role

          }

        }, 200, cors);



      } catch (e) {

        return json({

          error: e.message || 'Could not process login.'

        }, 400, cors);

      }

    }
// Current account.
    if (url.pathname === '/auth/me' && request.method === 'GET') {

      const user = await currentUser(request, url, env);



      if (!user) {

        return json({ error: 'Please sign in again.' }, 401, cors);

      }



      return json({

        user: {

          id: user.id,

          username: user.username,

          role: user.role,

          status: user.status

        }

      }, 200, cors);

    }
// ADMIN-ONLY ROUTES
  if (url.pathname.startsWith('/admin/')) {

    const admin = await currentUser(request, url, env);



    if (!admin || admin.role !== 'admin') {

      return json({ error: 'Administrator access required.' }, 403, cors);

    }



    if (!env.DB) {

      return json({ error: 'D1 database binding DB is missing.' }, 503, cors);

    }
// Dashboard statistics
    if (url.pathname === '/admin/overview' && request.method === 'GET') {

      const now = Math.floor(Date.now() / 1000);



      const [users, active, suspended, invites, logins] = await Promise.all([

        env.DB.prepare("SELECT COUNT(*) AS n FROM users").first(),

        env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").first(),

        env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE status != 'active'").first(),

        env.DB.prepare(

          "SELECT COUNT(*) AS n FROM invites WHERE revoked = 0 AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)"

        ).bind(now).first(),

        env.DB.prepare(

          "SELECT COUNT(*) AS n FROM login_events WHERE success = 1 AND created_at > ?"

        ).bind(now - 86400).first()

      ]);



      return json({

        users: users?.n || 0,

        active: active?.n || 0,

        suspended: suspended?.n || 0,

        invites: invites?.n || 0,

        logins24h: logins?.n || 0

      }, 200, cors);

    }
// Account list with server-side search and filters
    if (url.pathname === '/admin/users' && request.method === 'GET') {

      const q = (url.searchParams.get('q') || '').trim().slice(0, 80);

      const status = url.searchParams.get('status') || '';

      const role = url.searchParams.get('role') || '';



      let sql = `

        SELECT id, username, role, status, created_at, last_login

        FROM users

        WHERE 1 = 1

      `;

      const params = [];



      if (q) {

        sql += " AND username LIKE ?";

        params.push(`%${q}%`);

      }



      if (['active', 'suspended'].includes(status)) {

        sql += " AND status = ?";

        params.push(status);

      }



      if (['admin', 'user'].includes(role)) {

        sql += " AND role = ?";

        params.push(role);

      }



      sql += " ORDER BY created_at DESC LIMIT 500";



      const result = await env.DB.prepare(sql).bind(...params).all();



      return json({ users: result.results || [] }, 200, cors);

    }
// Invitation list
    if (url.pathname === '/admin/invites' && request.method === 'GET') {

      const result = await env.DB.prepare(

        "SELECT id, code_hint, uses, max_uses, expires_at, revoked, created_at FROM invites ORDER BY created_at DESC LIMIT 100"

      ).all();



      return json({ invites: result.results || [] }, 200, cors);

    }
// Generate invitation
    if (url.pathname === '/admin/invites' && request.method === 'POST') {

      const body = await request.json();



      const maxUses = Math.max(1, Math.min(100, Number(body.maxUses) || 1));

      const days = Math.max(1, Math.min(365, Number(body.days) || 7));



      const code =

        randomHex(4).toUpperCase() + '-' +

        randomHex(4).toUpperCase();



      const id = crypto.randomUUID();

      const now = Math.floor(Date.now() / 1000);



      await env.DB.prepare(

        "INSERT INTO invites (id, code_hash, code_hint, created_by, max_uses, uses, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?)"

      ).bind(

        id,

        await sha256Hex(code),

        code.slice(-4),

        admin.id,

        maxUses,

        now + days * 86400,

        now

      ).run();



      await audit(env, admin.id, admin.username, 'invite.created',

        `Uses=${maxUses}; days=${days}`);



      return json({

        ok: true,

        code,

        maxUses,

        expiresAt: now + days * 86400

      }, 201, cors);

    }
// Suspend or reactivate an account
    if (

      url.pathname.startsWith('/admin/users/') &&

      url.pathname.endsWith('/status') &&

      request.method === 'PATCH'

    ) {

      const id = url.pathname.split('/')[3];



      if (!id || id === admin.id) {

        return json({ error: 'Invalid account selection.' }, 400, cors);

      }



      const body = await request.json();
      if (!['active', 'suspended'].includes(body.status)) {
        return json({ error: 'Status must be active or suspended.' }, 400, cors);
      }
      const status = body.status;



      const target = await env.DB.prepare(

        "SELECT id, username, role FROM users WHERE id = ?"

      ).bind(id).first();



      if (!target) {

        return json({ error: 'User not found.' }, 404, cors);

      }



      if (target.role === 'admin') {

        return json({ error: 'Administrator accounts cannot be changed here.' }, 403, cors);

      }



      await env.DB.prepare(

        "UPDATE users SET status = ? WHERE id = ? AND role = 'user'"

      ).bind(status, id).run();



      await audit(

        env,

        admin.id,

        admin.username,

        'user.status_changed',

        `${target.username}: ${status}`

      );



      return json({ ok: true, status }, 200, cors);

    }
// Permanently delete a regular user account. Login and audit history is retained.
    if (
      url.pathname.startsWith('/admin/users/') &&
      request.method === 'DELETE'
    ) {
      const id = decodeURIComponent(url.pathname.split('/')[3] || '');
      if (!id || id === admin.id) {
        return json({ error: 'Invalid account selection.' }, 400, cors);
      }
      const target = await env.DB.prepare(
        "SELECT id, username, role FROM users WHERE id = ?"
      ).bind(id).first();
      if (!target) {
        return json({ error: 'User not found.' }, 404, cors);
      }
      if (target.role !== 'user') {
        return json({ error: 'Administrator accounts cannot be deleted here.' }, 403, cors);
      }
      await audit(env, admin.id, admin.username, 'user.deleted', target.username);
      await env.DB.prepare(
        "DELETE FROM users WHERE id = ? AND role = 'user'"
      ).bind(id).run();
      return json({ ok: true, deleted: target.username }, 200, cors);
    }

    // Login activity
    if (url.pathname === '/admin/logs' && request.method === 'GET') {
      const result = await env.DB.prepare(`
        SELECT
          le.username,
          le.success,
          le.ip_hint,
          le.user_agent,
          le.created_at,
          CASE
            WHEN le.success = 0 AND (
              SELECT COUNT(*)
              FROM login_events AS recent
              WHERE recent.success = 0
                AND lower(recent.username) = lower(le.username)
                AND recent.ip_hint = le.ip_hint
                AND recent.created_at BETWEEN le.created_at - 900 AND le.created_at
            ) >= 5
            THEN 1 ELSE 0
          END AS suspicious
        FROM login_events AS le
        ORDER BY le.created_at DESC
        LIMIT 500
      `).all();

      return json({ logs: result.results || [] }, 200, cors);
    }

    // Repeated failed login attempts in the last 24 hours.
    if (url.pathname === '/admin/suspicious' && request.method === 'GET') {
      const since = Math.floor(Date.now() / 1000) - 86400;
      const result = await env.DB.prepare(`
        SELECT
          username,
          ip_hint,
          COUNT(*) AS failures,
          MAX(created_at) AS last_attempt
        FROM login_events
        WHERE success = 0 AND created_at >= ?
        GROUP BY lower(username), ip_hint
        HAVING COUNT(*) >= 5
        ORDER BY last_attempt DESC
        LIMIT 100
      `).bind(since).all();

      return json({ suspicious: result.results || [] }, 200, cors);
    }
// Administrator activity history
    if (url.pathname === '/admin/audit' && request.method === 'GET') {

      const result = await env.DB.prepare(

        "SELECT username, action, details, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 500"

      ).all();



      return json({ audit: result.results || [] }, 200, cors);

    }
// Site settings
    if (url.pathname === '/admin/settings' && request.method === 'GET') {

      const result = await env.DB.prepare(

        "SELECT key, value FROM settings"

      ).all();



      const settings = Object.fromEntries(

        (result.results || []).map(x => [x.key, x.value])

      );



      return json({ settings }, 200, cors);

    }
// Save site settings
    if (url.pathname === '/admin/settings' && request.method === 'PUT') {

      const body = await request.json();



      const maintenance = body.maintenance === true ? '1' : '0';

      const message = String(body.maintenanceMessage || '').slice(0, 240);

      const announcement = String(body.announcement || '').slice(0, 500);

      const now = Math.floor(Date.now() / 1000);



      for (const [key, value] of Object.entries({

        maintenance,

        maintenanceMessage: message,

        announcement

      })) {

        await env.DB.prepare(

          "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"

        ).bind(key, value, now).run();

      }



      await audit(

        env,

        admin.id,

        admin.username,

        'site.settings_updated',

        'Maintenance and announcement settings updated'

      );



      return json({ ok: true }, 200, cors);

    }



    return json({ error: 'Unknown admin route.' }, 404, cors);

  }
// Only allow GET and HEAD for the remaining proxy routes.
    if (!['GET', 'HEAD'].includes(request.method) && !url.pathname.startsWith('/chat/')) {

      return json({

        error: 'Method not allowed.'

      }, 405, cors);

    }



    try {
      // ALLOWLISTED EXTERNAL GAME ASSETS. These fixed upstreams are used by BeamNG and KSP.
      // This is deliberately not an open proxy: callers can choose only a provider and a safe relative path.
      if (url.pathname.startsWith('/game-external/')) {
        if (!['GET','HEAD'].includes(request.method)) {
          return new Response('Method not allowed.', { status: 405, headers: cors });
        }
        let parts;
        try { parts = url.pathname.slice('/game-external/'.length).split('/').map(decodeURIComponent); }
        catch (_) { return new Response('Invalid game asset path.', { status: 400, headers: cors }); }
        const suppliedToken = parts.shift() || '';
        const provider = parts.shift() || '';
        const pathParts = parts;
        if (!pathParts.length || pathParts.some(part => !part || part === '.' || part === '..' || part.includes('/') || part.includes(String.fromCharCode(92)) || part.includes(String.fromCharCode(0)))) {
          return new Response('Game asset path is not allowed.', { status: 400, headers: cors });
        }
        const upstreamBases = {
          beamng: 'https://huggingface.co/datasets/gjejma/cars/resolve/main/packs/',
          kspraw: 'https://raw.githubusercontent.com/AlexBoops/ksp-port/main/',
          kspcdn: 'https://cdn.jsdelivr.net/gh/AlexBoops/ksp-port@main/'
        };
        const upstreamBase = upstreamBases[provider];
        if (!upstreamBase || pathParts.join('/').length > 1200) {
          return new Response('Unknown game asset provider or invalid path.', { status: 400, headers: cors });
        }
        const authUrl = new URL(request.url);
        authUrl.searchParams.set('token', suppliedToken);
        const user = await currentUser(request, authUrl, env);
        if (!user) return new Response('Please sign in to NOVADECK before loading game files.', { status: 401, headers: cors });
        const upstreamUrl = new URL(pathParts.map(encodeURIComponent).join('/'), upstreamBase);
        const upstreamHeaders = new Headers();
        const range = request.headers.get('Range');
        if (range) upstreamHeaders.set('Range', range);
        const upstream = await fetch(upstreamUrl.toString(), {
          method: request.method,
          headers: upstreamHeaders,
          redirect: 'follow'
        });
        const headers = new Headers(cors);
        headers.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
        headers.set('Cache-Control', 'public, max-age=60');
        headers.set('X-Content-Type-Options', 'nosniff');
        for (const name of ['content-length','content-range','accept-ranges','etag','last-modified']) {
          const value = upstream.headers.get(name);
          if (value) headers.set(name, value);
        }
        return new Response(request.method === 'HEAD' ? null : upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers
        });
      }

      // GAME ASSET PROXY: fetch game files through NOVADECK so the browser does not
      // need CORS permission from the game's external host (for example GitHub Pages).
      if (url.pathname.startsWith('/game-proxy/')) {
        let parts;
        try { parts = url.pathname.slice('/game-proxy/'.length).split('/').map(decodeURIComponent); }
        catch (_) { return new Response('Invalid game asset path.', { status: 400, headers: cors }); }
        const suppliedToken = parts.shift() || '';
        const gameId = parts.shift() || '';
        const relativePath = parts.join('/') || 'index.html';
        if (!/^[a-z0-9_-]{1,80}$/i.test(gameId) || !relativePath ||
            relativePath.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\\\\') || part.includes('\\0')) ||
            relativePath.length > 1000) {
          return new Response('Game asset path is not allowed.', { status: 400, headers: cors });
        }
        const authUrl = new URL(request.url);
        authUrl.searchParams.set('token', suppliedToken);
        const user = await currentUser(request, authUrl, env);
        if (!user) return new Response('Please sign in to NOVADECK before loading game files.', { status: 401, headers: cors });
        const swUrl = 'https://raw.githubusercontent.com/ppoopy1238-ux/slyr-games/main/ports/' + encodeURIComponent(gameId) + '/sw.js';
        const swResponse = await fetch(swUrl, { cf: { cacheTtl: 300, cacheEverything: true } });
        if (!swResponse.ok) return new Response('The game source configuration was not found.', { status: 404, headers: cors });
        const swText = await swResponse.text();
        const cfgMatch = swText.match(/const\\s+CFG\\s*=\\s*(\\{[\\s\\S]*?\\});/);
        if (!cfgMatch) return new Response('The game source configuration could not be read.', { status: 502, headers: cors });
        let gameConfig;
        try { gameConfig = JSON.parse(cfgMatch[1]); }
        catch (_) { return new Response('The game source configuration is invalid.', { status: 502, headers: cors }); }
        let base;
        try {
          base = new URL(gameConfig.base);
          if (base.protocol !== 'https:') throw new Error('HTTPS required');
          if (!base.pathname.endsWith('/')) base.pathname += '/';
        } catch (_) { return new Response('The game source URL is invalid.', { status: 502, headers: cors }); }
        const upstreamUrl = new URL(relativePath.split('/').map(encodeURIComponent).join('/'), base);
        const upstreamHeaders = new Headers();
        const range = request.headers.get('Range');
        if (range) upstreamHeaders.set('Range', range);
        let upstream;
        try {
          upstream = await fetch(upstreamUrl.toString(), {
            method: request.method === 'HEAD' ? 'HEAD' : 'GET',
            headers: upstreamHeaders,
            redirect: 'follow'
          });
        } catch (error) {
          console.error('NOVADECK game proxy upstream fetch failed', { gameId, relativePath, upstreamUrl: upstreamUrl.toString(), error: error && error.message ? error.message : String(error) });
          const failHeaders = new Headers(cors);
          failHeaders.set('Content-Type', 'text/plain; charset=utf-8');
          failHeaders.set('X-NovaDeck-Proxy-Stage', 'upstream-fetch');
          return new Response('NOVADECK game proxy could not reach the upstream asset host: ' + (error && error.message ? error.message : String(error)), { status: 502, headers: failHeaders });
        }
        const extension = relativePath.split('.').pop().toLowerCase();
        const mime = {
          html:'text/html; charset=utf-8', htm:'text/html; charset=utf-8',
          js:'application/javascript; charset=utf-8', mjs:'application/javascript; charset=utf-8',
          css:'text/css; charset=utf-8', json:'application/json; charset=utf-8',
          wasm:'application/wasm', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg',
          gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', ico:'image/x-icon',
          mp3:'audio/mpeg', ogg:'audio/ogg', wav:'audio/wav', mp4:'video/mp4',
          webm:'video/webm', woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf',
          otf:'font/otf', txt:'text/plain; charset=utf-8', xml:'application/xml; charset=utf-8',
          map:'application/json'
        };
        const headers = new Headers(cors);
        headers.set('X-NovaDeck-Proxy-Stage', 'upstream-response');
        headers.set('X-NovaDeck-Upstream-Status', String(upstream.status));
        headers.set('Content-Type', mime[extension] || upstream.headers.get('content-type') || 'application/octet-stream');
        headers.set('Cache-Control', 'public, max-age=60');
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        for (const name of ['content-length','content-range','accept-ranges','etag','last-modified']) {
          const value = upstream.headers.get(name);
          if (value) headers.set(name, value);
        }
        return new Response(request.method === 'HEAD' ? null : upstream.body, {
          status: upstream.status, statusText: upstream.statusText, headers
        });
      }

      // GAME HOST: serve only this repository's ports from the NovaDeck Worker origin.
      // This gives each game's service worker a same-origin page/script scope; no GitHub iframe is used.
      if (url.pathname.startsWith('/games/')) {
        const gamePathRaw = url.pathname.slice('/games/'.length);
        let gamePath;
        try {
          gamePath = decodeURIComponent(gamePathRaw);
        } catch (_) {
          return new Response('Invalid game path.', { status: 400, headers: cors });
        }
        const segments = gamePath.split('/');
        if (!gamePath.startsWith('ports/') ||
            segments.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes('\0')) ||
            gamePath.length > 500) {
          return new Response('Game path is not allowed.', { status: 400, headers: cors });
        }
        const user = await currentUser(request, url, env);
        if (!user) return json({ error: 'Please sign in to NovaDeck before launching games.' }, 401, cors);

        // Keep the short-lived session token only long enough to authorize the
        // service-worker registration. Third-party cookies are often blocked
        // when NOVADECK is hosted inside Google Apps Script, so game startup
        // must not depend on a cookie being sent by the iframe.
        const suppliedToken = url.searchParams.get('token') || '';

        const normalizedPath = gamePath.endsWith('/') ? gamePath + 'index.html' : gamePath;
        const gameFolder = normalizedPath.slice(0, normalizedPath.lastIndexOf('/'));
        const swUrl = 'https://raw.githubusercontent.com/ppoopy1238-ux/slyr-games/main/' + gameFolder + '/sw.js';
        const swResponse = await fetch(swUrl, { cf: { cacheTtl: 300, cacheEverything: true } });
        if (!swResponse.ok) {
          return new Response('This game does not have a compatible service-worker configuration.', { status: 404, headers: cors });
        }
        const swText = await swResponse.clone().text();
        const cfgMatch = swText.match(/const\s+CFG\s*=\s*(\{[\s\S]*?\});/);
        if (!cfgMatch) return new Response('The game service-worker configuration could not be read.', { status: 502, headers: cors });
        let gameConfig;
        try { gameConfig = JSON.parse(cfgMatch[1]); }
        catch (_) { return new Response('The game service-worker configuration is invalid.', { status: 502, headers: cors }); }
        if (!gameConfig || typeof gameConfig.base !== 'string' || !/^https:\/\//i.test(gameConfig.base)) {
          return new Response('The game source configuration is invalid.', { status: 502, headers: cors });
        }

        const upstreamPath = normalizedPath.split('/').map(encodeURIComponent).join('/');
        // Never forward NOVADECK's session token to GitHub.
        const upstreamQuery = new URLSearchParams(url.searchParams);
        upstreamQuery.delete('token');
        const upstreamSuffix = upstreamQuery.toString() ? '?' + upstreamQuery.toString() : '';
        const upstreamUrl = 'https://raw.githubusercontent.com/ppoopy1238-ux/slyr-games/main/' + upstreamPath + upstreamSuffix;
        const upstreamHeaders = new Headers();
        const range = request.headers.get('Range');
        if (range) upstreamHeaders.set('Range', range);
        const upstream = await fetch(upstreamUrl, { method: request.method, headers: upstreamHeaders, redirect: 'follow' });
        const headers = new Headers();
        for (const name of ['content-range','accept-ranges','etag','last-modified','cache-control']) {
          const value = upstream.headers.get(name);
          if (value) headers.set(name, value);
        }

        // raw.githubusercontent.com can label source files as text/plain.
        // Set the real MIME type so HTML is rendered and sw.js is accepted as JavaScript.
        const extension = normalizedPath.split('.').pop().toLowerCase();
        const gameMimeTypes = {
          html: 'text/html; charset=utf-8',
          htm: 'text/html; charset=utf-8',
          js: 'application/javascript; charset=utf-8',
          mjs: 'application/javascript; charset=utf-8',
          css: 'text/css; charset=utf-8',
          json: 'application/json; charset=utf-8',
          wasm: 'application/wasm',
          svg: 'image/svg+xml',
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          webp: 'image/webp',
          gif: 'image/gif',
          ico: 'image/x-icon',
          woff: 'font/woff',
          woff2: 'font/woff2',
          mp3: 'audio/mpeg',
          ogg: 'audio/ogg',
          mp4: 'video/mp4',
          webm: 'video/webm',
          xml: 'application/xml; charset=utf-8',
          txt: 'text/plain; charset=utf-8'
        };
        headers.set(
          'Content-Type',
          gameMimeTypes[extension] || upstream.headers.get('content-type') || 'application/octet-stream'
        );
        if (normalizedPath.endsWith('/sw.js') || normalizedPath === 'sw.js') {
          headers.set('Service-Worker-Allowed', '/games/' + gameFolder + '/');
        }
        // The tiny entry HTML registers sw.js. Pass the session token on that
        // same-origin request, then clean it out of the visible game URL. The
        // active service worker loads the game's actual files from CFG.base.
        if (suppliedToken && (extension === 'html' || extension === 'htm') && upstream.ok) {
          let html = await upstream.text();
          const registrationPattern = /navigator\.serviceWorker\.register\(\s*(['"])sw\.js\1\s*,\s*(\{\s*scope:\s*(['"])\.\/\3\s*\})\s*\)/;
          let registrationUpdated = false;
          html = html.replace(registrationPattern, (match, quote, options) => {
            registrationUpdated = true;
            return 'navigator.serviceWorker.register(' +
              JSON.stringify('sw.js?token=' + encodeURIComponent(suppliedToken)) +
              ', ' + options + ').then(reg => { history.replaceState(null, "", location.pathname + location.hash); return reg; })';
          });
          if (!registrationUpdated) {
            return new Response('This game entry page uses an unsupported service-worker launcher.', {
              status: 502,
              headers
            });
          }
          headers.delete('content-length');
          headers.delete('content-range');
          return new Response(request.method === 'HEAD' ? null : html, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers
          });
        }

        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        if (gameConfig.isolate) {
          headers.set('Cross-Origin-Opener-Policy', 'same-origin');
          headers.set('Cross-Origin-Embedder-Policy', gameConfig.isolate === 'credentialless' ? 'credentialless' : 'require-corp');
        }
        return new Response(request.method === 'HEAD' ? null : upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers
        });
      }

      // SEARCH ROUTE
      if (url.pathname === '/search') {

        const token = url.searchParams.get('token') || '';



        if (!await requireAuth(request, url, env)) {

          return json({

            error: 'Please sign in to NOVADECK.'

          }, 401, cors);

        }



        const q = (

          url.searchParams.get('q') ||

          url.searchParams.get('search') ||

          url.searchParams.get('query') ||

          ''

        ).trim();



        if (!q) {

          return new Response(

            'Enter a search term in the address bar.',

            { status: 400, headers: cors }

          );

        }



        if (q.length > 300) {

          return new Response(

            'Search query is too long.',

            { status: 400, headers: cors }

          );

        }



        const requestedEngine =

          url.searchParams.get('engine') || 'ddg';



        const engine = SEARCH_ENGINES[requestedEngine]

          ? requestedEngine

          : 'ddg';
// Search verticals.
        const type = (

          url.searchParams.get('type') || 'web'

        ).toLowerCase();



        const verticalSearches = {

          images: query =>

            `https://www.bing.com/images/search?q=${encodeURIComponent(query)}`,



          videos: query =>

            `https://www.bing.com/videos/search?q=${encodeURIComponent(query)}`,



          news: query =>

            `https://www.bing.com/news/search?q=${encodeURIComponent(query)}`,



          maps: query =>

            `https://www.bing.com/maps?q=${encodeURIComponent(query)}`

        };



        const target = verticalSearches[type]

          ? verticalSearches[type](q)

          : SEARCH_ENGINES[engine](q);



        const { response, finalUrl } = await fetchPublic(target, env);



        if (!response.ok) {

          return new Response(

            `Search provider returned HTTP ${response.status}. Try DuckDuckGo or another provider.`,

            { status: 502, headers: cors }

          );

        }



        const ct = response.headers.get('content-type') || '';



        if (!ct.includes('text/html')) {

          return new Response(

            'The search provider did not return an HTML results page.',

            { status: 502, headers: cors }

          );

        }



        const workerOrigin = url.origin;



        const rewritten = rewriteHtml(

          response,

          finalUrl,

          workerOrigin,

          engine,

          true,

          token

        );



        const outHeaders = new Headers(rewritten.headers);



        for (const [k, v] of cors) {

          outHeaders.set(k, v);

        }



        return new Response(rewritten.body, {

          status: rewritten.status,

          headers: outHeaders

        });

      }
// PUBLIC TEST ROUTE: intentionally restricted to example.com so the
      // standalone bridge can be tested without exposing the authenticated
      // general-purpose browsing proxy.
      if (url.pathname === '/test-browse') {
        const target = url.searchParams.get('url') || '';
        let parsed;
        try {
          parsed = new URL(target);
        } catch (e) {
          return json({ error: 'Enter a valid website URL.' }, 400, cors);
        }
        if (parsed.protocol !== 'https:' ||
            !['example.com', 'www.example.com'].includes(parsed.hostname.toLowerCase()) ||
            parsed.username || parsed.password) {
          return json({
            error: 'Anonymous test mode is limited to https://example.com. Sign in to use the normal /browse route for other sites.'
          }, 403, cors);
        }
        const { response } = await fetchPublic(parsed.href, env);
        const testHeaders = new Headers(cors);
        testHeaders.set('Cache-Control', 'no-store');
        testHeaders.set('X-Content-Type-Options', 'nosniff');
        testHeaders.set('Content-Type', response.headers.get('content-type') || 'text/html; charset=utf-8');
        return new Response(await response.text(), {
          status: response.status,
          headers: testHeaders
        });
      }

      // BROWSE ROUTE
      if (url.pathname === '/browse') {

        const token = url.searchParams.get('token') || '';



        if (!await requireAuth(request, url, env)) {

          return json({

            error: 'Please sign in to NOVADECK.'

          }, 401, cors);

        }



        const target = url.searchParams.get('url');



        if (!target) {

          return new Response(

            'Missing ?url= destination.',

            { status: 400, headers: cors }

          );

        }



        const { response, finalUrl } = await fetchPublic(target, env);



        const ct =

          response.headers.get('content-type') ||

          'application/octet-stream';



        const headers = new Headers(cors);



        headers.set('Cache-Control', 'no-store');

        headers.set('X-Content-Type-Options', 'nosniff');



        if (ct.includes('text/html')) {

          const len = Number(

            response.headers.get('content-length') || 0

          );



          if (len > MAX_HTML_BYTES) {

            return new Response(

              'This page is too large for the lightweight proxy.',

              { status: 413, headers }

            );

          }



          const browseHost = new URL(finalUrl).hostname.toLowerCase();



          const isDuckDuckGo =

            browseHost === 'duckduckgo.com' ||

            browseHost.endsWith('.duckduckgo.com');



          const rewritten = rewriteHtml(

            response,

            finalUrl,

            url.origin,

            'ddg',

            isDuckDuckGo,

            token

          );



          for (const [k, v] of cors) {

            rewritten.headers.set(k, v);

          }



          return rewritten;

        }



        if (ct.includes('text/css')) {

          const css = await response.text();



          headers.set('Content-Type', 'text/css; charset=utf-8');



          return new Response(

            rewriteCss(css, finalUrl, url.origin, token),

            {

              status: response.status,

              headers

            }

          );

        }



        headers.set('Content-Type', ct);



        return new Response(

          request.method === 'HEAD' ? null : response.body,

          {

            status: response.status,

            headers

          }

        );

      }

    // PERSISTENT CHAT API. D1 stores all messages and relationships.
    if (url.pathname.startsWith('/chat/') && url.pathname !== '/chat/connect') {
      const user = await currentUser(request, url, env);
      if (!user) return json({ error: 'Please sign in to NOVADECK.' }, 401, cors);
      if (!env.DB) return json({ error: 'D1 database binding DB is missing.' }, 503, cors);
      const now = Math.floor(Date.now() / 1000);
      const body = ['POST','PUT','PATCH'].includes(request.method) ? await request.json().catch(() => ({})) : {};
      const pair = (a,b) => [String(a),String(b)].sort();
      const makeDm = async otherId => {
        const [a,b] = pair(user.id,otherId);
        const friendship = await env.DB.prepare('SELECT 1 AS ok FROM friendships WHERE user_low_id = ? AND user_high_id = ?').bind(a,b).first();
        if (!friendship) throw new Error('You can only message accepted friends.');
        const id = 'dm_' + a + '_' + b;
        await env.DB.prepare("INSERT OR IGNORE INTO conversations (id,type,created_at,updated_at) VALUES (?,'direct',?,?)").bind(id,now,now).run();
        await env.DB.batch([
          env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)').bind(id,a,now,now),
          env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)').bind(id,b,now,now)
        ]);
        return id;
      };
      const publicId = 'public_lobby';
      await env.DB.prepare("INSERT OR IGNORE INTO conversations (id,type,created_at,updated_at) VALUES (?,'public',?,?)").bind(publicId,now,now).run();

      if (url.pathname === '/chat/bootstrap' && request.method === 'GET') {
        const [friends,incoming,outgoing,conversations] = await Promise.all([
          env.DB.prepare("SELECT u.id,u.username FROM friendships f JOIN users u ON u.id=CASE WHEN f.user_low_id=? THEN f.user_high_id ELSE f.user_low_id END WHERE (f.user_low_id=? OR f.user_high_id=?) AND u.status='active' ORDER BY u.username").bind(user.id,user.id,user.id).all(),
          env.DB.prepare("SELECT r.id,r.created_at,u.id AS user_id,u.username FROM friend_requests r JOIN users u ON u.id=r.sender_id WHERE r.receiver_id=? AND r.status='pending' ORDER BY r.created_at DESC").bind(user.id).all(),
          env.DB.prepare("SELECT r.id,r.created_at,u.id AS user_id,u.username FROM friend_requests r JOIN users u ON u.id=r.receiver_id WHERE r.sender_id=? AND r.status='pending' ORDER BY r.created_at DESC").bind(user.id).all(),
          env.DB.prepare("SELECT c.id,c.updated_at,u.id AS peer_id,u.username AS peer_username,(SELECT body FROM messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_message,(SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.sender_id!=? AND m.id>COALESCE((SELECT MAX(rm.id) FROM messages rm WHERE rm.conversation_id=c.id AND rm.created_at<=COALESCE(cm.last_read_at,0)),0)) AS unread FROM conversation_members cm JOIN conversations c ON c.id=cm.conversation_id JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id!=cm.user_id JOIN users u ON u.id=other.user_id WHERE cm.user_id=? AND c.type='direct' ORDER BY c.updated_at DESC").bind(user.id,user.id).all()
        ]);
        return json({user:{id:user.id,username:user.username},friends:friends.results||[],incoming:incoming.results||[],outgoing:outgoing.results||[],conversations:conversations.results||[],publicConversationId:publicId},200,cors);
      }

      if (url.pathname === '/chat/users' && request.method === 'GET') {
        const q=String(url.searchParams.get('q')||'').trim().slice(0,24);
        if(q.length<2)return json({users:[]},200,cors);
        const rows=await env.DB.prepare("SELECT id,username FROM users WHERE status='active' AND id!=? AND username LIKE ? ORDER BY username LIMIT 12").bind(user.id,'%'+q+'%').all();
        return json({users:rows.results||[]},200,cors);
      }

      if (url.pathname === '/chat/friend-requests' && request.method === 'POST') {
        const targetId=String(body.userId||'');
        if(!targetId||targetId===user.id)return json({error:'Choose another user.'},400,cors);
        const target=await env.DB.prepare("SELECT id FROM users WHERE id=? AND status='active'").bind(targetId).first();
        if(!target)return json({error:'Account not found.'},404,cors);
        const [a,b]=pair(user.id,targetId);
        const existingFriend=await env.DB.prepare('SELECT 1 AS ok FROM friendships WHERE user_low_id=? AND user_high_id=?').bind(a,b).first();
        if(existingFriend)return json({error:'You are already friends.'},409,cors);
        const prior=await env.DB.prepare("SELECT id,sender_id,receiver_id,status FROM friend_requests WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?) ORDER BY created_at DESC LIMIT 1").bind(user.id,targetId,targetId,user.id).first();
        if(prior&&prior.status==='pending'){
          if(prior.sender_id===targetId){
            await env.DB.prepare("UPDATE friend_requests SET status='accepted',updated_at=? WHERE id=?").bind(now,prior.id).run();
            await env.DB.prepare('INSERT OR IGNORE INTO friendships (user_low_id,user_high_id,created_at) VALUES (?,?,?)').bind(a,b,now).run();
            const dm='dm_'+a+'_'+b;
            await env.DB.prepare("INSERT OR IGNORE INTO conversations (id,type,created_at,updated_at) VALUES (?,'direct',?,?)").bind(dm,now,now).run();
            await env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)').bind(dm,a,now,now),env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)').bind(dm,b,now,now)]);
            return json({ok:true,accepted:true},200,cors);
          }
          return json({error:'A friend request is already pending.'},409,cors);
        }
        await env.DB.prepare("INSERT INTO friend_requests (id,sender_id,receiver_id,status,created_at,updated_at) VALUES (?,?,?,'pending',?,?)").bind(crypto.randomUUID(),user.id,targetId,now,now).run();
        return json({ok:true},201,cors);
      }

      const responseMatch=url.pathname.match(/^\/chat\/friend-requests\/([a-f0-9-]+)\/respond$/i);
      if(responseMatch&&request.method==='POST'){
        const action=String(body.action||'');
        if(!['accept','decline'].includes(action))return json({error:'Choose accept or decline.'},400,cors);
        const fr=await env.DB.prepare("SELECT * FROM friend_requests WHERE id=? AND receiver_id=? AND status='pending'").bind(responseMatch[1],user.id).first();
        if(!fr)return json({error:'Request is no longer available.'},404,cors);
        await env.DB.prepare('UPDATE friend_requests SET status=?,updated_at=? WHERE id=?').bind(action==='accept'?'accepted':'declined',now,fr.id).run();
        if(action==='accept'){
          const [a,b]=pair(fr.sender_id,fr.receiver_id);
          await env.DB.prepare('INSERT OR IGNORE INTO friendships (user_low_id,user_high_id,created_at) VALUES (?,?,?)').bind(a,b,now).run();
          const dm='dm_'+a+'_'+b;
          await env.DB.prepare("INSERT OR IGNORE INTO conversations (id,type,created_at,updated_at) VALUES (?,'direct',?,?)").bind(dm,now,now).run();
          await env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)').bind(dm,a,now,now),env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)').bind(dm,b,now,now)]);
        }
        return json({ok:true},200,cors);
      }

      if(url.pathname==='/chat/dm/open'&&request.method==='POST'){
        const other=String(body.userId||'');
        if(!other||other===user.id)return json({error:'Choose a friend.'},400,cors);
        try{return json({ok:true,conversationId:await makeDm(other)},200,cors);}catch(e){return json({error:e.message},403,cors);}
      }

      if(url.pathname==='/chat/public/messages'&&['GET','POST'].includes(request.method)){
        if(request.method==='GET'){
          const limit=Math.max(1,Math.min(80,Number(url.searchParams.get('limit'))||50));
          const rows=await env.DB.prepare('SELECT m.id,m.sender_id,u.username,u.role,m.body,m.created_at FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=? ORDER BY m.id DESC LIMIT ?').bind(publicId,limit).all();
          return json({messages:(rows.results||[]).reverse()},200,cors);
        }
        const text=String(body.text||'').trim();
        if(!text||text.length>1000)return json({error:'Messages must be between 1 and 1,000 characters.'},400,cors);
        const rate=await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_id=? AND sender_id=? AND created_at>?').bind(publicId,user.id,now-3).first();
        if((rate?.n||0)>=3)return json({error:'You are sending messages too quickly.'},429,cors);
        const result=await env.DB.prepare('INSERT INTO messages (conversation_id,sender_id,body,created_at) VALUES (?,?,?,?)').bind(publicId,user.id,text,now).run();
        await env.DB.prepare('UPDATE conversations SET updated_at=? WHERE id=?').bind(now,publicId).run();
        return json({ok:true,id:result.meta?.last_row_id||null},201,cors);
      }

      const messagesMatch=url.pathname.match(/^\/chat\/conversations\/([^/]+)\/messages$/);
      const readMatch=url.pathname.match(/^\/chat\/conversations\/([^/]+)\/read$/);
      if(messagesMatch&&['GET','POST'].includes(request.method)){
        const id=decodeURIComponent(messagesMatch[1]);
        const member=await env.DB.prepare('SELECT 1 AS ok FROM conversation_members WHERE conversation_id=? AND user_id=?').bind(id,user.id).first();
        if(!member)return json({error:'Conversation not found.'},404,cors);
        if(request.method==='GET'){
          const limit=Math.max(1,Math.min(80,Number(url.searchParams.get('limit'))||50));
          const rows=await env.DB.prepare('SELECT m.id,m.sender_id,u.username,m.body,m.created_at FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=? ORDER BY m.id DESC LIMIT ?').bind(id,limit).all();
          return json({messages:(rows.results||[]).reverse()},200,cors);
        }
        const text=String(body.text||'').trim();
        if(!text||text.length>1000)return json({error:'Messages must be between 1 and 1,000 characters.'},400,cors);
        const result=await env.DB.prepare('INSERT INTO messages (conversation_id,sender_id,body,created_at) VALUES (?,?,?,?)').bind(id,user.id,text,now).run();
        await env.DB.prepare('UPDATE conversations SET updated_at=? WHERE id=?').bind(now,id).run();
        return json({ok:true,id:result.meta?.last_row_id||null},201,cors);
      }
      if(readMatch&&request.method==='POST'){
        const id=decodeURIComponent(readMatch[1]);
        const result=await env.DB.prepare('UPDATE conversation_members SET last_read_at=? WHERE conversation_id=? AND user_id=?').bind(now,id,user.id).run();
        if(!result.meta?.changes)return json({error:'Conversation not found.'},404,cors);
        return json({ok:true},200,cors);
      }
      return json({error:'Unknown chat route.'},404,cors);
    }

// LIVE CHAT — authenticated WebSocket, no message persistence.
    if (url.pathname === '/chat/connect' && request.method === 'GET') {
      const user = await currentUser(request, url, env);
      if (!user) return json({ error: 'Please sign in to NOVADECK.' }, 401, cors);
      if (!env.CHAT_ROOM) return json({ error: 'Cloudflare Durable Object binding CHAT_ROOM is not configured.' }, 503, cors);
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'WebSocket upgrade required.' }, 426, cors);
      }
      const id = env.CHAT_ROOM.idFromName('novadeck-public-room');
      const stub = env.CHAT_ROOM.get(id);
      const chatUrl = new URL(request.url);
      chatUrl.searchParams.set('username', user.username);
      chatUrl.searchParams.set('role', user.role === 'admin' ? 'admin' : 'user');
      return stub.fetch(new Request(chatUrl.toString(), request));
    }

    // Default response.
      return json({

        service: 'NovaDeck proxy',

        routes: [

          '/health',

          '/search?q=hello&engine=ddg',

          '/browse?url=https%3A%2F%2Fexample.com'

        ],

        note: 'Lightweight compatibility proxy; not every website is supported.'

      }, 200, cors);



    } catch (error) {

      return json({

        error: error && error.message

          ? error.message

          : 'Proxy request failed.'

      }, 502, cors);

    }

  }

};

// LIVE CHAT DURABLE OBJECT
// Keep this class name exactly "NovaDeckChatRoom". Cloudflare must register/export
// it and create the CHAT_ROOM binding before this Worker can use /chat/connect.
// See cloudflare/durable-object-config.toml for the required deployment config.
// Durable Object live chat room. Messages and presence exist only in memory;
// no D1, KV, Durable Object storage, or chat-history API is used.
export class NovaDeckChatRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.clients = new Map();
  }
  broadcast(payload) {
    const encoded = JSON.stringify(payload);
    for (const socket of this.clients.keys()) {
      try {
        socket.send(encoded);
      } catch (_) {
        this.clients.delete(socket);
      }
    }
  }
  sendPresence() {
    const users = [...this.clients.values()].map(x => x.username);
    this.broadcast({ type: 'presence', users });
  }
  async fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    const chatUrl = new URL(request.url);
    const username = String(chatUrl.searchParams.get('username') || 'Guest')
      .replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 24) || 'Guest';
    // The Worker supplies this role only after validating the user's session.
    const role = chatUrl.searchParams.get('role') === 'admin' ? 'admin' : 'user';
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    server.accept();
    this.clients.set(server, { username, role, lastMessage: 0, strikes: 0 });
    try {
      server.send(JSON.stringify({ type: 'ready', message: 'Connected. Messages are not saved.' }));
    } catch (_) {
      this.clients.delete(server);
      try { server.close(); } catch (_) {}
      return new Response('Could not establish chat connection.', { status: 500 });
    }
    this.sendPresence();
    server.addEventListener('message', event => {
      const info = this.clients.get(server);
      if (!info) return;
      let data;
      try { data = JSON.parse(event.data); } catch (_) { return; }
      if (data.type !== 'message') return;
      const now = Date.now();
      if (now - info.lastMessage < 700) {
        info.strikes++;
        if (info.strikes >= 6) { try { server.close(1008, 'Rate limited'); } catch (_) {} }
        return;
      }
      info.lastMessage = now;
      const message = String(data.text || '').trim().slice(0, 500);
      if (!message) return;
      this.broadcast({ type: 'message', username: info.username, role: info.role, text: message, time: now });
    });
    const remove = () => { if (this.clients.delete(server)) this.sendPresence(); };
    server.addEventListener('close', remove);
    server.addEventListener('error', remove);
    return new Response(null, { status: 101, webSocket: client });
  }
}
