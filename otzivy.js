'use strict';

// Отзывы (/отзывы).
//
// Настройки лежат в otzivy.json и перечитываются на лету:
//   /отзывы -> главная карточка с кнопкой «➕»;
//   «➕»    -> окно оформления отзыва (оценка, плюсы, минусы, отзыв);
//   отправка -> публикация с блоками кода, ответом администрации,
//               миниатюрой-бейджем оценки (1–5) и баннером otzivi.png;
//   «🗑️»  -> удаление отзыва автором или модератором.

const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  LabelBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');

const emojis = require('./emojis');
const avatars = require('./avatar');

const OTZIVY_PATH = path.join(__dirname, 'otzivy.json');
const DEFAULT_COLOR = 0x262b64;
const BANNER_FILE = 'otzivi.png';
const DEFAULT_RATING_THUMBNAILS = {
  1: 'edinichka.png',
  2: 'vtorichka.png',
  3: 'troichka.png',
  4: 'chetverka.png',
  5: 'pyaterka.png',
};

const FALLBACK = {
  color: '#262B64',
  author: '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
  main: {
    text: [
      '# ༻ОТЗЫВЫ༺',
      '> ### 𝄢❔│ Это система для жалоб, пожеланий, и предложений!',
      '',
      '> ### 𝄢❕│ Оценка должна даваться по 5-ти бальной шкале (пример: 2/5).',
      '',
      '> ### 𝄢 ✅ │ Для того, что бы оставить отзыв нажмите на кнопку ➕ ниже.',
      '',
      '# ──༺༻──',
    ].join('\n'),
    image: BANNER_FILE,
  },
  button: { label: '➕' },
  deleteButton: { emoji: '🗑️' },
  modal: {
    title: 'Оформите отзыв',
    ratingLabel: 'Оценка от 1 до 5',
    ratingPlaceholder: '1-5',
    plusLabel: 'Плюсы',
    plusPlaceholder: 'плюсы',
    minusLabel: 'Минусы',
    minusPlaceholder: 'минусы',
    otherLabel: 'Отзыв',
    otherPlaceholder: 'отзыв',
  },
  publication: {
    text: [
      '### ༻│Плюсы:',
      '```',
      '{plus}',
      '```',
      '### ༻│Минусы:',
      '```',
      '{minus}',
      '```',
      '### ༻│Отзыв:',
      '```',
      '{other}',
      '```',
      '### ༻│Ответ администрации:',
      '```',
      '{adminAnswer}',
      '```',
    ].join('\n'),
    adminAnswer: 'Отсутствует. Ожидайте.',
    image: BANNER_FILE,
  },
  ratingThumbnails: { ...DEFAULT_RATING_THUMBNAILS },
  moderatorRoles: [],
  invalidRatingText: '## ༻ ❌ │ Оценка должна быть числом от 1 до 5.',
  emptyText: '## ༻ ❌ │ Заполни поля «Плюсы», «Минусы» и «Отзыв».',
  deniedText: '## ༻ ❌ │ Удалить отзыв может только автор или модератор.',
};

let cached = null;
let cachedMtimeMs = -1;

