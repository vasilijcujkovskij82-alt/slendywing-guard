'use strict';

// Меню ролей (/роли) — порт команды «!Роли» из JuniperBot.
//
// Все тексты, картинки, кнопки и цвета лежат в roles.json.
// Файл перечитывается на лету: правки из редактора применяются без перезапуска.
//
// Как это работает:
//   /роли  -> в канал отправляется главная карточка с тремя кнопками;
//   кнопки -> открывают категорию (ответ виден только нажавшему);
//   кнопки ролей -> выдают/снимают роль по клику;
//   селект цветов -> ставит один цвет (или убирает все).

const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  MessageFlags,
} = require('discord.js');

const emojis = require('./emojis');
const avatars = require('./avatar');

const ROLES_PATH = path.join(__dirname, 'roles.json');

const FALLBACK = {
  color: '#262B64',
  author: '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
  main: { text: 'Меню ролей пока не заполнено.', image: '' },
  categories: {},
};

let cached = null;
let cachedMtimeMs = -1;

function read() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(ROLES_PATH).mtimeMs;
  } catch {
    return FALLBACK;
  }

  if (cached && mtimeMs === cachedMtimeMs) return cached;

  try {
    const data = JSON.parse(fs.readFileSync(ROLES_PATH, 'utf8'));
    if (!data || typeof data !== 'object' || !data.categories) throw new Error('нет поля categories');
    cached = data;
    cachedMtimeMs = mtimeMs;
    return data;
  } catch (err) {
    console.log(`  [!] roles.json не прочитан (${err.message}), использую предыдущие тексты.`);
    return cached || FALLBACK;
  }
}

function parseColor(value) {
  const hex = String(value || '#262B64').replace('#', '');
  const parsed = Number.parseInt(hex, 16);
  return Number.isNaN(parsed) ? 0x262b64 : parsed;
}

// Discord: не больше 5 кнопок в одном ряду; до 15 кнопок раскладываем в 3 ряда.
const MAX_BUTTONS_PER_ROW = 5;
const MAX_BUTTONS = 15;

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ID роли можно ввести как «123456789012345678» или как упоминание «<@&123456789012345678>».
function normalizeRoleId(value) {
  const match = String(value || '').match(/\d{5,25}/);
  return match ? match[0] : '';
}

// ---------------------------------------------------------------------------
// Сборка карточек
// ---------------------------------------------------------------------------
function embedFor(interaction, text, image, { author = true } = {}) {
  const data = read();
  const icon = avatars.thumbnail(interaction);

  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setDescription(emojis.resolve(String(text || ' ')));

  // Автор показывается только на главной карточке; в категориях его убираем.
  // Иконка автора статичная, миниатюра — живая аватарка сервера.
  if (author) {
    embed.setAuthor({
      name: data.author || '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
      iconURL: avatars.authorIcon(interaction),
    });
  }

  // Миниатюрная аватарка сервера в правом верхнем углу карточки
  if (icon) embed.setThumbnail(icon);
  if (image) embed.setImage(image);
  return embed;
}

function menuRows() {
  const data = read();
  const entries = Object.entries(data.categories || {}).filter(([, cat]) => cat && !cat.hidden);

  const list = entries.slice(0, MAX_BUTTONS).map(([key, cat]) =>
    new ButtonBuilder()
      .setCustomId(`rolemenu:${key}`)
      .setLabel(String(cat.label || key).slice(0, 80))
      .setStyle(ButtonStyle.Secondary)
  );

  return chunk(list, MAX_BUTTONS_PER_ROW).map((group) =>
    new ActionRowBuilder().addComponents(group)
  );
}

function categoryRows(interaction, key) {
  const data = read();
  const cat = data.categories?.[key];
  if (!cat) return null;

  const rows = [];

  // Кнопки выдачи/снятия ролей
  const buttons = Array.isArray(cat.buttons)
    ? cat.buttons
        .map((button) => ({
          label: button?.label,
          roleId: normalizeRoleId(button?.roleId),
        }))
        .filter((button) => button.roleId)
    : [];
  if (buttons.length) {
    const list = buttons.slice(0, MAX_BUTTONS).map((button) =>
      new ButtonBuilder()
        .setCustomId(`roletoggle:${key}:${button.roleId}`)
        .setLabel(String(button.label || 'РОЛЬ').slice(0, 80))
        .setStyle(ButtonStyle.Secondary)
    );
    for (const group of chunk(list, MAX_BUTTONS_PER_ROW)) {
      rows.push(new ActionRowBuilder().addComponents(group));
    }
  }

  // Селект (например, цвета)
  const options = Array.isArray(cat.options) ? cat.options : [];
  if (options.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`rolecolor:${key}`)
      .setPlaceholder(String(cat.placeholder || 'Выберите роль').slice(0, 150))
      .addOptions(
        options.slice(0, 25).map((option) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(String(option.label || option.value || 'Опция').slice(0, 100))
            .setValue(String(option.value || option.label || 'option'))
        )
      );
    rows.push(new ActionRowBuilder().addComponents(menu));
  }

  // Кнопка «Назад» больше не нужна: категории открываются с главной карточки
  return { embeds: [embedFor(interaction, cat.text, cat.image, { author: false })], components: rows };
}

function mainView(interaction) {
  const data = read();
  return {
    embeds: [embedFor(interaction, data.main?.text, data.main?.image)],
    components: menuRows(),
  };
}

// ---------------------------------------------------------------------------
// Ответы
// ---------------------------------------------------------------------------
function isEphemeralMessage(interaction) {
  const flags = interaction.message?.flags;
  if (!flags) return false;
  if (typeof flags.has === 'function') return flags.has(MessageFlags.Ephemeral);
  return (Number(flags) & MessageFlags.Ephemeral) !== 0;
}

