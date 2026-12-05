'use strict';

// Аватарки SlendyWing для карточек.
//
// Требования:
//   1. Иконка автора — статичный PNG из репозитория. Она не меняется.
//   2. Аватарка (миниатюра) — живая иконка сервера, с поддержкой GIF.
//      Если иконки сервера нет — показываем аватарку бота.
//   3. При смене аватарки/иконки старые карточки тоже обновляются автоматически.
//
// Как устроено:
//   • /avatar.png и /avatar.gif отдают текущую иконку сервера (GIF или PNG);
//   • в ссылке есть ?v=<хеш>, чтобы Discord не показывал старую картинку;
//   • Discord кэширует картинку по ссылке и не перезапрашивает её в уже
//     отправленном сообщении, а любая правка (edit) ставит метку «(изменено)».
//     Поэтому при смене иконки/аватарки бот переотправляет карточку:
//     отправляет новую с актуальной картинкой и удаляет старую.
//     Так иконка свежая, а метки «(изменено)» нет.

const { ChannelType, EmbedBuilder, MessageFlags } = require('discord.js');

const REPO_RAW =
  'https://raw.githubusercontent.com/vasilijcujkovskij82-alt/slendywing-guard/main/assets';
const AUTHOR_FILE = 'slendywing-avatar.png';
const FALLBACK_GUILD_ID = '1283395341881835581';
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

// Хеш той картинки, которую сейчас отдаём как миниатюру:
// сначала иконка сервера (обычно анимированная), потом аватарка бота.
function liveHash(context) {
  const guild = guildFor(context?.client, context?.guild);
  if (guild?.icon) return guild.icon;
  return context?.client?.user?.avatar || '';
}

// Стабильный адрес живой миниатюры.
// ?v=<хеш> помогает Discord не показывать старую картинку из кэша.
// Сам /avatar.png и /avatar.gif запрос игнорируют и всегда отдают текущую
// картинку, поэтому старые сообщения со старым ?v тоже продолжают работать.
function thumbnail(context) {
  const hash = liveHash(context);
  const extension = isAnimated(hash) ? 'gif' : 'png';

  const base = `${publicBaseUrl()}/avatar.${extension}`;
  return hash ? `${base}?v=${encodeURIComponent(hash)}` : base;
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

  const botId = client?.user?.id;
  if (botId && url.includes(`/avatars/${botId}/`)) return true;

  const guildId = guild?.id || FALLBACK_GUILD_ID;
  if (url.includes(`/icons/${guildId}/`)) return true;

  return false;
}

// Небольшая пауза между переотправками, чтобы не долбить Discord пачкой.
const REPOST_DELAY_MS = 350;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Компоненты сообщения в виде сырого JSON (кнопки, меню и т.д.).
function rawComponents(message) {
  if (!message.components?.length) return [];
  return message.components
    .map((component) =>
      typeof component.toJSON === 'function' ? component.toJSON() : component
    )
    .filter(Boolean);
}

// Переотправляет карточку: новое сообщение с актуальной миниатюрой, затем
// удаление старого. Метки «(изменено)» не будет, потому что это новое сообщение.
async function repostCard(message, embeds) {
  const payload = {
    embeds,
    components: rawComponents(message),
    allowedMentions: { parse: [] },
    // Без пуш-уведомлений: переотправка нужна только ради картинки.
    flags: MessageFlags.SuppressNotifications,
  };

  if (message.content) payload.content = message.content;

  // Сохраняем ответ на сообщение, если карточка была ответом.
  if (message.reference?.messageId) {
    payload.reply = {
      messageReference: message.reference.messageId,
      failIfNotExists: false,
    };
  }

  const sent = await message.channel.send(payload);

  if (message.pinned) await sent.pin().catch(() => {});

  // Если карточка была опубликована в новостном канале — публикуем копию.
  if (message.flags?.has?.(MessageFlags.Crossposted)) {
    await sent.crosspost().catch(() => {});
  }

  await message.delete().catch(() => {});
  return sent;
}

// Обновляет миниатюры и иконки автора в уже отправленных карточках.
// Делает это переотправкой, чтобы не появлялась метка «(изменено)».
async function refreshAll(client, guild) {
  if (!client?.user || !guild) return 0;

  if (refreshInFlight) {
    // Не теряем смену иконки, если она случилась во время текущего прохода.
    refreshQueuedGuild = guild;
    return 0;
  }
  refreshInFlight = true;

  let reposted = 0;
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

        // Старые карточки переотправляем раньше новых — так порядок сохраняется.
        const ordered = [...messages.values()].sort(
          (a, b) => a.createdTimestamp - b.createdTimestamp
        );

        for (const message of ordered) {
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
            if (icon && isAvatarUrl(icon, client, guild) && icon !== authorIcon()) {
              builder.setAuthor({
                name: author.name,
                url: author.url || undefined,
                iconURL: authorIcon(),
              });
              embedChanged = true;
            }

            if (embedChanged) changed = true;
            return embedChanged ? builder : embed;
          });

          if (!changed) continue;

          try {
            await repostCard(message, embeds);
            reposted++;
            await sleep(REPOST_DELAY_MS);
          } catch (err) {
            // Не смогли переотправить — оставляем старое сообщение как есть.
            console.log(`  [!] Не удалось обновить карточку: ${err.message}`);
          }
        }
      } catch {
        // Канал мог быть удалён/без прав — пропускаем.
      }
    }
  } finally {
    refreshInFlight = false;
  }

  if (reposted) console.log(`  [i] Обновлены аватарки в карточках: ${reposted}`);

  if (refreshQueuedGuild) {
    const next = refreshQueuedGuild;
    refreshQueuedGuild = null;
    return reposted + (await refreshAll(client, next));
  }

  return reposted;
}

module.exports = {
  authorIcon,
  thumbnail,
  userAvatarUrl,
  guildIconUrl,
  liveIconUrl,
  serveAvatar,
  refreshAll,
  isAvatarUrl,
  publicBaseUrl,
};
