'use strict';

// Аватарки SlendyWing для карточек.
//
// Требования:
//   1. Иконка автора — текущая иконка сервера, поэтому меняется вместе с ней.
//      Если иконки сервера нет — статичный PNG из репозитория (по хешу файла).
//   2. Аватарка (миниатюра) — живая иконка сервера, с поддержкой GIF.
//      Ссылка берётся через guild.iconURL() в момент вызова команды,
//      поэтому новые карточки всегда показывают актуальную иконку.
//      Если иконки сервера нет — показываем заглушку.
//
// Как устроено:
//   • thumbnail() каждый раз вычисляет прямой URL иконки сервера
//     (cdn.discordapp.com/icons/<guild>/<hash>.gif|png?size=256);
//   • старые карточки не переотправляются и не редактируются автоматически;
//   • /avatar.png и /avatar.gif остаются для уже отправленных карточек.

const { ChannelType, EmbedBuilder } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REPO_RAW =
  'https://raw.githubusercontent.com/vasilijcujkovskij82-alt/slendywing-guard/main/assets';
const AUTHOR_FILE = 'slendywing-avatar.png';
const AUTHOR_PATH = path.join(__dirname, 'assets', AUTHOR_FILE);
const FALLBACK_GUILD_ID = '1283395341881835581';
// Заглушка, если у сервера нет иконки.
const PLACEHOLDER_ICON = 'https://cdn.discordapp.com/embed/avatars/0.png';
const REFRESH_MS = 60_000;
const MAX_MESSAGES = 100;
// Сканируем все текстовые каналы: карточки могут быть в любом из них.
const MAX_CHANNELS = 250;

// guild -> время последнего обновления из Discord
const lastRefresh = new WeakMap();
let refreshInFlight = false;
// Если иконка сменилась во время прохода — повторим после него.
let refreshQueuedGuild = null;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      timer.unref?.();
    }),
  ]);
}

// Версия файла иконки автора: меняется вместе с содержимым файла,
// поэтому Discord не показывает старую картинку из кэша.
let authorVersionCache = { mtimeMs: -1, version: '' };

function authorVersion() {
  try {
    const { mtimeMs } = fs.statSync(AUTHOR_PATH);
    if (mtimeMs !== authorVersionCache.mtimeMs) {
      const data = fs.readFileSync(AUTHOR_PATH);
      const version = crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
      authorVersionCache = { mtimeMs, version };
    }
  } catch {
    authorVersionCache = { mtimeMs: -1, version: '' };
  }
  return authorVersionCache.version;
}

// Статичная иконка автора из assets/ — запасной вариант,
// если у сервера нет своей иконки. ?v=<хеш> обновляет ссылку при замене файла.
function authorFileIcon() {
  const version = authorVersion();
  return version
    ? `${REPO_RAW}/${AUTHOR_FILE}?v=${version}`
    : `${REPO_RAW}/${AUTHOR_FILE}`;
}

function publicBaseUrl() {
  const external = String(process.env.RENDER_EXTERNAL_URL || '')
    .trim()
    .replace(/\/+$/, '');
  return external || 'https://slendywing-guard.onrender.com';
}

function isAnimated(hash) {
  return String(hash || '').startsWith('a_');
}

// Живая иконка сервера: GIF, если она анимированная, иначе PNG.
function guildIconUrl(guild) {
  if (!guild || typeof guild.iconURL !== 'function') return null;
  const extension = isAnimated(guild.icon) ? 'gif' : 'png';
  return guild.iconURL({ size: 256, extension });
}

// Запасной вариант — аватарка бота.
function userAvatarUrl(user) {
  if (!user || typeof user.displayAvatarURL !== 'function') return null;
  const extension = isAnimated(user.avatar) ? 'gif' : 'png';
  return user.displayAvatarURL({ size: 256, extension });
}

// Иконка сервера или заглушка. Вычисляется на каждом вызове команды,
// поэтому новые карточки получают актуальный URL без перезапуска бота.
function serverIcon(guild) {
  return guildIconUrl(guild) || PLACEHOLDER_ICON;
}

// Иконка автора — та же живая иконка сервера, поэтому меняется вместе с ней.
// Если иконки сервера нет — статичная SW-иконка из assets/.
function authorIcon(context) {
  return guildIconUrl(guildFor(context?.client, context?.guild)) || authorFileIcon();
}

// Миниатюра карточки: прямой URL иконки сервера (GIF или PNG).
// guild.iconURL() возвращает ссылку с хешем иконки, так что Discord
// не путает её со старой. Заглушка — если иконки нет.
function thumbnail(context) {
  return serverIcon(guildFor(context?.client, context?.guild));
}

function guildFor(client, guild) {
  return (
    guild ||
    client?.guilds?.cache?.get(FALLBACK_GUILD_ID) ||
    client?.guilds?.cache?.first?.() ||
    null
  );
}

