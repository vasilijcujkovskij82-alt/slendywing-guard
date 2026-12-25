'use strict';

// Локальный редактор текстов навигации.
// Запуск: "Редактор.bat" -> откроется http://127.0.0.1:3060

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const AVATAR_ICON_PATH = path.join(ASSETS_DIR, 'slendywing-icon.gif');
const AVATAR_AUTHOR_PATH = path.join(ASSETS_DIR, 'slendywing-avatar.png');
const MAX_AVATAR_BYTES = 20 * 1024 * 1024;
const MAX_AVATAR_GIF_BYTES = 12 * 1024 * 1024;
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const CONTENT_PATH = path.join(ROOT, 'content.json');
const ROLES_PATH = path.join(ROOT, 'roles.json');
const ADS_PATH = path.join(ROOT, 'ads.json');
const SEARCH_PATH = path.join(ROOT, 'search.json');
const OTZIVY_PATH = path.join(ROOT, 'otzivy.json');
const GAMES_PATH = path.join(ROOT, 'games.json');
const ACHIEVEMENTS_PATH = path.join(ROOT, 'achievements.json');
const SLENDYTUB_PATH = path.join(ROOT, 'slendytub.json');
const REVIEW_PATH = path.join(ROOT, 'review.json');
const PRED_PATH = path.join(ROOT, 'pred.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = 3060;

const GIT = fs.existsSync('C:\\Program Files\\Git\\cmd\\git.exe')
  ? 'C:\\Program Files\\Git\\cmd\\git.exe'
  : 'git';

// ---------------------------------------------------------------------------
// Список эмодзи для подсказки в редакторе
// ---------------------------------------------------------------------------
const DISCORD_API = 'https://discord.com/api/v10';
const GUILD_ID = '1283395341881835581';

let emojiCache = { at: 0, list: [] };

function readToken() {
  try {
    const raw = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const line = raw.split(/\r?\n/).find((l) => /^\s*TOKEN\s*=/.test(l));
    if (!line) return '';
    return line.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
  } catch {
    return '';
  }
}

async function apiGet(pathname, token) {
  const res = await fetch(`${DISCORD_API}${pathname}`, {
    headers: { Authorization: `Bot ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${pathname} -> ${res.status}`);
  return res.json();
}

async function loadEmojis() {
  if (Date.now() - emojiCache.at < 5 * 60 * 1000 && emojiCache.list.length) return emojiCache.list;

  const token = readToken();
  if (!token) throw new Error('В .env не найден TOKEN');

  const me = await apiGet('/users/@me', token);
  const list = [];

  // Эмодзи приложения — работают на любом сервере
  try {
    const appEmojis = await apiGet(`/applications/${me.id}/emojis`, token);
    for (const e of appEmojis.items || []) {
      list.push({ name: e.name, id: e.id, animated: !!e.animated, source: 'бот' });
    }
  } catch {
    // старые приложения без поддержки — не страшно
  }

  // Эмодзи серверов, где стоит бот
  let guilds = [];
  try {
    guilds = await apiGet('/users/@me/guilds', token);
  } catch {
    guilds = [];
  }

  for (const guild of guilds) {
    try {
      const guildEmojis = await apiGet(`/guilds/${guild.id}/emojis`, token);
      for (const e of guildEmojis) {
        list.push({ name: e.name, id: e.id, animated: !!e.animated, source: guild.name });
      }
    } catch {
      // нет доступа — пропускаем
    }
  }

  const seen = new Set();
  const unique = list
    .filter((e) => {
      const key = e.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  emojiCache = { at: Date.now(), list: unique };
  return unique;
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(body);
}

function runGit(args) {
  const result = spawnSync(GIT, args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return {
    ok: result.status === 0,
    out: `${result.stdout || ''}${result.stderr || ''}`.trim(),
  };
}

// Сохраняет файлы, коммитит и отправляет на GitHub.
// Render подхватит изменения по workflow deploy.yml.
function commitAndPush(files, message) {
  const add = runGit(['add', ...files]);
  if (!add.ok) return { ok: false, error: add.out };

  const commit = runGit(['commit', '-m', message]);
  const nothingToCommit =
    !commit.ok && /nothing to commit|nothing added to commit|no changes added to commit/i.test(commit.out);

  if (!commit.ok && !nothingToCommit) return { ok: false, error: commit.out };
  if (nothingToCommit) {
    return { ok: true, message: 'Сохранено. Изменений нет — деплой не нужен.' };
  }

  const push = runGit(['push']);
  if (!push.ok) return { ok: false, error: push.out };

  return { ok: true, message: 'Сохранено и отправлено. Render обновится через ~1–2 минуты.' };
}

// ---------------------------------------------------------------------------
// Аватарка: из загруженной картинки делаем GIF для миниатюры
// и PNG (первый кадр) для статичной иконки автора.
// ---------------------------------------------------------------------------
function fileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function runFfmpeg(args) {
  const result = spawnSync(FFMPEG, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
  });
  return {
    ok: result.status === 0,
    out: result.error?.code === 'ENOENT'
      ? 'ffmpeg не найден в PATH. Установи ffmpeg и перезапусти редактор.'
      : `${result.stdout || ''}${result.stderr || ''}${result.error ? result.error.message : ''}`.trim(),
  };
}

function convertAvatar(inputPath, workDir) {
  const palette = path.join(workDir, 'palette.png');
  const outGif = path.join(workDir, 'icon.gif');
  const outPng = path.join(workDir, 'author.png');

  const paletteStep = runFfmpeg([
    '-y',
    '-v',
    'error',
    '-i',
    inputPath,
    '-t',
    '10',
    '-vf',
    'fps=10,scale=256:256:flags=lanczos,palettegen=stats_mode=diff',
    palette,
  ]);
  if (!paletteStep.ok) {
    if (/Invalid data found|Error opening input/i.test(paletteStep.out)) {
      throw new Error('Не удалось распознать картинку. Загрузи PNG, JPG, GIF или WebP.');
    }
    throw new Error(`ffmpeg не смог разобрать картинку: ${paletteStep.out || 'неизвестная ошибка'}`);
  }

  const gifStep = runFfmpeg([
    '-y',
    '-v',
    'error',
    '-i',
    inputPath,
    '-i',
    palette,
    '-t',
    '10',
    '-lavfi',
    'fps=10,scale=256:256:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    outGif,
  ]);
  if (!gifStep.ok) {
    throw new Error(`ffmpeg не смог собрать GIF: ${gifStep.out || 'неизвестная ошибка'}`);
  }

  const pngStep = runFfmpeg([
    '-y',
    '-v',
    'error',
    '-i',
    inputPath,
    '-frames:v',
    '1',
    '-vf',
    'scale=256:256:flags=lanczos',
    '-pix_fmt',
    'rgba',
    outPng,
  ]);
  if (!pngStep.ok) {
    throw new Error(`ffmpeg не смог собрать PNG: ${pngStep.out || 'неизвестная ошибка'}`);
  }

  if (fileSize(outGif) < 100) throw new Error('Получился пустой GIF — проверь картинку.');
  if (fileSize(outPng) < 100) throw new Error('Получился пустой PNG — проверь картинку.');
  if (fileSize(outGif) > MAX_AVATAR_GIF_BYTES) {
    throw new Error('GIF получился слишком большим. Загрузи картинку покороче или проще.');
  }

  return { outGif, outPng };
}

function safeInputExtension(name) {
  const ext = path.extname(String(name || '')).toLowerCase();
  return /^\.(png|jpe?g|gif|webp|bmp|avif|tiff?)$/.test(ext) ? ext : '.bin';
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    return send(res, 200, html, 'text/html; charset=utf-8');
  }

  if (req.method === 'GET' && url.pathname === '/api/content') {
    try {
      return send(res, 200, fs.readFileSync(CONTENT_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/avatar') {
    return send(
      res,
      200,
      JSON.stringify({
        ok: true,
        icon: '/avatar/icon.gif',
        author: '/avatar/author.png',
        iconBytes: fileSize(AVATAR_ICON_PATH),
        authorBytes: fileSize(AVATAR_AUTHOR_PATH),
      })
    );
  }

  if (
    req.method === 'GET' &&
    (url.pathname === '/avatar/icon.gif' || url.pathname === '/avatar/author.png')
  ) {
    const isIcon = url.pathname === '/avatar/icon.gif';
    const filePath = isIcon ? AVATAR_ICON_PATH : AVATAR_AUTHOR_PATH;

    try {
      const data = fs.readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': isIcon ? 'image/gif' : 'image/png',
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch (err) {
      send(res, 404, JSON.stringify({ ok: false, error: err.message }));
    }

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/emojis') {
    loadEmojis()
      .then((list) => send(res, 200, JSON.stringify({ ok: true, emojis: list })))
      .catch((err) => send(res, 200, JSON.stringify({ ok: false, error: err.message, emojis: [] })));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/content') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.sections || typeof data.sections !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля sections' }));
      }

      try {
        fs.writeFileSync(CONTENT_PATH, JSON.stringify(data, null, 2), 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['content.json'], 'Update navigation texts via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/roles') {
    try {
      return send(res, 200, fs.readFileSync(ROLES_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/roles') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.categories || typeof data.categories !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля categories' }));
      }

      try {
        fs.writeFileSync(ROLES_PATH, JSON.stringify(data, null, 2), 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['roles.json'], 'Update role menu via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/ads') {
    try {
      return send(res, 200, fs.readFileSync(ADS_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/ads') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.publication || typeof data.publication !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля publication' }));
      }

      try {
        fs.writeFileSync(ADS_PATH, JSON.stringify(data, null, 2), 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['ads.json'], 'Update ads via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/search') {
    try {
      return send(res, 200, fs.readFileSync(SEARCH_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/search') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.publication || typeof data.publication !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля publication' }));
      }

      try {
        fs.writeFileSync(SEARCH_PATH, JSON.stringify(data, null, 2), 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['search.json'], 'Update search via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/otzivy') {
    try {
      return send(res, 200, fs.readFileSync(OTZIVY_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/otzivy') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.publication || typeof data.publication !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля publication' }));
      }

      if (data.startNumber !== undefined) {
        if (
          typeof data.startNumber !== 'number' ||
          !Number.isInteger(data.startNumber) ||
          data.startNumber < 0
        ) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: 'Первый номер отзыва должен быть целым числом от 0.' })
          );
        }
      }

      if ((data.main.text || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст главной карточки больше 4096 символов — Discord не примет.' })
        );
      }

      if ((data.publication.text || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст публикации больше 4096 символов — Discord не примет.' })
        );
      }

      if ((data.modal?.title || '').length > 45) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Заголовок окна больше 45 символов — Discord не примет.' })
        );
      }

      for (const [id, label] of [
        ['ratingLabel', 'Оценка от 1 до 5'],
        ['plusLabel', 'Плюсы'],
        ['minusLabel', 'Минусы'],
        ['otherLabel', 'Отзыв'],
      ]) {
        if ((data.modal?.[id] || '').length > 45) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Подпись поля «${label}» больше 45 символов — Discord не примет.` })
          );
        }
      }

      for (const [id, label] of [
        ['ratingPlaceholder', 'Оценка от 1 до 5'],
        ['plusPlaceholder', 'Плюсы'],
        ['minusPlaceholder', 'Минусы'],
        ['otherPlaceholder', 'Отзыв'],
      ]) {
        if ((data.modal?.[id] || '').length > 100) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Подсказка в поле «${label}» больше 100 символов — Discord не примет.` })
          );
        }
      }

      try {
        fs.writeFileSync(OTZIVY_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['otzivy.json'], 'Update reviews via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/games') {
    try {
      return send(res, 200, fs.readFileSync(GAMES_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/games') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.games || typeof data.games !== 'object' || Array.isArray(data.games)) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля games' }));
      }

      if (!data.categories || typeof data.categories !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля categories' }));
      }

      if (!data.achievements || typeof data.achievements !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля achievements' }));
      }

      for (const [key, game] of Object.entries(data.games)) {
        if (!game || typeof game !== 'object') {
          return send(res, 400, JSON.stringify({ ok: false, error: `Игра ${key} должна быть объектом` }));
        }
        if (typeof game.text !== 'string') {
          return send(res, 400, JSON.stringify({ ok: false, error: `У игры ${key} нет текста` }));
        }
        if (game.text.length > 4096) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Текст игры ${key} больше 4096 символов — Discord не примет.` })
          );
        }
        if (game.achievements !== 'yes' && game.achievements !== 'no') {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `У игры ${key} в achievements нужно "yes" или "no".` })
          );
        }
        if (game.parent !== undefined && game.parent !== '') {
          if (typeof game.parent !== 'string' || !data.games[game.parent]) {
            return send(
              res,
              400,
              JSON.stringify({ ok: false, error: `У игры ${key} родитель ${game.parent} не найден.` })
            );
          }
          if (game.parent === key) {
            return send(
              res,
              400,
              JSON.stringify({ ok: false, error: `Игра ${key} не может быть под-игрой сама у себя.` })
            );
          }
        }
      }

      for (const [key, game] of Object.entries(data.games)) {
        const seen = new Set([key]);
        let current = game.parent;
        while (current) {
          if (seen.has(current)) {
            return send(
              res,
              400,
              JSON.stringify({ ok: false, error: `Замкнутая вложенность игр вокруг ${key}.` })
            );
          }
          seen.add(current);
          current = data.games[current]?.parent;
        }
      }

      try {
        fs.writeFileSync(GAMES_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['games.json'], 'Update games catalog via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/achievements') {
    try {
      return send(res, 200, fs.readFileSync(ACHIEVEMENTS_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/achievements') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.pages || typeof data.pages !== 'object' || Array.isArray(data.pages)) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля pages' }));
      }

      if ((data.main.text || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст главной карточки больше 4096 символов — Discord не примет.' })
        );
      }

      for (const [key, page] of Object.entries(data.pages)) {
        if (!page || typeof page !== 'object') {
          return send(res, 400, JSON.stringify({ ok: false, error: `Страница ${key} должна быть объектом` }));
        }

        // Страница может состоять из нескольких рамок (embeds), иначе — одна рамка.
        const sections = Array.isArray(page.embeds) && page.embeds.length ? page.embeds : [page];
        let total = 0;

        for (const section of sections) {
          if (!section || typeof section !== 'object') {
            return send(
              res,
              400,
              JSON.stringify({ ok: false, error: `На странице ${key} рамка должна быть объектом` })
            );
          }
          const text = typeof section.text === 'string' ? section.text : '';
          if (text.length > 4096) {
            return send(
              res,
              400,
              JSON.stringify({ ok: false, error: `Текст рамки на странице ${key} больше 4096 символов.` })
            );
          }
          total += text.length;
        }

        if (total > 6000) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Страница ${key}: суммарно больше 6000 символов — Discord не примет.` })
          );
        }
      }

      try {
        fs.writeFileSync(ACHIEVEMENTS_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['achievements.json'], 'Update achievements via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/slendytub') {
    try {
      return send(res, 200, fs.readFileSync(SLENDYTUB_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/slendytub') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.buttons || typeof data.buttons !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля buttons' }));
      }

      if (!data.list || typeof data.list !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля list' }));
      }

      if (!data.list.pages || typeof data.list.pages !== 'object' || Array.isArray(data.list.pages)) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля list.pages' }));
      }

      if ((data.author || '').length > 256) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Имя автора больше 256 символов — Discord не примет.' })
        );
      }

      if ((data.main.text || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст главной карточки больше 4096 символов — Discord не примет.' })
        );
      }

      for (const [key, label] of [
        ['list', 'Открыть список ютуберов'],
        ['apply', 'Подать заявку'],
      ]) {
        if ((data.buttons[key] || '').length > 80) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Подпись кнопки «${label}» больше 80 символов — Discord не примет.` })
          );
        }
      }

      if ((data.emptyListText || '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст «заглушка списка» больше 2000 символов — Discord не примет.' })
        );
      }

      if (!data.apply || typeof data.apply !== 'object' || Array.isArray(data.apply)) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля apply' }));
      }

      if (
        !data.apply.publication ||
        typeof data.apply.publication !== 'object' ||
        Array.isArray(data.apply.publication)
      ) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля apply.publication' }));
      }

      for (const [key, label] of [
        ['title', 'Заголовок окна анкеты'],
        ['channelLabel', 'Ссылка на ваш канал'],
        ['avatarLabel', 'Аватарка вашего канала'],
        ['socialLabel', 'Ссылка на ваши социальные сети'],
      ]) {
        if (String(data.apply[key] ?? '').length > 45) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `«${label}» больше 45 символов — Discord не примет.` })
          );
        }
      }

      if (String(data.apply.confirmButton ?? '').length > 80) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Подпись кнопки «Я УВЕРЕН» больше 80 символов — Discord не примет.' })
        );
      }

      if (String(data.apply.confirmText ?? '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст предупреждения больше 4096 символов — Discord не примет.' })
        );
      }

      if (String(data.apply.incompleteText ?? '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст «Если поля не заполнены» больше 2000 символов — Discord не примет.' })
        );
      }

      const applyChannelId = String(data.apply.channelId ?? '').trim();
      if (applyChannelId && !/^\d{17,20}$/.test(applyChannelId)) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'ID канала для заявок: 17–20 цифр или пусто.' })
        );
      }

      if (String(data.apply.publication.text ?? '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст публикации заявки больше 4096 символов — Discord не примет.' })
        );
      }

      const pages = Object.entries(data.list.pages);
      if (pages.length > 25) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'В списке ютуберов не больше 25 страниц — Discord не покажет остальные.' })
        );
      }

      for (const [key, page] of pages) {
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(key)) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Ключ ютубера «${key}»: только латиница, цифры, _ и - (до 100 символов).` })
          );
        }

        if (!page || typeof page !== 'object' || Array.isArray(page)) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Ютубер ${key} должен быть объектом` })
          );
        }

        if ((page.option || '').length > 100) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Название ютубера «${key}» больше 100 символов — Discord не примет.` })
          );
        }

        if ((page.text || '').length > 4096) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Текст карточки ютубера «${key}» больше 4096 символов — Discord не примет.` })
          );
        }
      }

      try {
        fs.writeFileSync(SLENDYTUB_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['slendytub.json'], 'Update SlendyTub via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/review') {
    try {
      return send(res, 200, fs.readFileSync(REVIEW_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/review') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if ((data.main.text || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст главной карточки больше 4096 символов — Discord не примет.' })
        );
      }

      if ((data.publication?.text || '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст над карточкой больше 2000 символов — Discord не примет.' })
        );
      }

      if ((data.publication?.description || '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Строка ссылки на видео больше 2000 символов — Discord не примет.' })
        );
      }

      for (const [key, label] of [
        ['pending', 'На рассмотрении'],
        ['accepted', 'Принято'],
        ['rejected', 'Отклонено'],
      ]) {
        if ((data.status?.[key] || '').length > 2000) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Статус «${label}» больше 2000 символов — Discord не примет.` })
          );
        }
      }

      if (data.thread?.autoArchiveDuration !== undefined) {
        const duration = Number(data.thread.autoArchiveDuration);
        if (![60, 1440, 4320, 10080].includes(duration)) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: 'Автоархивация ветки: допустимо 60, 1440, 4320 или 10080 минут.' })
          );
        }
      }

      try {
        fs.writeFileSync(REVIEW_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['review.json'], 'Update review command via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/pred') {
    try {
      return send(res, 200, fs.readFileSync(PRED_PATH, 'utf8'));
    } catch (err) {
      return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/pred') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      if (!data || typeof data !== 'object' || !data.main || typeof data.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля main' }));
      }

      if (!data.publication || typeof data.publication !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля publication' }));
      }

      if ((data.main.text || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст главной карточки больше 4096 символов — Discord не примет.' })
        );
      }

      if ((data.publication.content || '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст над карточкой больше 2000 символов — Discord не примет.' })
        );
      }

      if ((data.publication.description || '').length > 4096) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Описание карточки больше 4096 символов — Discord не примет.' })
        );
      }

      if ((data.publication.author || '').length > 256) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Автор карточки больше 256 символов — Discord не примет.' })
        );
      }

      if (data.mute) {
        const maxHours = Number(data.mute.maxHours);
        if (!Number.isFinite(maxHours) || maxHours < 1 || maxHours > 672) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: 'Максимум мута должен быть от 1 до 672 часов.' })
          );
        }
      }

      if ((data.gulag?.releaseText || '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст выпуска из гулага больше 2000 символов — Discord не примет.' })
        );
      }

      for (const [id, label] of [
        ['mute', 'при муте'],
        ['muteGulag', 'при муте и гулаге'],
        ['gulag', 'при гулаге'],
        ['unmuted', 'при досрочном размуте'],
        ['muteExpired', 'по окончании мута'],
        ['gulagReleased', 'при выпуске из гулага'],
      ]) {
        if ((data.dm?.[id] || '').length > 2000) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Текст ЛС ${label} больше 2000 символов — Discord не примет.` })
          );
        }
      }

      if ((data.deniedText || '').length > 2000) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Текст при запрете действия больше 2000 символов — Discord не примет.' })
        );
      }

      if ((data.modal?.title || '').length > 45) {
        return send(
          res,
          400,
          JSON.stringify({ ok: false, error: 'Заголовок окна больше 45 символов — Discord не примет.' })
        );
      }

      for (const [id, label] of [
        ['memberLabel', 'Участник'],
        ['pointLabel', 'Пункт'],
        ['ruleLabel', 'Правило'],
        ['countLabel', 'Кол-во предупреждений за акт'],
        ['actLabel', 'Акт'],
        ['muteLabel', 'Выдача мута'],
        ['gulagLabel', 'Посадить в гулаг?'],
      ]) {
        if ((data.modal?.[id] || '').length > 45) {
          return send(
            res,
            400,
            JSON.stringify({ ok: false, error: `Подпись поля «${label}» больше 45 символов — Discord не примет.` })
          );
        }
      }

      try {
        fs.writeFileSync(PRED_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const result = commitAndPush(['pred.json'], 'Update warnings via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  // Загрузка новой аватарки: одна картинка → GIF (миниатюра) + PNG (автор).
  // Редактор конвертирует её локально, коммитит и пушит assets/.
  if (req.method === 'POST' && url.pathname === '/api/avatar') {
    let body = '';
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > 30_000_000) {
        tooLarge = true;
        body = '';
      }
    });

    req.on('end', () => {
      if (tooLarge) {
        return send(res, 413, JSON.stringify({ ok: false, error: 'Файл слишком большой (максимум 20 МБ).' }));
      }

      let data;
      try {
        data = JSON.parse(body || '{}');
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      const raw = String(data?.data || '');
      const match = raw.match(/^data:[^;]+;base64,(.*)$/s);
      const base64 = match ? match[1] : raw;
      if (!base64) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Не выбрана картинка.' }));
      }

      let buffer;
      try {
        buffer = Buffer.from(base64, 'base64');
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Не удалось прочитать файл.' }));
      }

      if (!buffer.length) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Пустой файл.' }));
      }
      if (buffer.length > MAX_AVATAR_BYTES) {
        return send(res, 413, JSON.stringify({ ok: false, error: 'Файл больше 20 МБ.' }));
      }

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-avatar-'));
      const inputPath = path.join(workDir, `input${safeInputExtension(data?.name)}`);

      try {
        fs.writeFileSync(inputPath, buffer);
        const { outGif, outPng } = convertAvatar(inputPath, workDir);

        if (!fs.existsSync(ASSETS_DIR)) fs.mkdirSync(ASSETS_DIR, { recursive: true });
        fs.copyFileSync(outGif, AVATAR_ICON_PATH);
        fs.copyFileSync(outPng, AVATAR_AUTHOR_PATH);

        const result = commitAndPush(
          ['assets/slendywing-icon.gif', 'assets/slendywing-avatar.png'],
          'Update card avatar via editor'
        );

        return send(
          res,
          result.ok ? 200 : 500,
          JSON.stringify({
            ...result,
            iconBytes: fileSize(AVATAR_ICON_PATH),
            authorBytes: fileSize(AVATAR_AUTHOR_PATH),
          })
        );
      } catch (err) {
        return send(res, 400, JSON.stringify({ ok: false, error: err.message }));
      } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
      }
    });

    return;
  }

  // Сохранение сразу нескольких файлов — используется вкладкой «Кнопки»
  if (req.method === 'POST' && url.pathname === '/api/save-all') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4_000_000) req.destroy();
    });

    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Некорректный JSON' }));
      }

      const content = data?.content;
      const roles = data?.roles;
      const ads = data?.ads;

      if (!content || typeof content !== 'object' || !content.sections || typeof content.sections !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля content.sections' }));
      }

      if (!roles || typeof roles !== 'object' || !roles.main || typeof roles.main !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля roles.main' }));
      }

      if (!roles.categories || typeof roles.categories !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля roles.categories' }));
      }

      if (ads && (typeof ads !== 'object' || !ads.main || typeof ads.main !== 'object')) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля ads.main' }));
      }

      if (ads && (!ads.publication || typeof ads.publication !== 'object')) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Нет поля ads.publication' }));
      }

      try {
        fs.writeFileSync(CONTENT_PATH, JSON.stringify(content, null, 2), 'utf8');
        fs.writeFileSync(ROLES_PATH, JSON.stringify(roles, null, 2), 'utf8');
        if (ads) fs.writeFileSync(ADS_PATH, JSON.stringify(ads, null, 2), 'utf8');
      } catch (err) {
        return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      }

      const files = ['content.json', 'roles.json'];
      if (ads) files.push('ads.json');

      const result = commitAndPush(files, 'Update buttons via editor');
      return send(res, result.ok ? 200 : 500, JSON.stringify(result));
    });

    return;
  }

  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`  Редактор: http://127.0.0.1:${PORT}`);
  console.log('  Закрой это окно, когда закончишь редактирование.');
});
