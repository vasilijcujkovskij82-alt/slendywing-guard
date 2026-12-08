'use strict';

// Поиск тимейтов (/поиск).
//
// /поиск -> главная карточка с кнопкой «➕»;
// «➕»   -> окно с ником, игрой, описанием и контактом;
// отправка -> под главной карточкой появляется объявление автора;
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

  const name = new LabelBuilder()
    .setLabel('Ваш ник')
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('search_name')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(100)
        .setPlaceholder('Как к тебе обращаться')
    );

  const game = new LabelBuilder()
    .setLabel('Игра / занятие')
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('search_game')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(100)
        .setPlaceholder('Например: Roblox, Minecraft, CS2')
    );

  const description = new LabelBuilder()
    .setLabel('Описание')
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('search_desc')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000)
        .setPlaceholder('Кого ищешь, когда играешь, требования')
    );

  const contact = new LabelBuilder()
    .setLabel('Контакт / ссылка')
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('search_contact')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(300)
        .setPlaceholder('Необязательно: Discord, сервер или ссылка')
    );

  modal.addComponents(name, game, description, contact);
  await interaction.showModal(modal);
}

// ---------------------------------------------------------------------------
// Публикация объявления
// ---------------------------------------------------------------------------
function displayNameOf(interaction) {
  const user = interaction.user;
  const member = interaction.member;
  return member?.displayName || user?.username || 'участник';
}

function avatarOf(interaction) {
  const user = interaction.user;
  const member = interaction.member;
  return (
    member?.displayAvatarURL?.({ size: 128 }) ||
    user?.displayAvatarURL?.({ size: 128 }) ||
    null
  );
}

function deleteButton(authorId) {
  return new ButtonBuilder()
    .setCustomId(`search:delete:${authorId}`)
    .setEmoji('🗑️')
    .setStyle(ButtonStyle.Danger);
}

function publicationView(interaction, values) {
  const user = interaction.user;
  const displayName = displayNameOf(interaction);
  const avatar = avatarOf(interaction);

  const lines = [
    `## 𝄢👤│ ${values.name}`,
    `> **Игра / занятие:** ${values.game}`,
    '',
    values.description,
  ];
  if (values.contact) lines.push('', `> **Контакт:** ${values.contact}`);

  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setAuthor({
      name: displayName,
      iconURL: avatar || undefined,
      url: user?.id ? `https://discord.com/users/${user.id}` : undefined,
    })
    .setDescription(emojis.resolve(lines.join('\n')).slice(0, 4096))
    .setFooter({ text: 'Поиск тимейтов • SlendyWing' })
    .setTimestamp();

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(deleteButton(user.id))],
    allowedMentions: { parse: [] },
  };
}

async function submitPost(interaction) {
  const name = interaction.fields.getTextInputValue('search_name').trim();
  const game = interaction.fields.getTextInputValue('search_game').trim();
  const description = interaction.fields.getTextInputValue('search_desc').trim();
  const contact = interaction.fields.getTextInputValue('search_contact').trim();

  if (!name || !game || !description) {
    await interaction.reply({
      content: 'Заполни ник, игру и описание.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Сообщение с «➕» запоминаем до deferReply — потом interaction.message пустеет
  const sourceMessage = interaction.message ?? null;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const payload = publicationView(interaction, { name, game, description, contact });
    const options = {
      ...payload,
      allowedMentions: { parse: [], repliedUser: false },
    };

    if (sourceMessage?.reply) {
      await sourceMessage.reply(options);
    } else {
      await interaction.channel.send(payload);
    }

    await interaction.editReply({ content: '✅ Поиск опубликован.' });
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
