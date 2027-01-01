'use strict';

const path = require('node:path');
const { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits, MessageFlags, EmbedBuilder, MessageType, Routes } = require('discord.js');
const nav = require('./navigation'); // тексты перечитываются из content.json на лету
const emojis = require('./emojis');  // :name: -> <:name:id> для эмодзи с других серверов
const buttons = require('./buttons'); // кнопки главной карточки и разделов
const avatars = require('./avatar');  // статичная иконка автора и живая миниатюра
const roles = require('./roles');     // меню ролей (/роли)
const ads = require('./ads');         // реклама (/пиар)
const games = require('./games');     // каталог игр (/игры)
const achievements = require('./achievements'); // меню достижений (/достижение)
const review = require('./review');   // проверка достижений (/првдостижений)
const pred = require('./pred');       // выдача предупреждений (/пред)
const search = require('./search');   // поиск тимейтов (/поиск)
const otzivy = require('./otzivy');   // отзывы (/отзывы)
const slendytub = require('./slendytub'); // ютуберы по Slendytubbies (/slendytub)

// ---------------------------------------------------------------------------
// Настройки сервера SlendyWing
// ---------------------------------------------------------------------------
const GUILD_ID = '1283395341881835581';    // сервер SlendyWing
const GUILD_NAME = 'slendywing';           // запасной поиск по названию
const CATEGORY_ID = '1435283815789760513'; // категория TempVoice
const ROLE_ID = '1563532837456584824';     // роль "Нарушитель"

// Токен читается из файла .env
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch {
  // файла .env пока нет
}

const TOKEN = (process.env.TOKEN || '').trim();

if (!TOKEN) {
  console.error('');
  console.error('  [Ошибка] Не найден токен бота.');
  console.error('  Запусти ярлык "SlendyWing Guard" на рабочем столе.');
  console.error('');
  process.exit(1);
}

// Нужны события сообщений: удаляем системное уведомление «ветка создана»
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
});

// Модулю предупреждений нужен client: он присылает ЛС по окончании мута
pred.setClient(client);

// ---------------------------------------------------------------------------
// Запретить роли "Нарушитель" видеть канал и заходить в него
// ---------------------------------------------------------------------------
async function blockRole(channel) {
  const role = channel.guild.roles.cache.get(ROLE_ID);
  if (!role) {
    console.log(`  [!] Роль ${ROLE_ID} не найдена на сервере "${channel.guild.name}".`);
    return false;
  }

  await channel.permissionOverwrites.edit(
    role,
    { ViewChannel: false, Connect: false },
    { reason: 'Нарушитель: доступ к временному голосовому каналу закрыт' }
  );

  console.log(`  [OK] Закрыт канал: ${channel.name}  (${channel.guild.name})`);
  return true;
}

// ---------------------------------------------------------------------------
// Вспомогательные функции
// ---------------------------------------------------------------------------

