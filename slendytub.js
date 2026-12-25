'use strict';

// Ютуберы по Slendytubbies (/slendytub).
//
// Настройки лежат в slendytub.json и перечитываются на лету:
//   /slendytub -> карточка с автором, текстом и миниатюрой;
//   «ОТКРЫТЬ СПИСОК ЮТУБЕРОВ» -> все карточки ютуберов одним списком в одном сообщении;
//   «ПОДАТЬ ЗАЯВКУ»           -> пока заглушка (приём заявок закрыт).

const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');

const emojis = require('./emojis');
const avatars = require('./avatar');

const SLENDYTUB_PATH = path.join(__dirname, 'slendytub.json');
const DEFAULT_COLOR = 0x262b64;
const BANNER_FILE = 'slendytub.png';
// Discord: не больше 10 embed'ов и 6000 символов суммарно в одном сообщении.
const MAX_LIST_EMBEDS = 10;
const MAX_LIST_CHARS = 6000;

const FALLBACK = {
  color: '#262B64',
  author: '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
  main: {
    text: [
      '# ༻ЮТУБЕРЫ ПО SLENDYTUBBIES༺',
      '> ## 𝄢 ✅ │ В этом канале вы можете узнать о новых для себя ютуберах по Slendytubbies!',
      '',
      '> ## 𝄢 :Po_cup: │ Вы можете подать заявку на получение роли <@&1576781833755168928>, после того как вашу заявку одобрять вам выдадут роль и поместят сюда.',
      '',
      '> ## 𝄢 :Button: │ Для того, что бы подать заявку, нажмите на кнопку "Подать заявку" ниже.',
    ].join('\n'),
    image: BANNER_FILE,
  },
  buttons: {
    list: '༻🎥│ОТКРЫТЬ СПИСОК ЮТУБЕРОВ',
    apply: '༻📄│ПОДАТЬ ЗАЯВКУ',
  },
  emptyListText: 'Список ютуберов пока пуст.',
  emptyApplyText: 'Приём заявок пока не открыт.',
  list: {
    text: '# ༻СПИСОК ЮТУБЕРОВ༺\n\n### 𝄢❔│ Ютуберы по Slendytubbies:',
    pages: {},
  },
};

let cached = null;
let cachedMtimeMs = -1;

function read() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(SLENDYTUB_PATH).mtimeMs;
  } catch {
    return FALLBACK;
  }

  if (cached && mtimeMs === cachedMtimeMs) return cached;

  try {
    const data = JSON.parse(fs.readFileSync(SLENDYTUB_PATH, 'utf8'));
    if (!data || typeof data !== 'object' || !data.main) throw new Error('нет поля main');
    cached = data;
    cachedMtimeMs = mtimeMs;
    return data;
  } catch (err) {
    console.log(`  [!] slendytub.json не прочитан (${err.message}), использую предыдущие настройки.`);
    return cached || FALLBACK;
  }
}

// Цвет рамки: hex («#262B64») или RGB («38 43 100»).
function parseColor(value, fallback = DEFAULT_COLOR) {
  const text = String(value ?? '').trim();
  if (!text) return fallback;

  if (/^#?[0-9a-fA-F]{6}$/.test(text)) {
    return Number.parseInt(text.replace('#', ''), 16);
  }

  const parts = text
    .split(/[^0-9]+/)
    .filter(Boolean)
    .slice(0, 3);

  if (parts.length === 3) {
    const rgb = parts.map((part) => Math.max(0, Math.min(255, Number.parseInt(part, 10))));
    if (rgb.every(Number.isFinite)) return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  }

  return fallback;
}

// URL или имя файла из assets/.
function resolveImage(value, fallbackFile = '') {
  const image = String(value || '').trim() || fallbackFile;
  if (!image) return '';
  if (/^https?:\/\//i.test(image)) return image;
  return avatars.assetUrl(image);
}

function createButton(customId, label) {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(String(label || '').slice(0, 80))
    .setStyle(ButtonStyle.Secondary);
}

function author(data, interaction) {
  return {
    name: String(data.author || FALLBACK.author).slice(0, 256),
    iconURL: avatars.authorIcon(interaction),
  };
}

function listPages(data) {
  const pages = data.list?.pages;
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) return [];
  return Object.entries(pages).filter(([, page]) => page && typeof page === 'object');
}

