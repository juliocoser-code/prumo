// Prumo — conector do WhatsApp (conexão não oficial, como um "aparelho conectado").
// Roda 24h no servidor grátis (Oracle Cloud). Lê as conversas individuais do número pessoal
// e manda para o Prumo dois tipos de evento:
//   • "in"  → mensagem que chegou para o Julio  (vira pendência "Responder")
//   • "out" → mensagem que o Julio mandou       (dá baixa na pendência / vira "Esperando retorno")
// Só LÊ. Não responde, não manda nada para ninguém. Grupos e status são ignorados.

import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// ---------- configuração (arquivo .env ao lado, nunca vai para o GitHub) ----------
const env = Object.fromEntries((existsSync(new URL('.env', import.meta.url)) ? readFileSync(new URL('.env', import.meta.url), 'utf8') : '')
  .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('='))
  .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const SERVER = (env.PRUMO_URL || '').replace(/\/+$/, '');        // ex.: https://xxxx.supabase.co/functions/v1/prumo
const KEY = env.PRUMO_KEY || '';                                  // a mesma chave que está em Ajustes no app
const NUMERO = (env.WA_NUMERO || '').replace(/\D/g, '');          // ex.: 5555999999999 (para conectar por código)
const SESSAO = new URL('sessao/', import.meta.url).pathname;      // login do WhatsApp (fica só no servidor)
const FILA = new URL('fila.json', import.meta.url).pathname;      // eventos que ainda não chegaram ao Prumo
if (!SERVER || !KEY) { console.error('Faltou PRUMO_URL ou PRUMO_KEY no arquivo .env'); process.exit(1); }

const log = pino({ level: 'warn' });
const KIND = { imageMessage: 'foto', audioMessage: 'áudio', videoMessage: 'vídeo', documentMessage: 'documento', stickerMessage: 'figurinha', locationMessage: 'localização', contactMessage: 'contato' };

// ---------- envio ao Prumo, com fila para não perder nada se o servidor cair ----------
let fila = existsSync(FILA) ? JSON.parse(readFileSync(FILA, 'utf8')) : [];
const salvarFila = () => writeFileSync(FILA, JSON.stringify(fila));
let enviando = false;
async function despachar() {
  if (enviando || !fila.length) return;
  enviando = true;
  try {
    while (fila.length) {
      const lote = fila.slice(0, 50);
      const res = await fetch(`${SERVER}/prumo-api/ingest/whatsapp`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-prumo-key': KEY }, body: JSON.stringify({ events: lote }),
      });
      if (!res.ok) throw new Error(`Prumo respondeu ${res.status}`);
      fila = fila.slice(lote.length); salvarFila();
    }
  } catch (e) { console.warn('Não consegui entregar agora, tento de novo em 1 min:', e.message); }
  finally { enviando = false; }
}
setInterval(despachar, 60_000);

// Mesma regra do app (shared/inbox.js): a mensagem que você mandou espera resposta?
const strip = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function expectsReply(text) {
  const t = strip(text).replace(/\s+/g, ' ');
  if (!t) return false;
  if (/\?\s*($|[\n>])/.test(t) || /\?[^?]{0,40}$/.test(t)) return true;
  return /\b(me (confirma|confirme|avisa|avise|manda|mande|envia|envie|retorna|retorne)|aguardo|fico no aguardo|pode(ria)? me (mandar|enviar|passar)|preciso que (voce|vc) (me )?(mande|envie|confirme))/.test(t);
}

// ---------- conversão de mensagem do WhatsApp em evento do Prumo ----------
const fmtPhone = (n) => { const m = n.match(/^55(\d{2})(\d{4,5})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : '+' + n; };
const nomes = new Map(); // telefone → nome (o que a pessoa usa no perfil)

function textoDe(msg) {
  let m = msg.message || {};
  m = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.editedMessage?.message || m;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  for (const [k, rot] of Object.entries(KIND)) if (m[k]) return m[k].caption ? `[${rot}] ${m[k].caption}` : `[${rot}]`;
  if (m.buttonsResponseMessage) return m.buttonsResponseMessage.selectedDisplayText || '[resposta]';
  if (m.listResponseMessage) return m.listResponseMessage.title || '[resposta]';
  return null; // reação, mensagem de sistema, apagada etc.
}

function telefoneDe(key) {
  // O WhatsApp às vezes identifica a pessoa por um código interno (@lid); quando vier o número real junto, usa ele.
  const jid = [key.remoteJidAlt, key.remoteJid].find((j) => j?.endsWith('@s.whatsapp.net')) || key.remoteJid || '';
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid') ? jid.split('@')[0].split(':')[0] : null;
}

function paraEvento(msg) {
  const k = msg.key || {};
  if (!k.remoteJid || k.remoteJid.endsWith('@g.us') || k.remoteJid === 'status@broadcast' || k.remoteJid.endsWith('@newsletter') || k.remoteJid.endsWith('@broadcast')) return null;
  const tel = telefoneDe(k); if (!tel) return null;
  const t = textoDe(msg); if (!t) return null;
  if (!k.fromMe && msg.pushName) nomes.set(tel, msg.pushName);
  const pessoa = nomes.get(tel) || fmtPhone(tel);
  const at = new Date(Number(msg.messageTimestamp || Date.now() / 1000) * 1000).toISOString();
  const base = { channel: 'whatsapp', conversationId: `wa-${tel}`, person: pessoa, from: tel, detail: t, at, messageId: k.id, context: 'pessoal' };
  return k.fromMe
    ? { ...base, type: 'out', title: t.slice(0, 60), expectsReply: expectsReply(t) }
    : { ...base, type: 'in', title: t.length > 60 ? t.slice(0, 57) + '…' : t };
}

// ---------- conexão ----------
async function conectar() {
  const { state, saveCreds } = await useMultiFileAuthState(SESSAO);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth: state, logger: log, browser: Browsers.ubuntu('Prumo'), syncFullHistory: false, markOnlineOnConnect: false });
  sock.ev.on('creds.update', saveCreds);

  // Primeira vez: se tiver WA_NUMERO, conecta por código de 8 letras (mais fácil que QR no servidor)
  if (NUMERO && !state.creds.registered) {
    setTimeout(async () => {
      const codigo = await sock.requestPairingCode(NUMERO);
      console.log(`\n>>> No celular: WhatsApp Business › Aparelhos conectados › Conectar aparelho › "Conectar com número de telefone" e digite:  ${codigo}\n`);
    }, 3000);
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr && !NUMERO) { console.log('\nLeia este QR code em WhatsApp Business › Aparelhos conectados › Conectar aparelho:\n'); qrcode.generate(qr, { small: true }); }
    if (connection === 'open') console.log(`[${new Date().toLocaleString('pt-BR')}] WhatsApp conectado. Lendo as conversas.`);
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        console.error('O aparelho foi desconectado pelo celular. Apague a pasta "sessao" e conecte de novo.');
        process.exit(2);
      }
      console.warn(`Conexão caiu (${code ?? 'sem código'}). Reconectando em 5 s…`);
      setTimeout(conectar, 5000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    const limite = Date.now() / 1000 - 2 * 86400; // ignora histórico antigo (mais de 2 dias)
    const novos = messages.filter((m) => Number(m.messageTimestamp || 0) >= limite).map(paraEvento).filter(Boolean);
    if (!novos.length) return;
    fila.push(...novos); salvarFila(); despachar();
  });
}

conectar();