// Discord иногда отвечает очень долго (или не отвечает) — не даём запуску зависнуть
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label}: нет ответа ${Math.round(ms / 1000)} с`)), ms);
      timer.unref?.();
    }),
  ]);
}
// Количество участников: держим актуальным, а не «на момент запуска».
// Discord отдаёт member_count в GET /guilds/:id — спрашиваем при каждом показе
// раздела, но не чаще раза в 15 секунд (кэш).
const memberCountCache = new Map(); // guildId -> { count, at }

async function fetchMemberCount(guild) {
  if (!guild) return null;

  const cached = memberCountCache.get(guild.id);
  const now = Date.now();
  if (cached && now - cached.at < 15000) return cached.count;

  try {
    // with_counts=true — Discord отдаёт approximate_member_count (то же число,
    // что показывает сам Discord и джунипер в {{guild.memberCount}})
    const data = await withTimeout(
      client.rest.get(Routes.guild(guild.id), { query: new URLSearchParams({ with_counts: 'true' }) }),
      5000,
      'количество участников'
    );
    const raw = data?.approximate_member_count ?? data?.member_count;
    const count = typeof raw === 'number' ? raw : guild.memberCount;
    memberCountCache.set(guild.id, { count, at: now });
    return count;
  } catch {
    // Discord не ответил — показываем последнее известное значение
    return cached ? cached.count : guild.memberCount ?? null;
  }
}

// {MEMBERS} из старых текстов и {{guild.memberCount}} — как в других ботах
const MEMBER_PLACEHOLDER = /\{MEMBERS\}|\{\{\s*guild\.memberCount\s*\}\}|\{\{\s*memberCount\s*\}\}|\{\{\s*members\s*\}\}/i;

function applyMemberCount(text, count) {
  if (!text) return text;
  const value = count == null ? '—' : String(count);
  return text
    .replace(/\{MEMBERS\}/g, value)
    .replace(/\{\{\s*guild\.memberCount\s*\}\}/gi, value)
    .replace(/\{\{\s*memberCount\s*\}\}/gi, value)
    .replace(/\{\{\s*members\s*\}\}/gi, value);
}

function tempVoiceChannels(guild) {
  return guild.channels.cache.filter(
    (ch) =>
      ch.parentId === CATEGORY_ID &&
      (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice)
  );
}

function isBlocked(channel) {
  const overwrite = channel.permissionOverwrites.cache.get(ROLE_ID);
  if (!overwrite) return false;
  return overwrite.deny.has(PermissionFlagsBits.ViewChannel) || overwrite.deny.has(PermissionFlagsBits.Connect);
}

async function unblockRole(channel) {
  const overwrite = channel.permissionOverwrites.cache.get(ROLE_ID);
  if (!overwrite) return false;
  await channel.permissionOverwrites.delete(ROLE_ID, 'Снят запрет для роли Нарушитель');
  return true;
}

// ---------------------------------------------------------------------------
// Слеш-команды
// ---------------------------------------------------------------------------
const COMMANDS = [
  {
    name: 'навигация',
    description: 'Отправить навигацию по серверу в этот канал',
    // '0' — команду видят только администраторы
    defaultMemberPermissions: '0',
  },
  {
    name: 'нарушения',
    description: 'Показать раздел «Нарушения» (система предупреждений)',
  },
  {
    // Полная копия /навигация — для проверок, чтобы не трогать основную команду
    name: 'тест',
    description: 'Тестовая копия /навигация — отправляет такую же карточку',
    defaultMemberPermissions: '0',
  },
  {
    name: 'роли',
    description: 'Отправить меню выбора ролей в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'пиар',
    description: 'Отправить меню рекламы в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'игры',
    description: 'Отправить меню игр в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'достижение',
    description: 'Отправить меню достижений в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'првдостижений',
    description: 'Отправить меню проверки достижений в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'поиск',
    description: 'Отправить меню поиска тимейтов в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'отзывы',
    description: 'Отправить меню отзывов в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'slendytub',
    description: 'Отправить меню ютуберов по Slendytubbies в этот канал',
    defaultMemberPermissions: '0',
  },
  {
    name: 'пред',
    description: 'Выдать предупреждение участнику',
  },
  { name: 'status', description: 'Показать состояние бота и категории TempVoice' },
  { name: 'servericon', description: 'Показать актуальную иконку сервера' },
  { name: 'channels', description: 'Список голосовых каналов категории и их состояние' },
  { name: 'block', description: 'Закрыть роль Нарушитель во всех каналах категории' },
  { name: 'unblock', description: 'Снять запрет с каналов категории' },
];

// ---------------------------------------------------------------------------
// Навигация: меню и вывод разделов
// ---------------------------------------------------------------------------
function splitIntoBlocks(text, maxBlockLength = 1024) {
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  const blocks = [];

  for (const paragraph of paragraphs) {
    if (!paragraph) continue;
    if (paragraph.length <= maxBlockLength) {
      blocks.push(paragraph);
      continue;
    }

    let current = '';
    for (const line of paragraph.split('\n')) {
      if (line.length > maxBlockLength) {
        if (current) {
          blocks.push(current);
          current = '';
        }
        for (let i = 0; i < line.length; i += maxBlockLength) {
          blocks.push(line.slice(i, i + maxBlockLength));
        }
        continue;
      }

      const candidate = current ? `${current}\n${line}` : line;
      if (candidate.length > maxBlockLength && current) {
        blocks.push(current);
        current = line;
      } else {
        current = candidate;
      }
    }
    if (current) blocks.push(current);
  }

  return blocks;
}

function packBlocks(blocks, size) {
  const parts = [];
  let current = '';

  for (const block of blocks) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length > size && current) {
      parts.push(current);
      current = block;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function charCount(text) {
  let count = 0;
  for (const _ of String(text || '')) count++;
  return count;
}

// В значениях полей embed заголовки «# …» не рендерятся — заменяем на жирный текст.
function formatFieldText(text) {
  return String(text || '').replace(
    /^(#{1,3})[ \t]+(.+)$/gm,
    (_, hashes, heading) => `**${heading.trim()}**`
  );
}

// Discord: описание одного embed — до 4096 символов, значение поля — до 1024,
// суммарно по embed — до 6000. Длинный раздел кладём в ОДИН embed: что влезло —
// в описание (там заголовки остаются крупными), остаток — в поля без названий,
// чтобы не было второй карточки и не рвались списки.
function packIntoOneEmbed(text, maxTotal = 5900) {
  const source = String(text || '').replace(/\r\n?/g, '\n');
  if (!source.trim()) return { description: '\u200b', fields: [] };
  if (charCount(source) <= 4096) return { description: source, fields: [] };

  // Длинные строки без переносов режем на части, чтобы они влезли в поля.
  const lines = [];
  for (const line of source.split('\n')) {
    if (charCount(line) <= 1024) {
      lines.push(line);
      continue;
    }
    const chars = [...line];
    for (let start = 0; start < chars.length;) {
      let end = Math.min(start + 1024, chars.length);
      if (end < chars.length) {
        for (let i = end - 1; i > start; i--) {
          if (/\s/.test(chars[i])) {
            end = i + 1;
            break;
          }
        }
      }
      lines.push(chars.slice(start, end).join(''));
      start = end;
    }
  }

  const descLines = [];
  let descLength = 0;
  let index = 0;
  for (; index < lines.length; index++) {
    const lineLength = charCount(lines[index]);
    const extra = descLines.length ? 1 + lineLength : lineLength;
    if (descLength + extra > 4096) break;
    descLines.push(lines[index]);
    descLength += extra;
  }
  if (!descLines.length) return null;

  const description = descLines.join('\n').trimEnd();
  const fields = [];
  let current = [];
  let currentLength = 0;

  const flush = () => {
    while (current.length && !current[0].trim()) current.shift();
    while (current.length && !current[current.length - 1].trim()) current.pop();
    if (!current.length) return true;
    const value = formatFieldText(current.join('\n'));
    if (charCount(value) > 1024) return false;
    fields.push(value);
    current = [];
    currentLength = 0;
    return true;
  };

  for (; index < lines.length; index++) {
    const line = lines[index];
    const lineLength = charCount(line);
    const extra = current.length ? 1 + lineLength : lineLength;
    if (currentLength + extra > 1024 && current.length) {
      // Пустые строки на стыке полей не нужны
      if (!line.trim()) continue;
      if (!flush()) return null;
    }
    current.push(line);
    currentLength += current.length === 1 ? lineLength : 1 + lineLength;
  }
  if (!flush()) return null;

  if (fields.length > 25) return null;
  const total = charCount(description) + fields.reduce((sum, value) => sum + charCount(value) + 1, 0);
  if (total > maxTotal) return null;

  return { description, fields };
}

// Discord: описание одного embed — до 4096 символов, а суммарно по всем
// embed одного сообщения — до 6000. Запасной вариант для очень длинных
// разделов, которые не помещаются в один embed: несколько embed одним
// сообщением, заголовки остаются крупными.
function packIntoEmbeds(text, size = 4096) {
  return packBlocks(splitIntoBlocks(text, size), size);
}

function navRows() {
  return buttons.navRows(nav.SECTIONS);
}

function testNavRows() {
  return buttons.navRows(nav.TEST_SECTIONS, 'test');
}

async function sendSection(interaction, key, source = 'nav') {
  // 'nav' — обычная навигация (content.json), 'test' — /тест (content.test.json)
  const isTest = source === 'test';
  const sections = isTest ? nav.TEST_SECTIONS : nav.SECTIONS;
  const section = sections[key];
  if (!section) return;

  let text = section.text || '';

  // Счётчик участников — всегда свежий (пришёл/ушёл кто-то — число новое)
  if (MEMBER_PLACEHOLDER.test(text)) {
    text = applyMemberCount(text, await fetchMemberCount(interaction.guild));
  }

  // Если у раздела есть отдельный заголовок — убираем первую строку текста,
  // иначе заголовок из текста остаётся (и рисуется как markdown H1)
  if (section.title) {
    text = text.replace(/^#\s[^\n]*\n+/, '');
  }

  // :name: -> <:name:id>, чтобы работали эмодзи с других серверов
  text = emojis.resolve(text);

  const icon = avatars.thumbnail(interaction);
  const color = isTest ? nav.TEST_SECTION_COLOR : nav.SECTION_COLOR;
  const title = section.title ? emojis.resolve(section.title) : '';
  const extraRows = buttons.sectionRows(section, sections, source);

  // Длинный раздел целиком в один embed: описание + (если не влезло) поля.
  // Так это одна карточка, а заголовки в описании остаются крупными.
  const single = packIntoOneEmbed(text);
  const singleTotal = single
    ? charCount(single.description) + single.fields.reduce((sum, value) => sum + charCount(value) + 1, 0) + charCount(title)
    : Infinity;
  if (single && singleTotal <= 5950) {
    // Discord считает лимит в 4096 символов по code points, а EmbedBuilder
    // discord.js — по UTF-16 (эмодзи и «𝄢» весят два). Поэтому для длинного
    // описания отправляем обычный API-объект embed без проверки билдера.
    const embed = {
      color,
      description: single.description || '\u200b',
    };
    if (title) embed.title = title;
    if (icon) embed.thumbnail = { url: icon };
    if (single.fields.length) {
      embed.fields = single.fields.map((value) => ({ name: '\u200b', value, inline: false }));
    }
    if (section.image) embed.image = { url: section.image };

    await interaction.reply({ embeds: [embed], components: extraRows, flags: MessageFlags.Ephemeral });
    return;
  }

  const parts = packIntoEmbeds(text);
  if (!parts.length) parts.push('\u200b');

  const embeds = parts.map((part, index) => {
    const embed = new EmbedBuilder()
      .setColor(color)
      .setDescription(part);
    if (index === 0) {
      if (title) embed.setTitle(title);
      if (icon) embed.setThumbnail(icon);
    }
    return embed;
  });

  // Картинка в самый низ раздела
  if (section.image && embeds.length > 0) {
    embeds[embeds.length - 1].setImage(section.image);
  }

  // Discord разрешает до 10 embed в одном сообщении и до 6000 символов суммарно.
  // Если весь раздел помещается — отправляем все карточки одним сообщением.
  const totalChars = parts.reduce((sum, part) => sum + charCount(part), 0) + charCount(title);
  if (embeds.length <= 10 && totalChars <= 5950) {
    await interaction.reply({ embeds, components: extraRows, flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.reply({ embeds: [embeds[0]], components: extraRows, flags: MessageFlags.Ephemeral });

  for (const embed of embeds.slice(1)) {
    await interaction.followUp({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
}

// ---------------------------------------------------------------------------
// Ищем сервер: по ID, потом по названию, потом единственный доступный
// ---------------------------------------------------------------------------
function resolveGuild() {
  const byId = client.guilds.cache.get(GUILD_ID);
  if (byId) return byId;

  const byName = client.guilds.cache.find((g) => g.name.toLowerCase().includes(GUILD_NAME));
  if (byName) return byName;

  if (client.guilds.cache.size === 1) return client.guilds.cache.first();

  return null;
}

let started = false;

async function start() {
  if (started) return;
  started = true;

  await client.guilds.fetch();

  // Возобновляем таймеры окончания мута, если бот перезапускался
  pred.resumeMuteTimers();

  console.log('');
  console.log(`  Бот запущен: ${client.user.tag}`);
  console.log('');
  console.log('  Серверы, на которых бот есть:');

  if (client.guilds.cache.size === 0) {
    console.log('    (ни одного — бот не приглашён ни на один сервер)');
  }
  for (const g of client.guilds.cache.values()) {
    console.log(`    - ${g.name}  |  ID: ${g.id}`);
  }
  console.log('');

  const guild = resolveGuild();

  if (!guild) {
    console.log('  [!] Не удалось определить сервер.');
    console.log(`      В настройках прописан ID: ${GUILD_ID}`);
    console.log('      Проверь, что бот приглашён именно на SlendyWing.');
    console.log('');
    return;
  }

  if (guild.id !== GUILD_ID) {
    console.log(`  [i] ID сервера в настройках (${GUILD_ID}) не совпал.`);
    console.log(`      Работаю с сервером: ${guild.name} (${guild.id})`);
    console.log('');
  }

  let botMember = null;
  try {
    botMember = await withTimeout(guild.members.fetchMe(), 15000, 'бот на сервере');
  } catch (err) {
    console.log(`  [!] ${err.message} — продолжаю запуск.`);
  }

  // Гарантируем, что кэш ролей и каналов заполнен (но не ждём вечно)
  await withTimeout(guild.roles.fetch(), 15000, 'роли').catch(() => {});
  await withTimeout(guild.channels.fetch(), 15000, 'каналы').catch(() => {});

  // Эмодзи: собираем со всех серверов бота и из emojis.json
  await withTimeout(emojis.refresh(client, { force: true }), 20000, 'эмодзи').catch(() => {});
  console.log(`  Эмодзи в базе: ${emojis.size()}`);

  if (botMember && !botMember.permissions.has(PermissionFlagsBits.UseExternalEmojis)) {
    console.log('  [!] У бота нет права «Использовать внешние эмодзи».');
    console.log('      Эмодзи с других серверов не отобразятся — включи право в настройках роли бота.');
    console.log('');
  }

  if (botMember && !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.log('  [!] У бота нет права «Управление ролями».');
    console.log('      Меню /роли не сможет выдавать и снимать роли — включи право у роли бота.');
    console.log('');
  }

  // Учимся эмодзи из готовых записей <:name:id> прямо из текстов
  for (const section of Object.values(nav.SECTIONS)) {
    emojis.learn(section?.text);
  }

  const unknown = new Set();
  for (const section of Object.values(nav.SECTIONS)) {
    for (const name of emojis.missing(section?.text)) unknown.add(name);
  }
  if (unknown.size > 0) {
    console.log(`  [i] Эмодзи не найдены: ${[...unknown].map((n) => ':' + n + ':').join(', ')}`);
    console.log('      Добавь их ID в emojis.json или пригласи бота на сервер с ними.');
    console.log('');
  }

  // Раз в 10 минут подхватываем новые эмодзи
  setInterval(() => {
    emojis.refresh(client, { force: true }).catch(() => {});
  }, 10 * 60 * 1000).unref?.();

  const role = guild.roles.cache.get(ROLE_ID);

  if (!role) {
    console.log(`  [!] Роль с ID ${ROLE_ID} не найдена на этом сервере.`);
    console.log('      Проверь ID роли "Нарушитель".');
    console.log('');
  } else if (botMember.roles.highest.position <= role.position) {
    console.log('  [!] Роль бота НИЖЕ роли "Нарушитель" — запретить ей права не получится.');
    console.log('      Настройки сервера -> Роли -> подними роль бота выше.');
    console.log('');
  }

  const category = guild.channels.cache.get(CATEGORY_ID);
  if (!category) {
    console.log(`  [!] Категория ${CATEGORY_ID} на сервере не найдена.`);
    console.log('      Проверь ID категории TempVoice.');
    console.log('');
  } else {
    console.log(`  Категория: ${category.name}`);
  }

  // Регистрируем слеш-команды на этом сервере
  try {
    const registered = await client.application.commands.set(COMMANDS, guild.id);
    console.log(`  Команды (${registered.size}): ${registered.map((c) => '/' + c.name).join(' ')}`);
  } catch (err) {
    console.log(`  [!] Не удалось зарегистрировать команды: ${err.message}`);
  }

  // Закрываем уже существующие голосовые каналы в категории
  let closed = 0;
  for (const channel of guild.channels.cache.values()) {
    if (channel.parentId !== CATEGORY_ID) continue;
    if (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice) continue;
    try {
      if (await blockRole(channel)) closed++;
    } catch (err) {
      console.log(`  [!] Не удалось закрыть ${channel.name}: ${err.message}`);
    }
  }

  console.log('');
  console.log(`  Существующих каналов закрыто: ${closed}`);
  console.log('  Слежу за новыми голосовыми каналами в категории TempVoice...');
  console.log('  Окно не закрывай — пока оно открыто, бот работает.');
  console.log('');

  // Старые карточки не трогаем: Discord держит картинку в кэше по ссылке
  // до года, а любая правка ставит метку «(изменено)».
  // Новые карточки и так берут текущую иконку сервера.
}

client.once('clientReady', () => {
  start().catch((err) => {
    console.log(`  [!] Ошибка запуска: ${err?.stack || err?.message || err}`);
  });
});

client.on('channelCreate', async (channel) => {
  try {
    if (channel.parentId !== CATEGORY_ID) return;
    if (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice) return;

    await blockRole(channel);
  } catch (err) {
    console.log(`  [!] Ошибка при обработке нового канала: ${err.message}`);
  }
});

// Сетевые сбои Discord не должны ронять процесс: просто пишем в лог,
// discord.js сам переподключится, а сторож ниже подстрахует.
client.on('error', (err) => console.log(`  [!] Ошибка: ${err?.message || err}`));
client.on('shardError', (err) => console.log(`  [!] Ошибка соединения с Discord: ${err?.message || err}`));
client.on('shardDisconnect', (event, id) =>
  console.log(`  [!] Соединение с Discord потеряно (шард ${id}), код ${event?.code ?? '—'}`)
);
client.on('shardReconnecting', (id) =>
  console.log(`  [i] Переподключение к Discord (шард ${id})...`)
);
client.on('shardResume', (id, replayed) =>
  console.log(`  [OK] Связь с Discord восстановлена (шард ${id}, событий: ${replayed ?? 0}).`)
);

// Сразу убираем из канала служебное «ветка создана» для наших веток
client.on('messageCreate', async (message) => {
  if (!message.guild) return;
  if (message.type !== MessageType.ThreadCreated) return;

  try {
    const threadId = message.messageReference?.channelId || message.thread?.id;
    if (!ads.isOwnThread(threadId) && !review.isOwnThread(threadId)) return;
    await message.delete();
  } catch (err) {
    console.log(`  [!] Не удалось удалить уведомление о ветке: ${err.message}`);
  }
});

// Появился новый сервер — сразу подтягиваем его эмодзи
client.on('guildCreate', () => {
  emojis.refresh(client, { force: true }).catch(() => {});
});

// Пользователь сменил аватарку/имя — сбрасываем закэшированную ссылку,
// чтобы прокси-аватарка сразу отдала новую картинку.
client.on('userUpdate', (oldUser, newUser) => {
  avatars.invalidateUserAvatar(newUser?.id || oldUser?.id);
});

// Кто-то пришёл или ушёл — счётчик участников больше не актуален.
// (Срабатывает, если у бота включено право «Участники сервера»;
// без него число всё равно обновится при следующем показе раздела.)
client.on('guildMemberAdd', (member) => memberCountCache.delete(member.guild.id));
client.on('guildMemberRemove', (member) => memberCountCache.delete(member.guild.id));

// ---------------------------------------------------------------------------
// Обработка слеш-команд
// ---------------------------------------------------------------------------

// Отправляет карточку обычным сообщением (без заголовка «использовал /команду»),
// а взаимодействие подтверждает невидимо: без эфемерного текста «… отправлено 👇»
// и без индикатора «SlendyWing думает».
async function sendCardSilently(interaction, payload) {
  try {
    await interaction.reply({ content: '\u200b', flags: MessageFlags.Ephemeral });
    await interaction.deleteReply().catch(() => {});
  } catch {
    // взаимодействие уже подтверждено — просто отправляем карточку
  }
  return interaction.channel.send(payload);
}

client.on('interactionCreate', async (interaction) => {
  if (interaction.isButton()) {
    const id = interaction.customId;

    // nav:* — обычная навигация, test:* — кнопки команды /тест
    if (id.startsWith('nav:')) {
      try {
        await sendSection(interaction, id.slice(4), 'nav');
      } catch (err) {
        console.log(`  [!] Ошибка навигации (${id}): ${err?.stack || err?.message || err}`);
      }
      return;
    }

    if (id.startsWith('test:')) {
      try {
        await sendSection(interaction, id.slice(5), 'test');
      } catch (err) {
        console.log(`  [!] Ошибка тестовой навигации (${id}): ${err?.stack || err?.message || err}`);
      }
      return;
    }

    // rolemenu:* — переходы внутри меню ролей
    if (id.startsWith('rolemenu:')) {
      try {
        await roles.showMenu(interaction, id.slice(9));
      } catch (err) {
        console.log(`  [!] Ошибка меню ролей: ${err.message}`);
      }
      return;
    }

    // roletoggle:<категория>:<id> — выдать/снять роль по клику
    if (id.startsWith('roletoggle:')) {
      try {
        const rest = id.slice(11);
        const sep = rest.indexOf(':');
        const categoryKey = sep === -1 ? '' : rest.slice(0, sep);
        const roleId = sep === -1 ? rest : rest.slice(sep + 1);
        await roles.toggleRole(interaction, roleId, categoryKey);
      } catch (err) {
        console.log(`  [!] Ошибка выдачи роли: ${err.message}`);
      }
      return;
    }

    // adcreate — открыть окно создания рекламы
    if (id === 'adcreate') {
      try {
        await ads.openModal(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка окна рекламы: ${err.message}`);
      }
      return;
    }

    // addelete:<id автора> — удалить публикацию (автор или модератор)
    if (id.startsWith('addelete:')) {
      try {
        await ads.deleteAd(interaction, id.slice(9));
      } catch (err) {
        console.log(`  [!] Ошибка удаления рекламы: ${err.message}`);
      }
      return;
    }

    // search:create — открыть окно поиска тимейтов
    if (id === 'search:create') {
      try {
        await search.openModal(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка окна поиска тимейтов: ${err.message}`);
      }
      return;
    }

    // search:delete:<id автора> — удалить объявление (автор или модератор)
    if (id.startsWith('search:delete:')) {
      try {
        await search.deletePost(interaction, id.slice('search:delete:'.length));
      } catch (err) {
        console.log(`  [!] Ошибка удаления поиска тимейтов: ${err.message}`);
      }
      return;
    }

    // otziv:create — открыть окно отзыва
    if (id === 'otziv:create') {
      try {
        await otzivy.openModal(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка окна отзыва: ${err.message}`);
      }
      return;
    }

    // otziv:answer — открыть окно ответа администрации на отзыв
    if (id === 'otziv:answer') {
      try {
        await otzivy.openAnswerModal(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка окна ответа на отзыв: ${err.message}`);
      }
      return;
    }

    // otziv:delete:<id автора> — удалить отзыв (автор или модератор)
    if (id.startsWith('otziv:delete:')) {
      try {
        await otzivy.deletePost(interaction, id.slice('otziv:delete:'.length));
      } catch (err) {
        console.log(`  [!] Ошибка удаления отзыва: ${err.message}`);
      }
      return;
    }

    // rwcreate — открыть выбор игры и достижения
    if (id === 'rwcreate') {
      try {
        await review.openGameMenu(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка окна проверки достижений: ${err.message}`);
      }
      return;
    }

    // rwdelete:<id автора> — удалить публикацию (автор или модератор)
    if (id.startsWith('rwdelete:')) {
      try {
        await review.deletePost(interaction, id.slice(9));
      } catch (err) {
        console.log(`  [!] Ошибка удаления публикации достижения: ${err.message}`);
      }
      return;
    }

    // rwaccept / rwreject — принять или отклонить достижение (админ или модератор)
    if (id === 'rwaccept' || id === 'rwreject') {
      try {
        await review.decidePost(interaction, id === 'rwaccept' ? 'accepted' : 'rejected');
      } catch (err) {
        console.log(`  [!] Ошибка решения по достижению: ${err.message}`);
      }
      return;
    }

    // predcreate — выбрать пункт и правило для предупреждения
    if (id === 'predcreate') {
      try {
        await pred.openPointMenu(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора правила: ${err.message}`);
      }
      return;
    }

    // preddelete — удалить предупреждение (администратор или модератор)
    if (id === 'preddelete') {
      try {
        await pred.deletePost(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка удаления предупреждения: ${err.message}`);
      }
      return;
    }

    // predunmute:<id участника> — спросить подтверждение размута
    if (id.startsWith('predunmute:')) {
      try {
        await pred.askUnmute(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка подтверждения размута: ${err.message}`);
      }
      return;
    }

    // predunmuteok:<id участника>;<id публикации> — размутить
    if (id.startsWith('predunmuteok:')) {
      try {
        await pred.unmuteMember(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка размута: ${err.message}`);
      }
      return;
    }

    // predungulag:<id участника> — спросить подтверждение выпуска из гулага
    if (id.startsWith('predungulag:')) {
      try {
        await pred.askReleaseGulag(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка подтверждения выпуска: ${err.message}`);
      }
      return;
    }

    // predungulagok:<id участника>;<id публикации> — выпустить из гулага
    if (id.startsWith('predungulagok:')) {
      try {
        await pred.releaseGulag(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выпуска из гулага: ${err.message}`);
      }
      return;
    }

    // games:* — каталог игр
    if (id.startsWith('games:')) {
      try {
        await games.handleButton(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка меню игр: ${err.message}`);
      }
      return;
    }

    // slendytub:* — кнопки карточки «ЮТУБЕРЫ ПО SLENDYTUBBIES»
    if (id.startsWith('slendytub:')) {
      try {
        await slendytub.handleButton(interaction, id.slice(10));
      } catch (err) {
        console.log(`  [!] Ошибка меню SlendyTub: ${err.message}`);
      }
      return;
    }

    return;
  }

  // Селект цветов в меню ролей и выбор игры в /игры
  if (interaction.isStringSelectMenu()) {
    // rwgame:<id карточки> — выбрали игру для проверки достижения
    if (interaction.customId.startsWith('rwgame:')) {
      try {
        await review.pickGame(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора игры для проверки: ${err.message}`);
      }
      return;
    }

    // rwach:<id карточки>;<игра> — выбрали достижение, открываем окно
    if (interaction.customId.startsWith('rwach:')) {
      try {
        await review.pickAchievement(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора достижения: ${err.message}`);
      }
      return;
    }

    // predpoint:<id карточки> — выбрали пункт правил
    if (interaction.customId.startsWith('predpoint:')) {
      try {
        await pred.pickPoint(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора пункта правил: ${err.message}`);
      }
      return;
    }

    // predrule:<id карточки>;<пункт> — выбрали правило, открываем окно
    if (interaction.customId.startsWith('predrule:')) {
      try {
        await pred.pickRule(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора правила: ${err.message}`);
      }
      return;
    }

    if (interaction.customId.startsWith('rolecolor:')) {
      try {
        await roles.pickColor(interaction, interaction.customId.slice(10));
      } catch (err) {
        console.log(`  [!] Ошибка выбора цвета: ${err.message}`);
      }
      return;
    }

    if (interaction.customId.startsWith('games:')) {
      try {
        await games.handleButton(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора игры: ${err.message}`);
      }
      return;
    }

    if (interaction.customId.startsWith('ach:')) {
      try {
        await achievements.handleComponent(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выбора достижения: ${err.message}`);
      }
      return;
    }
  }

  // Окно создания рекламы
  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'admodal') {
      try {
        await ads.submitAd(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка публикации рекламы: ${err.message}`);
      }
      return;
    }

    if (interaction.customId === 'search:modal') {
      try {
        await search.submitPost(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка публикации поиска тимейтов: ${err.message}`);
      }
      return;
    }

    if (interaction.customId === 'otziv:modal') {
      try {
        await otzivy.submitPost(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка публикации отзыва: ${err.message}`);
      }
      return;
    }

    // Окно ответа администрации: otziv:answer_modal:<id сообщения с отзывом>
    if (interaction.customId.startsWith('otziv:answer_modal:')) {
      try {
        await otzivy.submitAnswer(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка сохранения ответа на отзыв: ${err.message}`);
      }
      return;
    }

    if (interaction.customId.startsWith('rwmodal')) {
      try {
        await review.submitPost(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка публикации проверки достижений: ${err.message}`);
      }
      return;
    }

    // Окно выдачи предупреждения: predmodal:<id сообщения с «➕»>
    if (interaction.customId.startsWith('predmodal')) {
      try {
        await pred.submitPred(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка выдачи предупреждения: ${err.message}`);
      }
      return;
    }

    // Окно анкеты ютубера: slendytub:apply1 (шаг 1) и slendytub:apply2 (шаг 2)
    if (interaction.customId.startsWith('slendytub:')) {
      try {
        await slendytub.handleModal(interaction);
      } catch (err) {
        console.log(`  [!] Ошибка заявки SlendyTub: ${err.message}`);
      }
      return;
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === 'навигация' || interaction.commandName === 'тест') {
      const isTest = interaction.commandName === 'тест';

      const embed = new EmbedBuilder()
        .setAuthor({
          name: '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺',
          iconURL: avatars.authorIcon(interaction),
        })
        .setColor(isTest ? nav.TEST_SECTION_COLOR : nav.SECTION_COLOR);

      const bannerUrl = isTest ? nav.TEST_BANNER_URL : nav.BANNER_URL;
      if (bannerUrl) embed.setImage(bannerUrl);

      // Карточку отправляем обычным сообщением — так над ботом не появляется
      // «использовал /навигацию», а взаимодействие подтверждаем невидимо
      await sendCardSilently(interaction, {
        embeds: [embed],
        components: isTest ? testNavRows() : navRows(),
      });
      return;
    }

    if (interaction.commandName === 'нарушения') {
      // Тот же раздел, что и по кнопке «НАРУШЕНИЯ» в /навигация
      await sendSection(interaction, 'violations', 'nav');
      return;
    }

    if (interaction.commandName === 'роли') {
      // Карточку меню ролей отправляем обычным сообщением
      await sendCardSilently(interaction, roles.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'пиар') {
      // Карточку меню рекламы отправляем обычным сообщением
      await sendCardSilently(interaction, ads.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'игры') {
      // Карточка игр — обычным сообщением, чтобы кнопками могли пользоваться все
      await sendCardSilently(interaction, games.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'достижение') {
      // Карточка достижений — обычным сообщением, чтобы меню могли пользоваться все
      await sendCardSilently(interaction, achievements.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'првдостижений') {
      // Карточка проверки достижений — обычным сообщением, чтобы кнопкой могли пользоваться все
      await sendCardSilently(interaction, review.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'поиск') {
      // Карточка поиска тимейтов — обычным сообщением, чтобы кнопкой могли пользоваться все
      await sendCardSilently(interaction, search.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'отзывы') {
      // Карточка отзывов — обычным сообщением, чтобы кнопкой могли пользоваться все
      await sendCardSilently(interaction, otzivy.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'slendytub') {
      // Карточка ютуберов по Slendytubbies — обычным сообщением, чтобы кнопками могли пользоваться все
      await sendCardSilently(interaction, slendytub.mainView(interaction));
      return;
    }

    if (interaction.commandName === 'пред') {
      // Команда для модераторов и роли «Крылышки»: остальным — отказ
      const data = pred.read();
      if (!pred.canModerate(interaction, data)) {
        await interaction.reply(pred.deniedView(data));
        return;
      }

      await sendCardSilently(interaction, pred.mainView(interaction));
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({
        content: 'Нужны права «Управление сервером».',
        ephemeral: true,
      });
      return;
    }

    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({ content: 'Команда работает только на сервере.', ephemeral: true });
      return;
    }

    if (interaction.commandName === 'servericon') {
      await interaction.reply(avatars.thumbnail(interaction));
      return;
    }

    const channels = tempVoiceChannels(guild);

    if (interaction.commandName === 'status') {
      const blocked = channels.filter((ch) => isBlocked(ch)).size;
      const category = guild.channels.cache.get(CATEGORY_ID);
      const role = guild.roles.cache.get(ROLE_ID);

      await interaction.reply({
        ephemeral: true,
        content: [
          `**Бот:** ${client.user.tag}`,
          `**Онлайн:** ${Math.floor(process.uptime() / 60)} мин`,
          `**Сервер:** ${guild.name}`,
          `**Категория:** ${category ? category.name : 'не найдена'}`,
          `**Роль:** ${role ? role.name : 'не найдена'}`,
          `**Каналов в категории:** ${channels.size}`,
          `**Из них закрыто:** ${blocked}`,
        ].join('\n'),
      });
      return;
    }

    if (interaction.commandName === 'channels') {
      if (channels.size === 0) {
        await interaction.reply({ content: 'В категории нет голосовых каналов.', ephemeral: true });
        return;
      }

      const lines = channels.map((ch) => `${isBlocked(ch) ? '🔒' : '🔓'} ${ch.name}`);
      await interaction.reply({
        ephemeral: true,
        content: `**Голосовые каналы категории (${channels.size}):**\n${lines.join('\n')}`,
      });
      return;
    }

    if (interaction.commandName === 'block') {
      await interaction.reply({ content: '\u200b', flags: MessageFlags.Ephemeral });

      let done = 0;
      const failed = [];
      for (const ch of channels.values()) {
        try {
          await blockRole(ch);
          done++;
        } catch (err) {
          failed.push(`${ch.name}: ${err.message}`);
        }
      }

      await interaction.editReply({
        content:
          `Закрыто каналов: **${done}**` +
          (failed.length ? `\nОшибки:\n${failed.join('\n')}` : ''),
      });
      return;
    }

    if (interaction.commandName === 'unblock') {
      await interaction.reply({ content: '\u200b', flags: MessageFlags.Ephemeral });

      let done = 0;
      for (const ch of channels.values()) {
        try {
          if (await unblockRole(ch)) done++;
        } catch {
          // пропускаем
        }
      }

      await interaction.editReply({ content: `Запрет снят с каналов: **${done}**` });
    }
  } catch (err) {
    console.log(`  [!] Ошибка команды: ${err.message}`);

    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: `Ошибка: ${err.message}` }).catch(() => {});
    } else {
      await interaction
        .reply({ content: `Ошибка: ${err.message}`, ephemeral: true })
        .catch(() => {});
    }
  }
});

client.login(TOKEN).catch((err) => {
  console.log('');
  console.log(`  [Ошибка входа] ${err.message}`);
  console.log('  Скорее всего токен неверный или сброшен.');
  console.log('  Запусти ярлык "SlendyWing Guard" заново и впиши новый токен в Блокноте.');
  console.log('');
});

// ---------------------------------------------------------------------------
// Мини-HTTP-сервер. Нужен только для хостинга (Render), локально не мешает.
// ---------------------------------------------------------------------------
const PORT = process.env.PORT;
const selfPing = { count: 0, lastAt: null, ok: null };

if (PORT) {
  const http = require('node:http');

  const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost');

        // Живая аватарка для миниатюр: всегда текущая аватарка бота (GIF/PNG).
        if (
          url.pathname === '/avatar.png' ||
          url.pathname === '/avatar.gif' ||
          url.pathname === '/avatar'
        ) {
          await avatars.serveAvatar(req, res, client, resolveGuild());
          return;
        }

        // Стабильные аватарки участников для карточек: /user-avatar/<id>/<версия>.<ext>
        const userAvatarMatch = url.pathname.match(
          /^\/user-avatar\/(\d{1,25})(?:\/[^/]*)?$/
        );
        if (userAvatarMatch) {
          await avatars.serveUserAvatar(req, res, client, userAvatarMatch[1]);
          return;
        }

        const body = {
          ok: true,
          botOnline: client.isReady(),
          botTag: client.user ? client.user.tag : null,
          uptimeSec: Math.round(process.uptime()),
          memMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
          selfPing: { count: selfPing.count, lastAt: selfPing.lastAt, ok: selfPing.ok },
          avatarUrl: avatars.thumbnail({ client, guild: resolveGuild() }),
          authorIcon: avatars.authorIcon({ client, guild: resolveGuild() }),
          guilds: client.guilds.cache.map((g) => ({ name: g.name, id: g.id })),
        };
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(body, null, 2));
      } catch (err) {
        console.log(`  [!] Ошибка HTTP-сервера: ${err?.message || err}`);
        try {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          }
          res.end(`Server error: ${err.message}`);
        } catch {}
      }
    });

  // Ошибка самого сервера (например, порт занят) не должна молча ронять процесс.
  server.on('error', (err) => console.log(`  [!] Ошибка HTTP-сервера: ${err?.message || err}`));
  server.listen(Number(PORT), () => {
    console.log(`  HTTP-порт ${PORT} открыт (для хостинга)`);
  });

  // Самопинг: не даём бесплатному Render уснуть.
  // Render сам передаёт переменную RENDER_EXTERNAL_URL.
  // Пингуем сразу и каждые 2 минуты (запас на случай задержек сети),
  // а ответ обязательно дочитываем/сбрасываем, чтобы не копить соединения.
  const selfUrl =
    process.env.RENDER_EXTERNAL_URL ||
    (process.env.RENDER || process.env.PORT ? 'https://slendywing-guard.onrender.com' : '');
  if (selfUrl) {
    const pingUrl = selfUrl.endsWith('/') ? selfUrl : `${selfUrl}/`;
    const ping = () => {
      selfPing.count += 1;
      selfPing.lastAt = new Date().toISOString();
      fetch(pingUrl, { signal: AbortSignal.timeout(20000) })
        .then((res) => {
          selfPing.ok = res.ok;
          return res.body?.cancel?.().catch(() => {});
        })
        .catch(() => {
          selfPing.ok = false;
        });
    };
    ping();
    setInterval(ping, 2 * 60 * 1000).unref?.();
    console.log(`  Самопинг каждые 2 минуты: ${pingUrl}`);
  }
}

// Если связь с Discord потерялась и бот не вернулся сам — переподключаемся.
let offlineSince = 0;
let reconnectAttempts = 0;
let reconnecting = false;
setInterval(async () => {
  if (client.isReady()) {
    if (offlineSince) console.log('  [OK] Бот снова в сети.');
    offlineSince = 0;
    reconnectAttempts = 0;
    return;
  }
  if (reconnecting) return;

  if (!offlineSince) offlineSince = Date.now();
  // Первая попытка — через 10 минут без связи, дальше — каждые 2 минуты
  const waitMs = reconnectAttempts ? 2 * 60 * 1000 : 10 * 60 * 1000;
  if (Date.now() - offlineSince < waitMs) return;

  offlineSince = Date.now();
  reconnectAttempts += 1;
  reconnecting = true;
  console.log(`  [!] Нет связи с Discord — переподключаюсь (попытка ${reconnectAttempts})...`);

  try {
    try {
      client.destroy();
    } catch {}
    await client.login(TOKEN);
    console.log('  [OK] Переподключение выполнено.');
  } catch (err) {
    console.log(`  [!] Переподключение не удалось: ${err?.message || err}`);
  } finally {
    reconnecting = false;
  }
}, 30 * 1000).unref?.();

// Одиночная ошибка в обработчике не должна ронять всего бота.
function logProcessError(kind, err) {
  const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  console.log(`  [!] ${kind}: ${err?.stack || err?.message || err} (память ${rssMb} МБ)`);
}
process.on('unhandledRejection', (err) => logProcessError('Необработанная ошибка', err));
process.on('uncaughtException', (err) => logProcessError('Непойманная ошибка', err));
