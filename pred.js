'use strict';

// Предупреждения (/пред) — порт команды «Пред» из JuniperBot.
//
// Всё оформление лежит в pred.json и перечитывается на лету:
//   /пред -> карточка с кнопкой «➕»;
//   «➕»  -> окно: участник, глава, пункт, кол-во предупреждений за акт, акт;
//   отправка -> предупреждение публикуется ответом на сообщение с «➕»;
//   «🗑️» -> удаление предупреждения (только администраторы и роли из pred.json).
//
// Пользоваться командой и кнопкой могут администраторы по правам,
// владелец сервера и роли из moderatorRoles.

const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  LabelBuilder,
  UserSelectMenuBuilder,
  StringSelectMenuBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');

const emojis = require('./emojis');

const PRED_PATH = path.join(__dirname, 'pred.json');
const DEFAULT_COLOR = 0x262b64;
// Цвет рамки отказа в действии: 134 53 53
const DENIED_COLOR = 0x863535;

const FALLBACK = {
  color: '38 43 100',
  author: '𝄢 SLENDYWING 𝄢',
  main: { text: '## ༻ 🛡️ │ ВЫДАЧА ПРЕДУПРЕЖДЕНИЙ' },
  button: { label: '➕' },
  deleteButton: { emoji: '🗑️' },
  modal: {
    title: 'Выдача предупреждений',
    memberLabel: 'Участник',
    pointLabel: 'Пункт',
    ruleLabel: 'Правило',
    countLabel: 'Кол-во предупреждений за акт',
    actLabel: 'Акт',
  },
  publication: {
    content: '### ༻❗│ {member}',
    author: '༻❗│ Предупреждение',
    description:
      '*𝄢 🛡️ │ Модератор: {moderator}*\n\n' +
      '𝄢│ Участник: **{member}**\n' +
      '𝄢│ Пункт: **{point}**\n' +
      '𝄢│ Правило: **{rule}**\n' +
      '𝄢│ Кол-во предупреждений: **{count} /3**\n' +
      '𝄢│ АКТ: **{act}**',
  },
  moderatorRoles: [],
  deniedText: '## ༻ ❌ │ Действие невозможно',
};

let cached = null;
let cachedMtimeMs = -1;

function read() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(PRED_PATH).mtimeMs;
  } catch {
    return FALLBACK;
  }

  if (cached && mtimeMs === cachedMtimeMs) return cached;

  try {
    const data = JSON.parse(fs.readFileSync(PRED_PATH, 'utf8'));
    if (!data || typeof data !== 'object' || !data.main) throw new Error('нет поля main');
    cached = data;
    cachedMtimeMs = mtimeMs;
    return data;
  } catch (err) {
    console.log(`  [!] pred.json не прочитан (${err.message}), использую предыдущие тексты.`);
    return cached || FALLBACK;
  }
}

// ---------------------------------------------------------------------------
// Пункты и правила из раздела «ПРАВИЛА» навигации (content.json)
// ---------------------------------------------------------------------------
// В тексте правил пункты выглядят как «## 𝄢│1.1. ПРАВИЛА ЧАТОВ:»,
// а сами правила — как «> ### 𝄢 1 │ ...».
const CONTENT_PATH = path.join(__dirname, 'content.json');
const POINT_LINE = /^##\s*.*?│\s*(\d+\.\d+)\.?\s*(.*)$/;
const RULE_LINE = /^>\s*###\s*.*?(\d+)\s*│\s*(.+)$/;
const OPTIONS_PER_SELECT = 25;

let rulesCached = null;
let rulesMtimeMs = -1;

function parseRules(text) {
  const points = [];
  let current = null;

  for (const line of String(text || '').split(/\r?\n/)) {
    const pointMatch = line.match(POINT_LINE);
    if (pointMatch) {
      const value = pointMatch[1];
      const title = pointMatch[2].replace(/:\s*$/, '').trim();
      current = {
        value,
        label: `${value}. ${title}`.trim(),
        rules: [],
      };
      points.push(current);
      continue;
    }

    const ruleMatch = line.match(RULE_LINE);
    if (ruleMatch && current) {
      current.rules.push({
        number: ruleMatch[1],
        text: ruleMatch[2].trim(),
        value: ruleMatch[1],
      });
    }
  }

  return points.filter((point) => point.rules.length);
}

function readRules() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(CONTENT_PATH).mtimeMs;
  } catch {
    return rulesCached || [];
  }

  if (rulesCached && mtimeMs === rulesMtimeMs) return rulesCached;

  try {
    const data = JSON.parse(fs.readFileSync(CONTENT_PATH, 'utf8'));
    rulesCached = parseRules(data?.sections?.rules?.text || '');
    rulesMtimeMs = mtimeMs;
  } catch (err) {
    console.log(`  [!] content.json не прочитан (${err.message}), список правил пуст.`);
  }

  return rulesCached || [];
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