// Текущая живая картинка: иконка сервера, а если её нет — аватарка бота.
async function liveIconUrl(client, guild) {
  const target = guildFor(client, guild);

  // На случай, если кэш сервера устарел, раз в минуту обновляем его.
  // Так новая иконка сервера подхватывается даже без guildUpdate.
  if (!target?.icon && target && typeof target.fetch === 'function') {
    const now = Date.now();
    const last = lastRefresh.get(target) || 0;
    if (now - last >= REFRESH_MS) {
      lastRefresh.set(target, now);
      await withTimeout(target.fetch(), 4_000).catch(() => {});
    }
  }

  return (
    guildIconUrl(guildFor(client, guild)) ||
    guildIconUrl(guild) ||
    userAvatarUrl(client?.user)
  );
}

// Отдаёт /avatar.png или /avatar.gif: текущая иконка сервера (GIF/PNG).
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
      // Небольшой кэш: при смене аватарки новые ссылки получат ?v и обновятся.
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(data);
  } catch {
    // CDN не ответил — отправляем браузер/Discord на прямой файл.
    res.writeHead(302, { Location: direct, 'Cache-Control': 'no-store' });
    res.end();
  }
}

// Ссылка на аватарку, которую ставит бот (включая старые сообщения).
function isAvatarUrl(url, client, guild) {
  if (typeof url !== 'string' || !url) return false;
  if (url.includes('/avatar.png') || url.includes('/avatar.gif')) return true;
  if (url.includes(AUTHOR_FILE)) return true;

  const botId = client?.user?.id;
  if (botId && url.includes(`/avatars/${botId}/`)) return true;

  const guildId = guild?.id || FALLBACK_GUILD_ID;
  if (url.includes(`/icons/${guildId}/`)) return true;

  return false;
}

// Обновляет миниатюры и иконки автора в уже отправленных карточках.
// Нужно, потому что Discord не перезапрашивает картинку по старой ссылке.
async function refreshAll(client, guild) {
  if (!client?.user || !guild) return 0;

  if (refreshInFlight) {
    // Не теряем смену иконки, если она случилась во время текущего прохода.
    refreshQueuedGuild = guild;
    return 0;
  }
  refreshInFlight = true;

  let edited = 0;
  try {
    const channels = [...guild.channels.cache.values()]
      .filter((channel) => {
        // Только обычные текстовые и новостные каналы.
        // Ветки/войсы не трогаем: карточки в них не публикуются, а их много.
        if (
          !channel ||
          (channel.type !== ChannelType.GuildText &&
            channel.type !== ChannelType.GuildAnnouncement)
        ) {
          return false;
        }
        return channel.messages && channel.viewable !== false;
      })
      .slice(0, MAX_CHANNELS);

    for (const channel of channels) {
      try {
        const messages = new Map();

        const pinned = await channel.messages.fetchPinned().catch(() => null);
        if (pinned) {
          for (const message of pinned.values()) messages.set(message.id, message);
        }

        const recent = await channel.messages
          .fetch({ limit: MAX_MESSAGES })
          .catch(() => null);
        if (recent) {
          for (const message of recent.values()) messages.set(message.id, message);
        }

        for (const message of messages.values()) {
          if (message.author?.id !== client.user.id) continue;
          if (!message.embeds?.length) continue;

          let changed = false;
          const embeds = message.embeds.map((embed) => {
            const json =
              typeof embed.toJSON === 'function' ? embed.toJSON() : embed;
            const builder = new EmbedBuilder(json);
            let embedChanged = false;

            const thumb = json.thumbnail?.url;
            if (isAvatarUrl(thumb, client, guild)) {
              const url = thumbnail({ client, guild });
              if (url !== thumb) {
                builder.setThumbnail(url);
                embedChanged = true;
              }
            }

            const author = json.author;
            const icon = author?.icon_url;
            if (
              icon &&
              isAvatarUrl(icon, client, guild) &&
              icon !== authorIcon({ client, guild })
            ) {
              builder.setAuthor({
                name: author.name,
                url: author.url || undefined,
                iconURL: authorIcon({ client, guild }),
              });
              embedChanged = true;
            }

            if (embedChanged) changed = true;
            return embedChanged ? builder : embed;
          });

          if (!changed) continue;

          await message
            .edit({ embeds, components: message.components })
            .then(() => {
              edited++;
            })
            .catch(() => {});
        }
      } catch {
        // Канал мог быть удалён/без прав — пропускаем.
      }
    }
  } finally {
    refreshInFlight = false;
  }

  if (edited) console.log(`  [i] Обновлены аватарки в карточках: ${edited}`);

  if (refreshQueuedGuild) {
    const next = refreshQueuedGuild;
    refreshQueuedGuild = null;
    return edited + (await refreshAll(client, next));
  }

  return edited;
}

module.exports = {
  authorIcon,
  authorFileIcon,
  thumbnail,
  serverIcon,
  userAvatarUrl,
  guildIconUrl,
  liveIconUrl,
  serveAvatar,
  refreshAll,
  isAvatarUrl,
  publicBaseUrl,
  PLACEHOLDER_ICON,
};
