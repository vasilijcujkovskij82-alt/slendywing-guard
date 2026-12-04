'use strict';

// Аватарки SlendyWing для карточек.
//
// Почему так:
//   1. Иконка автора — статичный файл из репозитория. Она не зависит от смены
//      аватарки сервера/бота и поэтому никогда не «отваливается».
//   2. Миниатюра — стабильный адрес /avatar.png на нашем же сервисе. Он всегда
//      отдаёт текущую иконку сервера, поэтому карточка обновляется в реальном
//      времени, а старые сообщения не ломаются при смене иконки.
//   3. Discord.js для анимированной иконки по умолчанию делает ссылку на .gif
//      (тяжёлый файл). В эмбедах такие картинки часто перестают грузиться,
//      поэтому принудительно берём статичный PNG.

const REPO_RAW =
  'https://raw.githubusercontent.com/vasilijcujkovskij82-alt/slendywing-guard/main/assets';
const AUTHOR_FILE = 'slendywing-avatar.png';
const FALLBACK_GUILD_ID = '1283395341881835581';
const REFRESH_MS = 60_000;

// guild -> время последнего обновления из Discord
const lastRefresh = new WeakMap();

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      timer.unref?.();
    }),
  ]);
}

// Статичная иконка автора (файл лежит в assets/).
function authorIcon() {
  return `${REPO_RAW}/${AUTHOR_FILE}`;
}

function publicBaseUrl() {
  const external = String(process.env.RENDER_EXTERNAL_URL || '')
    .trim()
    .replace(/\/+$/, '');
  return external || 'https://slendywing-guard.onrender.com';
}

// Стабильный адрес живой миниатюры.
// ?v=<хеш иконки> помогает Discord не показывать старую картинку из кэша.
// Сам /avatar.png запрос игнорирует и всегда отдаёт текущую иконку, поэтому
// старые сообщения со старым ?v тоже продолжают работать.
function thumbnail(interaction) {
  const base = `${publicBaseUrl()}/avatar.png`;
  const hash = interaction?.guild?.icon;
  return hash ? `${base}?v=${encodeURIComponent(hash)}` : base;
}

// PNG без анимации: так иконка гарантированно отображается в эмбеде.
function staticIconUrl(entity) {
  if (!entity || typeof entity.iconURL !== 'function') return null;
  return (
    entity.iconURL({ size: 256, extension: 'png', forceStatic: true }) ||
    entity.iconURL({ size: 256, extension: 'png' }) ||
    null
  );
}

function staticUserAvatarUrl(user) {
  if (!user || typeof user.displayAvatarURL !== 'function') return null;
  return (
    user.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }) ||
    user.displayAvatarURL({ size: 256, extension: 'png' }) ||
    null
  );
}

function guildFor(client, guild) {
  return (
    guild ||
    client?.guilds?.cache?.get(FALLBACK_GUILD_ID) ||
    client?.guilds?.cache?.first?.() ||
    null
  );
}

// Текущая иконка сервера. Раз в минуту обновляем объект сервера, чтобы
// /avatar.png не отдавал старую картинку после смены иконки.
async function liveIconUrl(client, guild) {
  const target = guildFor(client, guild);
  let fresh = target;

  if (target && typeof target.fetch === 'function') {
    const now = Date.now();
    const last = lastRefresh.get(target) || 0;
    if (now - last >= REFRESH_MS) {
      lastRefresh.set(target, now);
      fresh = await withTimeout(target.fetch(), 4_000).catch(() => target);
    }
  }

  return (
    staticIconUrl(fresh) ||
    staticIconUrl(target) ||
    staticUserAvatarUrl(client?.user)
  );
}

// Отдаёт /avatar.png: текущая иконка сервера в PNG.
async function serveAvatar(req, res, client, guild) {
  let direct = null;
  try {
    direct = await liveIconUrl(client, guild);
  } catch {
    direct = null;
  }

  if (!direct) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('Avatar not found');
    return;
  }

  try {
    const upstream = await fetch(direct, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!upstream.ok) throw new Error(`CDN ${upstream.status}`);

    const data = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(200, {
      'Content-Type': upstream.headers.get('content-type') || 'image/png',
      'Content-Length': data.length,
      // Небольшой кэш: после смены иконки картинка обновится в течение минуты.
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(data);
  } catch {
    // CDN не ответил — отправляем браузер/Discord на прямой PNG.
    res.writeHead(302, { Location: direct, 'Cache-Control': 'no-store' });
    res.end();
  }
}

module.exports = {
  authorIcon,
  thumbnail,
  staticIconUrl,
  staticUserAvatarUrl,
  liveIconUrl,
  serveAvatar,
  publicBaseUrl,
};
