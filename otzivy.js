'use strict';

// Отзывы (/отзывы).
//
// Настройки лежат в otzivy.json и перечитываются на лету:
//   /отзывы -> главная карточка с кнопкой «➕»;
//   «➕»    -> окно оформления отзыва (оценка, плюсы, минусы, отзыв);
//   отправка -> публикация с блоками кода, ответом администрации,
//               миниатюрой-бейджем оценки (1–5) и баннером otzivi.png;
//   «💬»   -> ответ администрации на отзыв (окно с текстом ответа);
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
const DEFAULT_START_NUMBER = 58;
const DEFAULT_RATING_THUMBNAILS = {
  1: 'edinichka.gif',
  2: 'vtorichka.gif',
  3: 'troichka.gif',
  4: 'chetverka.gif',
  5: 'pyaterka.gif',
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
  answerButton: { emoji: '💬' },
  deleteButton: { emoji: '🗑️' },
  startNumber: DEFAULT_START_NUMBER,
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
      '### ༻Отзыв `#{number}` от участника {author}༺',
      '',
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
  answerDeniedText: '## ༻ ❌ │ Отвечать на отзывы может только администрация.',
  answerEmptyText: '## ༻ ❌ │ Напиши текст ответа администрации.',
  answerNotFoundText: '## ༻ ❌ │ В этом отзыве не найден пункт «Ответ администрации».',
  answerTooLongText: '## ༻ ❌ │ Ответ не помещается в отзыв (лимит 4096 символов).',
  answerDeletedText: '## ༻ ❌ │ Отзыв уже удалён.',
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

// {rating}, {number}, {author}, {plus}, {minus}, {other}, {adminAnswer}, {username}, {displayName}
function fillTemplate(template, values) {
  return String(template || '').replace(
    /\{(rating|number|author|plus|minus|other|adminAnswer|username|displayName)\}/g,
    (whole, key) => (values[key] == null ? '' : String(values[key]))
  );
}

// Первый номер отзыва: целое ≥ 0 из otzivy.json, иначе 58.
function startNumber(data = read()) {
  const value = data?.startNumber;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : DEFAULT_START_NUMBER;
}

// Номер из шапки отзыва: «### ༻Отзыв `#58` от участника ...» или «Отзыв #58 ...».
function reviewNumberFromText(text) {
  const match = String(text ?? '').match(/Отзыв[^0-9#]{0,8}#(\d+)/);
  if (!match) return 0;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function reviewNumberFromMessage(message, botId) {
  if (!message) return 0;
  if (botId && message.author?.id && message.author.id !== botId) return 0;

  const embeds = Array.isArray(message.embeds) ? message.embeds : [];
  const texts = [message.content];
  for (const embed of embeds) {
    if (!embed) continue;
    texts.push(embed.description, embed.title, embed.author?.name, embed.footer?.text);
  }

  let best = 0;
  for (const text of texts) {
    const value = reviewNumberFromText(text);
    if (value > best) best = value;
  }
  return best;
}

// Последний номер отзыва в истории канала (самые свежие сообщения — первыми).
async function findLastReviewNumber(channel, botId) {
  if (!channel?.messages?.fetch) return 0;

  let before;
  for (let page = 0; page < 10; page += 1) {
    const options = { limit: 100 };
    if (before) options.before = before;

    let batch;
    try {
      batch = await channel.messages.fetch(options);
    } catch {
      break;
    }

    const messages =
      typeof batch?.values === 'function'
        ? [...batch.values()]
        : Array.isArray(batch)
          ? batch
          : batch
            ? Object.values(batch)
            : [];
    if (!messages.length) break;

    let best = 0;
    for (const message of messages) {
      const value = reviewNumberFromMessage(message, botId);
      if (value > best) best = value;
    }
    if (best > 0) return best;

    if (messages.length < 100) break;
    const oldest = messages[messages.length - 1];
    if (!oldest?.id || oldest.id === before) break;
    before = oldest.id;
  }

  return 0;
}

// Последние выданные номера по каналам — чтобы удаление последнего отзыва
// не выдавало его номер повторно, пока процесс жив.
const lastNumbers = new Map();
let numberQueue = Promise.resolve();

function allocateReviewNumber(channel, data, botId) {
  const task = async () => {
    const start = startNumber(data);
    const key = channel?.id ?? '__global__';
    const previous = lastNumbers.get(key) ?? 0;
    const fromHistory = await findLastReviewNumber(channel, botId);
    const next = Math.max(start < 1 ? 1 : start, previous + 1, fromHistory + 1);
    lastNumbers.set(key, next);
    return next;
  };

  const run = numberQueue.then(task, task);
  numberQueue = run.catch(() => {});
  return run;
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
          .setMaxLength(1),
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
function answerButton(data) {
  return new ButtonBuilder()
    .setCustomId('otziv:answer')
    .setEmoji(String(data.answerButton?.emoji || FALLBACK.answerButton.emoji).slice(0, 80))
    .setStyle(ButtonStyle.Secondary);
}

function deleteButton(data, authorId) {
  return new ButtonBuilder()
    .setCustomId(`otziv:delete:${authorId}`)
    .setEmoji(String(data.deleteButton?.emoji || FALLBACK.deleteButton.emoji).slice(0, 80))
    .setStyle(ButtonStyle.Danger);
}

function publicationView(interaction, values = {}) {
  const data = read();
  const user = interaction.user;
  const rating = parseRating(values.rating);
  const plus = codeSafe(values.plus);
  const minus = codeSafe(values.minus);
  const other = codeSafe(values.other);
  const adminAnswer = String(
    data.publication?.adminAnswer ?? FALLBACK.publication.adminAnswer
  ).trim();
  const number = values.number == null ? startNumber(data) : values.number;
  const author = String(
    values.author == null
      ? interaction.member?.displayName ||
          user?.globalName ||
          user?.displayName ||
          user?.username ||
          ''
      : values.author
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

  const description = emojis
    .resolve(
      fillTemplate(data.publication?.text ?? FALLBACK.publication.text, {
        rating,
        number,
        author,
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
        answerButton(data),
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
    const botId = interaction.client?.user?.id || interaction.channel?.client?.user?.id;
    const number = await allocateReviewNumber(interaction.channel, data, botId);
    const payload = publicationView(interaction, { rating, plus, minus, other, number });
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
// Ответ администрации на отзыв
// ---------------------------------------------------------------------------
// Ищем последний пункт «Ответ администрации:» и блок кода сразу под ним.
function adminAnswerBounds(description) {
  const text = String(description || '');
  const matches = [...text.matchAll(/Ответ\s+администрации\s*:/gi)];
  if (!matches.length) return null;

  const marker = matches[matches.length - 1];
  const open = text.indexOf('```', marker.index + marker[0].length);
  if (open === -1) return null;

  const contentStart = text.indexOf('\n', open);
  if (contentStart === -1) return null;

  const close = text.indexOf('```', contentStart);
  if (close === -1) return null;

  return { contentStart: contentStart + 1, contentEnd: close };
}

function adminAnswerFromDescription(description) {
  const bounds = adminAnswerBounds(description);
  if (!bounds) return '';
  return String(description).slice(bounds.contentStart, bounds.contentEnd).replace(/\n$/, '');
}

function replaceAdminAnswer(description, answer) {
  const bounds = adminAnswerBounds(description);
  if (!bounds) return null;
  return (
    String(description).slice(0, bounds.contentStart) +
    answer +
    '\n' +
    String(description).slice(bounds.contentEnd)
  );
}

function answerDeniedView(data, key) {
  return {
    content: emojis
      .resolve(String(data?.[key] || FALLBACK[key]))
      .slice(0, 2000),
    flags: MessageFlags.Ephemeral,
  };
}

async function openAnswerModal(interaction) {
  const data = read();
  if (!canModerate(interaction)) {
    await interaction.reply(answerDeniedView(data, 'answerDeniedText'));
    return;
  }

  const description = interaction.message?.embeds?.[0]?.description || '';
  if (!adminAnswerBounds(description)) {
    await interaction.reply(answerDeniedView(data, 'answerNotFoundText'));
    return;
  }

  const current = adminAnswerFromDescription(description);
  const defaultAnswer = String(
    data.publication?.adminAnswer ?? FALLBACK.publication.adminAnswer
  ).trim();
  const prefill = current && current !== defaultAnswer ? current : '';

  const input = new TextInputBuilder()
    .setCustomId('otziv_answer')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000)
    .setPlaceholder('Напишите ответ на отзыв');
  if (prefill) input.setValue(prefill.slice(0, 1000));

  const modal = new ModalBuilder()
    .setCustomId(`otziv:answer_modal:${interaction.message.id}`)
    .setTitle('Ответ администрации')
    .addComponents(
      new LabelBuilder()
        .setLabel('Ответ администрации')
        .setTextInputComponent(input)
    );

  await interaction.showModal(modal);
}

async function submitAnswer(interaction) {
  const data = read();
  if (!canModerate(interaction)) {
    await interaction.reply(answerDeniedView(data, 'answerDeniedText'));
    return;
  }

  const answer = codeSafe(interaction.fields.getTextInputValue('otziv_answer'));
  if (!answer) {
    await interaction.reply(answerDeniedView(data, 'answerEmptyText'));
    return;
  }

  const targetId = interaction.customId.split(':')[2];
  let message = null;
  try {
    message = targetId
      ? await interaction.channel.messages.fetch(targetId)
      : interaction.message;
  } catch {
    message = null;
  }
  if (!message) {
    await interaction.reply(answerDeniedView(data, 'answerDeletedText'));
    return;
  }

  const embed = message.embeds?.[0];
  const description = embed?.description || embed?.data?.description || '';
  const updated = replaceAdminAnswer(description, answer);
  if (!updated) {
    await interaction.reply(answerDeniedView(data, 'answerNotFoundText'));
    return;
  }
  if ([...updated].length > 4096) {
    await interaction.reply(answerDeniedView(data, 'answerTooLongText'));
    return;
  }

  let usedReply = false;
  try {
    await interaction.deferUpdate();
  } catch {
    usedReply = true;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  try {
    const json = typeof embed.toJSON === 'function' ? embed.toJSON() : { ...(embed.data || embed) };
    json.description = updated;
    await message.edit({ embeds: [json] });
    if (usedReply) await interaction.deleteReply().catch(() => {});
  } catch (err) {
    if (usedReply) {
      await interaction
        .editReply({ content: `Не удалось сохранить ответ: ${err.message}` })
        .catch(() => {});
    } else {
      await interaction
        .followUp({
          content: `Не удалось сохранить ответ: ${err.message}`,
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
  DEFAULT_START_NUMBER,
  read,
  parseColor,
  parseRating,
  startNumber,
  reviewNumberFromText,
  reviewNumberFromMessage,
  findLastReviewNumber,
  allocateReviewNumber,
  mainView,
  openModal,
  publicationView,
  submitPost,
  adminAnswerFromDescription,
  replaceAdminAnswer,
  openAnswerModal,
  submitAnswer,
  deletePost,
  canModerate,
};
