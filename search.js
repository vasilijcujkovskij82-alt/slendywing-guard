'use strict';

// Поиск тимейтов (/поиск).
//
// Настройки лежат в search.json и перечитываются на лету:
//   /поиск -> главная карточка с кнопкой «➕»;
//   «➕»   -> окно «Чем будете заниматься»;
//   отправка -> под главной карточкой появляется объявление с пингом роли,
//               упоминанием участника и занятием, а также кнопками «➕» и «🗑️»;
//   «➕»   -> можно оставить ещё одно объявление;
//   «🗑️»  -> удаление объявления автором или модератором.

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

const SEARCH_PATH = path.join(__dirname, 'search.json');
const DEFAULT_COLOR = 0x262b64;
const BANNER_FILE = 'search-banner.png';
const POST_BANNER_FILE = 'search-post.jpg';

const FALLBACK = {
  color: '#262B64',
  author: '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
  main: {
    text: [
      '# ༻ПОИСК ТИМЕЙТОВ༺',
      '> ### 𝄢❔│ Это система поиска тимейтов для приятного время провождение!',
      '',
      '> ## 𝄢 ✅ │ Для того, что бы прорекламировать, нажмите на кнопку ➕ ниже.',
      '# ──༺༻──',
    ].join('\n'),
    image: BANNER_FILE,
  },
  button: { label: '➕' },
  deleteButton: { emoji: '🗑️' },
  roleId: '1568791220505813083',
  modal: {
    title: 'Оформите поиск',
    activityLabel: 'Чем будете заниматься',
    activityPlaceholder: 'Подробнее чем вы будете заниматься',
    voiceLabel: 'Название голосового канала',
    voicePlaceholder: '',
    peopleLabel: 'Сколько вы хотите видеть людей в ГС?',
    peoplePlaceholder: '',
  },
  publication: {
    content: '# ༻ 🟣 │ {role}',
    text: '## 𝄢 👤 │ {member}\n## 𝄢 ❔ │ {activity}\n## 𝄢 🔊 │{voice}\n## 𝄢 👤 │ {people}',
    image: POST_BANNER_FILE,
  },
  moderatorRoles: [],
  emptyText: 'Напиши, чем будете заниматься.',
  deniedText: '❌ Удалить поиск может только автор или модератор.',
};

let cached = null;
let cachedMtimeMs = -1;

function read() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(SEARCH_PATH).mtimeMs;
  } catch {
    return FALLBACK;
  }

  if (cached && mtimeMs === cachedMtimeMs) return cached;

  try {
    const data = JSON.parse(fs.readFileSync(SEARCH_PATH, 'utf8'));
    if (!data || typeof data !== 'object' || !data.main) throw new Error('нет поля main');
    cached = data;
    cachedMtimeMs = mtimeMs;
    return data;
  } catch (err) {
    console.log(`  [!] search.json не прочитан (${err.message}), использую предыдущие настройки.`);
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

// {member}, {activity}, {voice}, {people}, {role}, {username}, {displayName}
function fillTemplate(template, values) {
  return String(template || '').replace(
    /\{(member|activity|voice|people|role|username|displayName)\}/g,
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
  return resolveImage(data.publication?.image, POST_BANNER_FILE);
}

// ---------------------------------------------------------------------------
// Главная карточка
// ---------------------------------------------------------------------------
function createButton(label) {
  return new ButtonBuilder()
    .setCustomId('search:create')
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
// Окно создания поиска
// ---------------------------------------------------------------------------
async function openModal(interaction) {
  const data = read();
  const modalData = data.modal || {};

  const modal = new ModalBuilder()
    .setCustomId('search:modal')
    .setTitle(String(modalData.title || FALLBACK.modal.title).slice(0, 45));

  const activity = new LabelBuilder()
    .setLabel(
      String(modalData.activityLabel || FALLBACK.modal.activityLabel).slice(0, 45)
    )
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('search_activity')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000)
        .setPlaceholder(
          String(
            modalData.activityPlaceholder || FALLBACK.modal.activityPlaceholder
          ).slice(0, 100)
        )
    );

  const voiceInput = new TextInputBuilder()
    .setCustomId('search_voice')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);
  const voiceHint = String(
    modalData.voicePlaceholder ?? FALLBACK.modal.voicePlaceholder ?? ''
  ).slice(0, 100);
  if (voiceHint) voiceInput.setPlaceholder(voiceHint);

  const voice = new LabelBuilder()
    .setLabel(
      String(modalData.voiceLabel || FALLBACK.modal.voiceLabel).slice(0, 45)
    )
    .setTextInputComponent(voiceInput);

  const peopleInput = new TextInputBuilder()
    .setCustomId('search_people')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(50);
  const peopleHint = String(
    modalData.peoplePlaceholder ?? FALLBACK.modal.peoplePlaceholder ?? ''
  ).slice(0, 100);
  if (peopleHint) peopleInput.setPlaceholder(peopleHint);

  const people = new LabelBuilder()
    .setLabel(
      String(modalData.peopleLabel || FALLBACK.modal.peopleLabel).slice(0, 45)
    )
    .setTextInputComponent(peopleInput);

  modal.addComponents(activity, voice, people);
  await interaction.showModal(modal);
}

