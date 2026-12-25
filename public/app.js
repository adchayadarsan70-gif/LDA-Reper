/* LDA Reper - frontend */
(() => {
  'use strict';

  // ---------- State ----------
  const state = {
    ownerKey: localStorage.getItem('lda_owner_key') || '',
    deviceKey: localStorage.getItem('lda_device_key') || '',
    deviceId: localStorage.getItem('lda_device_id') || '',
    deviceName: localStorage.getItem('lda_device_name') || '',
    selfLocation: null,
    devices: [],
    selectedId: null,
    map: null,
    markers: { self: null, target: null, accuracy: null },
    rangeCircle: null,
    rangeLimit: Number(localStorage.getItem('lda_range_limit') || 100),
    watchId: null,
    pingTimer: null,
    refreshTimer: null,
    sse: null,
    alarmAudioCtx: null,
    alarmInterval: null,
    isRingingLocal: false,
    deferredInstallPrompt: null,
    lastBearing: null,
    bluetoothDevices: [],
  };

  const $ = (id) => document.getElementById(id);
  const q = (sel) => document.querySelector(sel);
  const qa = (sel) => Array.from(document.querySelectorAll(sel));

  function toast(msg, type = 'info', ms = 3200) {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, ms);
  }

  function fmtTime(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    const diff = Date.now() - ts;
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return Math.floor(diff/60000) + ' min ago';
    if (diff < 86400000) return Math.floor(diff/3600000) + ' hr ago';
    return d.toLocaleString();
  }

  function fmtCoord(n) { return (typeof n === 'number' && isFinite(n)) ? n.toFixed(6) : '—'; }
  function fmtMeters(m) {
    if (m == null || !isFinite(m)) return '—';
    if (m < 1000) return Math.round(m) + ' m';
    return (m/1000).toFixed(2) + ' km';
  }
  function fmtAccuracy(m) {
    if (m == null || !isFinite(m)) return '—';
    return '±' + Math.round(m) + ' m';
  }
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function getPlatform() {
    const ua = navigator.userAgent || '';
    if (/android/i.test(ua)) return 'Android';
    if (/iphone|ipad|ipod/i.test(ua)) return 'iOS';
    if (/macintosh|mac os x/i.test(ua)) return 'Mac';
    if (/windows/i.test(ua)) return 'Windows PC';
    if (/linux/i.test(ua)) return 'Linux';
    return 'Web';
  }
  function getDeviceTypeGuess() {
    const ua = navigator.userAgent || '';
    if (/iphone|android.*mobile/i.test(ua)) return 'phone';
    if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) return 'tablet';
    return 'laptop';
  }
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Request failed: ' + res.status));
    return data;
  }

  function toRad(d) { return d * Math.PI / 180; }
  function toDeg(r) { return r * 180 / Math.PI; }
  function haversine(a, b) {
    const R = 6371000;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const s = Math.sin(dLat/2)**2 + Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLng/2)**2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function bearing(a, b) {
    const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
    const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
              Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }
  function bearingToCardinal(deg) {
    const dirs = ['N','NE','E','SE','S','SW','W','NW'];
    return dirs[Math.round(deg / 45) % 8];
  }

  function initMap() {
    state.map = L.map('map', { zoomControl: true }).setView([20, 0], 2);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(state.map);
    const selfIcon = L.divIcon({ className: 'marker-self', html: '<div class="dot-self"></div>', iconSize: [18,18], iconAnchor: [9,9] });
    const targetIcon = L.divIcon({ className: 'marker-target', html: '<div class="dot-target"></div>', iconSize: [18,18], iconAnchor: [9,9] });
    state._icons = { selfIcon, targetIcon };
  }

  function updateMap() {
    if (!state.map) return;
    const { selfLocation } = state;
    const target = getSelectedDevice();
    const tLoc = target && target.lastLocation ? target.lastLocation : null;

    if (selfLocation) {
      const latlng = [selfLocation.lat, selfLocation.lng];
      if (!state.markers.self) {
        state.markers.self = L.marker(latlng, { icon: state._icons.selfIcon, title: 'You' }).addTo(state.map).bindPopup('You');
      } else state.markers.self.setLatLng(latlng);
      if (selfLocation.accuracy) {
        if (!state.markers.accuracy) {
          state.markers.accuracy = L.circle(latlng, { radius: selfLocation.accuracy, color: '#4de3c1', weight: 1, fillColor: '#4de3c1', fillOpacity: 0.08 }).addTo(state.map);
        } else state.markers.accuracy.setLatLng(latlng).setRadius(selfLocation.accuracy);
      }
    }
    if (tLoc) {
      const latlng = [tLoc.lat, tLoc.lng];
      if (!state.markers.target) {
        state.markers.target = L.marker(latlng, { icon: state._icons.targetIcon, title: 'Target device' }).addTo(state.map).bindPopup('Target: ' + escapeHtml(target.name));
      } else state.markers.target.setLatLng(latlng);
    } else if (state.markers.target) {
      state.map.removeLayer(state.markers.target); state.markers.target = null;
    }
    const limit = Number(state.rangeLimit);
    if (selfLocation && limit > 0) {
      const latlng = [selfLocation.lat, selfLocation.lng];
      if (!state.rangeCircle) {
        state.rangeCircle = L.circle(latlng, { radius: limit, color: '#7aa7ff', weight: 1.5, dashArray: '6 6', fillColor: '#7aa7ff', fillOpacity: 0.05 }).addTo(state.map);
      } else state.rangeCircle.setLatLng(latlng).setRadius(limit).setStyle({ opacity: 1, fillOpacity: 0.05 });
    } else if (state.rangeCircle) {
      state.rangeCircle.setStyle({ opacity: 0, fillOpacity: 0 });
    }
    const points = [];
    if (selfLocation) points.push([selfLocation.lat, selfLocation.lng]);
    if (tLoc) points.push([tLoc.lat, tLoc.lng]);
    if (points.length === 1 && !state._initialCentered) {
      state.map.setView(points[0], 16); state._initialCentered = true;
    } else if (points.length === 2 && state._lastFitFor !== (target && target.id)) {
      state.map.fitBounds(L.latLngBounds(points).pad(0.3), { maxZoom: 17 });
      state._lastFitFor = target && target.id;
    }
    updateInfoBar();
  }

  function updateInfoBar() {
    const target = getSelectedDevice();
    const tLoc = target && target.lastLocation;
    const sLoc = state.selfLocation;
    $('infoLastSeen').textContent = target ? fmtTime(target.lastSeen) : '—';
    $('infoCoords').textContent = tLoc ? `${fmtCoord(tLoc.lat)}, ${fmtCoord(tLoc.lng)}` : '—';
    if (sLoc && tLoc) {
      const dist = haversine(sLoc, tLoc);
      const b = bearing(sLoc, tLoc);
      state.lastBearing = b;
      $('infoDistance').textContent = fmtMeters(dist);
      $('infoBearing').textContent = Math.round(b) + '° ' + bearingToCardinal(b);
      const limit = Number(state.rangeLimit);
      if (limit > 0) {
        const inRange = dist <= limit;
        $('infoInRange').textContent = inRange ? 'YES' : 'NO (' + fmtMeters(dist - limit) + ' over)';
        $('infoInRange').className = 'info-value ' + (inRange ? 'good' : 'bad');
      } else {
        $('infoInRange').textContent = 'No limit set';
        $('infoInRange').className = 'info-value';
      }
      $('radarSignal').textContent = describeSignal(dist);
    } else {
      $('infoDistance').textContent = '—';
      $('infoBearing').textContent = '—';
      $('infoInRange').textContent = sLoc ? 'No target location' : 'Waiting for your GPS';
      $('infoInRange').className = 'info-value';
      $('radarSignal').textContent = tLoc ? 'Your GPS is needed for distance/bearing' : 'No target location yet';
      state.lastBearing = null;
    }
  }

  function describeSignal(distanceMeters) {
    if (distanceMeters == null) return '—';
    if (distanceMeters < 10) return 'Very strong (right next to you)';
    if (distanceMeters < 30) return 'Strong (very close)';
    if (distanceMeters < 100) return 'Good (nearby)';
    if (distanceMeters < 500) return 'Moderate (in area)';
    if (distanceMeters < 2000) return 'Weak (far)';
    return 'Out of local range (use map)';
  }

  function initRadar() { requestAnimationFrame(drawRadar); }

  function drawRadar() {
    const canvas = $('radar');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const cx = w/2, cy = h/2;
    const r = Math.min(w,h) * 0.42;
    ctx.clearRect(0,0,w,h);
    const bg = ctx.createRadialGradient(cx, cy, r*0.1, cx, cy, r*1.05);
    bg.addColorStop(0, '#0f2a2a'); bg.addColorStop(1, '#081318');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.arc(cx, cy, r*1.05, 0, Math.PI*2); ctx.fill();
    for (let i=1; i<=4; i++) {
      ctx.beginPath(); ctx.arc(cx, cy, r*(i/4), 0, Math.PI*2);
      ctx.strokeStyle = i===4 ? 'rgba(77,227,193,0.55)' : 'rgba(77,227,193,0.18)';
      ctx.lineWidth = i===4 ? 1.5 : 1; ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(77,227,193,0.18)'; ctx.lineWidth = 1;
    for (let a=0; a<360; a+=45) {
      const rad = toRad(a);
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(rad)*r*0.15, cy + Math.sin(rad)*r*0.15);
      ctx.lineTo(cx + Math.cos(rad)*r, cy + Math.sin(rad)*r); ctx.stroke();
    }
    const sweep = ((Date.now()/1000) * 0.8) % (Math.PI*2);
    for (let i=0; i<40; i++) {
      const a = sweep - (i * 0.015);
      const alpha = (1 - i/40) * 0.18;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a - 0.015, a); ctx.closePath();
      ctx.fillStyle = `rgba(77,227,193,${alpha})`; ctx.fill();
    }
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sweep)*r, cy + Math.sin(sweep)*r);
    ctx.strokeStyle = 'rgba(77,227,193,0.75)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(173,215,255,0.7)'; ctx.font = '12px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', cx, cy - r - 14); ctx.fillText('S', cx, cy + r + 14);
    ctx.fillText('E', cx + r + 14, cy); ctx.fillText('W', cx - r - 14, cy);
    const limit = Number(state.rangeLimit);
    ctx.fillStyle = 'rgba(173,215,255,0.55)'; ctx.font = '10px "Segoe UI", system-ui, sans-serif';
    if (limit > 0) { ctx.fillText(fmtMeters(limit), cx + r*0.75, cy - 6); ctx.fillText(fmtMeters(limit/2), cx + r*0.35, cy - 6); }
    else ctx.fillText('map mode', cx + r*0.65, cy - 6);
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI*2); ctx.fillStyle = '#4de3c1'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI*2); ctx.strokeStyle = 'rgba(77,227,193,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();

    const target = getSelectedDevice();
    const tLoc = target && target.lastLocation;
    const sLoc = state.selfLocation;
    if (tLoc && sLoc) {
      const dist = haversine(sLoc, tLoc);
      const b = bearing(sLoc, tLoc);
      const maxDist = limit > 0 ? limit * 1.25 : Math.max(dist * 1.25, 1000);
      const ratio = Math.min(1, dist / maxDist);
      const br = toRad(b - 90);
      const tx = cx + Math.cos(br) * r * ratio;
      const ty = cy + Math.sin(br) * r * ratio;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tx, ty);
      ctx.strokeStyle = 'rgba(255,122,106,0.35)'; ctx.lineWidth = 1; ctx.setLineDash([4,4]); ctx.stroke(); ctx.setLineDash([]);
      const pulse = 0.6 + 0.4 * Math.sin(Date.now()/250);
      ctx.beginPath(); ctx.arc(tx, ty, 10 + pulse*4, 0, Math.PI*2); ctx.fillStyle = 'rgba(255,122,106,0.12)'; ctx.fill();
      ctx.beginPath(); ctx.arc(tx, ty, 5, 0, Math.PI*2); ctx.fillStyle = '#ff7a6a'; ctx.fill();
      ctx.beginPath(); ctx.arc(tx, ty, 8, 0, Math.PI*2); ctx.strokeStyle = 'rgba(255,122,106,0.8)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#ffd2cc'; ctx.font = '11px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(fmtMeters(dist), tx, ty - 14);
    } else if (tLoc && !sLoc) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '13px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Enable GPS to show direction', cx, cy + r + 36);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = '13px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('No target selected', cx, cy + r + 36);
    }
    requestAnimationFrame(drawRadar);
  }


  // ---------- Device selection & rendering ----------
  function getSelectedDevice() {
    return state.devices.find(d => d.id === state.selectedId) || null;
  }

  function selectDevice(id) {
    state.selectedId = id;
    state._lastFitFor = null;
    renderDeviceList();
    renderDetails();
    updateMap();
    updateInfoBar();
  }

  function renderDeviceList() {
    const el = $('deviceList');
    if (!state.devices.length) {
      el.innerHTML = '<div class="empty">No devices yet. Register this device to get started.</div>';
      return;
    }
    el.innerHTML = state.devices.map(d => {
      const isSelf = d.id === state.deviceId;
      const onlineCls = d.status === 'online' ? 'online' : 'offline';
      const dist = (state.selfLocation && d.lastLocation) ? fmtMeters(haversine(state.selfLocation, d.lastLocation)) : '—';
      return `
        <button class="device-item ${d.id === state.selectedId ? 'selected' : ''}" data-id="${escapeHtml(d.id)}">
          <div class="device-top">
            <span class="device-name">${escapeHtml(d.name)} ${isSelf ? '<span class="badge-self">this</span>' : ''}</span>
            <span class="status-dot ${onlineCls}" title="${d.status}"></span>
          </div>
          <div class="device-meta">
            <span>${escapeHtml(d.platform || d.type || 'Device')}</span>
            <span>${dist !== '—' ? '· ' + dist : ''}</span>
            <span>· ${fmtTime(d.lastSeen)}</span>
          </div>
          <div class="device-flags">
            ${d.lostMode ? '<span class="tag lost">LOST</span>' : ''}
            ${d.ringing ? '<span class="tag ringing">RINGING</span>' : ''}
            ${!d.lastLocation ? '<span class="tag noloc">NO LOCATION</span>' : ''}
          </div>
        </button>`;
    }).join('');
    qa('.device-item').forEach(btn => btn.addEventListener('click', () => selectDevice(btn.dataset.id)));
  }

  function renderDetails() {
    const d = getSelectedDevice();
    const set = (id, val) => { $(id).textContent = val || '—'; };
    $('radarTarget').textContent = d ? d.name : 'None selected';
    if (!d) {
      ['dName','dPlatform','dStatus','dLocation','dAccuracy','dBattery','dNetwork','dBluetooth'].forEach(id => set(id, '—'));
      return;
    }
    set('dName', d.name);
    set('dPlatform', (d.type || '') + (d.platform ? ' / ' + d.platform : ''));
    set('dStatus', (d.status === 'online' ? 'Online' : 'Offline · last seen ' + fmtTime(d.lastSeen)) + (d.lostMode ? ' · LOST' : ''));
    if (d.lastLocation) {
      let txt = fmtCoord(d.lastLocation.lat) + ', ' + fmtCoord(d.lastLocation.lng) + ' (' + fmtTime(d.lastLocation.timestamp) + ')';
      if (d.lastLocation.source) txt += ' · ' + d.lastLocation.source;
      set('dLocation', txt);
      set('dAccuracy', fmtAccuracy(d.lastLocation.accuracy));
    } else {
      set('dLocation', 'No GPS fix yet');
      set('dAccuracy', '—');
    }
    set('dBattery', d.battery && d.battery.level != null ? Math.round(d.battery.level * 100) + '%' + (d.battery.charging ? ' (charging)' : '') : '—');
    set('dNetwork', d.network ? [d.network.type, d.network.effectiveType, d.network.online === false ? 'offline' : ''].filter(Boolean).join(' · ') : '—');
    set('dBluetooth', d.bluetooth ? (d.bluetooth.available ? 'Available' + (d.bluetooth.nearbyCount != null ? ' · ' + d.bluetooth.nearbyCount + ' nearby' : '') : 'Unavailable') : '—');
    $('alarmBanner').classList.toggle('active', !!d.ringing || !!d.lostMode);
    if (d.ringing) {
      $('alarmTitle').textContent = 'Alarm active on ' + d.name;
      $('alarmBody').textContent = d.message || 'Device is ringing loudly. Press Dismiss to stop.';
    } else if (d.lostMode) {
      $('alarmTitle').textContent = d.name + ' is marked LOST';
      $('alarmBody').textContent = d.message || 'Lost mode is active on this device.';
    }
    $('lostMessage').value = d.message || '';
  }

  // ---------- Owner key & sync ----------
  function setOwnerKey(key) {
    state.ownerKey = key.trim();
    if (state.ownerKey) localStorage.setItem('lda_owner_key', state.ownerKey);
    else localStorage.removeItem('lda_owner_key');
    $('ownerKeyInput').value = state.ownerKey;
    refreshDevices();
  }

  async function refreshDevices() {
    if (!state.ownerKey) {
      state.devices = [];
      renderDeviceList();
      renderDetails();
      updateMap();
      $('serverStatus').textContent = 'Ready · no owner key';
      return;
    }
    try {
      const data = await api('/api/devices?ownerKey=' + encodeURIComponent(state.ownerKey));
      state.devices = data.devices || [];
      if (!state.selectedId || !state.devices.some(d => d.id === state.selectedId)) {
        // prefer a device other than self, or self
        const pick = state.devices.find(d => d.id !== state.deviceId) || state.devices[0];
        state.selectedId = pick ? pick.id : null;
        state._lastFitFor = null;
      }
      renderDeviceList();
      renderDetails();
      updateMap();
      $('serverDot').className = 'dot online';
      $('serverStatus').textContent = 'Connected · ' + state.devices.length + ' device(s)';
    } catch (err) {
      $('serverDot').className = 'dot offline';
      $('serverStatus').textContent = 'Offline · ' + err.message;
    }
  }

  // ---------- Self device agent ----------
  function renderSelf() {
    $('selfName').textContent = state.deviceName || '—';
    $('selfId').textContent = state.deviceId || '—';
    const pill = $('selfStatusPill');
    if (state.deviceId) {
      pill.textContent = 'Registered';
      pill.className = 'pill good';
      $('btnRegister').textContent = 'Re-register / rename';
      $('btnPingNow').disabled = false;
    } else {
      pill.textContent = 'Not registered';
      pill.className = 'pill muted';
      $('btnRegister').textContent = 'Register this device';
      $('btnPingNow').disabled = true;
    }
    $('selfGps').textContent = state.selfLocation
      ? fmtCoord(state.selfLocation.lat) + ', ' + fmtCoord(state.selfLocation.lng) + ' ' + fmtAccuracy(state.selfLocation.accuracy)
      : 'Waiting for GPS permission...';
  }

  function startLocationWatch() {
    if (!('geolocation' in navigator)) {
      $('selfGps').textContent = 'Geolocation not supported';
      toast('Geolocation is not available in this browser', 'warn');
      return;
    }
    if (state.watchId !== null) return;
    state.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        state.selfLocation = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          altitude: pos.coords.altitude,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          timestamp: pos.timestamp,
          source: 'gps'
        };
        renderSelf();
        renderDeviceList();
        updateMap();
        sendPing();
      },
      (err) => {
        $('selfGps').textContent = 'GPS error: ' + err.message;
        // still ping with network info (no GPS)
        sendPing();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
  }

  async function getBatteryInfo() {
    try {
      if (navigator.getBattery) {
        const b = await navigator.getBattery();
        return { level: b.level, charging: b.charging };
      }
    } catch {}
    return null;
  }

  async function getNetworkInfo() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return {
      online: navigator.onLine,
      type: conn ? (conn.type || 'unknown') : 'unknown',
      effectiveType: conn ? (conn.effectiveType || null) : null,
      downlink: conn ? (conn.downlink ?? null) : null,
      rtt: conn ? (conn.rtt ?? null) : null,
    };
  }

  let pingInFlight = false;
  async function sendPing() {
    if (!state.deviceId || !state.deviceKey || pingInFlight) return;
    pingInFlight = true;
    try {
      const battery = await getBatteryInfo();
      const network = await getNetworkInfo();
      const location = state.selfLocation ? {
        lat: state.selfLocation.lat,
        lng: state.selfLocation.lng,
        accuracy: state.selfLocation.accuracy,
        altitude: state.selfLocation.altitude,
        speed: state.selfLocation.speed,
        heading: state.selfLocation.heading,
        source: 'gps'
      } : null;
      const data = await api('/api/devices/' + encodeURIComponent(state.deviceId) + '/ping', {
        method: 'POST',
        body: JSON.stringify({
          deviceKey: state.deviceKey,
          location, battery, network,
          bluetooth: { available: !!navigator.bluetooth, nearbyCount: state.bluetoothDevices.length, scanning: false }
        })
      });
      renderSelfStatusFromPing();
      const cmd = data.commands || {};
      if (cmd.ringing) startLocalAlarm(cmd.message);
      else stopLocalAlarm();
      if (cmd.lostMode) showLostOverlay(cmd.message);
      else hideLostOverlay();
      if (state.ownerKey) refreshDevices();
    } catch (err) {
      $('selfStatusPill').textContent = 'Sync error';
      $('selfStatusPill').className = 'pill bad';
    } finally {
      pingInFlight = false;
    }
  }

  function renderSelfStatusFromPing() {
    const net = navigator.connection;
    $('selfNet').textContent = (navigator.onLine ? 'Online' : 'Offline') + (net && net.effectiveType ? ' · ' + net.effectiveType : '');
    $('selfBattery').textContent = state._batteryText || 'Not available';
  }

  function openStream() {
    if (!state.deviceId || !state.deviceKey) return;
    if (state.sse) state.sse.close();
    try {
      const sse = new EventSource('/api/devices/' + encodeURIComponent(state.deviceId) + '/stream?deviceKey=' + encodeURIComponent(state.deviceKey));
      sse.addEventListener('command', (e) => {
        try {
          const cmd = JSON.parse(e.data);
          if (cmd.ringing) startLocalAlarm(cmd.message);
          else stopLocalAlarm();
          if (cmd.lostMode) showLostOverlay(cmd.message);
          else hideLostOverlay();
          toast(cmd.action === 'ring' ? 'Alarm triggered on this device!' : 'Command received: ' + cmd.action, 'warn');
          sendPing();
        } catch {}
      });
      sse.onerror = () => { /* browser reconnects automatically */ };
      state.sse = sse;
    } catch {}
  }

  // ---------- Alarm sound & lost overlay ----------
  function startLocalAlarm(message) {
    if (state.isRingingLocal) return;
    state.isRingingLocal = true;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = state.alarmAudioCtx || new AudioCtx();
        state.alarmAudioCtx = ctx;
        if (ctx.state === 'suspended') ctx.resume();
        const playBurst = () => {
          try {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.25);
            osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.5);
            gain.gain.setValueAtTime(0.0001, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.55);
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start(); osc.stop(ctx.currentTime + 0.58);
          } catch {}
        };
        playBurst();
        state.alarmInterval = setInterval(playBurst, 900);
      }
    } catch {}
    showLostOverlay(message, true);
    if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
  }

  function stopLocalAlarm() {
    if (state.alarmInterval) { clearInterval(state.alarmInterval); state.alarmInterval = null; }
    state.isRingingLocal = false;
    if (state.alarmAudioCtx && state.alarmAudioCtx.state === 'running') {
      // silence by suspending; will resume on next ring
      state.alarmAudioCtx.suspend().catch(()=>{});
    }
    hideLostOverlay();
  }

  let overlayEl = null;
  function showLostOverlay(message, ringing = false) {
    if (!overlayEl) {
      overlayEl = document.createElement('div');
      overlayEl.className = 'lost-overlay';
      overlayEl.innerHTML = `
        <div class="lost-card">
          <div class="lost-icon">LDA</div>
          <h1>Device marked as lost</h1>
          <p class="lost-msg" id="lostOverlayMsg"></p>
          <p class="lost-sub" id="lostOverlaySub"></p>
          <button class="btn primary" id="btnAckLost">I found this device / Silence alarm</button>
        </div>`;
      document.body.appendChild(overlayEl);
      $('btnAckLost').addEventListener('click', () => {
        stopLocalAlarm();
        if (state.deviceId && state.deviceKey) {
          api('/api/devices/' + encodeURIComponent(state.deviceId) + '/ping', {
            method: 'POST',
            body: JSON.stringify({ deviceKey: state.deviceKey })
          }).catch(()=>{});
        }
        toast('Alarm silenced locally', 'info');
      });
    }
    $('lostOverlayMsg').textContent = message || 'This device has been reported lost by its owner.';
    $('lostOverlaySub').textContent = ringing ? 'Alarm is sounding. Please return this device to its owner.' : 'Please contact the owner to return this device.';
    overlayEl.classList.add('show');
    // Request notification permission once if supported
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(()=>{});
    }
  }
  function hideLostOverlay() {
    if (overlayEl) overlayEl.classList.remove('show');
  }

  // ---------- Registration ----------
  function openRegisterModal() {
    $('regName').value = state.deviceName || suggestName();
    $('regType').value = getDeviceTypeGuess();
    $('modalError').textContent = '';
    $('modalOverlay').classList.add('show');
    $('modalOverlay').setAttribute('aria-hidden', 'false');
    $('regName').focus();
  }
  function closeRegisterModal() {
    $('modalOverlay').classList.remove('show');
    $('modalOverlay').setAttribute('aria-hidden', 'true');
  }
  function suggestName() {
    const platform = getPlatform();
    return platform + ' Device ' + Math.floor(10 + Math.random()*89);
  }

  async function registerDevice() {
    const name = $('regName').value.trim();
    if (!name) { $('modalError').textContent = 'Please enter a device name.'; return; }
    const type = $('regType').value;
    try {
      const body = { name, type, platform: getPlatform() };
      if (state.ownerKey) body.ownerKey = state.ownerKey;
      const data = await api('/api/devices/register', { method: 'POST', body: JSON.stringify(body) });
      state.deviceId = data.device.id;
      state.deviceKey = data.deviceKey;
      state.deviceName = data.device.name;
      if (!state.ownerKey) state.ownerKey = data.ownerKey;
      localStorage.setItem('lda_device_id', state.deviceId);
      localStorage.setItem('lda_device_key', state.deviceKey);
      localStorage.setItem('lda_device_name', state.deviceName);
      localStorage.setItem('lda_owner_key', state.ownerKey);
      $('ownerKeyInput').value = state.ownerKey;
      closeRegisterModal();
      renderSelf();
      startLocationWatch();
      await sendPing();
      openStream();
      await refreshDevices();
      selectDevice(state.deviceId);
      toast('Registered "' + name + '". Save your owner key!', 'good', 5000);
    } catch (err) {
      $('modalError').textContent = err.message;
    }
  }

  // ---------- Commands ----------
  async function sendCommand(action, message) {
    const d = getSelectedDevice();
    if (!d || !state.ownerKey) { toast('Select a device and set your owner key first', 'warn'); return; }
    try {
      await api('/api/devices/' + encodeURIComponent(d.id) + '/command', {
        method: 'POST',
        body: JSON.stringify({ ownerKey: state.ownerKey, action, message })
      });
      toast({ ring: 'Ring command sent to ' + d.name, stop: 'Alarm stopped on ' + d.name, lost: d.name + ' marked as lost', found: d.name + ' marked as found', message: 'Message sent' }[action] || 'Command sent', 'good');
      await refreshDevices();
    } catch (err) { toast(err.message, 'bad'); }
  }

  async function deleteSelected() {
    const d = getSelectedDevice();
    if (!d || !state.ownerKey) return;
    if (!confirm('Remove "' + d.name + '" from your LDA Reper account?')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id) + '?ownerKey=' + encodeURIComponent(state.ownerKey), { method: 'DELETE' });
      if (d.id === state.deviceId) {
        state.deviceId = ''; state.deviceKey = ''; state.deviceName = '';
        localStorage.removeItem('lda_device_id'); localStorage.removeItem('lda_device_key'); localStorage.removeItem('lda_device_name');
        if (state.sse) { state.sse.close(); state.sse = null; }
        renderSelf();
      }
      state.selectedId = null;
      await refreshDevices();
      toast('Device removed', 'info');
    } catch (err) { toast(err.message, 'bad'); }
  }

  // ---------- Bluetooth & Network scanning ----------
  async function scanBluetooth() {
    const out = $('scanResults');
    if (!navigator.bluetooth) {
      out.innerHTML = '<div class="scan-empty">Web Bluetooth is not available in this browser. Use Chrome/Edge on Android or desktop.</div>';
      return;
    }
    out.innerHTML = '<div class="scan-empty">Scanning for Bluetooth devices...</div>';
    try {
      const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ['battery_service', 'device_information'] });
      state.bluetoothDevices = [device];
      const gatt = device.gatt && await device.gatt.connect().catch(() => null);
      let batteryText = '';
      if (gatt) {
        try {
          const s = await gatt.getPrimaryService('battery_service');
          const c = await s.getCharacteristic('battery_level');
          const v = await c.readValue();
          batteryText = ' · Battery ' + v.getUint8(0) + '%';
        } catch {}
        try { gatt.disconnect(); } catch {}
      }
      const dist = state.selfLocation ? '' : '';
      out.innerHTML = `<div class="scan-item">
        <div class="scan-name">${escapeHtml(device.name || 'Unnamed Bluetooth device')}</div>
        <div class="scan-meta">${escapeHtml(device.id)}${batteryText} · paired via Web Bluetooth</div>
      </div>`;
      toast('Found ' + (device.name || 'Bluetooth device'), 'good');
      sendPing();
    } catch (err) {
      out.innerHTML = '<div class="scan-empty">Bluetooth scan cancelled or unavailable: ' + escapeHtml(err.message) + '</div>';
    }
  }

  async function checkNetwork() {
    const net = await getNetworkInfo();
    const out = $('scanResults');
    out.innerHTML = `<div class="scan-item">
      <div class="scan-name">${net.online ? 'Connected to network' : 'Offline'}</div>
      <div class="scan-meta">Type: ${escapeHtml(net.type)} ${net.effectiveType ? '· ' + escapeHtml(net.effectiveType) : ''} ${net.downlink != null ? '· ' + net.downlink + ' Mbps' : ''} ${net.rtt != null ? '· RTT ' + net.rtt + ' ms' : ''}</div>
    </div>
    <div class="scan-note">Browsers do not expose nearby WiFi access-point lists for privacy. GPS + network reporting gives reliable out-of-range tracking when the lost device has internet.</div>`;
    toast('Network info updated', 'info');
  }

  // ---------- Wiring ----------
  function bindEvents() {
    $('btnRegister').addEventListener('click', openRegisterModal);
    $('modalClose').addEventListener('click', closeRegisterModal);
    $('modalCancel').addEventListener('click', closeRegisterModal);
    $('modalSubmit').addEventListener('click', registerDevice);
    $('modalOverlay').addEventListener('click', (e) => { if (e.target === $('modalOverlay')) closeRegisterModal(); });
    $('btnPingNow').addEventListener('click', () => { startLocationWatch(); sendPing(); toast('Location update sent', 'good'); });
    $('btnRefresh').addEventListener('click', () => { refreshDevices(); toast('Refreshed', 'info', 1500); });
    $('btnSaveKey').addEventListener('click', () => { setOwnerKey($('ownerKeyInput').value); toast('Owner key saved', 'good'); });
    $('btnToggleKey').addEventListener('click', () => {
      const inp = $('ownerKeyInput');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('btnToggleKey').textContent = show ? 'Hide' : 'Show';
    });
    $('ownerKeyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') setOwnerKey($('ownerKeyInput').value); });
    $('rangeLimit').value = String(state.rangeLimit);
    $('rangeLimit').addEventListener('change', (e) => {
      state.rangeLimit = Number(e.target.value);
      localStorage.setItem('lda_range_limit', String(state.rangeLimit));
      $('radarModeLabel').textContent = state.rangeLimit > 0 ? 'Range: ' + fmtMeters(state.rangeLimit) : 'Map mode';
      updateMap();
    });
    $('radarModeLabel').textContent = state.rangeLimit > 0 ? 'Range: ' + fmtMeters(state.rangeLimit) : 'Map mode';

    $('btnRing').addEventListener('click', () => sendCommand('ring'));
    $('btnStopRing').addEventListener('click', () => sendCommand('stop'));
    $('btnLostMode').addEventListener('click', () => sendCommand('lost'));
    $('btnFound').addEventListener('click', () => sendCommand('found'));
    $('btnSendMessage').addEventListener('click', () => sendCommand('message', $('lostMessage').value.trim()));
    $('btnDismissAlarm').addEventListener('click', () => sendCommand('stop'));
    $('btnDeleteDevice').addEventListener('click', deleteSelected);

    $('btnCopyCoords').addEventListener('click', () => {
      const d = getSelectedDevice();
      if (!d || !d.lastLocation) { toast('No coordinates available', 'warn'); return; }
      const text = `${d.lastLocation.lat},${d.lastLocation.lng}`;
      navigator.clipboard?.writeText(text).then(() => toast('Coordinates copied: ' + text, 'good')).catch(() => toast(text, 'info', 5000));
    });
    $('btnOpenMaps').addEventListener('click', () => {
      const d = getSelectedDevice();
      if (!d || !d.lastLocation) { toast('No location available', 'warn'); return; }
      const { lat, lng } = d.lastLocation;
      window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, '_blank', 'noopener');
    });

    $('btnBluetoothScan').addEventListener('click', scanBluetooth);
    $('btnWifiScan').addEventListener('click', checkNetwork);

    $('btnMobileMenu').addEventListener('click', () => $('app').classList.toggle('menu-open'));
    document.addEventListener('click', (e) => {
      if (window.innerWidth <= 900 && $('app').classList.contains('menu-open') &&
          !e.target.closest('.sidebar') && !e.target.closest('#btnMobileMenu')) {
        $('app').classList.remove('menu-open');
      }
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('btnInstall').style.display = 'inline-flex';
    });
    $('btnInstall').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      $('btnInstall').style.display = 'none';
    });

    if (navigator.getBattery) {
      navigator.getBattery().then(b => {
        const update = () => {
          state._batteryText = Math.round(b.level * 100) + '%' + (b.charging ? ' (charging)' : '');
          $('selfBattery').textContent = state._batteryText;
        };
        update();
        b.addEventListener('levelchange', update);
        b.addEventListener('chargingchange', update);
      }).catch(()=>{});
    }
    window.addEventListener('online', () => { sendPing(); refreshDevices(); });
  }

  // ---------- Init ----------
  function init() {
    initMap();
    initRadar();
    bindEvents();
    $('ownerKeyInput').value = state.ownerKey;
    renderSelf();
    if (state.deviceId) {
      startLocationWatch();
      sendPing();
      openStream();
    }
    if (state.ownerKey) refreshDevices();
    state.refreshTimer = setInterval(refreshDevices, 8000);
    state.pingTimer = setInterval(sendPing, 20000);
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(()=>{}));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
