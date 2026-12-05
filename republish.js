'use strict';

// Переотправка карточек команд по кнопке из редактора на сайте.
//
// Зачем: Discord помечает сообщение как «изменено», если отредактировать
// embed. Переотправка (удалить старое + отправить новое) метки не даёт.
// Кнопки живут только в редакторе и не добавляются в сами команды.

const crypto = require('node:crypto');
const { ChannelType, EmbedBuilder, MessageFlags } = require('discord.js');

const avatars = require('./avatar');
const nav = require('./navigation');
const buttons = require('./buttons');
const roles = require('./roles');
const ads = require('./ads');
const games = require('./games');
const achievements = require('./achievements');
const review = require('./review');
const pred = require('./pred');

const MAX_CHANNELS = 250;
const RECENT_LIMIT = 100;

// Главная карточка навигации — та же, что отправляет /навигация.
function navView(context) {
  const embed = new EmbedBuilder()
    .setAuthor({
      name: '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
      iconURL: avatars.authorIcon(context),
    })
    .setColor(nav.SECTION_COLOR);

  if (nav.BANNER_URL) embed.setImage(nav.BANNER_URL);

  return { embeds: [embed], components: buttons.navRows(nav.SECTIONS) };
}

// Какая команда какой карточкой считается.
const COMMANDS = {
  nav: { prefix: 'nav:', view: navView },
  roles: { prefix: 'rolemenu:', view: (context) => roles.mainView(context) },
  ads: { exact: 'adcreate', view: (context) => ads.mainView(context) },
  games: { prefix: 'games:cat:', view: (context) => games.mainView(context) },
  ach: { exact: 'ach:select', view: (context) => achievements.mainView(context) },
  review: { exact: 'rwcreate', view: (context) => review.mainView(context) },
  pred: { exact: 'predcreate', view: (context) => pred.mainView(context) },
};

function componentIds(message) {
  const ids = [];

  const walk = (component) => {
    if (!component) return;
    const id = component.customId ?? component.data?.custom_id;
    if (id) ids.push(String(id));
    if (Array.isArray(component.components)) {
      for (const child of component.components) walk(child);
    }
    if (component.component) walk(component.component);
  };

  for (const row of message.components || []) walk(row);
  return ids;
}

function matches(message, spec) {
  const ids = componentIds(message);
  if (spec.exact) return ids.includes(spec.exact);
  return ids.some((id) => id.startsWith(spec.prefix));
}

function isEphemeral(message) {
  const flags = message.flags;
  if (!flags) return false;
  if (typeof flags.has === 'function') return flags.has(MessageFlags.Ephemeral);
  return (Number(flags) & MessageFlags.Ephemeral) !== 0;
}

function isPanel(message, client, spec) {
  if (!message || message.author?.id !== client.user?.id) return false;
  if (isEphemeral(message)) return false;
  if (!message.embeds?.length) return false;
  return matches(message, spec);
}

function newest(candidates) {
  let found = null;
  for (const message of candidates) {
    if (!found || message.createdTimestamp > found.createdTimestamp) found = message;
  }
  return found;
}

// В каждом канале обновляем только самую свежую карточку этой команды.
async function repostChannel(channel, client, spec, payload) {
  let candidates = [];

  const pinned = await channel.messages.fetchPinned().catch(() => null);
  if (pinned) candidates = [...pinned.values()].filter((m) => isPanel(m, client, spec));

  let found = newest(candidates);

  if (!found) {
    const recent = await channel.messages.fetch({ limit: RECENT_LIMIT }).catch(() => null);
    if (recent) {
      found = newest(
        [...recent.values()].filter((m) => isPanel(m, client, spec))
      );
    }
  }

  if (!found) return 0;

  const sent = await channel
    .send({ ...payload, flags: MessageFlags.SuppressNotifications })
    .catch(() => null);
  if (!sent) return 0;

  if (found.pinned) await sent.pin().catch(() => {});
  await found.delete().catch(() => {});

  return 1;
}

const jobs = new Map();

async function run(client, guild, command, job) {
  const spec = COMMANDS[command];
  const context = { client, guild, user: client.user };

  const payload = spec.view(context);
  if (!payload) throw new Error('Не удалось собрать карточку');

  const channels = [...guild.channels.cache.values()]
    .filter((channel) => {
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

  job.total = channels.length;

  for (const channel of channels) {
    try {
      job.reposted += await repostChannel(channel, client, spec, payload);
    } catch {
      // Канал мог быть удалён или без прав — пропускаем.
    }
    job.scanned += 1;
  }
}

function start(client, guild, command) {
  if (!COMMANDS[command]) throw new Error('Неизвестная команда: ' + command);
  if (!client?.user || !guild) throw new Error('Бот ещё не подключён к серверу');

  const id = crypto.randomUUID();
  const job = {
    status: 'running',
    command,
    reposted: 0,
    scanned: 0,
    total: 0,
    error: null,
    startedAt: Date.now(),
  };
  jobs.set(id, job);

  run(client, guild, command, job)
    .then(() => {
      job.status = 'done';
    })
    .catch((err) => {
      job.status = 'error';
      job.error = err.message;
    })
    .finally(() => {
      const timer = setTimeout(() => jobs.delete(id), 10 * 60 * 1000);
      timer.unref?.();
    });

  return id;
}

function get(id) {
  return jobs.get(id) || null;
}

module.exports = {
  COMMANDS,
  start,
  get,
};