// ---------------------------------------------------------------------------
// Публикация объявления
// ---------------------------------------------------------------------------
function deleteButton(data, authorId) {
  return new ButtonBuilder()
    .setCustomId(`search:delete:${authorId}`)
    .setEmoji(String(data.deleteButton?.emoji || FALLBACK.deleteButton.emoji).slice(0, 80))
    .setStyle(ButtonStyle.Danger);
}

function publicationView(interaction, values = {}) {
  const data = read();
  const user = values.user || interaction.user;
  const roleId = String(data.roleId || '').trim();
  const activity = String(values.activity || '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
  const voice = String(values.voice || '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
  const people = String(values.people || '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();

  const placeholders = {
    member: user?.id ? `<@${user.id}>` : '',
    activity,
    voice,
    people,
    role: roleId ? `<@&${roleId}>` : '',
    username: user?.username || '',
    displayName: interaction.member?.displayName || user?.username || '',
  };

  const content = emojis
    .resolve(
      fillTemplate(
        data.publication?.content ?? FALLBACK.publication.content,
        placeholders
      )
    )
    .slice(0, 2000);

  const text = emojis
    .resolve(
      fillTemplate(data.publication?.text ?? FALLBACK.publication.text, placeholders)
    )
    .slice(0, 4096);

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setDescription(text || FALLBACK.publication.text);

  // Большая аватарка (миниатюра) — аватарка того, кто создал объявление.
  const avatar = avatars.userAvatarUrl(user);
  if (avatar) embed.setThumbnail(avatar);

  const banner = publicationImageUrl(data);
  if (banner) embed.setImage(banner);

  const payload = {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        createButton(data.button?.label),
        deleteButton(data, user.id)
      ),
    ],
    allowedMentions: { parse: [], repliedUser: false },
  };

  if (content) payload.content = content;
  if (roleId) payload.allowedMentions.roles = [roleId];

  return payload;
}

async function submitPost(interaction) {
  const data = read();
  const activity = interaction.fields.getTextInputValue('search_activity').trim();
  const voice = interaction.fields.getTextInputValue('search_voice').trim();
  const people = interaction.fields.getTextInputValue('search_people').trim();

  if (!activity) {
    await interaction.reply({
      content: emojis
        .resolve(String(data.emptyText || FALLBACK.emptyText))
        .slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!voice || !people) {
    await interaction.reply({
      content: 'Заполни все поля объявления.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Сообщение с «➕» запоминаем до deferUpdate — потом interaction.message пустеет
  const sourceMessage = interaction.message ?? null;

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
    // Свежие данные автора, чтобы не поймать устаревший хеш аватарки из кэша.
    const freshUser = await avatars.freshUser(interaction.client, interaction.user);
    const payload = publicationView(interaction, {
      activity,
      voice,
      people,
      user: freshUser,
    });

    if (sourceMessage?.reply) {
      await sourceMessage.reply(payload);
    } else {
      await interaction.channel.send(payload);
    }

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
// Удаление объявления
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
  SEARCH_PATH,
  read,
  mainView,
  openModal,
  submitPost,
  deletePost,
  canModerate,
};
