'use strict';

// Поиск тимейтов (/поиск).
//
// /поиск -> главная карточка с кнопкой «➕»;
// «➕»   -> окно «Чем будете заниматься»;
// отправка -> под главной карточкой появляется объявление с пингом роли,
//              упоминанием участника и занятием;
// «🗑️»  -> удаление объявления автором или модератором.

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

const COLOR = 0x262b64;
const AUTHOR = '༻𝐒𝐋𝐄𝐍𝐃𝐘𝐖𝐈𝐍𝐆༺';
const BANNER_FILE = 'search-banner.png';
// Роль, которую пингуем в каждом объявлении.
const SEARCH_ROLE_ID = '1568791220505813083';

const MAIN_TEXT = [
  '# ༻ПОИСК ТИМЕЙТОВ༺',
  '> ### 𝄢❔│ Это система поиска тимейтов для приятного время провождение!',
  '',
  '> ## 𝄢 ✅ │ Для того, что бы прорекламировать, нажмите на кнопку ➕ ниже.',
  '# ──༺༻──',
].join('\n');

// ---------------------------------------------------------------------------
// Главная карточка
// ---------------------------------------------------------------------------
function createButton() {
  return new ButtonBuilder()
    .setCustomId('search:create')
    .setLabel('➕')
    .setStyle(ButtonStyle.Secondary);
}

function mainView(interaction) {
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setAuthor({
      name: AUTHOR,
      iconURL: avatars.authorIcon(interaction),
    })
    .setDescription(emojis.resolve(MAIN_TEXT));

  const thumbnail = avatars.thumbnail(interaction);
  if (thumbnail) embed.setThumbnail(thumbnail);

  const banner = avatars.assetUrl(BANNER_FILE);
  if (banner) embed.setImage(banner);

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(createButton())],
  };
}

// ---------------------------------------------------------------------------
// Окно создания поиска
// ---------------------------------------------------------------------------
async function openModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('search:modal')
    .setTitle('Оформите поиск');

  const activity = new LabelBuilder()
    .setLabel('Чем будете заниматься')
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('search_activity')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000)
        .setPlaceholder('Подробнее чем вы будете заниматься')
    );

  modal.addComponents(activity);
  await interaction.showModal(modal);
}

// ---------------------------------------------------------------------------
// Публикация объявления
// ---------------------------------------------------------------------------
function deleteButton(authorId) {
  return new ButtonBuilder()
    .setCustomId(`search:delete:${authorId}`)
    .setEmoji('🗑️')
    .setStyle(ButtonStyle.Danger);
}

function publicationView(interaction, values) {
  const user = interaction.user;
  const activity = String(values.activity || '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();

  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setDescription(
      emojis
        .resolve(`## 𝄢 👤 │ <@${user.id}>\n## 𝄢 👤 │ ${activity}`)
        .slice(0, 4096)
    );

  return {
    content: `# ༻ 🟣 │ <@&${SEARCH_ROLE_ID}>`,
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(deleteButton(user.id))],
    allowedMentions: {
      parse: [],
      roles: [SEARCH_ROLE_ID],
      repliedUser: false,
    },
  };
}

async function submitPost(interaction) {
  const activity = interaction.fields.getTextInputValue('search_activity').trim();

  if (!activity) {
    await interaction.reply({
      content: 'Напиши, чем будете заниматься.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Сообщение с «➕» запоминаем до deferReply — потом interaction.message пустеет
  const sourceMessage = interaction.message ?? null;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const payload = publicationView(interaction, { activity });

    if (sourceMessage?.reply) {
      await sourceMessage.reply(payload);
    } else {
      await interaction.channel.send(payload);
    }

    // Подтверждение не показываем — сразу убираем служебный ответ.
    await interaction.deleteReply().catch(() => {});
  } catch (err) {
    await interaction
      .editReply({ content: `Не удалось опубликовать: ${err.message}` })
      .catch(() => {});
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

  return false;
}

async function deletePost(interaction, authorId) {
  const isAuthor = interaction.user?.id === authorId;

  if (!isAuthor && !canModerate(interaction)) {
    await interaction.reply({
      content: '❌ Удалить поиск может только автор или модератор.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();
  await interaction.message.delete().catch(() => {});
}

module.exports = {
  mainView,
  openModal,
  submitPost,
  deletePost,
  canModerate,
};