// {member}, {moderator}, {point}, {rule}, {ruleText}, {count}, {act}
function fillTemplate(template, values) {
  return String(template || '').replace(
    /\{(member|moderator|point|rule|ruleText|count|act)\}/g,
    (whole, key) => (values[key] == null ? '' : String(values[key]))
  );
}

// Выдавать предупреждения могут администраторы по правам, владелец сервера
// и роли из pred.json
function canModerate(interaction, data) {
  const member = interaction.member;

  if (member?.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (interaction.guild && interaction.guild.ownerId === interaction.user?.id) return true;

  return (
    Array.isArray(data.moderatorRoles) &&
    data.moderatorRoles.some((id) => member?.roles?.cache?.has(id))
  );
}

// «Действие невозможно» — в рамке, чтобы отказ выглядел аккуратно
function deniedView(data) {
  const text = emojis
    .resolve(String(data.deniedText || FALLBACK.deniedText))
    .trim()
    .slice(0, 2000);

  return {
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    components: [
      new ContainerBuilder()
        .setAccentColor(DENIED_COLOR)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(text || FALLBACK.deniedText)
        ),
    ],
  };
}

function createButton(data) {
  const label = String(data.button?.label || '➕').slice(0, 80) || '➕';
  return new ButtonBuilder().setCustomId('predcreate').setLabel(label).setStyle(ButtonStyle.Secondary);
}

function deleteButton(data) {
  const value = String(data.deleteButton?.emoji || '🗑️').trim() || '🗑️';
  const button = new ButtonBuilder().setCustomId('preddelete').setStyle(ButtonStyle.Secondary);

  const parsed = emojis.forButton(value);
  if (parsed) button.setEmoji(parsed);
  else button.setLabel(value.slice(0, 80) || 'Удалить');

  return button;
}

// ---------------------------------------------------------------------------
// Главная карточка
// ---------------------------------------------------------------------------
function mainView(interaction) {
  const data = read();
  const icon = interaction.guild?.iconURL({ size: 256 }) ?? undefined;

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor({
      name: data.author || FALLBACK.author,
      iconURL: icon,
    })
    .setDescription(emojis.resolve(String(data.main?.text || FALLBACK.main.text)));

  // Аватарка SW — миниатюра справа
  if (icon) embed.setThumbnail(icon);

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(createButton(data))],
  };
}

// ---------------------------------------------------------------------------
// Окно выдачи предупреждения
// ---------------------------------------------------------------------------
// Список чисел для «Кол-во предупреждений» (1–3) и «Акт» (1–2)
function numberSelect(customId, label, values) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      values.map((value) => ({ label: value, value }))
    );

  return new LabelBuilder()
    .setLabel(String(label).slice(0, 45))
    .setStringSelectMenuComponent(select);
}

// Номера правил для списка в окне: 1…max. В описании — в каких пунктах есть.
function ruleNumberOptions(points) {
  const numbers = [
    ...new Set(points.flatMap((point) => point.rules.map((rule) => Number(rule.number)))),
  ]
    .filter((number) => Number.isFinite(number) && number > 0)
    .sort((a, b) => a - b)
    .slice(0, OPTIONS_PER_SELECT);

  return numbers.map((number) => {
    const where = points
      .filter((point) => point.rules.some((rule) => Number(rule.number) === number))
      .map((point) => point.value);

    return {
      label: String(number),
      description: `Пункты: ${where.join(', ')}`.slice(0, 100),
      value: String(number),
    };
  });
}