// ---------------------------------------------------------------------------
// Главная карточка
// ---------------------------------------------------------------------------
function mainView(interaction) {
  const data = read();

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor(author(data, interaction))
    .setDescription(
      emojis.resolve(String(data.main?.text || FALLBACK.main.text)).slice(0, 4096)
    );

  // Миниатюра в правом верхнем углу — аватарка SW, как на остальных карточках.
  const thumbnail = avatars.thumbnail(interaction);
  if (thumbnail) embed.setThumbnail(thumbnail);

  // Большая картинка внизу карточки.
  const banner = resolveImage(data.main?.image, BANNER_FILE);
  if (banner) embed.setImage(banner);

  const buttons = data.buttons || {};
  const row = new ActionRowBuilder().addComponents(
    createButton('slendytub:list', buttons.list || FALLBACK.buttons.list),
    createButton('slendytub:apply', buttons.apply || FALLBACK.buttons.apply)
  );

  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------------------
// Список ютуберов: все карточки подряд одним сообщением
// ---------------------------------------------------------------------------
function pageEmbed(data, page) {
  const embed = new EmbedBuilder()
    .setColor(parseColor(page.color || data.color))
    .setDescription(emojis.resolve(String(page.text || ' ')).slice(0, 4096));

  const avatar = resolveImage(page.thumbnail, '');
  if (avatar) embed.setThumbnail(avatar);

  return embed;
}

// Длина текста embed'а — для проверки лимита Discord в 6000 символов на сообщение.
function embedLength(embed) {
  const json = embed.toJSON();
  return (
    (json.description?.length || 0) +
    (json.title?.length || 0) +
    (json.footer?.text?.length || 0) +
    (json.author?.name?.length || 0)
  );
}

function listViews(interaction) {
  const data = read();
  const pages = listPages(data);
  if (!pages.length) return [];

  const list = data.list || FALLBACK.list;
  const header = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor(author(data, interaction))
    .setDescription(emojis.resolve(String(list.text || FALLBACK.list.text)).slice(0, 4096));

  const thumbnail = avatars.thumbnail(interaction);
  if (thumbnail) header.setThumbnail(thumbnail);

  const embeds = [header, ...pages.slice(0, 25).map(([, page]) => pageEmbed(data, page))];

  // Обычно весь список помещается в одно сообщение. Если карточек слишком много
  // и Discord не примет всё сразу — раскладываем на несколько сообщений.
  const chunks = [];
  let current = [];
  let currentLength = 0;

  for (const embed of embeds) {
    const length = embedLength(embed);
    if (
      current.length &&
      (current.length >= MAX_LIST_EMBEDS || currentLength + length > MAX_LIST_CHARS)
    ) {
      chunks.push(current);
      current = [];
      currentLength = 0;
    }
    current.push(embed);
    currentLength += length;
  }
  if (current.length) chunks.push(current);

  return chunks.map((group) => ({
    embeds: group,
    allowedMentions: { parse: [] },
  }));
}

function listView(interaction) {
  return listViews(interaction)[0] || null;
}

// ---------------------------------------------------------------------------
// Кнопки главной карточки
// ---------------------------------------------------------------------------
async function handleButton(interaction, action) {
  const data = read();

  if (action === 'list') {
    const views = listViews(interaction);

    if (!views.length) {
      await interaction.reply({
        content: emojis
          .resolve(String(data.emptyListText || FALLBACK.emptyListText))
          .slice(0, 2000),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply({
      ...views[0],
      flags: MessageFlags.Ephemeral,
    });

    for (const view of views.slice(1)) {
      await interaction.followUp({
        ...view,
        flags: MessageFlags.Ephemeral,
      });
    }
    return;
  }

  if (action === 'apply') {
    await interaction.reply({
      content: emojis
        .resolve(String(data.emptyApplyText || FALLBACK.emptyApplyText))
        .slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.reply({
    content: 'Неизвестное действие.',
    flags: MessageFlags.Ephemeral,
  });
}

module.exports = {
  SLENDYTUB_PATH,
  read,
  mainView,
  listView,
  listViews,
  handleButton,
};
