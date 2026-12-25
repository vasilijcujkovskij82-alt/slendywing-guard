'use strict';

// Ютуберы по Slendytubbies (/slendytub).
//
// Настройки лежат в slendytub.json и перечитываются на лету:
//   /slendytub -> карточка с автором, текстом и миниатюрой;
//   «ОТКРЫТЬ СПИСОК ЮТУБЕРОВ» -> все карточки ютуберов одним списком в одном сообщении;
//   «ПОДАТЬ ЗАЯВКУ»           -> эфемерное предупреждение (видит только нажавший) с кнопкой
//                                «Я УВЕРЕН»; кнопка открывает окно анкеты (канал, аватарка,
//                                соцсети), после заполнения заявка публикуется в канал.

const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  FileUploadBuilder,
  AttachmentBuilder,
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
  list: {
    pages: {},
  },
  apply: {
    title: 'Заявка ютубера',
    channelLabel: 'Ссылка на ваш канал',
    channelPlaceholder: 'https://www.youtube.com/@...',
    avatarLabel: 'Аватарка вашего канала',
    socialLabel: 'Ссылка на ваши социальные сети',
    socialPlaceholder: 'https://...',
    confirmText: [
      '> ## 𝄢 ❔ │ Вы точно уверенны?',
      '',
      '### 𝄢 ❗ │ После того как вашу заявку примут, вы соглашаетесь с тем, что вы должны делать, чтобы оставаться на посте:',
      '',
      '- 𝄢 1 │ Вы будете обязаны пиарить сервер SlendyWing каждые 1-2 видео. Вы будете обязаны показывать рекламу администрации сервера, она будет проверяться на наличие дезинформации и на то, насколько она эффективна. За невыполнение нормы в пиар каждые 1-2 видео вас отстранят от должности.',
      '',
      '- 𝄢 2 │ Вас могут в любой момент снять с должности, если администрация посчитает это нужным.',
      '',
      '- 𝄢 3 │ SlendyWing не будет участвовать в ваших конфликтах и никак не будет вас защищать. Вступление на должность не дает вам какой-то защиты от неправоты в конфликте, вы будете обязаны разбираться с этим самостоятельно.',
    ].join('\n'),
    confirmButton: '༻✅│Я УВЕРЕН',
    incompleteText: 'Заполни все поля анкеты.',
    channelId: '1585879548933968093',
    publication: {
      text: [
        '### **༻Заявка от участника {member}༺**',
        '',
        '### ༻│Ссылка на ваш канал:',
        '```',
        '{channel}',
        '```',
        '### ༻│Аватарка вашего канала:',
        '```',
        '{avatar}',
        '```',
        '### ༻│Ссылка на ваши социальные сети:',
        '```',
        '{socials}',
        '```',
      ].join('\n'),
    },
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

function clip(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function fillTemplate(template, values) {
  return String(template || '').replace(
    /\{(author|member|username|displayName|channel|avatar|socials)\}/g,
    (whole, key) => (values[key] == null ? '' : String(values[key]))
  );
}

// Текст для блока ```…```: тройные обратные кавычки внутри рвут разметку.
function codeSafe(value) {
  return String(value ?? '')
    .trim()
    .replace(/`{3,}/g, '``');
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

  // Без карточки-заголовка: список начинается сразу с карточек ютуберов.
  const embeds = pages.slice(0, 25).map(([, page]) => pageEmbed(data, page));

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
// Заявка ютубера: настройки
// ---------------------------------------------------------------------------
function applyConfig(data = read()) {
  const custom = data.apply && typeof data.apply === 'object' ? data.apply : {};
  const publication =
    custom.publication && typeof custom.publication === 'object'
      ? custom.publication
      : {};
  const cfg = {
    ...FALLBACK.apply,
    ...custom,
    publication: { ...FALLBACK.apply.publication, ...publication },
  };
  // Пустой ID канала — всё равно канал заявок по умолчанию (1585879548933968093).
  if (!String(cfg.channelId ?? '').trim()) cfg.channelId = FALLBACK.apply.channelId;
  return cfg;
}

// ---------------------------------------------------------------------------
// Заявка ютубера: эфемерное предупреждение с кнопкой «Я УВЕРЕН»
// ---------------------------------------------------------------------------
function applyConfirmView(interaction, cardId = '') {
  const data = read();
  const cfg = applyConfig(data);

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setDescription(
      emojis.resolve(String(cfg.confirmText || FALLBACK.apply.confirmText)).slice(0, 4096) || ' '
    );

  // Аватарка SlendyWing на миниатюре, автора нет.
  const thumbnail = avatars.thumbnail(interaction);
  if (thumbnail) embed.setThumbnail(thumbnail);

  // id карточки с кнопкой «Подать заявку» передаём дальше, чтобы потом ответить на неё.
  const id = /^\d{17,20}$/.test(String(cardId || '')) ? String(cardId) : '';
  const row = new ActionRowBuilder().addComponents(
    createButton(
      id ? `slendytub:applyConfirm:${id}` : 'slendytub:applyConfirm',
      cfg.confirmButton || FALLBACK.apply.confirmButton
    )
  );

  return { embeds: [embed], components: [row], flags: MessageFlags.Ephemeral };
}

// ---------------------------------------------------------------------------
// Заявка ютубера: окно анкеты (3 поля)
// ---------------------------------------------------------------------------
function textInput(customId, options = {}) {
  const input = new TextInputBuilder()
    .setCustomId(customId)
    .setStyle(options.style ?? TextInputStyle.Short)
    .setRequired(options.required ?? true)
    .setMaxLength(Math.max(1, Math.min(4000, options.maxLength ?? 500)));

  const placeholder = clip(options.placeholder, 100);
  if (placeholder) input.setPlaceholder(placeholder);
  return input;
}

function textLabel(label, input, description = '') {
  const builder = new LabelBuilder()
    .setLabel(clip(label, 45) || '—')
    .setTextInputComponent(input);
  const hint = clip(description, 100);
  if (hint) builder.setDescription(hint);
  return builder;
}

function applyModal(data, cardId = '') {
  const cfg = applyConfig(data);
  const id = /^\d{17,20}$/.test(String(cardId || '')) ? String(cardId) : '';

  const labels = [
    textLabel(
      cfg.channelLabel,
      textInput('st_channel', {
        maxLength: 500,
        placeholder: cfg.channelPlaceholder,
      })
    ),
    new LabelBuilder()
      .setLabel(clip(cfg.avatarLabel, 45) || '—')
      .setFileUploadComponent(
        new FileUploadBuilder()
          .setCustomId('st_avatar')
          .setRequired(true)
          .setMaxValues(1)
      ),
    textLabel(
      cfg.socialLabel,
      textInput('st_socials', {
        maxLength: 500,
        placeholder: cfg.socialPlaceholder,
      })
    ),
  ];

  return new ModalBuilder()
    .setCustomId(id ? `slendytub:applyModal:${id}` : 'slendytub:applyModal')
    .setTitle(clip(cfg.title, 45) || FALLBACK.apply.title)
    .addComponents(...labels);
}

// Имя файла для вложения: без путей и лишних символов, длина до ~60 знаков.
function safeFileName(name, index) {
  const original = String(name || `file-${index}`).trim();
  const extMatch = original.match(/(\.[A-Za-z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1] : '';
  const base =
    original
      .slice(0, original.length - ext.length)
      .replace(/[^\w.-]+/g, '_')
      .replace(/^_+|_+$/g, '') || `file-${index}`;

  return `${base.slice(-60)}${ext}`;
}

// Прикреплённый к окну файл «Аватарка вашего канала» (как «Фото или видео» в рекламе).
function uploadedAvatar(interaction) {
  try {
    const uploaded = interaction.fields.getUploadedFiles('st_avatar');
    if (!uploaded || uploaded.size === 0) return null;
    if (typeof uploaded.first === 'function') return uploaded.first() || null;
    return [...uploaded.values()][0] || null;
  } catch {
    return null;
  }
}

async function downloadAttachment(attachment) {
  const response = await fetch(attachment.url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  return {
    attachment: buffer,
    name: safeFileName(attachment.name, 1),
    type: String(attachment.contentType || ''),
  };
}

// ---------------------------------------------------------------------------
// Заявка ютубера: публикация
// ---------------------------------------------------------------------------
function applicationView(interaction, values = {}) {
  const data = read();
  const cfg = applyConfig(data);
  const user = values.user || interaction.user;
  const member = interaction.member;

  const username = user?.username || '';
  const displayName = clip(
    member?.displayName || user?.globalName || user?.displayName || username || 'участник',
    100
  );

  const avatarFile = values.avatarFile || null;
  const placeholders = {
    author: displayName || 'участник',
    member: user?.id ? `<@${user.id}>` : displayName,
    username,
    displayName: displayName || 'участник',
    channel: codeSafe(values.channel),
    avatar: codeSafe(avatarFile?.name || ''),
    socials: codeSafe(values.socials),
  };

  const template = String(cfg.publication?.text ?? FALLBACK.apply.publication.text);
  const description = emojis
    .resolve(fillTemplate(template, placeholders))
    .slice(0, 4096);

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor({
      name: clip(`Заявка · ${displayName || 'участник'}`, 256),
      iconURL: avatars.userAvatarUrl(user) || undefined,
    })
    .setDescription(description || FALLBACK.apply.publication.text);

  // Загруженная аватарка канала прикрепляется к публикации и показывается справа сверху.
  if (avatarFile?.name) embed.setThumbnail(`attachment://${avatarFile.name}`);

  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  if (avatarFile?.attachment && avatarFile?.name) {
    payload.files = [
      new AttachmentBuilder(avatarFile.attachment, { name: avatarFile.name }),
    ];
  }
  return payload;
}

async function sendApplication(interaction, payload, cardId = '') {
  const cfg = applyConfig();

  // Отдельный канал для заявок, если указан в настройках.
  const channelId = clip(cfg.channelId, 25);
  if (/^\d{17,20}$/.test(channelId)) {
    try {
      const channel = await interaction.client.channels.fetch(channelId);
      if (channel?.isTextBased?.()) return await channel.send(payload);
    } catch (err) {
      console.log(`  [!] Канал заявок ${channelId} недоступен: ${err.message}`);
    }
  }

  // Ответом на карточку с кнопкой «Подать заявку», если она доступна.
  if (/^\d{17,20}$/.test(String(cardId || '')) && interaction.channel?.messages?.fetch) {
    try {
      const source = await interaction.channel.messages.fetch(String(cardId));
      if (source?.reply) {
        return await source.reply({
          ...payload,
          allowedMentions: { parse: [], repliedUser: false },
        });
      }
    } catch {
      // карточку удалили или нет доступа — отправим обычным сообщением
    }
  }

  return interaction.channel.send(payload);
}

// ---------------------------------------------------------------------------
// Заявка ютубера: отправка анкеты → публикация
// ---------------------------------------------------------------------------
async function submitApplication(interaction, cardId = '') {
  const data = read();
  const cfg = applyConfig(data);

  const readField = (id) => {
    try {
      return String(interaction.fields.getTextInputValue(id) || '').trim();
    } catch {
      return '';
    }
  };

  const channel = readField('st_channel');
  const socials = readField('st_socials');
  const avatarAttachment = uploadedAvatar(interaction);

  if (!channel || !socials || !avatarAttachment) {
    await interaction.reply({
      content: emojis
        .resolve(String(cfg.incompleteText || FALLBACK.apply.incompleteText))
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
    const avatarFile = await downloadAttachment(avatarAttachment);
    const freshUser = await avatars.freshUser(interaction.client, interaction.user);
    const payload = applicationView(interaction, {
      channel,
      socials,
      avatarFile,
      user: freshUser,
    });
    await sendApplication(interaction, payload, cardId);

    // Подтверждение не показываем — сразу убираем служебный ответ.
    if (usedReply) await interaction.deleteReply().catch(() => {});
  } catch (err) {
    if (usedReply) {
      await interaction
        .editReply({ content: `Не удалось отправить заявку: ${err.message}` })
        .catch(() => {});
    } else {
      await interaction
        .followUp({
          content: `Не удалось отправить заявку: ${err.message}`,
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// Кнопки главной карточки и подтверждения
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

  // «ПОДАТЬ ЗАЯВКУ» — эфемерное предупреждение с кнопкой «Я УВЕРЕН».
  if (action === 'apply') {
    await interaction.reply(applyConfirmView(interaction, interaction.message?.id || ''));
    return;
  }

  // «Я УВЕРЕН» — открываем окно анкеты (канал, аватарка, соцсети).
  const confirmPrefix = 'applyConfirm:';
  if (action === 'applyConfirm' || action.startsWith(confirmPrefix)) {
    const cardId = action.startsWith(confirmPrefix) ? action.slice(confirmPrefix.length) : '';
    await interaction.showModal(applyModal(data, cardId));
    return;
  }

  await interaction.reply({
    content: 'Неизвестное действие.',
    flags: MessageFlags.Ephemeral,
  });
}

// ---------------------------------------------------------------------------
// Отправка окна анкеты: slendytub:applyModal[:id карточки]
// ---------------------------------------------------------------------------
async function handleModal(interaction) {
  if (!interaction.isModalSubmit()) return;

  const prefix = 'slendytub:applyModal:';
  if (interaction.customId === 'slendytub:applyModal' || interaction.customId.startsWith(prefix)) {
    const cardId = interaction.customId.startsWith(prefix)
      ? interaction.customId.slice(prefix.length)
      : '';
    await submitApplication(interaction, cardId);
  }
}

module.exports = {
  SLENDYTUB_PATH,
  read,
  mainView,
  listView,
  listViews,
  applyConfirmView,
  applyModal,
  applicationView,
  handleButton,
  handleModal,
};
