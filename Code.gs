const NOVADECK_WORKER = 'https://nova-deck.ppoopy1238.workers.dev';
const GAME_REPO_TREE = 'https://api.github.com/repos/ppoopy1238-ux/slyr-games/git/trees/main?recursive=1';

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('NOVADECK — Play, simply.')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Server-side API bridge. The browser never needs to call the Worker directly.
 * The token is passed only to the Worker in an Authorization header.
 */
function apiRequest(method, path, payload, token) {
  method = String(method || 'GET').toUpperCase();
  path = String(path || '');
  if (!/^\/(auth|admin|status|health|search|browse)(\/|\?|$)/.test(path)) {
    throw new Error('API path is not allowed.');
  }
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    throw new Error('API method is not allowed.');
  }
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + String(token);
  const options = { method: method.toLowerCase(), headers, muteHttpExceptions: true };
  if (payload !== null && payload !== undefined && method !== 'GET') {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  const response = UrlFetchApp.fetch(NOVADECK_WORKER + path, options);
  const text = response.getContentText();
  let data;
  try { data = JSON.parse(text); }
  catch (e) { data = { error: 'Worker returned a non-JSON response.', detail: text.slice(0, 300) }; }
  return { status: response.getResponseCode(), data: data };
}

/** Reads public game folders from slyr-games and caches the list for six hours. */
function getGameCatalog() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('novadeck_game_catalog_v1');
  if (cached) return JSON.parse(cached);
  const response = UrlFetchApp.fetch(GAME_REPO_TREE, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'NOVADECK-Games' },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) {
    throw new Error('Could not read the slyr-games repository (HTTP ' + response.getResponseCode() + ').');
  }
  const tree = JSON.parse(response.getContentText()).tree || [];
  const folders = {};
  tree.forEach(function(item) {
    if (item.type !== 'blob' || !item.path.startsWith('ports/')) return;
    const parts = item.path.split('/');
    if (parts.length < 3) return;
    const slug = parts[1];
    if (!folders[slug]) folders[slug] = { slug: slug, entry: false, serviceWorker: false };
    if (parts.length === 3 && /^(index|main)\.html?$/i.test(parts[2])) {
      folders[slug].entry = true;
      folders[slug].entryFile = parts[2];
    }
    if (parts.length === 3 && parts[2] === 'sw.js') folders[slug].serviceWorker = true;
  });
  const games = Object.keys(folders).map(function(slug) {
    const g = folders[slug];
    return {
      id: slug,
      name: slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, function(c) { return c.toUpperCase(); }),
      path: 'ports/' + slug + '/' + (g.entryFile || 'index.html'),
      playable: g.entry && g.serviceWorker
    };
  }).filter(function(g) { return g.playable; })
    .sort(function(a, b) { return a.name.localeCompare(b.name); });
  cache.put('novadeck_game_catalog_v1', JSON.stringify(games), 21600);
  return games;
}

/** Builds a short-lived launch URL; the Worker exchanges its token for a scoped cookie. */
function getGameLaunchUrl(gamePath, token) {
  gamePath = String(gamePath || '');
  if (!/^ports\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+\.html?$/.test(gamePath) ||
      gamePath.split('/').some(function(p) { return p === '..' || p === '.'; })) {
    throw new Error('Invalid game path.');
  }
  if (!token) throw new Error('Please sign in first.');
  return NOVADECK_WORKER + '/games/' + gamePath.split('/').map(encodeURIComponent).join('/') +
    '?token=' + encodeURIComponent(token);
}
