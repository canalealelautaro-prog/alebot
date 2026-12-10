import "./settings.js";
import main from '#main';
import events from '#events';
import makeWASocket, {
  Browsers,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  fetchLatestBaileysVersion,
  jidDecode,
  DisconnectReason
} from 'baileys';
import pino from "pino";
import qrcode from "qrcode-terminal";
import chalk from "chalk";
import cfonts from "cfonts";
import fs from "fs";
import path from "path";
import readlineSync from "readline-sync";
import { smsg, getCachedMeta, setCachedMeta } from "#serialize";
import cmdsLoader from '#system/cmdsLoader';
import "#system/database";
import startDiscord from './discord/index.js';
import { startSubBot } from './cmds/socket/subs.js';
import db from '#db';

const log = {
  info: (msg) => console.log(chalk.bgBlue.white.bold(`INFO`), chalk.white(msg)),
  success: (msg) => console.log(chalk.bgGreen.white.bold(`SUCCESS`), chalk.greenBright(msg)),
  warn: (msg) => console.log(chalk.bgYellowBright.blueBright.bold(`WARNING`), chalk.yellow(msg)),
  error: (msg) => console.log(chalk.bgRed.white.bold(`ERROR`), chalk.redBright(msg))
};

let phoneNumber = "";
let phoneInput = "";
const methodCodeQR = process.argv.includes("--qr");
const methodCode = process.argv.includes("code");

function normalizePhone(input) {
  let s = String(input).replace(/\D/g, '');
  if (!s) return '';
  if (s.startsWith('0')) s = s.replace(/^0+/, '');
  if (s.length === 10 && s.startsWith('3')) s = '57' + s;
  if (s.startsWith('52') && !s.startsWith('521') && s.length >= 12) s = '521' + s.slice(2);
  if (s.startsWith('54') && !s.startsWith('549') && s.length >= 11) s = '549' + s.slice(2);
  return s;
}

const { say } = cfonts;
console.log(chalk.magentaBright('\n❀ Iniciando...'));
say('Yuki Suou', {
  align: 'center',
  gradient: ['red', 'blue']
});
say('Made with love by Destroy', {
  font: 'console',
  align: 'center',
  gradient: ['blue', 'magenta']
});

const botTypes = [
  { name: 'SubBot', folder: path.join(global.sessionsDir, 'Subs'), starter: startSubBot },
];
if (!fs.existsSync('./tmp')) fs.mkdirSync('./tmp', { recursive: true });
global.conns = global.conns || [];
const reconnecting = new Set();
const msgStore = new Map();
const msgLimit = 500;

async function loadBots() {
  for (const { name, folder, starter } of botTypes) {
    if (!fs.existsSync(folder)) continue;
    const botIds = fs.readdirSync(folder);
    for (const userId of botIds) {
      const sessionPath = path.join(folder, userId);
      const credsPath = path.join(sessionPath, 'creds.json');
      if (!fs.existsSync(credsPath)) continue;
      if (global.conns.some((conn) => conn.userId === userId)) continue;
      if (reconnecting.has(userId)) continue;
      try {
        reconnecting.add(userId);
        await starter(null, null, '', false, userId, '');
      } catch (e) {
        console.log(chalk.gray(`[ loadBots ] Error iniciando ${name} ${userId}: ${e?.message || e}`));
        reconnecting.delete(userId);
      }
      await new Promise((res) => setTimeout(res, 2500));
    }
  }
  setTimeout(loadBots, 60 * 1000);
}

async function initDB() {
  db.initDB();
  db.clearDB();
  global.db = db;
  console.log(chalk.gray('[ ✿  ]  Base de datos cargada correctamente.'));
}

function cleanCache() {
  try {
    if (fs.existsSync('./tmp')) {
      const files = fs.readdirSync('./tmp');
      let cleaned = 0;
      for (const file of files) {
        try { fs.unlinkSync(path.join('./tmp', file)); cleaned++; } catch {}
      }
      if (cleaned > 0) console.log(chalk.gray(`[ ⚠ ] Cache tmp: ${cleaned} archivos eliminados`));
    }
  } catch (e) {
    console.error(chalk.red('Error en cleanCache: '), e);
  }
}

