'use strict';

// Предупреждения (/пред) — порт команды «Пред» из JuniperBot.
//
// Всё оформление лежит в pred.json и перечитывается на лету:
//   /пред -> карточка с кнопкой «➕»;
//   «➕»  -> список пунктов правил, затем список правил выбранного пункта,
//            затем окно: участник, кол-во предупреждений за акт, акт;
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
  TextInputBuilder,
  TextInputStyle,
  ContainerBuilder,
  TextDisplayBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');

const emojis = require('./emojis');
const avatars = require('./avatar');

const PRED_PATH = path.join(__dirname, 'pred.json');
const DEFAULT_COLOR = 0x262b64;
// Цвет рамки отказа в действии: 134 53 53
const DENIED_COLOR = 0x863535;
// Цвет рамки выпуска из гулага: 38 50 100
const RELEASE_COLOR = 0x263264;

const FALLBACK = {
  color: '38 43 100',
  author: '𝄢 SLENDYWING 𝄢',
  main: { text: '## ༻ 🛡️ │ ВЫДАЧА ПРЕДУПРЕЖДЕНИЙ' },
  button: { label: '➕' },
  deleteButton: { emoji: '🗑️' },
  modal: {
    title: 'Выдача предупреждений',
    memberLabel: 'Участник',
    pointLabel: 'Выбери пункт',
    ruleLabel: 'Выбери правило',
    countLabel: 'Кол-во предупреждений за акт',
    actLabel: 'Акт',
    muteLabel: 'Выдача мута (необязательно)',
    gulagLabel: 'Посадить в гулаг?',
  },
  publication: {
    content: '### ༻❗│ {member}',
    author: '༻❗│ Предупреждение',
    description:
      '*𝄢 🛡️ │ Модератор: {moderator}*\n\n' +
      '𝄢│ Участник: **{member}**\n' +
      '𝄢│ Пункт: **{point}**\n' +
      '𝄢│ Правило: **{rule}**\n' +
      '𝄢│ Кол-во предупреждений: **{count}/3**\n' +
      '𝄢│ АКТ: **{act}**\n' +
      '𝄢│ Тайм-аут: **{mute}**\n' +
      '𝄢│ Посадили в гулаг: {gulag}',
  },
  // Гулаг: снимаем роль участника и выдаём роль нарушителя.
  // Кнопка «Выпустить с гулага» возвращает роли обратно.
  gulag: {
    memberRoleId: '1294389779022221433',
    violatorRoleId: '1563532837456584824',
    buttonLabel: '𝄢🔒│Выпустить с гулага',
    releaseText: '## ༻ 🔓 │ Участник {member} был выпущен из гулага',
    optionLabel: 'Да',
    yesText: 'Да',
    noText: 'Нет',
  },
  // Мут: максимум и подсказка в поле ввода
  mute: {
    maxHours: 168,
    placeholder:
      'Необязательно. Пример: 1ч 30м (максимум {max} часов, или-же 7 дней)',
  },
  // Цвета рамок: отказ, выпуск из гулага, подтверждение
  colors: {
    denied: '134 53 53',
    release: '38 50 100',
    confirm: '38 43 100',
  },
  // Тексты ошибок и подсказок
  errors: {
    listEmpty: 'Список правил пуст — заполни раздел «ПРАВИЛА» в навигации.',
    rulesUpdated: 'Список правил обновился, нажми «➕» ещё раз.',
    noMember: 'Выбери участника.',
    badCountAct: 'Выбери кол-во предупреждений (1–5) и акт (1–2).',
    muteRequired: 'Укажи мут — без него предупреждение не выдаётся.',
    muteFormat:
      'Мут не понял. Напиши так: 30м, 1ч, 1ч 30м. Максимум — {max} часов (7 дней).',
    muteTooLong: 'Максимальный мут — {max} часов (7 дней).',
    noTarget: 'Не нашёл участника на сервере — наказание не выдано.',
    dmFailed:
      'Не удалось отправить ЛС участнику — возможно, у него закрыты личные сообщения.',
  },
  // Размут: кнопка на публикации и текст после снятия тайм-аута
  unmute: {
    buttonLabel: '༻ 🤐 │ Размутить',
    doneText: '## ༻ 🔈 │ Участник {member} был размучен',
  },
  // Окно подтверждения перед размутом и выпуском из гулага
  confirm: {
    title: '## ༻ ❓ │ Подтверждение',
    unmuteText: 'Размутить {member}?',
    gulagText: 'Выпустить {member} из гулага?',
    okLabel: '༻ ✅ │ Подтвердить',
  },
  // Личные сообщения участнику о наказании
  dm: {
    // Пред без мута: только правило и модератор, ни слова про тайм-аут
    warning:
      '# > ༻Вам выдали предупреждение на сервере SlendyWing:\n' +
      '## - ༻ │Вы нарушили правило: *{ruleText}*\n' +
      '## - ༻ │Выдано предупреждение модератором: {moderator}',
    mute:
      '# > ༻Вы были замучены на сервере SlendyWing:\n' +
      '## - ༻ │Вы нарушили правило: *{ruleText}*\n' +
      '## - ༻ │Были замучены модератором: {moderator}\n\n' +
      '# - ༻ Ваш мут пройдёт через ||*{expires}*||',
    muteGulag:
      '# > ༻Вас замутили + посадили в гулаг на сервере SlendyWing:\n' +
      '## - ༻ │Вы нарушили правило: *{ruleText}*\n' +
      '## - ༻ │Были замучены модератором: {moderator}\n\n' +
      '# - ༻ Ваш мут пройдёт через ||*{expires}*||',
    gulag:
      '# > ༻Вас посадили в гулаг на сервере SlendyWing:\n' +
      '## - ༻ │ Похоже, вы нарушили последнее правило в первом акте нарушений, и вас посадили в гулаг на 7 дней.\n' +
      '## - ༻ │ Модератор: {moderator}\n' +
      '## - ༻ │ Правило которое вы нарушили: *{ruleText}*',
    unmuted: '# 𝄢 ✅ │Вы были досрочно размучены.',
    muteExpired: '# 𝄢 ✅ │Время наказания истекло, в след не повторяйте своих ошибок.',
    gulagReleased: '# 𝄢 ✅ │Вас выпустили из гулага.',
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
// В тексте правил пункты выглядят как «## 𝄢│1.1. ПРАВИЛА ЧАТОВ:» или
// «## 1.1. ПРАВИЛА ЧАТОВ:» (без декоративного префикса),
// а сами правила — как «> ### 𝄢 1 │ ...».
const CONTENT_PATH = path.join(__dirname, 'content.json');
const POINT_LINE = /^##\s*(?:.*?│\s*)?(\d+\.\d+)\.?\s*(.*)$/;
const RULE_LINE = /^>?\s*###\s*.*?(\d+)\s*│\s*(.+)$/;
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

// Обрезает строку до лимита Discord и ставит многоточие, чтобы текст
// не обрывался посреди слова.
function clip(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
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

// {member}, {moderator}, {point}, {rule}, {ruleText}, {count}, {act}, {max}
function fillTemplate(template, values) {
  return String(template || '').replace(
    /\{(member|moderator|point|rule|ruleText|count|act|mute|gulag|expires|max)\}/g,
    (whole, key) => (values[key] == null ? '' : String(values[key]))
  );
}

// Настройки из pred.json с запасными значениями из FALLBACK
function configOf(data, section) {
  return { ...(FALLBACK[section] || {}), ...((data && data[section]) || {}) };
}

// Максимум мута берётся из pred.json (mute.maxHours)
function muteHours(data) {
  const value = Number((data?.mute || FALLBACK.mute).maxHours);
  return Number.isFinite(value) && value > 0 ? value : FALLBACK.mute.maxHours;
}

function muteMaxMs(data) {
  return Math.round(muteHours(data) * 60 * 60 * 1000);
}

// Текст ошибки из pred.json:errors с подстановкой {max}
function errorText(data, key, values = {}) {
  const messages = configOf(data, 'errors');
  return fillTemplate(messages[key] || FALLBACK.errors[key] || '', {
    max: muteHours(data),
    ...values,
  });
}

// Цвета рамок из pred.json:colors
function deniedColor(data) {
  return parseColor(data?.colors?.denied, DENIED_COLOR);
}

function releaseColor(data) {
  return parseColor(data?.colors?.release, RELEASE_COLOR);
}

function confirmColor(data) {
  return parseColor(data?.colors?.confirm, DEFAULT_COLOR);
}

// Личные сообщения участнику: отдельно о предупреждении (без мута),
// о муте, гулаге или общее при муте + гулаге.
// Без мута шлём только предупреждение (с упоминанием модератора) или гулаг, если он выдан.
// Каждое приходит в рамке (Components V2) цветом из «Цвет рамки» pred.json.
async function sendPunishmentDm(data, values) {
  const dm = { ...FALLBACK.dm, ...(data.dm || {}) };
  const hasMute = values.muteMs !== null && values.muteMs !== undefined;
  const messages = [];
  const placeholders = {
    ruleText: values.ruleText,
    moderator: values.moderator,
    expires: hasMute
      ? `<t:${Math.floor((Date.now() + values.muteMs) / 1000)}:F>`
      : '',
  };

  if (hasMute && values.gulag) {
    messages.push(fillTemplate(dm.muteGulag || FALLBACK.dm.muteGulag, placeholders));
  } else if (hasMute) {
    messages.push(fillTemplate(dm.mute || FALLBACK.dm.mute, placeholders));
  } else if (values.gulag) {
    messages.push(fillTemplate(dm.gulag || FALLBACK.dm.gulag, placeholders));
  } else {
    messages.push(fillTemplate(dm.warning || FALLBACK.dm.warning, placeholders));
  }

  let failed = false;
  for (const message of messages) {
    const content = emojis.resolve(String(message || '').trim()).slice(0, 2000);
    if (!content) continue;

    try {
      await values.user.send({
        flags: MessageFlags.IsComponentsV2,
        components: [
          new ContainerBuilder()
            .setAccentColor(parseColor(data.color))
            .addTextDisplayComponents(
              new TextDisplayBuilder().setContent(content)
            ),
        ],
      });
    } catch {
      failed = true;
    }
  }

  return failed;
}

// Короткое уведомление в ЛС в рамке — как уведомления в командах:
// досрочный размут, окончание мута, выпуск из гулага.
async function sendNoticeDm(data, user, template) {
  if (!user?.send) return false;

  try {
    const content = emojis.resolve(String(template || '').trim()).slice(0, 2000);
    if (!content) return true;

    await user.send({
      flags: MessageFlags.IsComponentsV2,
      components: [
        new ContainerBuilder()
          .setAccentColor(releaseColor(data))
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(content)
          ),
      ],
    });
    return true;
  } catch (err) {
    console.log(`  [!] Не удалось отправить ЛС участнику: ${err.message}`);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Уведомление об окончании мута
// ---------------------------------------------------------------------------
// Тайм-аут снимает сам Discord, поэтому окончание отслеживаем по таймеру.
// Активные муты храним в файле, чтобы пережить перезапуск процесса.
const MUTE_STATE_PATH =
  process.env.PRED_MUTES_PATH || path.join(__dirname, 'pred-mutes.json');
const EXPIRE_GRACE_MS = Number(process.env.PRED_EXPIRE_GRACE_MS) || 2000;

let discordClient = null;
// «гильдия:участник» -> { guildId, memberId, expiresAt, timer }
const pendingMutes = new Map();

function setClient(client) {
  discordClient = client;
}

function muteKey(guildId, memberId) {
  return `${guildId}:${memberId}`;
}

function saveMuteState() {
  try {
    const list = [...pendingMutes.values()].map(({ guildId, memberId, expiresAt }) => ({
      guildId,
      memberId,
      expiresAt,
    }));

    if (!list.length) {
      try {
        fs.unlinkSync(MUTE_STATE_PATH);
      } catch {}
      return;
    }

    fs.writeFileSync(MUTE_STATE_PATH, JSON.stringify(list, null, 2) + '\n', 'utf8');
  } catch (err) {
    console.log(`  [!] Не удалось сохранить список мута: ${err.message}`);
  }
}

// Мут закончился — пишем участнику в ЛС. Если тайм-аут продлили,
// ждём новую дату окончания.
async function notifyMuteExpired(key) {
  const entry = pendingMutes.get(key);
  if (!entry) return;

  pendingMutes.delete(key);
  saveMuteState();

  let member = null;
  let guild = discordClient?.guilds?.cache?.get(entry.guildId) || null;
  if (!guild && discordClient?.guilds?.fetch) {
    try {
      guild = await discordClient.guilds.fetch(entry.guildId);
    } catch {
      guild = null;
    }
  }
  if (guild) {
    try {
      member = await guild.members.fetch(entry.memberId);
    } catch {
      member = null;
    }
  }

  const until = Number(member?.communicationDisabledUntilTimestamp || 0);
  if (member && until && until > Date.now()) {
    scheduleMuteExpiry({ guildId: entry.guildId, memberId: entry.memberId, expiresAt: until });
    return;
  }

  const data = read();
  const template = data.dm?.muteExpired || FALLBACK.dm.muteExpired;
  let user = member?.user || null;
  if (!user && discordClient?.users?.fetch) {
    try {
      user = await discordClient.users.fetch(entry.memberId);
    } catch {
      user = null;
    }
  }
  if (!user) {
    console.log(`  [!] Не найден участник ${entry.memberId} для ЛС об окончании мута.`);
    return;
  }

  await sendNoticeDm(data, user, fillTemplate(template, {}));
}

function scheduleMuteExpiry({ guildId, memberId, expiresAt }) {
  if (!guildId || !memberId || !Number.isFinite(expiresAt)) return;

  const key = muteKey(guildId, memberId);
  const previous = pendingMutes.get(key);
  if (previous?.timer) clearTimeout(previous.timer);

  const entry = { guildId, memberId, expiresAt, timer: null };
  const delay = Math.max(0, expiresAt + EXPIRE_GRACE_MS - Date.now());
  entry.timer = setTimeout(() => {
    if (pendingMutes.get(key) !== entry) return;
    notifyMuteExpired(key).catch((err) => {
      console.log(`  [!] Ошибка уведомления об окончании мута: ${err.message}`);
    });
  }, delay);
  entry.timer.unref?.();

  pendingMutes.set(key, entry);
  saveMuteState();
}

function clearMuteExpiry(guildId, memberId) {
  if (!guildId || !memberId) return;

  const key = muteKey(guildId, memberId);
  const entry = pendingMutes.get(key);
  if (!entry) return;

  if (entry.timer) clearTimeout(entry.timer);
  pendingMutes.delete(key);
  saveMuteState();
}

// После перезапуска заново ставим таймеры для сохранённых мутов.
function resumeMuteTimers() {
  let list = [];
  try {
    if (!fs.existsSync(MUTE_STATE_PATH)) return;
    list = JSON.parse(fs.readFileSync(MUTE_STATE_PATH, 'utf8'));
  } catch (err) {
    console.log(`  [!] Список мута не прочитан: ${err.message}`);
    return;
  }
  if (!Array.isArray(list)) return;

  for (const item of list) {
    const guildId = String(item?.guildId || '');
    const memberId = String(item?.memberId || '');
    const expiresAt = Number(item?.expiresAt);
    if (!guildId || !memberId || !Number.isFinite(expiresAt)) continue;
    scheduleMuteExpiry({ guildId, memberId, expiresAt });
  }
}

// Мут: «1ч», «30м», «1ч 30м», «1 час 30 минут», «7 дней».
// Максимум берётся из pred.json (по умолчанию 168 часов = 7 дней).

function parseMute(value) {
  const text = String(value || '').trim().toLowerCase().replace(',', '.');
  if (!text) return null;

  const days = text.match(/(\d+(?:\.\d+)?)\s*(?:д|день|дня|дней|d)/);
  const hours = text.match(/(\d+(?:\.\d+)?)\s*(?:ч|час|часа|часов|h)/);
  const minutes = text.match(/(\d+(?:\.\d+)?)\s*(?:м|мин|минута|минуты|минут|m)/);
  if (!days && !hours && !minutes) return Number.NaN;

  const d = days ? Number.parseFloat(days[1]) : 0;
  const h = hours ? Number.parseFloat(hours[1]) : 0;
  const m = minutes ? Number.parseFloat(minutes[1]) : 0;
  const ms = Math.round((((d * 24 + h) * 60) + m) * 60 * 1000);
  return ms > 0 ? ms : Number.NaN;
}

// «1ч 30м» → «1 час 30 минут» — так мут показывается в таблице
function formatMuteDuration(ms) {
  const totalMinutes = Math.max(0, Math.round(Number(ms || 0) / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  const plural = (n, one, few, many) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  };

  const parts = [];
  if (days) parts.push(`${days} ${plural(days, 'день', 'дня', 'дней')}`);
  if (hours) parts.push(`${hours} ${plural(hours, 'час', 'часа', 'часов')}`);
  if (minutes) parts.push(`${minutes} ${plural(minutes, 'минута', 'минуты', 'минут')}`);

  return parts.join(' ') || '0 минут';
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

// Короткое сообщение в рамке — для отказов, ошибок и выпуска из гулага
function noticeView(text, color) {
  const content = emojis.resolve(String(text || '')).trim().slice(0, 2000);

  return {
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    components: [
      new ContainerBuilder()
        .setAccentColor(color)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(content)
        ),
    ],
  };
}

// «Действие невозможно» — в рамке, чтобы отказ выглядел аккуратно
function deniedView(data) {
  const text = emojis
    .resolve(String(data.deniedText || FALLBACK.deniedText))
    .trim()
    .slice(0, 2000);

  return noticeView(text || FALLBACK.deniedText, deniedColor(data));
}

// Ошибка: заголовок «Действие невозможно» + причина
function errorView(data, reason) {
  const title = String(data.deniedText || FALLBACK.deniedText).trim();
  const text = reason ? `${title}\n\n${reason}` : title;
  return noticeView(text, deniedColor(data));
}

// Выпуск из гулага: та же рамка, но с синим акцентом
function releaseView(data, memberId) {
  const template =
    data.gulag?.releaseText || FALLBACK.gulag.releaseText;
  const text = fillTemplate(template, { member: `<@${memberId}>` });
  return noticeView(text, releaseColor(data));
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
  const icon = avatars.thumbnail(interaction);

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor({
      name: data.author || FALLBACK.author,
      iconURL: avatars.authorIcon(interaction),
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
// Список чисел для «Кол-во предупреждений» (1–5) и «Акт» (1–2)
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

// ---------------------------------------------------------------------------
// Выбор пункта и правила: как в проверке достижений —
// сначала список пунктов, потом список правил выбранного пункта
// ---------------------------------------------------------------------------
async function openPointMenu(interaction) {
  const data = read();

  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  const points = readRules();
  const cardId = interaction.message?.id || '';

  if (!points.length) {
    await interaction.reply(errorView(data, errorText(data, 'listEmpty')));
    return;
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(`predpoint:${cardId}`)
    .setPlaceholder(clip(data.modal?.pointLabel || FALLBACK.modal.pointLabel, 150))
    .addOptions(
      points.slice(0, OPTIONS_PER_SELECT).map((point) => ({
        label: clip(point.label, 100),
        value: point.value,
      }))
    );

  await interaction.reply({
    components: [new ActionRowBuilder().addComponents(select)],
    flags: MessageFlags.Ephemeral,
  });
}

// Выбрали пункт (1.0, 1.1, …) — показываем правила этого пункта
async function pickPoint(interaction) {
  const data = read();
  const cardId = interaction.customId.slice('predpoint:'.length);
  const pointValue = interaction.values?.[0] || '';
  const point = readRules().find((item) => item.value === pointValue);

  if (!point) {
    await interaction.reply(errorView(data, errorText(data, 'rulesUpdated')));
    return;
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(`predrule:${cardId};${point.value}`)
    .setPlaceholder(clip(data.modal?.ruleLabel || FALLBACK.modal.ruleLabel, 150))
    .addOptions(
      point.rules.slice(0, OPTIONS_PER_SELECT).map((rule, index) => ({
        // В подписи — номер и текст правила, чтобы было видно, что выбираешь
        label: clip(`${rule.number} │ ${rule.text}`, 100),
        value: String(index),
      }))
    );

  await interaction.update({
    components: [new ActionRowBuilder().addComponents(select)],
  });
}

// Выбрали правило — открываем окно с участником, кол-вом и актом
async function pickRule(interaction) {
  const data = read();
  const parts = interaction.customId.split(';');
  const cardId = parts[0].slice('predrule:'.length);
  const pointValue = parts[1] || '';
  const index = Number.parseInt(interaction.values?.[0] || '', 10);

  const point = readRules().find((item) => item.value === pointValue);
  const rule = Number.isInteger(index) ? point?.rules[index] : null;

  if (!point || !rule) {
    await interaction.reply(errorView(data, errorText(data, 'rulesUpdated')));
    return;
  }

  const modalData = data.modal || {};
  const label = (key) => String(modalData[key] || FALLBACK.modal[key]).slice(0, 45);

  const modal = new ModalBuilder()
    // id карточки, пункт и индекс правила переносим в окно, чтобы не потерять их
    .setCustomId(`predmodal:${cardId};${point.value};${index}`)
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
    numberSelect('pred_count', label('countLabel'), ['1', '2', '3', '4', '5']),
    numberSelect('pred_act', label('actLabel'), ['1', '2']),
    // Мут необязателен: пустое поле — предупреждение без тайм-аута
    new LabelBuilder()
      .setLabel(label('muteLabel'))
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('pred_mute')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(100)
          .setPlaceholder(
            fillTemplate(configOf(data, 'mute').placeholder, {
              max: muteHours(data),
            }).slice(0, 100)
          )
      ),
    // Гулаг не обязателен: «Да» снимает роль участника и выдаёт роль нарушителя.
    // Без выбора — не сажаем, поэтому вариант «Нет» не нужен.
    new LabelBuilder()
      .setLabel(label('gulagLabel'))
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId('pred_gulag')
          .setMinValues(0)
          .setMaxValues(1)
          .setRequired(false)
          .addOptions({
            label: buttonLabel(configOf(data, 'gulag').optionLabel, 'Да'),
            value: 'yes',
          })
      )
  );

  await interaction.showModal(modal);
}

function buttonLabel(value, fallback) {
  return String(value || fallback).slice(0, 80) || fallback;
}

// Кнопка «Выпустить с гулага» — появляется на публикации, если участника посадили
function releaseButton(data, memberId) {
  return new ButtonBuilder()
    .setCustomId(`predungulag:${memberId}`)
    .setLabel(buttonLabel(data.gulag?.buttonLabel, FALLBACK.gulag.buttonLabel))
    .setStyle(ButtonStyle.Secondary);
}

// Кнопка «Размутить» — на публикации, только если мут был выдан
function unmuteButton(data, memberId) {
  return new ButtonBuilder()
    .setCustomId(`predunmute:${memberId}`)
    .setLabel(buttonLabel(data.unmute?.buttonLabel, FALLBACK.unmute.buttonLabel))
    .setStyle(ButtonStyle.Secondary);
}

// Окно подтверждения перед размутом и выпуском из гулага
function confirmView(data, kind, memberId, messageId) {
  const cfg = { ...FALLBACK.confirm, ...(data.confirm || {}) };
  const text = fillTemplate(
    kind === 'unmute' ? cfg.unmuteText : cfg.gulagText,
    { member: `<@${memberId}>` }
  );
  const okId = kind === 'unmute' ? 'predunmuteok' : 'predungulagok';

  // Как в заявке на ютубера: сначала рамка с текстом, кнопка «Подтвердить» — под ней.
  return {
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    components: [
      new ContainerBuilder()
        .setAccentColor(confirmColor(data))
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            emojis.resolve(`${cfg.title}\n\n${text}`).slice(0, 2000)
          )
        ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${okId}:${memberId};${messageId}`)
          .setLabel(buttonLabel(cfg.okLabel, FALLBACK.confirm.okLabel))
          .setStyle(ButtonStyle.Secondary)
      ),
    ],
  };
}

// id в кнопке: «<участник>;<id публикации>»
function parseTarget(customId) {
  const raw = String(customId).split(':')[1] || '';
  const [memberId, messageId] = raw.split(';');
  return { memberId, messageId };
}

// Убираем с публикации кнопку, по которой уже нажали
async function removePublicationButton(interaction, messageId, customId) {
  if (!messageId) return;

  let message = null;
  try {
    message = await interaction.channel.messages.fetch(messageId);
  } catch {
    message = null;
  }
  if (!message) return;

  const componentId = (component) => component.customId ?? component.data?.custom_id;
  const rows = (message.components || [])
    .map((row) => {
      const kept = row.components
        .filter((component) => componentId(component) !== customId)
        .map((component) => ButtonBuilder.from(component));
      return kept.length ? new ActionRowBuilder().addComponents(...kept) : null;
    })
    .filter(Boolean);

  await message.edit({ components: rows }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Публикация предупреждения — ответом на сообщение с «➕»
// ---------------------------------------------------------------------------
// Если мут не выдан, строки шаблона с {mute} вырезаем целиком:
// в предупреждении без мута не должно быть ни слова про тайм-аут.
function withoutMuteLines(template, values) {
  const text = String(template || '');
  if (values.mute) return text;
  return text
    .split('\n')
    .filter((line) => !line.includes('{mute}'))
    .join('\n');
}

function publicationView(interaction, values) {
  const data = read();
  const icon = avatars.thumbnail(interaction);
  const publication = data.publication || FALLBACK.publication;

  const content = fillTemplate(
    withoutMuteLines(publication.content || FALLBACK.publication.content, values),
    values
  );
  const description = fillTemplate(
    withoutMuteLines(publication.description || FALLBACK.publication.description, values),
    values
  );

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setAuthor({ name: publication.author || FALLBACK.publication.author })
    .setDescription(emojis.resolve(description).slice(0, 4096));

  // Аватарка SW — миниатюра справа
  if (icon) embed.setThumbnail(icon);

  const buttons = [createButton(data), deleteButton(data)];
  if (values.muted) buttons.push(unmuteButton(data, values.memberId));
  if (values.gulagApplied) buttons.push(releaseButton(data, values.memberId));

  return {
    content: emojis.resolve(content).slice(0, 2000),
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(...buttons)],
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

  // id окна: predmodal:<карточка>;<пункт>;<индекс правила>
  const parts = String(interaction.customId || '').split(';');
  const cardId = parts[0].startsWith('predmodal:') ? parts[0].slice('predmodal:'.length) : '';
  const pointValue = parts[1] || '';
  const ruleIndex = Number.parseInt(parts[2] || '', 10);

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

  const countRaw = selectValue('pred_count');
  const act = selectValue('pred_act');

  let mute = '';
  try {
    mute = String(interaction.fields.getTextInputValue('pred_mute') || '').trim();
  } catch {
    mute = '';
  }

  const gulag = selectValue('pred_gulag') === 'yes';

  if (!user) {
    await interaction.reply(errorView(data, errorText(data, 'noMember')));
    return;
  }

  const point = readRules().find((item) => item.value === pointValue);
  const rule = point && Number.isInteger(ruleIndex) ? point.rules[ruleIndex] : null;

  if (!point || !rule) {
    await interaction.reply(errorView(data, errorText(data, 'rulesUpdated')));
    return;
  }

  if (!['1', '2', '3', '4', '5'].includes(countRaw) || !['1', '2'].includes(act)) {
    await interaction.reply(errorView(data, errorText(data, 'badCountAct')));
    return;
  }

  const count = Number.parseInt(countRaw, 10);

  // Мут необязателен: пустое поле — предупреждение без тайм-аута.
  // Если поле заполнено: «1ч», «30м», «1ч 30м», «7 дней».
  let muteMs = null;
  if (mute) {
    muteMs = parseMute(mute);
    if (Number.isNaN(muteMs)) {
      await interaction.reply(errorView(data, errorText(data, 'muteFormat')));
      return;
    }
    if (muteMs > muteMaxMs(data)) {
      await interaction.reply(errorView(data, errorText(data, 'muteTooLong')));
      return;
    }
  }
  const muted = muteMs !== null;

  // Мут и гулаг применяем до публикации, чтобы таблица не появилась без наказания.
  const cfg = configOf(data, 'gulag');

  let target = null;
  if ((gulag || muted) && interaction.guild) {
    try {
      target = await interaction.guild.members.fetch(user.id);
    } catch {
      target = null;
    }
  }

  if ((gulag || muted) && !target) {
    await interaction.reply(errorView(data, errorText(data, 'noTarget')));
    return;
  }

  if (muted) {
    try {
      await target.timeout(muteMs, 'Предупреждение: мут');
    } catch (err) {
      console.log(`  [!] Не удалось выдать мут: ${err.message}`);
      await interaction.reply(errorView(data));
      return;
    }

    scheduleMuteExpiry({
      guildId: interaction.guild?.id || '',
      memberId: user.id,
      expiresAt: Date.now() + muteMs,
    });
  }

  if (gulag) {
    try {
      await target.roles.remove(cfg.memberRoleId, 'Гулаг: выдача предупреждения');
      await target.roles.add(cfg.violatorRoleId, 'Гулаг: выдача предупреждения');
    } catch (err) {
      console.log(`  [!] Не удалось посадить в гулаг: ${err.message}`);
      await interaction.reply(errorView(data));
      return;
    }
  }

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
      mute: muted ? formatMuteDuration(muteMs) : '',
      muted,
      gulag: gulag
        ? configOf(data, 'gulag').yesText
        : configOf(data, 'gulag').noText,
      gulagApplied: gulag,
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

    // Личные сообщения участнику о муте и гулаге (модератор — упоминанием)
    const dmFailed = await sendPunishmentDm(data, {
      user,
      ruleText: rule.text,
      moderator: interaction.user?.id ? `<@${interaction.user.id}>` : 'модератор',
      muteMs: muted ? muteMs : null,
      gulag,
    });

    if (dmFailed) {
      await interaction
        .followUp(errorView(data, errorText(data, 'dmFailed')))
        .catch(() => {});
    }
  } catch (err) {
    console.log(`  [!] Не удалось опубликовать предупреждение: ${err.message}`);
    await interaction.followUp(errorView(data)).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// «Размутить» и «Выпустить с гулага» — сначала подтверждение
// ---------------------------------------------------------------------------
async function showConfirm(interaction, kind) {
  const data = read();

  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  const { memberId } = parseTarget(interaction.customId);
  const messageId = interaction.message?.id || '';

  await interaction.reply(confirmView(data, kind, memberId, messageId));
}

function askUnmute(interaction) {
  return showConfirm(interaction, 'unmute');
}

function askReleaseGulag(interaction) {
  return showConfirm(interaction, 'gulag');
}

// Подтвердили размут — снимаем тайм-аут и убираем кнопку с публикации
async function unmuteMember(interaction) {
  const data = read();

  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  const { memberId, messageId } = parseTarget(interaction.customId);

  let target = null;
  if (interaction.guild) {
    try {
      target = await interaction.guild.members.fetch(memberId);
    } catch {
      target = null;
    }
  }

  if (!target) {
    await interaction.reply(errorView(data));
    return;
  }

  try {
    await target.timeout(null, 'Размут по предупреждению');
  } catch (err) {
    console.log(`  [!] Не удалось размутить: ${err.message}`);
    await interaction.reply(errorView(data));
    return;
  }

  clearMuteExpiry(interaction.guild?.id, memberId);

  const done = fillTemplate(
    data.unmute?.doneText || FALLBACK.unmute.doneText,
    { member: `<@${memberId}>` }
  );

  await interaction.update(noticeView(done, releaseColor(data)));
  await removePublicationButton(interaction, messageId, `predunmute:${memberId}`);

  // Досрочный размут — сообщаем участнику в ЛС
  let dmUser = target.user || null;
  if (!dmUser) {
    try {
      dmUser = await interaction.client?.users?.fetch?.(memberId);
    } catch {
      dmUser = null;
    }
  }
  await sendNoticeDm(data, dmUser, data.dm?.unmuted || FALLBACK.dm.unmuted);
}

// Подтвердили выпуск — возвращаем роль участника и снимаем роль нарушителя
async function releaseGulag(interaction) {
  const data = read();

  if (!canModerate(interaction, data)) {
    await interaction.reply(deniedView(data));
    return;
  }

  const cfg = data.gulag || FALLBACK.gulag;
  const { memberId, messageId } = parseTarget(interaction.customId);

  let target = null;
  if (interaction.guild) {
    try {
      target = await interaction.guild.members.fetch(memberId);
    } catch {
      target = null;
    }
  }

  if (!target) {
    await interaction.reply(errorView(data));
    return;
  }

  try {
    await target.roles.remove(cfg.violatorRoleId, 'Освобождение из гулага');
    await target.roles.add(cfg.memberRoleId, 'Освобождение из гулага');
  } catch (err) {
    console.log(`  [!] Не удалось выпустить из гулага: ${err.message}`);
    await interaction.reply(errorView(data));
    return;
  }

  await interaction.update(releaseView(data, memberId));
  await removePublicationButton(interaction, messageId, `predungulag:${memberId}`);

  // Выпуск из гулага — сообщаем участнику в ЛС
  let dmUser = target.user || null;
  if (!dmUser) {
    try {
      dmUser = await interaction.client?.users?.fetch?.(memberId);
    } catch {
      dmUser = null;
    }
  }
  await sendNoticeDm(data, dmUser, data.dm?.gulagReleased || FALLBACK.dm.gulagReleased);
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
  setClient,
  resumeMuteTimers,
  sendPunishmentDm,
  mainView,
  openPointMenu,
  pickPoint,
  pickRule,
  submitPred,
  publicationView,
  askUnmute,
  unmuteMember,
  askReleaseGulag,
  releaseGulag,
  deletePost,
  canModerate,
  deniedView,
  read,
  readRules,
};
