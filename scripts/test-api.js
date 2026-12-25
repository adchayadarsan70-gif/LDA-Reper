
const { spawn } = require('child_process');
const PORT = 3971;
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
const base = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function req(p, opts = {}) {
  const res = await fetch(base + p, { headers: { 'Content-Type': 'application/json' }, ...opts });
  return { status: res.status, body: await res.json().catch(()=>null) };
}
(async () => {
  for (let i=0;i<30;i++) { try { const h = await req('/api/health'); if (h.status===200) break; } catch {} await sleep(100); }
  const reg = await req('/api/devices/register', { method:'POST', body: JSON.stringify({ name: 'Test Phone', type:'phone', platform:'Android' }) });
  if (reg.status !== 200) throw new Error('register failed: ' + JSON.stringify(reg));
  const { device, deviceKey, ownerKey } = reg.body;
  const ping = await req('/api/devices/' + device.id + '/ping', { method:'POST', body: JSON.stringify({
    deviceKey, location: { lat: 37.7749, lng: -122.4194, accuracy: 12, source:'gps' }, battery: { level: 0.82, charging: false },
    network: { type:'wifi', effectiveType:'4g', online:true }
  }) });
  const list = await req('/api/devices?ownerKey=' + ownerKey);
  const cmd = await req('/api/devices/' + device.id + '/command', { method:'POST', body: JSON.stringify({ ownerKey, action:'ring' }) });
  const ping2 = await req('/api/devices/' + device.id + '/ping', { method:'POST', body: JSON.stringify({ deviceKey }) });
  const html = await (await fetch(base + '/')).text();
  const manifest = await (await fetch(base + '/manifest.webmanifest')).json();
  const png = await (await fetch(base + '/icons/icon-192.png')).arrayBuffer();
  const del = await req('/api/devices/' + device.id + '?ownerKey=' + ownerKey, { method:'DELETE' });
  console.log(JSON.stringify({
    register: reg.status, ping: ping.status, devicesReturned: list.body.devices.length,
    location: list.body.devices[0].lastLocation, commandRing: cmd.body.device.ringing,
    pendingRingOnDevice: ping2.body.commands.ringing, htmlHasTitle: html.includes('LDA Reper'),
    manifestName: manifest.name, pngBytes: png.byteLength, delete: del.status
  }, null, 2));
  srv.kill();
  process.exit(0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
