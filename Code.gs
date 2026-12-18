const NOVADECK_WORKER = 'https://nova-deck.ppoopy1238.workers.dev';
const GAME_REPO_TREE = 'https://api.github.com/repos/ppoopy1238-ux/slyr-games/git/trees/main?recursive=1';
const GAME_METADATA_URL = 'https://raw.githubusercontent.com/ppoopy1238-ux/Nova-deck/main/game-catalog.json';

function doGet() {
  const template = HtmlService.createTemplateFromFile('Index');
  template.APP_URL = ScriptApp.getService().getUrl();
  return template.evaluate()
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
  if (!/^\/(auth|admin|status|health|search|browse|chat)(\/|\?|$)/.test(path)) {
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

/** Reads playable game folders from slyr-games and adds their names and artwork. */
function getGameCatalog() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('novadeck_game_catalog_v5');
  if (cached) return JSON.parse(cached);

  const treeResponse = UrlFetchApp.fetch(GAME_REPO_TREE, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'NOVADECK-Games' },
    muteHttpExceptions: true
  });
  if (treeResponse.getResponseCode() !== 200) {
    throw new Error('Could not read the slyr-games repository (HTTP ' + treeResponse.getResponseCode() + ').');
  }

  const metadataResponse = UrlFetchApp.fetch(GAME_METADATA_URL, {
    headers: { 'User-Agent': 'NOVADECK-Games' }, muteHttpExceptions: true
  });
  if (metadataResponse.getResponseCode() !== 200) {
    throw new Error('Could not load game names and artwork (HTTP ' + metadataResponse.getResponseCode() + ').');
  }
  const metadata = JSON.parse(metadataResponse.getContentText());
  const byId = {};
  metadata.forEach(function(game) { byId[game.id] = game; });

  const tree = JSON.parse(treeResponse.getContentText()).tree || [];
  const folders = {};
  tree.forEach(function(item) {
    if (item.type !== 'blob' || !item.path.startsWith('ports/')) return;
    const parts = item.path.split('/');
    if (parts.length < 3) return;
    const slug = parts[1];
    if (!folders[slug]) folders[slug] = { entry: false, serviceWorker: false };
    if (parts.length === 3 && /^(index|main)\.html?$/i.test(parts[2])) {
      folders[slug].entry = true;
      folders[slug].entryFile = parts[2];
    }
    if (parts.length === 3 && parts[2] === 'sw.js') folders[slug].serviceWorker = true;
  });

  const games = Object.keys(folders).filter(function(slug) {
    return folders[slug].entry && folders[slug].serviceWorker && byId[slug];
  }).map(function(slug) {
    const info = byId[slug];
    return {
      id: slug,
      name: info.name,
      path: 'ports/' + slug + '/' + folders[slug].entryFile,
      image: info.image,
      category: info.category || 'Game',
      tags: info.tags || [],
      playable: true
    };
  });

  // Explicitly include these verified standalone HTML games. They do not use the
  // standard ports/<slug>/index.html + sw.js folder layout, so folder discovery
  // must never decide whether they appear in the library.
  const standaloneGames = [
    { id: 'beamng', name: 'BeamNG.drive', path: 'ports/beamng/index.html',
      image: 'https://cdn.akamai.steamstatic.com/steam/apps/284160/capsule_616x353.jpg',
      category: 'Arcade', tags: ['Simulation', 'Driving'],
      searchTerms: ['BeamNG', 'Beam NG', 'BeamNG Drive', 'Beam NG Drive'] },
    { id: 'kerbal', name: 'Kerbal Space Program', path: 'ports/kerbal.html',
      image: 'https://cdn.akamai.steamstatic.com/steam/apps/220200/capsule_616x353.jpg',
      category: 'Arcade', tags: ['Simulation', 'Space'],
      searchTerms: ['KSP', 'Kerbal', 'Kerbal Space Program'] }
  ];
  standaloneGames.forEach(function(info) {
    const existing = games.find(function(game) { return game.id === info.id; });
    if (existing) {
      existing.searchTerms = info.searchTerms;
      existing.name = info.name;
      existing.path = info.path;
      existing.image = info.image;
      existing.category = info.category;
      existing.tags = info.tags;
      return;
    }
    games.push({
      id: info.id, name: info.name, path: info.path, image: info.image,
      category: info.category, tags: info.tags, searchTerms: info.searchTerms,
      playable: true
    });
  });

  // Enforce the four library categories even if older metadata contains legacy genres.
  games.forEach(function(game) {
    const tags = (game.tags || []).map(function(tag) { return String(tag).toLowerCase(); });
    const old = String(game.category || '').toLowerCase();
    if (old === 'puzzle' || tags.indexOf('puzzle') !== -1) game.category = 'Puzzle';
    else if (['adventure','horror','rpg','open world'].indexOf(old) !== -1 ||
      tags.some(function(tag) { return ['adventure','horror','rpg','open world'].indexOf(tag) !== -1; })) game.category = 'Adventure';
    else if (['action','shooter','half-life'].indexOf(old) !== -1 ||
      tags.some(function(tag) { return ['action','shooter','half-life'].indexOf(tag) !== -1; })) game.category = 'Action';
    else game.category = 'Arcade';
  });

  games.sort(function(a, b) { return a.name.localeCompare(b.name); });
  cache.put('novadeck_game_catalog_v5', JSON.stringify(games), 21600);
  return games;
}

/**
 * Fetches Bing Video search HTML through the authenticated NOVADECK Worker.
 * The Worker rewrites links/resources so results stay inside the protected proxy.
 */
function searchBingVideos(query, token) {
  query = String(query || '').trim();
  token = String(token || '');
  if (!query) return { ok: false, error: 'Enter a video search term.' };
  if (query.length > 300) return { ok: false, error: 'Search query is too long.' };
  if (!token) return { ok: false, error: 'Please sign in to NOVADECK again.' };

  const url = NOVADECK_WORKER + '/search?q=' + encodeURIComponent(query) +
    '&engine=bing&type=videos&token=' + encodeURIComponent(token);
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Accept: 'text/html' },
    followRedirects: true,
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  const body = response.getContentText();
  if (status < 200 || status >= 300) {
    return { ok: false, error: 'Bing video search returned HTTP ' + status + '. ' + body.slice(0, 240) };
  }
  return { ok: true, html: body };
}

/** Builds a short-lived launch URL; the Worker exchanges its token for a scoped cookie. */
function getGameLaunchUrl(gamePath, token) {
  gamePath = String(gamePath || '');
  if (!/^ports\/(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+\.html?$/.test(gamePath) ||
      gamePath.split('/').some(function(p) { return p === '..' || p === '.'; })) {
    throw new Error('Invalid game path.');
  }
  if (!token) throw new Error('Please sign in first.');
  // The embedded DOM loader only needs the Worker origin. Game HTML and assets
  // are fetched and mounted by Index.html; do not launch a separate Worker game page.
  return NOVADECK_WORKER + '/health';
}
