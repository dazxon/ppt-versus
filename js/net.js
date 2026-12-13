// Transporte: un broker MQTT público por WebSocket hace de relay (no hay servidor propio).
// Todo lo que viaja va cifrado con una clave que sale del código de la sala, y el tópico
// es un hash: sin el código no se puede leer ni escribir. Las jugadas van además cifradas
// con ECDH sólo para el organizador, así ningún otro jugador puede espiar la mano del rival.
import mqtt from '../vendor/mqtt.esm.js';

export const BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
];

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function sha256(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
const hex = u => [...u].map(x => x.toString(16).padStart(2, '0')).join('');

export async function roomKeys(code) {
  const h = await sha256('ppt-versus/v1/topic/' + code);
  const k = await sha256('ppt-versus/v1/key/' + code);
  const key = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { topic: 'pptversus/v1/' + hex(h).slice(0, 32), key };
}

async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv); out.set(new Uint8Array(ct), 12);
  return out;
}

async function open(key, bytes) {
  const u = new Uint8Array(bytes);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12));
  return JSON.parse(dec.decode(pt));
}

// --- ECDH (jugador → organizador) ---
export async function loadOrCreateIdentity() {
  let id = localStorage.getItem('ppt-id');
  let jwk = null;
  try { jwk = JSON.parse(localStorage.getItem('ppt-ecdh') || 'null'); } catch { jwk = null; }
  if (!id) { id = hex(crypto.getRandomValues(new Uint8Array(12))); localStorage.setItem('ppt-id', id); }
  let priv, pub;
  if (jwk?.priv && jwk?.pub) {
    try {
      priv = await crypto.subtle.importKey('jwk', jwk.priv, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
      pub = jwk.pub;
    } catch { priv = null; }
  }
  if (!priv) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    priv = kp.privateKey;
    pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const privJwk = await crypto.subtle.exportKey('jwk', priv);
    localStorage.setItem('ppt-ecdh', JSON.stringify({ priv: privJwk, pub }));
  }
  pub = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  return { id, priv, pub };
}

const derived = new Map();
export async function sharedKey(priv, pubJwk) {
  const tag = pubJwk.x + pubJwk.y;
  if (derived.has(tag)) return derived.get(tag);
  const pk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pubJwk.x, y: pubJwk.y }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: pk }, priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  derived.set(tag, k);
  return k;
}

export async function sealFor(k, obj) { return b64(await seal(k, obj)); }
export async function openFrom(k, s) { return open(k, unb64(s)); }

// --- Conexión a una sala ---
// role 'host': publica el estado (retenido) y escucha entradas.
// role 'guest': escucha el estado y manda entradas.
export class Room extends EventTarget {
  constructor(code, role, brokerIdx = 0) {
    super();
    this.code = code; this.role = role; this.brokerIdx = brokerIdx;
    this.client = null; this.status = 'conectando';
  }

  async connect({ probe = false } = {}) {
    const { topic, key } = await roomKeys(this.code);
    this.topic = topic; this.key = key;
    return new Promise((resolve, reject) => {
      const url = BROKERS[this.brokerIdx];
      const client = mqtt.connect(url, {
        clientId: 'ppt_' + Math.random().toString(16).slice(2, 12),
        clean: true, keepalive: 30, reconnectPeriod: 2000, connectTimeout: 8000,
        protocolVersion: 4,
      });
      this.client = client;
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; client.end(true); reject(new Error('timeout')); } }, 9000);
      client.on('connect', () => {
        this.setStatus('conectado');
        const sub = this.role === 'host' ? topic + '/i' : topic + '/s';
        client.subscribe(sub, { qos: 1 }, err => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          err ? reject(err) : resolve(this);
        });
      });
      client.on('reconnect', () => this.setStatus('reconectando'));
      client.on('offline', () => this.setStatus('sin conexión'));
      client.on('error', () => {});
      client.on('message', async (t, payload) => {
        if (!payload || !payload.length) { this.dispatchEvent(new CustomEvent('empty')); return; }
        try {
          const msg = await open(key, payload);
          this.dispatchEvent(new CustomEvent(t.endsWith('/s') ? 'state' : 'input', { detail: msg }));
        } catch { /* basura o de otra sala: se ignora */ }
      });
    });
  }

  setStatus(s) { this.status = s; this.dispatchEvent(new CustomEvent('status', { detail: s })); }

  async publishState(obj) {
    if (!this.client?.connected) return;
    this.client.publish(this.topic + '/s', await seal(this.key, obj), { qos: 1, retain: true });
  }

  async send(obj) {
    if (!this.client?.connected) return false;
    this.client.publish(this.topic + '/i', await seal(this.key, obj), { qos: 1 });
    return true;
  }

  clearRetained() { this.client?.publish(this.topic + '/s', new Uint8Array(0), { qos: 1, retain: true }); }
  close() { this.client?.end(true); }
}

// Busca la sala probando los brokers en orden. Devuelve la Room conectada y el primer estado.
export async function findRoom(code, preferIdx = null) {
  const base = preferIdx !== null ? [preferIdx, ...BROKERS.keys()].filter((v, i, a) => a.indexOf(v) === i) : [...BROKERS.keys()];
  // Dos vueltas: el retenido a veces no llega, pero el organizador republica cada 4 s,
  // así que esperar 9 s por broker alcanza para verlo si está ahí.
  for (const idx of [...base, ...base]) {
    const room = new Room(code, 'guest', idx);
    try { await room.connect(); } catch { room.close(); continue; }
    const st = await new Promise(res => {
      const t = setTimeout(() => res(null), 9000);
      room.addEventListener('state', e => { clearTimeout(t); res(e.detail); }, { once: true });
    });
    if (st) return { room, state: st };
    room.close();
  }
  return null;
}

export async function hostRoom(code) {
  for (const idx of BROKERS.keys()) {
    const room = new Room(code, 'host', idx);
    try { await room.connect(); return room; } catch { room.close(); }
  }
  throw new Error('No hay ningún relay disponible. Revisá la conexión.');
}

export async function exportPub(kp) { return crypto.subtle.exportKey('jwk', kp.publicKey); }
export async function newHostKeys() {
  return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
}