function clearSession() {
  try {
    const sessionDir = path.join(global.sessionsDir, 'Owner');
    if (!fs.existsSync(sessionDir)) return;
    for (const file of fs.readdirSync(sessionDir)) {
      try { fs.unlinkSync(path.join(sessionDir, file)); } catch {}
    }
    log.warn('Sesión del principal eliminada — reiniciando para vincular de nuevo...');
  } catch (e) {
    log.error(`clearSession → ${e?.message || e}`);
  }
}

function cleanupIncompleteSession() {
  const sessionDir = path.join(global.sessionsDir, 'Owner');
  const credsFile = path.join(sessionDir, 'creds.json');
  if (!fs.existsSync(credsFile)) return;
  try {
    const creds = JSON.parse(fs.readFileSync(credsFile, 'utf8'));
    if (!creds?.registered) {
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  } catch {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  }
}

cleanupIncompleteSession();

const envPhone = process.env.PAIRING_NUMBER || process.env.PHONE_NUMBER || process.env.WA_PHONE_NUMBER || "";
const hasTTY = Boolean(process.stdin.isTTY);
const credsExist = fs.existsSync(path.join(global.sessionsDir, 'Owner', 'creds.json'));

let opcion;
if (methodCodeQR) {
  opcion = "1";
} else if (methodCode || (envPhone && !credsExist)) {
  opcion = "2";
  if (!phoneNumber) {
    if (envPhone) {
      phoneNumber = normalizePhone(envPhone);
    } else {
      console.log(chalk.bold.redBright(`\nPor favor, Ingrese el número de WhatsApp.\n${chalk.bold.yellowBright("Ejemplo: +57301******")}\n${chalk.bold.magentaBright('---> ')}`));
      phoneInput = readlineSync.question("");
      phoneNumber = normalizePhone(phoneInput);
    }
  }
} else if (!credsExist) {
  if (!hasTTY) {
    console.log(chalk.yellow('[ ⚠ ] No se detectó una terminal interactiva. Se usará vinculación por código QR automáticamente.'));
    console.log(chalk.yellow('[ ⚠ ] Si preferís vincular con número de teléfono, definí la variable de entorno PAIRING_NUMBER.'));
    opcion = "1";
  } else {
    opcion = readlineSync.question(chalk.bold.white("\nSeleccione una opción:\n") + chalk.blueBright("1. Con código QR\n") + chalk.cyan("2. Con código de texto de 8 dígitos\n--> "));
    while (!/^[1-2]$/.test(opcion)) {
      console.log(chalk.bold.redBright(`No se permiten numeros que no sean 1 o 2, tampoco letras o símbolos especiales.`));
      opcion = readlineSync.question("--> ");
    }
    if (opcion === "2") {
      console.log(chalk.bold.redBright(`\nPor favor, Ingrese el número de WhatsApp.\n${chalk.bold.yellowBright("Ejemplo: +57301******")}\n${chalk.bold.magentaBright('---> ')}`));
      phoneInput = readlineSync.question("");
      phoneNumber = normalizePhone(phoneInput);
    }
  }
}

let bootTime = Date.now();
let reconexion = 0;
let badSessionCount = 0;
let botReady = false;
let isRestarting = false;
let pairingCodeGenerated = false;
const retriesLimit = 15;

const FALLBACK_WA_VERSION = [2, 3000, 1027934701];

async function resolveBaileysVersion() {
  // 1. Priorizar GitHub de Baileys (funciona sin bloqueos desde Railway)
  if (typeof fetchLatestBaileysVersion === 'function') {
    try {
      const { version, isLatest } = await fetchLatestBaileysVersion();
      if (Array.isArray(version) && version.length === 3) {
        log.info(`WA Version (Baileys): ${version.join('.')} (latest: ${isLatest})`);
        return version;
      }
    } catch (e) {
      log.warn(`fetchLatestBaileysVersion falló: ${e?.message || e}`);
    }
  }
  // 2. Respaldo directo contra WA Web
  if (typeof fetchLatestWaWebVersion === 'function') {
    try {
      const { version } = await fetchLatestWaWebVersion();
      if (Array.isArray(version) && version.length === 3) {
        log.info(`WA Version (Web): ${version.join('.')}`);
        return version;
      }
    } catch {}
  }
  log.warn(`Usando versión WA de respaldo: ${FALLBACK_WA_VERSION.join('.')}`);
  return FALLBACK_WA_VERSION;
}

async function warmupGroups(sock) {
  try {
    const allChats = db.getChat();
    const chatIds = allChats.map(c => c.id).filter(id => typeof id === 'string' && id.endsWith('@g.us')).slice(0, 50);
    if (!chatIds.length) return;
    console.log(chalk.gray(`[ ✿ ] Precargando metadata de ${chatIds.length} grupos...`));
    const t = Date.now();
    const batches = [];
    for (let i = 0; i < chatIds.length; i += 10) {
      batches.push(chatIds.slice(i, i + 10));
    }
    await Promise.allSettled(batches.map(batch => Promise.allSettled(batch.map(async id => {
      try {
        const meta = await sock.groupMetadata(id);
        if (meta) setCachedMeta(id, meta);
      } catch {}
    }))));
    console.log(chalk.gray(`[ ✿ ] Warmup completado en ${Date.now() - t}ms`));
  } catch (e) {
    console.log(chalk.gray(`[ ✿ ] warmupGroups → ${e?.message || e}`));
  }
}

export async function startBot() {
  if (isRestarting) return;
  isRestarting = true;
  pairingCodeGenerated = false;
  bootTime = Date.now();
  const sessionDir = path.join(global.sessionsDir, 'Owner');
  fs.mkdirSync(sessionDir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);

  console.info = () => {};
  console.debug = () => {};

  const waVersion = await resolveBaileysVersion();

  const sock = makeWASocket({
    version: waVersion,
    logger: pino({ level: 'error' }),
    browser: Browsers.ubuntu('Chrome'),
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
    },
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    shouldIgnoreJid: (jid) => jid.endsWith('@broadcast'),
    keepAliveIntervalMs: 25_000,
    connectTimeoutMs: 60_000,
    defaultQueryTimeoutMs: 60_000,
    getMessage: async (key) => msgStore.get(key.remoteJid + ':' + key.id),
  });

  global.sock = sock;
  sock.ev.on("creds.update", async () => {
    try {
      await saveCreds();
    } catch (e) {
      log.error(`Error guardando credenciales: ${e?.message || e}`);
    }
  });

  sock.sendText = (jid, text, quoted = "", options) => sock.sendMessage(jid, { text, ...options }, { quoted });
  sock.decodeJid = (jid) => {
    if (!jid) return jid;
    if (/:\d+@/gi.test(jid)) {
      const decode = jidDecode(jid) || {};
      return (decode.user && decode.server && decode.user + "@" + decode.server) || jid;
    }
    return jid;
  };

  if (opcion === "2" && !state.creds.registered) {
    setTimeout(async () => {
      try {
        if (!state.creds.registered && global.sock === sock) {
          const pairing = await sock.requestPairingCode(phoneNumber);
          const codeBot = pairing?.match(/.{1,4}/g)?.join("-") || pairing;
          pairingCodeGenerated = true;
          console.log(chalk.bold.white(chalk.bgMagenta(`Código de emparejamiento:`)), chalk.bold.white(chalk.white(codeBot)));
          console.log(chalk.cyan(`Tenés 60 segundos para ingresarlo en WhatsApp...`));
        }
      } catch (err) {
        console.log(chalk.red("Error al generar código:"), err?.message || err);
      }
    }, 3000);
  }

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (!botReady) return;
    if (type !== 'notify') return;
    for (const msg of messages) {
      if (msg?.message && msg?.key?.id) {
        const sid = msg.key.remoteJid + ':' + msg.key.id;
        msgStore.set(sid, msg.message);
        if (msgStore.size > msgLimit) msgStore.delete(msgStore.keys().next().value);
      }
      try {
        if (!msg?.message || msg.key?.remoteJid === "status@broadcast") continue;
        if ((msg.messageTimestamp * 1000) < bootTime - 15_000) continue;
        if (msg.message.ephemeralMessage) msg.message = msg.message.ephemeralMessage.message;
        if (msg.message.stickerMessage) {
          try {
            const redact = (k, v) => (v && v.type === 'Buffer') || v instanceof Uint8Array ? `<${v.length || v.data?.length} bytes>` : (/^(url|directPath)$/.test(k) ? '<redacted>' : v);
            console.log('[sticker-in]', JSON.stringify({ keys: Object.keys(msg.message), sticker: msg.message.stickerMessage }, redact));
          } catch (e) { console.log('[sticker-in] error', e.message); }
        }
        const m = await smsg(sock, msg);
        if (typeof main === 'function') main(sock, m, messages).catch((err) => console.error('[ ✿  ]  Main Owner »', err?.message));
      } catch (err) {
        console.error('Error:', err);
      }
    }
  });

  try { await events(sock, null); } catch (err) { console.log(chalk.gray(`[ EVENT ERROR ] → ${err}`)); }

  sock.ev.on("connection.update", async (update) => {
    const { qr, connection, lastDisconnect, isNewLogin, receivedPendingNotifications } = update;
    if (qr) {
      if (opcion == '1' || methodCodeQR) {
        console.log(chalk.green.bold("[ ✿ ] Escanea este código QR"));
        qrcode.generate(qr, { small: true });
      }
    }
    if (connection === "open") {
      bootTime = Date.now();
      reconexion = 0;
      badSessionCount = 0;
      isRestarting = false;
      pairingCodeGenerated = false;
      await saveCreds();
      const userName = sock.user?.name || "Desconocido";
      log.success(`[ ✿ ]  Conectado a: ${userName}`);
      if (!botReady) {
        botReady = true;
        warmupGroups(sock);
      }
    }
    if (isNewLogin) {
      log.info("Nuevo dispositivo detectado");
      await saveCreds();
    }
    if (receivedPendingNotifications === true) {
      log.warn("Por favor espere aproximadamente 1 minuto...");
      sock.ev.flush();
    }
    if (connection === "close") {
      const reason = lastDisconnect?.error?.output?.statusCode || 0;
      const errorMsg = lastDisconnect?.error?.message || '';
      log.warn(`Conexión cerrada — código: ${reason} (${errorMsg})`);

      if ([DisconnectReason.loggedOut, DisconnectReason.forbidden, DisconnectReason.multideviceMismatch].includes(reason)) {
        log.warn(`Principal desvinculado (${reason}) — limpiando sesión y reiniciando...`);
        botReady = false;
        isRestarting = false;
        clearSession();
        process.exit(1);
      }

      if (reason === DisconnectReason.badSession) {
        badSessionCount++;
        if (badSessionCount >= 3) {
          log.error(`Sesión corrupta tras 3 intentos — limpiando sesión y reiniciando...`);
          botReady = false;
          isRestarting = false;
          clearSession();
          process.exit(1);
        }
      }

      if (reason === DisconnectReason.connectionReplaced) {
        log.warn("Conexión reemplazada — cerrá la otra sesión antes de reconectar.");
        isRestarting = false;
        return;
      }

      reconexion++;
      if (reconexion > retriesLimit) {
        log.error(`Demasiados reintentos (${retriesLimit}) — reiniciando proceso sin borrar credenciales...`);
        botReady = false;
        isRestarting = false;
        process.exit(1);
      }

      const delay = (pairingCodeGenerated && !state.creds.registered) ? 60000 : Math.min(3000 * reconexion, 30000);
      const reasonMessages = {
        [DisconnectReason.connectionLost]: "Se perdió la conexión al servidor, intentando reconectar...",
        [DisconnectReason.connectionClosed]: "Conexión cerrada, intentando reconectarse...",
        [DisconnectReason.restartRequired]: "Es necesario reiniciar...",
        [DisconnectReason.timedOut]: "Tiempo de conexión agotado, intentando reconectarse...",
        [DisconnectReason.badSession]: "Sesión inválida, reintentando...",
      };
      log.warn(`${reasonMessages[reason] || `Desconexión (${reason})`}, reconectando en ${delay / 1000}s...`);
      isRestarting = false;
      setTimeout(startBot, delay);
    }
  });
}

setInterval(cleanCache, 60 * 60 * 1000);
cleanCache();

(async () => {
  await initDB();
  await cmdsLoader();
  loadBots();
  startDiscord().catch((e) => console.error('[ Discord ] No se pudo iniciar:', e.message));
  await startBot();
})();