function read() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(OTZIVY_PATH).mtimeMs;
  } catch {
    return FALLBACK;
  }

  if (cached && mtimeMs === cachedMtimeMs) return cached;

  try {
    const data = JSON.parse(fs.readFileSync(OTZIVY_PATH, 'utf8'));
    if (!data || typeof data !== 'object' || !data.main) throw new Error('нет поля main');
    cached = data;
    cachedMtimeMs = mtimeMs;
    return data;
  } catch (err) {
    console.log(`  [!] otzivy.json не прочитан (${err.message}), использую предыдущие настройки.`);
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

// Оценка: «1»…«5», а также «2/5» или «2 из 5» (как в примере на карточке).
function parseRating(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
  const match = text.match(/^([1-5])(?:\/5|из5)?$/);
  return match ? Number(match[1]) : 0;
}

// {rating}, {plus}, {minus}, {other}, {adminAnswer}, {username}, {displayName}
function fillTemplate(template, values) {
  return String(template || '').replace(
    /\{(rating|plus|minus|other|adminAnswer|username|displayName)\}/g,
    (whole, key) => (values[key] == null ? '' : String(values[key]))
  );
}

function resolveImage(value, fallbackFile) {
  const image = String(value || '').trim() || fallbackFile;
  if (!image) return '';
  if (/^https?:\/\//i.test(image)) return image;
  return avatars.assetUrl(image);
}

function mainImageUrl(data) {
  return resolveImage(data.main?.image, BANNER_FILE);
}

function publicationImageUrl(data) {
  return resolveImage(data.publication?.image, BANNER_FILE);
}

function ratingThumbnailUrl(data, rating) {
  if (!rating) return '';
  const map =
    data.ratingThumbnails && typeof data.ratingThumbnails === 'object'
      ? data.ratingThumbnails
      : {};
  const fallbackFile = DEFAULT_RATING_THUMBNAILS[rating] || '';
  const file = String(map[String(rating)] || '').trim() || fallbackFile;
  return resolveImage(file, fallbackFile);
}

// Текст участника не должен ломать блок кода: ``` внутри значения закрывает его.
function codeSafe(value) {
  return String(value ?? '')
    .trim()
    .replace(/`{3,}/g, '``');
}

function setOptionalPlaceholder(input, value) {
  const text = String(value ?? '').slice(0, 100);
  if (text) input.setPlaceholder(text);
  return input;
}

// ---------------------------------------------------------------------------
// Главная карточка
// ---------------------------------------------------------------------------
function createButton(label) {
  return new ButtonBuilder()
    .setCustomId('otziv:create')
    .setLabel(String(label || '➕').slice(0, 80))
    .setStyle(ButtonStyle.Secondary);
}

function mainView(interaction) {
  const data = read();

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor({
      name: String(data.author || FALLBACK.author).slice(0, 256),
      iconURL: avatars.authorIcon(interaction),
    })
    .setDescription(
      emojis.resolve(String(data.main?.text || FALLBACK.main.text)).slice(0, 4096)
    );

  const thumbnail = avatars.thumbnail(interaction);
  if (thumbnail) embed.setThumbnail(thumbnail);

  const banner = mainImageUrl(data);
  if (banner) embed.setImage(banner);

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(createButton(data.button?.label))],
  };
}

// ---------------------------------------------------------------------------
// Окно оформления отзыва
// ---------------------------------------------------------------------------
async function openModal(interaction) {
  const data = read();
  const modalData = data.modal || {};

  const modal = new ModalBuilder()
    .setCustomId('otziv:modal')
    .setTitle(String(modalData.title || FALLBACK.modal.title).slice(0, 45));

  const rating = new LabelBuilder()
    .setLabel(
      String(modalData.ratingLabel || FALLBACK.modal.ratingLabel).slice(0, 45)
    )
    .setTextInputComponent(
      setOptionalPlaceholder(
        new TextInputBuilder()
          .setCustomId('otziv_rating')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(5),
        modalData.ratingPlaceholder ?? FALLBACK.modal.ratingPlaceholder
      )
    );

  const plus = new LabelBuilder()
    .setLabel(String(modalData.plusLabel || FALLBACK.modal.plusLabel).slice(0, 45))
    .setTextInputComponent(
      setOptionalPlaceholder(
        new TextInputBuilder()
          .setCustomId('otziv_plus')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000),
        modalData.plusPlaceholder ?? FALLBACK.modal.plusPlaceholder
      )
    );

  const minus = new LabelBuilder()
    .setLabel(String(modalData.minusLabel || FALLBACK.modal.minusLabel).slice(0, 45))
    .setTextInputComponent(
      setOptionalPlaceholder(
        new TextInputBuilder()
          .setCustomId('otziv_minus')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000),
        modalData.minusPlaceholder ?? FALLBACK.modal.minusPlaceholder
      )
    );

  const other = new LabelBuilder()
    .setLabel(String(modalData.otherLabel || FALLBACK.modal.otherLabel).slice(0, 45))
    .setTextInputComponent(
      setOptionalPlaceholder(
        new TextInputBuilder()
          .setCustomId('otziv_other')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000),
        modalData.otherPlaceholder ?? FALLBACK.modal.otherPlaceholder
      )
    );

  modal.addComponents(rating, plus, minus, other);
  await interaction.showModal(modal);
}

// ---------------------------------------------------------------------------
// Публикация отзыва
// ---------------------------------------------------------------------------
function deleteButton(data, authorId) {
  return new ButtonBuilder()
    .setCustomId(`otziv:delete:${authorId}`)
    .setEmoji(String(data.deleteButton?.emoji || FALLBACK.deleteButton.emoji).slice(0, 80))
    .setStyle(ButtonStyle.Danger);
}

function publicationView(interaction, values) {
  const data = read();
  const user = interaction.user;
  const rating = parseRating(values.rating);
  const plus = codeSafe(values.plus);
  const minus = codeSafe(values.minus);
  const other = codeSafe(values.other);
  const adminAnswer = String(
    data.publication?.adminAnswer ?? FALLBACK.publication.adminAnswer
  ).trim();

  const description = emojis
    .resolve(
      fillTemplate(data.publication?.text ?? FALLBACK.publication.text, {
        rating,
        plus,
        minus,
        other,
        adminAnswer,
        username: user?.username || '',
        displayName: interaction.member?.displayName || user?.username || '',
      })
    )
    .slice(0, 4096);

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setDescription(description || FALLBACK.publication.text);

  // Миниатюра зависит от оценки: Единичка / Вторичка / Троичка / Четверка / Пятерка.
  const thumbnail = ratingThumbnailUrl(data, rating);
  if (thumbnail) embed.setThumbnail(thumbnail);

  const banner = publicationImageUrl(data);
  if (banner) embed.setImage(banner);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        createButton(data.button?.label),
        deleteButton(data, user.id)
      ),
    ],
    allowedMentions: { parse: [], repliedUser: false },
  };
}

async function submitPost(interaction) {
  const data = read();
  const ratingRaw = interaction.fields.getTextInputValue('otziv_rating').trim();
  const plus = interaction.fields.getTextInputValue('otziv_plus').trim();
  const minus = interaction.fields.getTextInputValue('otziv_minus').trim();
  const other = interaction.fields.getTextInputValue('otziv_other').trim();
  const rating = parseRating(ratingRaw);

  if (!rating) {
    await interaction.reply({
      content: emojis
        .resolve(String(data.invalidRatingText || FALLBACK.invalidRatingText))
        .slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!plus || !minus || !other) {
    await interaction.reply({
      content: emojis
        .resolve(String(data.emptyText || FALLBACK.emptyText))
        .slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Закрываем окно без «SlendyWing думает»: deferUpdate подтверждает отправку окна
  // без индикатора «думает». Если Discord его не принял — отвечаем эфемерно.
  let usedReply = false;
  try {
    await interaction.deferUpdate();
  } catch {
    usedReply = true;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  try {
    const payload = publicationView(interaction, { rating, plus, minus, other });
    await interaction.channel.send(payload);

    // Подтверждение не показываем — сразу убираем служебный ответ.
    if (usedReply) await interaction.deleteReply().catch(() => {});
  } catch (err) {
    if (usedReply) {
      await interaction
        .editReply({ content: `Не удалось опубликовать: ${err.message}` })
        .catch(() => {});
    } else {
      await interaction
        .followUp({
          content: `Не удалось опубликовать: ${err.message}`,
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// Удаление отзыва
// ---------------------------------------------------------------------------
function canModerate(interaction) {
  const member = interaction.member;

  if (member?.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (member?.permissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  if (interaction.guild && interaction.guild.ownerId === interaction.user?.id) return true;

  const ids = read().moderatorRoles;
  if (Array.isArray(ids) && ids.length) {
    const roles = member?.roles?.cache;
    if (roles && ids.some((id) => roles.has(id))) return true;

    const raw = member?._roles;
    if (raw && ids.some((id) => (typeof raw.has === 'function' ? raw.has(id) : raw.includes?.(id)))) {
      return true;
    }
  }

  return false;
}

async function deletePost(interaction, authorId) {
  const isAuthor = interaction.user?.id === authorId;

  if (!isAuthor && !canModerate(interaction)) {
    const data = read();
    await interaction.reply({
      content: emojis
        .resolve(String(data.deniedText || FALLBACK.deniedText))
        .slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();
  await interaction.message.delete().catch(() => {});
}

module.exports = {
  OTZIVY_PATH,
  read,
  parseColor,
  parseRating,
  mainView,
  openModal,
  publicationView,
  submitPost,
  deletePost,
  canModerate,
};
