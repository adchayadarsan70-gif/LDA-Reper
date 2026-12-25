const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data', 'devices.json');
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30; // keep 30 days

app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Device-Key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return { devices: {} }; }
}
function save(db) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
function uid() { return crypto.randomBytes(8).toString('hex'); }
function now() { return Date.now(); }
function clean(db) {
  const cutoff = now() - MAX_AGE_MS;
  for (const [id, d] of Object.entries(db.devices)) {
    if ((d.lastSeen || 0) < cutoff) delete db.devices[id];
  }
}
function publicDevice(d, viewerKey) {
  return {
    id: d.id,
    name: d.name,
    type: d.type || 'unknown',
    platform: d.platform || 'unknown',
    lastSeen: d.lastSeen,
    lastLocation: d.lastLocation || null,
    battery: d.battery ?? null,
    network: d.network || null,
    bluetooth: d.bluetooth || null,
    status: (now() - (d.lastSeen || 0)) < 45000 ? 'online' : 'offline',
    ringing: !!d.ringing,
    lostMode: !!d.lostMode,
    message: d.message || '',
    ownerKey: d.ownerKey === viewerKey ? d.ownerKey : undefined,
    isOwner: d.ownerKey === viewerKey,
    createdAt: d.createdAt
  };
}

// SSE clients per device: deviceId -> Set(res)
const sseClients = new Map();
function pushEvent(deviceId, event, payload) {
  const set = sseClients.get(deviceId);
  if (!set) return;
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) { try { res.write(data); } catch {} }
}

// Register a device (this device becomes trackable)
app.post('/api/devices/register', (req, res) => {
  const { name, type, platform, ownerKey: existingOwner } = req.body || {};
  if (!name || String(name).trim().length < 1) return res.status(400).json({ error: 'name required' });
  const db = load(); clean(db);
  const id = uid();
  const deviceKey = uid() + uid(); // secret for this device to report/receive
  const ownerKey = existingOwner && String(existingOwner).trim() ? String(existingOwner).trim() : uid() + uid();
  const device = {
    id, deviceKey, ownerKey,
    name: String(name).trim().slice(0, 60),
    type: String(type || 'device').slice(0, 30),
    platform: String(platform || detectPlatform(req)).slice(0, 60),
    createdAt: now(), lastSeen: now(),
    lastLocation: null, battery: null, network: null, bluetooth: null,
    ringing: false, lostMode: false, message: ''
  };
  db.devices[id] = device; save(db);
  res.json({ device: publicDevice(device, ownerKey), deviceKey, ownerKey });
});

function detectPlatform(req) {
  const ua = (req.headers['user-agent'] || '').toLowerCase();
  if (ua.includes('android')) return 'Android';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'Mac';
  if (ua.includes('windows')) return 'Windows PC';
  if (ua.includes('linux')) return 'Linux';
  return 'Unknown';
}

// List devices for an owner
app.get('/api/devices', (req, res) => {
  const ownerKey = req.query.ownerKey || req.headers['x-owner-key'];
  if (!ownerKey) return res.status(400).json({ error: 'ownerKey required' });
  const db = load(); clean(db);
  const list = Object.values(db.devices)
    .filter(d => d.ownerKey === ownerKey)
    .map(d => publicDevice(d, ownerKey))
    .sort((a,b) => (b.lastSeen||0) - (a.lastSeen||0));
  res.json({ devices: list, serverTime: now() });
});

// Get single device (owner or device itself)
app.get('/api/devices/:id', (req, res) => {
  const db = load();
  const d = db.devices[req.params.id];
  if (!d) return res.status(404).json({ error: 'not found' });
  const key = req.query.ownerKey || req.headers['x-owner-key'] || req.query.deviceKey;
  if (key !== d.ownerKey && key !== d.deviceKey) return res.status(403).json({ error: 'forbidden' });
  res.json({ device: publicDevice(d, d.ownerKey === key ? key : null), serverTime: now() });
});