// Небольшой эмбед для ответов «роль/тег/цвет изменён»
function responseEmbed(interaction, text, withThumbnail = false) {
  const data = read();
  const embed = new EmbedBuilder()
    .setColor(parseColor(data.color))
    .setDescription(emojis.resolve(String(text || ' ')));

  if (withThumbnail) {
    embed.setThumbnail(avatars.thumbnail(interaction));
  }

  return embed;
}

async function respond(interaction, view) {
  // Если категория уже открыта невидимым сообщением — просто обновляем его.
  // Публичную карточку не трогаем: на неё отвечаем отдельным эфемерным сообщением.
  if (interaction.message && isEphemeralMessage(interaction)) {
    await interaction.update(view);
  } else {
    await interaction.reply({ ...view, flags: MessageFlags.Ephemeral });
  }
}

async function showMenu(interaction, key) {
  const view = key === 'main' ? mainView(interaction) : categoryRows(interaction, key);
  if (!view) return;
  await respond(interaction, view);
}

// ---------------------------------------------------------------------------
// Выдача и снятие обычных ролей
// ---------------------------------------------------------------------------
async function toggleRole(interaction, roleId, categoryKey = '') {
  const guild = interaction.guild;
  const member = interaction.member;
  roleId = normalizeRoleId(roleId);

  if (!guild || !member?.roles?.cache || !roleId) {
    await interaction.reply({ content: 'Не удалось определить участника.', flags: MessageFlags.Ephemeral });
    return;
  }

  let role = guild.roles.cache.get(roleId);
  if (!role) role = await guild.roles.fetch(roleId).catch(() => null);

  if (!role) {
    await interaction.reply({ content: 'Роль не найдена на сервере.', flags: MessageFlags.Ephemeral });
    return;
  }

  const has = member.roles.cache.has(roleId);
  const isTag = categoryKey === 'tags';

  try {
    if (has) {
      await member.roles.remove(roleId, 'Меню ролей: снятие роли');
    } else {
      await member.roles.add(roleId, 'Меню ролей: выдача роли');
    }

    if (isTag) {
      // Теги отвечают так же, как в JuniperBot: небольшой эмбед с текстом
      await interaction.reply({
        embeds: [responseEmbed(interaction, has ? '**Тег участника снят.**' : '**Тег участника получен.**')],
        flags: MessageFlags.Ephemeral,
      });
    } else {
      // Обычные роли: только короткий текст, без названия и упоминания роли
      await interaction.reply({
        embeds: [responseEmbed(interaction, has ? '**Роль снята.**' : '**Роль получена.**')],
        flags: MessageFlags.Ephemeral,
      });
    }
  } catch (err) {
    await interaction
      .reply({
        content: `Не удалось ${has ? 'снять' : 'выдать'} роль **${role.name}**:\n${err.message}`,
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Цвета
// ---------------------------------------------------------------------------
async function pickColor(interaction, key = 'colors') {
  const data = read();
  const cat = data.categories?.[key];
  const member = interaction.member;

  if (!cat || !member?.roles?.cache) return;

  const value = interaction.values?.[0];
  const options = Array.isArray(cat.options) ? cat.options : [];
  const normalizedOptions = options.map((option) => ({
    value: option?.value,
    roleId: normalizeRoleId(option?.roleId),
  }));
  const chosen = normalizedOptions.find((option) => option.value === value);

  const colorRoles = normalizedOptions.filter((option) => option.roleId).map((option) => option.roleId);
  const legacyRoles = (Array.isArray(cat.extraRoles) ? cat.extraRoles : [])
    .map(normalizeRoleId)
    .filter(Boolean);
  const allColors = [...new Set([...colorRoles, ...legacyRoles])];
  const categoryRole = normalizeRoleId(cat.categoryRole);

  try {
    // CLEAR (или неизвестное значение) — снимаем все цветные роли
    if (!chosen || !chosen.roleId) {
      const toRemove = [...new Set([categoryRole, ...allColors].filter(Boolean))].filter((id) =>
        member.roles.cache.has(id)
      );

      if (toRemove.length) await member.roles.remove(toRemove, 'Меню ролей: сброс цвета');

      await interaction.reply({
        embeds: [responseEmbed(interaction, '𝄢 ✅ │ **Цветные роли убраны из вашего профиля**', true)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Один цвет за раз: снимаем остальные, ставим выбранный
    const others = allColors.filter((id) => id !== chosen.roleId && member.roles.cache.has(id));
    if (others.length) await member.roles.remove(others, 'Меню ролей: смена цвета');

    const toAdd = [chosen.roleId];
    if (categoryRole && !member.roles.cache.has(categoryRole)) toAdd.push(categoryRole);
    await member.roles.add(toAdd, 'Меню ролей: выбор цвета');

    // Название роли — обычным текстом, без упоминания, чтобы не пинговать
    let chosenRole = interaction.guild?.roles?.cache?.get(chosen.roleId);
    if (!chosenRole && interaction.guild) {
      chosenRole = await interaction.guild.roles.fetch(chosen.roleId).catch(() => null);
    }
    const chosenName = chosenRole?.name || 'выбранный цвет';

    await interaction.reply({
      embeds: [responseEmbed(interaction, `𝄢 ✅ │ **Успешно установлена цветная роль ${chosenName}**`, true)],
      flags: MessageFlags.Ephemeral,
    });
  } catch (err) {
    await interaction
      .reply({
        content: `Не удалось изменить цвет: ${err.message}`,
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
  }
}

module.exports = {
  ROLES_PATH,
  normalizeRoleId,
  mainView,
  showMenu,
  toggleRole,
  pickColor,
};