async function openModal(interaction) {
  const data = read();

  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  const points = readRules();
  const cardId = interaction.message?.id || '';

  if (!points.length) {
    await interaction.reply({
      content: 'Список правил пуст — заполни раздел «ПРАВИЛА» в навигации.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const modalData = data.modal || {};
  const label = (key) => String(modalData[key] || FALLBACK.modal[key]).slice(0, 45);

  const pointSelect = new StringSelectMenuBuilder()
    .setCustomId('pred_point')
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      points.slice(0, OPTIONS_PER_SELECT).map((point) => ({
        label: point.label.slice(0, 100),
        value: point.value,
      }))
    );

  const ruleSelect = new StringSelectMenuBuilder()
    .setCustomId('pred_rule')
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(ruleNumberOptions(points));

  const modal = new ModalBuilder()
    // id сообщения с «➕» переносим в окно, чтобы ответить именно на него
    .setCustomId(`predmodal:${cardId}`)
    .setTitle(label('title'));

  modal.addComponents(
    new LabelBuilder()
      .setLabel(label('memberLabel'))
      .setUserSelectMenuComponent(
        new UserSelectMenuBuilder()
          .setCustomId('pred_member')
          .setMinValues(1)
          .setMaxValues(1)
      ),
    new LabelBuilder()
      .setLabel(label('pointLabel'))
      .setStringSelectMenuComponent(pointSelect),
    new LabelBuilder()
      .setLabel(label('ruleLabel'))
      .setStringSelectMenuComponent(ruleSelect),
    numberSelect('pred_count', label('countLabel'), ['1', '2', '3']),
    numberSelect('pred_act', label('actLabel'), ['1', '2'])
  );

  await interaction.showModal(modal);
}

// ---------------------------------------------------------------------------
// Публикация предупреждения — ответом на сообщение с «➕»
// ---------------------------------------------------------------------------
function publicationView(interaction, values) {
  const data = read();
  const icon = interaction.guild?.iconURL({ size: 256 }) ?? undefined;
  const publication = data.publication || FALLBACK.publication;

  const content = fillTemplate(publication.content || FALLBACK.publication.content, values);
  const description = fillTemplate(
    publication.description || FALLBACK.publication.description,
    values
  );

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor({ name: publication.author || FALLBACK.publication.author })
    .setDescription(emojis.resolve(description).slice(0, 4096));

  // Аватарка SW — миниатюра справа
  if (icon) embed.setThumbnail(icon);

  return {
    content: emojis.resolve(content).slice(0, 2000),
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(createButton(data), deleteButton(data))],
    allowedMentions: { users: [values.memberId], repliedUser: false },
  };
}

async function submitPred(interaction) {
  const data = read();

  // Окно могли оставить открытым после снятия роли — проверяем ещё раз
  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  // id окна: predmodal:<карточка>
  const customId = String(interaction.customId || '');
  const cardId = customId.startsWith('predmodal:') ? customId.slice('predmodal:'.length) : '';

  let user = null;
  try {
    user = interaction.fields.getSelectedUsers('pred_member')?.first() ?? null;
  } catch {
    user = null;
  }

  const selectValue = (id) => {
    try {
      return String(interaction.fields.getStringSelectValues(id)?.[0] || '').trim();
    } catch {
      return '';
    }
  };

  const pointValue = selectValue('pred_point');
  const ruleValue = selectValue('pred_rule');
  const countRaw = selectValue('pred_count');
  const act = selectValue('pred_act');

  if (!user) {
    await interaction.reply({
      content: 'Выбери участника.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const point = readRules().find((item) => item.value === pointValue);
  if (!point) {
    await interaction.reply({
      content: 'Выбери пункт из списка.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const rule = point.rules.find((item) => item.value === ruleValue);
  if (!rule) {
    const available = point.rules.map((item) => item.number).join(', ');
    await interaction.reply({
      content: `В пункте ${point.value} нет правила ${ruleValue || '—'}. Доступны: ${available}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!['1', '2', '3'].includes(countRaw) || !['1', '2'].includes(act)) {
    await interaction.reply({
      content: 'Выбери кол-во предупреждений (1–3) и акт (1–2).',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const count = Number.parseInt(countRaw, 10);

  // Сообщение с «➕» ищем по id из окна: после выбора пункта и правила
  // interaction.message указывает на эфемерный список, а не на карточку
  let source = null;
  if (cardId) {
    try {
      source = await interaction.channel.messages.fetch(cardId);
    } catch {
      source = null;
    }
  }

  // Подтверждаем окно без «SlendyWing думает» — просто закрываем его
  let usedReply = false;
  try {
    await interaction.deferUpdate();
  } catch {
    usedReply = true;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  try {
    const payload = publicationView(interaction, {
      memberId: user.id,
      member: `<@${user.id}>`,
      moderator: interaction.user?.id ? `<@${interaction.user.id}>` : '—',
      point: point.value,
      rule: rule.number,
      ruleText: rule.text,
      count: String(count),
      act,
    });

    // Публикуем ответом на сообщение с «➕» (как в проверке достижений)
    if (source?.reply) {
      try {
        await source.reply(payload);
      } catch (err) {
        console.log(`  [!] Не удалось ответить на сообщение с «➕»: ${err.message}`);
        await interaction.channel.send(payload);
      }
    } else {
      await interaction.channel.send(payload);
    }

    if (usedReply) await interaction.deleteReply().catch(() => {});
  } catch (err) {
    console.log(`  [!] Не удалось опубликовать предупреждение: ${err.message}`);
    await interaction
      .followUp({
        content: `Не удалось опубликовать: ${err.message}`,
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Удаление предупреждения
// ---------------------------------------------------------------------------
async function deletePost(interaction) {
  const data = read();

  // Удалять могут только администраторы и модераторы из pred.json
  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  // Без текста: подтверждаем нажатие и удаляем само сообщение
  await interaction.deferUpdate();
  await interaction.message.delete().catch(() => {});
}

module.exports = {
  PRED_PATH,
  mainView,
  openModal,
  submitPred,
  deletePost,
  canModerate,
  deniedView,
  read,
  readRules,
};