// Device heartbeat / location update (device authenticates with deviceKey)
app.post('/api/devices/:id/ping', (req, res) => {
  const db = load();
  const d = db.devices[req.params.id];
  if (!d) return res.status(404).json({ error: 'not found' });
  const deviceKey = req.body.deviceKey || req.headers['x-device-key'];
  if (deviceKey !== d.deviceKey) return res.status(403).json({ error: 'forbidden' });
  const { location, battery, network, bluetooth, name, platform } = req.body || {};
  d.lastSeen = now();
  if (location && typeof location.lat === 'number' && typeof location.lng === 'number') {
    d.lastLocation = {
      lat: Number(location.lat),
      lng: Number(location.lng),
      accuracy: location.accuracy != null ? Number(location.accuracy) : null,
      altitude: location.altitude != null ? Number(location.altitude) : null,
      speed: location.speed != null ? Number(location.speed) : null,
      heading: location.heading != null ? Number(location.heading) : null,
      timestamp: now(),
      source: location.source || 'gps'
    };
  }
  if (battery && typeof battery === 'object') {
    d.battery = { level: battery.level ?? null, charging: !!battery.charging };
  }
  if (network && typeof network === 'object') {
    d.network = {
      type: network.type || null,
      effectiveType: network.effectiveType || null,
      downlink: network.downlink ?? null,
      rtt: network.rtt ?? null,
      online: network.online !== false
    };
  }
  if (bluetooth && typeof bluetooth === 'object') {
    d.bluetooth = { available: !!bluetooth.available, nearbyCount: bluetooth.nearbyCount ?? 0, scanning: !!bluetooth.scanning };
  }
  if (name) d.name = String(name).trim().slice(0, 60);
  if (platform) d.platform = String(platform).trim().slice(0, 60);
  db.devices[d.id] = d; save(db);
  // return pending commands
  res.json({
    ok: true,
    serverTime: now(),
    commands: { ringing: !!d.ringing, lostMode: !!d.lostMode, message: d.message || '' }
  });
});

// Owner sends command (ring/stop/lost/message)
app.post('/api/devices/:id/command', (req, res) => {
  const db = load();
  const d = db.devices[req.params.id];
  if (!d) return res.status(404).json({ error: 'not found' });
  const ownerKey = req.body.ownerKey || req.headers['x-owner-key'];
  if (ownerKey !== d.ownerKey) return res.status(403).json({ error: 'forbidden' });
  const { action, message } = req.body || {};
  if (action === 'ring') d.ringing = true;
  else if (action === 'stop') d.ringing = false;
  else if (action === 'lost') d.lostMode = true;
  else if (action === 'found') d.lostMode = false;
  else if (action === 'message') d.message = String(message || '').slice(0, 200);
  else if (action === 'clear-message') d.message = '';
  else return res.status(400).json({ error: 'unknown action' });
  db.devices[d.id] = d; save(db);
  pushEvent(d.id, 'command', { ringing: d.ringing, lostMode: d.lostMode, message: d.message, action, at: now() });
  res.json({ ok: true, device: publicDevice(d, ownerKey) });
});

// Delete device
app.delete('/api/devices/:id', (req, res) => {
  const db = load();
  const d = db.devices[req.params.id];
  if (!d) return res.status(404).json({ error: 'not found' });
  const ownerKey = req.query.ownerKey || req.headers['x-owner-key'];
  if (ownerKey !== d.ownerKey) return res.status(403).json({ error: 'forbidden' });
  delete db.devices[d.id]; save(db);
  pushEvent(d.id, 'deleted', { id: d.id });
  res.json({ ok: true });
});

// SSE stream for device (device listens for commands in real time)
app.get('/api/devices/:id/stream', (req, res) => {
  const db = load();
  const d = db.devices[req.params.id];
  if (!d) return res.status(404).json({ error: 'not found' });
  const key = req.query.deviceKey || req.query.ownerKey;
  if (key !== d.deviceKey && key !== d.ownerKey) return res.status(403).json({ error: 'forbidden' });
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders && res.flushHeaders();
  res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, at: now() })}\n\n`);
  if (!sseClients.has(d.id)) sseClients.set(d.id, new Set());
  sseClients.get(d.id).add(res);
  const keep = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
  req.on('close', () => { clearInterval(keep); const set = sseClients.get(d.id); if (set) { set.delete(res); if (!set.size) sseClients.delete(d.id); } });
});

// Simple health
app.get('/api/health', (req, res) => res.json({ ok: true, name: 'LDA Reper', time: now() }));

// Fallback to SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`LDA Reper running at http://localhost:${PORT}`);
});
