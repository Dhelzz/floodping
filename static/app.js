/**
 * FloodPing-Py Client Application Logic
 * Refined Industrial Telemetry Web App
 * Real-time WebSocket telemetry, Dual-Tone Civil Defense Siren, Dynamic Emergency Overlay,
 * Floating Toast Notification Stack, Chart.js, PWA Web Push
 */

// Global State
const state = {
  currentView: 'dashboard',
  selectedPost: 'POS-01',
  activeAlarmDevice: null,
  posts: {},
  telemetry: {},
  thresholds: {
    batas_siaga_hujan: 20.0,
    batas_waspada: 30.0,
    batas_bahaya: 60.0,
    sensor_height_d0: 150.0
  },
  weather: {},
  overrides: {},
  isAlarmActive: false,
  ws: null,
  chart: null,
  multiChart: null,
  chartRange: 'live',
  operator: null,
  token: localStorage.getItem('fp_operator_token') || null,
  vapidPublicKey: window.VAPID_PUBLIC_KEY || '',
  apiKey: window.API_KEY || '',
  isPushSubscribed: false,
  pushSubscription: null,
  stationHistory: {},
  currentLogs: [],
  perfMode: 'ultra',
  postsFilter: 'all',
  sidebarCollapsed: localStorage.getItem('fp_sidebar_collapsed') === 'true'
};

// ==========================================
// FLOATING TOAST NOTIFICATION STACK
// ==========================================

function showToast(title, message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  
  let iconName = 'info';
  let borderClass = 'border-cyan-500/30';
  let bgIcon = 'bg-cyan-500/20 text-cyan-400';
  let glowClass = 'shadow-cyan-500/10';

  if (type === 'success') {
    iconName = 'check-circle-2';
    borderClass = 'border-emerald-500/30';
    bgIcon = 'bg-emerald-500/20 text-emerald-400';
    glowClass = 'shadow-emerald-500/10';
  } else if (type === 'warning') {
    iconName = 'alert-triangle';
    borderClass = 'border-amber-500/30';
    bgIcon = 'bg-amber-500/20 text-amber-400';
    glowClass = 'shadow-amber-500/10';
  } else if (type === 'danger' || type === 'error') {
    iconName = 'alert-octagon';
    borderClass = 'border-red-500/40';
    bgIcon = 'bg-red-500/20 text-red-400';
    glowClass = 'shadow-red-500/20';
  }

  toast.className = `pointer-events-auto w-full glass-modal border ${borderClass} shadow-2xl ${glowClass} rounded-2xl p-3.5 flex items-start space-x-3 transition-all duration-300 transform -translate-y-2 opacity-0`;

  toast.innerHTML = `
    <div class="p-2 rounded-xl ${bgIcon} shrink-0 mt-0.5">
      <i data-lucide="${iconName}" class="w-4 h-4 stroke-[2]"></i>
    </div>
    <div class="flex-1 min-w-0 pr-1">
      <div class="font-bold text-slate-100 text-xs">${title}</div>
      <div class="text-[11px] text-slate-400 leading-relaxed mt-0.5 break-words">${message}</div>
    </div>
    <button class="text-slate-500 hover:text-slate-300 p-1 shrink-0 transition-colors" onclick="this.parentElement.remove()">
      <i data-lucide="x" class="w-3.5 h-3.5 stroke-[1.75]"></i>
    </button>
  `;

  container.appendChild(toast);
  lucide.createIcons({ root: toast });

  // Animate in
  requestAnimationFrame(() => {
    toast.classList.remove('-translate-y-2', 'opacity-0');
    toast.classList.add('translate-y-0', 'opacity-100');
  });

  // Auto dismiss
  const timer = setTimeout(() => {
    toast.classList.add('opacity-0', '-translate-y-2');
    setTimeout(() => toast.remove(), 300);
  }, duration);

  toast.onclick = () => {
    clearTimeout(timer);
  };
}

// ==========================================
// OPERATOR AUTHENTICATION & ACCESS CONTROL
// ==========================================

async function authFetch(url, options = {}) {
  options.headers = options.headers || {};
  if (state.token) {
    if (options.headers instanceof Headers) {
      options.headers.set('Authorization', `Bearer ${state.token}`);
    } else {
      options.headers['Authorization'] = `Bearer ${state.token}`;
    }
  }
  const response = await fetch(url, options);
  if (response.status === 401 && !url.includes('/api/v1/auth/login')) {
    state.operator = null;
    state.token = null;
    localStorage.removeItem('fp_operator_token');
    updateAuthUI();
    if (state.currentView === 'settings') {
      switchView('dashboard');
      openLoginModal();
    }
  }
  return response;
}

async function checkAuthStatus() {
  const token = localStorage.getItem('fp_operator_token');
  if (!token) {
    state.operator = null;
    state.token = null;
    updateAuthUI();
    return;
  }
  try {
    const res = await fetch('/api/v1/auth/me', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (data.ok && data.authenticated && data.user) {
      state.operator = data.user;
      state.token = token;
    } else {
      state.operator = null;
      state.token = null;
      localStorage.removeItem('fp_operator_token');
    }
  } catch (e) {
    console.warn('[Auth] Check status error:', e);
  }
  updateAuthUI();
}

function updateAuthUI() {
  const btnAuth = document.getElementById('btn-header-auth');
  const avatar = document.getElementById('header-auth-avatar');
  const text = document.getElementById('header-auth-text');
  const desktopLock = document.getElementById('desktop-settings-lock');
  const drawerCard = document.getElementById('drawer-user-card');
  const drawerBadge = document.getElementById('drawer-settings-badge');

  if (state.operator) {
    if (avatar) {
      avatar.className = 'w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-[9px] font-black';
      avatar.textContent = state.operator.avatar_initials || 'OP';
    }
    if (text) {
      text.textContent = state.operator.name.split(' ')[0] || state.operator.username;
    }
    if (btnAuth) {
      btnAuth.title = `Operator: ${state.operator.name} (${state.operator.role}) • Klik untuk info / logout`;
    }
    if (desktopLock) desktopLock.classList.add('hidden');

    if (drawerCard) {
      drawerCard.innerHTML = `
        <div class="flex items-center justify-between">
          <div class="flex items-center space-x-2.5 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-500 to-emerald-500 text-white flex items-center justify-center font-black text-xs shadow-md shrink-0">
              ${state.operator.avatar_initials}
            </div>
            <div class="min-w-0">
              <div class="text-xs font-bold text-white truncate">${state.operator.name}</div>
              <div class="text-[10px] text-cyan-400 font-mono truncate">${state.operator.role} • ${state.operator.nim}</div>
            </div>
          </div>
          <button onclick="logoutOperator()" class="px-2.5 py-1 rounded-lg bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-bold hover:bg-red-500/30 transition-all shrink-0 ml-1">
            Logout
          </button>
        </div>
      `;
    }

    if (drawerBadge) {
      drawerBadge.className = 'text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 flex items-center space-x-1';
      drawerBadge.innerHTML = `<i data-lucide="check" class="w-3 h-3"></i><span>Aktif</span>`;
      lucide.createIcons({ root: drawerBadge });
    }
  } else {
    if (avatar) {
      avatar.className = 'w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-300 flex items-center justify-center text-[10px] font-bold';
      avatar.innerHTML = `<i data-lucide="user" class="w-3 h-3"></i>`;
      lucide.createIcons({ root: avatar });
    }
    if (text) {
      text.textContent = 'Login Operator';
    }
    if (btnAuth) {
      btnAuth.title = 'Klik untuk Login Operator';
    }
    if (desktopLock) desktopLock.classList.remove('hidden');

    if (drawerCard) {
      drawerCard.innerHTML = `
        <div class="flex items-center justify-between">
          <div class="flex items-center space-x-2.5">
            <div class="w-8 h-8 rounded-full bg-slate-800 border border-white/10 text-slate-300 flex items-center justify-center text-xs font-bold">
              <i data-lucide="user" class="w-4 h-4"></i>
            </div>
            <div>
              <div class="text-xs font-bold text-white">Mode Tamu (Publik)</div>
              <div class="text-[10px] text-slate-400">Monitoring & Notifikasi</div>
            </div>
          </div>
          <button onclick="openLoginModal(); toggleSidebarDrawer(false);" class="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[11px] font-bold hover:bg-cyan-500/30 transition-all">
            Login
          </button>
        </div>
      `;
      lucide.createIcons({ root: drawerCard });
    }

    if (drawerBadge) {
      drawerBadge.className = 'text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-400 flex items-center space-x-1';
      drawerBadge.innerHTML = `<i data-lucide="lock" class="w-3 h-3"></i><span>Operator</span>`;
      lucide.createIcons({ root: drawerBadge });
    }
  }
}

function handleAuthButtonClick() {
  if (state.operator) {
    if (confirm(`Saat ini Anda masuk sebagai ${state.operator.name} (${state.operator.role}).\nApakah Anda ingin logout?`)) {
      logoutOperator();
    }
  } else {
    openLoginModal();
  }
}

function handleSettingsNavClick() {
  if (!state.operator) {
    showToast('Akses Terbatas', 'Menu Pengaturan dikunci dan hanya dapat diakses oleh Akun Operator.', 'warning');
    openLoginModal();
  } else {
    switchView('settings');
  }
}

function openLoginModal() {
  const modal = document.getElementById('modal-login');
  const errorBox = document.getElementById('login-error-msg');
  if (errorBox) errorBox.classList.add('hidden');
  if (modal) {
    modal.classList.remove('hidden');
    setTimeout(() => {
      document.getElementById('login-username')?.focus();
    }, 100);
  }
}

function closeLoginModal() {
  const modal = document.getElementById('modal-login');
  if (modal) modal.classList.add('hidden');
}

let loginCountdownTimer = null;

async function submitOperatorLogin(e) {
  if (e) e.preventDefault();
  const uInput = document.getElementById('login-username');
  const pInput = document.getElementById('login-password');
  const errorBox = document.getElementById('login-error-msg');
  const errorText = document.getElementById('login-error-text');
  const btnSubmit = document.getElementById('btn-login-submit');

  const username = uInput?.value.trim().toLowerCase() || '';
  const password = pInput?.value.trim() || '';

  if (!username || !password) {
    if (errorBox) errorBox.classList.remove('hidden');
    if (errorText) errorText.textContent = 'Harap isi username dan password (NIM).';
    return;
  }

  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.innerHTML = `<span class="animate-spin inline-block mr-1">⏳</span> Memverifikasi...`;
  }

  try {
    const res = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();

    if (res.ok && data.ok) {
      if (loginCountdownTimer) {
        clearInterval(loginCountdownTimer);
        loginCountdownTimer = null;
      }
      state.token = data.token;
      state.operator = data.user;
      localStorage.setItem('fp_operator_token', data.token);

      closeLoginModal();
      showToast('Login Berhasil', data.message || `Selamat datang, ${data.user.name}!`, 'success');
      updateAuthUI();

      if (state.currentView !== 'settings') {
        switchView('settings');
      }
    } else if (res.status === 429 || data.retry_after) {
      let secondsLeft = data.retry_after || 60;
      if (errorBox) errorBox.classList.remove('hidden');
      if (btnSubmit) btnSubmit.disabled = true;

      const formatTime = (sec) => {
        const m = Math.floor(sec / 60).toString().padStart(2, '0');
        const s = (sec % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
      };

      if (errorText) {
        errorText.innerHTML = `<strong>Akses Diblokir Sementara (Rate Limit):</strong> Terlalu banyak percobaan login gagal.<br>Silakan tunggu <strong>${formatTime(secondsLeft)}</strong> sebelum mencoba kembali.`;
      }

      if (loginCountdownTimer) clearInterval(loginCountdownTimer);
      loginCountdownTimer = setInterval(() => {
        secondsLeft--;
        if (secondsLeft <= 0) {
          clearInterval(loginCountdownTimer);
          loginCountdownTimer = null;
          if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.innerHTML = `Masuk Sebagai Operator`;
          }
          if (errorText) {
            errorText.textContent = 'Masa tunggu selesai. Silakan coba login kembali dengan teliti.';
          }
        } else {
          if (errorText) {
            errorText.innerHTML = `<strong>Akses Diblokir Sementara (Rate Limit):</strong> Terlalu banyak percobaan login gagal.<br>Silakan tunggu <strong>${formatTime(secondsLeft)}</strong> sebelum mencoba kembali.`;
          }
          if (btnSubmit) {
            btnSubmit.innerHTML = `Terkunci (${formatTime(secondsLeft)})`;
          }
        }
      }, 1000);
      return;
    } else {
      if (errorBox) errorBox.classList.remove('hidden');
      if (errorText) errorText.textContent = data.detail || 'Autentikasi gagal. Periksa kembali username dan NIM.';
    }
  } catch (err) {
    if (errorBox) errorBox.classList.remove('hidden');
    if (errorText) errorText.textContent = 'Koneksi ke server gagal: ' + err;
  } finally {
    if (btnSubmit && !loginCountdownTimer) {
      btnSubmit.disabled = false;
      btnSubmit.innerHTML = `Masuk Sebagai Operator`;
    }
  }
}

async function logoutOperator() {
  try {
    await authFetch('/api/v1/auth/logout', { method: 'POST' });
  } catch (e) {}
  state.operator = null;
  state.token = null;
  localStorage.removeItem('fp_operator_token');
  updateAuthUI();
  showToast('Logout Berhasil', 'Anda telah keluar. Sistem kembali ke mode publik.', 'info');
  if (state.currentView === 'settings') {
    switchView('dashboard');
  }
}

// ==========================================
// SIDEBAR DRAWER TOGGLE (Right Drawer Style)
// ==========================================

function toggleSidebarDrawer(open) {
  const drawer = document.getElementById('sidebar-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (!drawer || !backdrop) return;

  if (open) {
    backdrop.classList.remove('hidden');
    requestAnimationFrame(() => {
      backdrop.classList.remove('opacity-0');
      backdrop.classList.add('opacity-100');
      drawer.classList.remove('translate-x-full');
      drawer.classList.add('translate-x-0');
    });
  } else {
    drawer.classList.remove('translate-x-0');
    drawer.classList.add('translate-x-full');
    backdrop.classList.remove('opacity-100');
    backdrop.classList.add('opacity-0');
    setTimeout(() => {
      backdrop.classList.add('hidden');
    }, 300);
  }
}

// Remote Zero-Point D0 Calibration
async function calibratePostD0(deviceId) {
  if (!state.operator) {
    showToast('Akses Terbatas', 'Kalibrasi sensor hanya dapat dilakukan oleh Operator.', 'warning');
    openLoginModal();
    return;
  }
  const ok = confirm(`Jadwalkan kalibrasi titik nol (D0) untuk ${deviceId}?\nSensor ultrasonik ESP32 akan membaca jarak ke dasar saat pengiriman telemetri berikutnya.`);
  if (!ok) return;

  try {
    const resp = await authFetch(`/api/v1/posts/${deviceId}/calibrate`, { method: 'POST' });
    const data = await resp.json();
    if (data.ok) {
      showToast('Kalibrasi D0 Dijadwalkan', data.message, 'success', 5000);
    } else {
      showToast('Gagal Kalibrasi', data.detail || 'Terjadi kesalahan.', 'danger');
    }
  } catch (e) {
    showToast('Error Kalibrasi', 'Koneksi gagal: ' + e, 'danger');
  }
}

// ==========================================
// WEB AUDIO API SIREN & RADAR CHIME
// ==========================================

class EmergencySiren {
  constructor() {
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.osc1 = null;
    this.osc2 = null;
    this.lfo = null;
    this.lfoGain = null;
    this.isPlaying = false;
    this.vibrateInterval = null;
  }

  init() {
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioContext();

      // Master dynamics compressor/limiter to prevent digital clipping at high volume
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-12, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(10, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(12, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.25, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.75, this.ctx.currentTime);

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
    }
  }

  async start() {
    this.init();
    if (this.isPlaying) return;
    this._pendingStart = true;

    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (e) {}
    }

    if (!this._pendingStart || this.isPlaying) return;

    try {
      this.isPlaying = true;
      this._pendingStart = false;
      const now = this.ctx.currentTime;

      // Primary Civil Defense Siren Oscillator (Sawtooth waveform for rich piercing harmonics)
      this.osc1 = this.ctx.createOscillator();
      this.osc1.type = 'sawtooth';
      this.osc1.frequency.setValueAtTime(750, now);

      // Secondary Overtone Oscillator (Square waveform for urgency and presence)
      this.osc2 = this.ctx.createOscillator();
      this.osc2.type = 'square';
      this.osc2.frequency.setValueAtTime(950, now);

      // Low-Frequency Oscillator (LFO) creating the dual-cadence wail (1.8 Hz sweep)
      this.lfo = this.ctx.createOscillator();
      this.lfo.type = 'sine';
      this.lfo.frequency.setValueAtTime(1.8, now);

      this.lfoGain = this.ctx.createGain();
      this.lfoGain.gain.setValueAtTime(320, now); // Sweep amplitude: ~430Hz to 1070Hz

      this.lfo.connect(this.lfoGain);
      this.lfoGain.connect(this.osc1.frequency);
      this.lfoGain.connect(this.osc2.frequency);

      // Balance individual gains into master
      const gain1 = this.ctx.createGain();
      gain1.gain.setValueAtTime(0.55, now);
      this.osc1.connect(gain1);
      gain1.connect(this.masterGain);

      const gain2 = this.ctx.createGain();
      gain2.gain.setValueAtTime(0.25, now);
      this.osc2.connect(gain2);
      gain2.connect(this.masterGain);

      this.osc1.start(now);
      this.osc2.start(now);
      this.lfo.start(now);

      // Looping tactile vibration interval (every 2.5s until acknowledged)
      if ('vibrate' in navigator) {
        try {
          navigator.vibrate([500, 150, 500, 150, 800]);
          clearInterval(this.vibrateInterval);
          this.vibrateInterval = setInterval(() => {
            if (this.isPlaying) {
              navigator.vibrate([500, 150, 500, 150, 800]);
            } else {
              clearInterval(this.vibrateInterval);
            }
          }, 2500);
        } catch (e) {}
      }
    } catch (e) {
      this.isPlaying = false;
      console.warn('[Audio] Siren start blocked or error:', e);
    } finally {
      updateAlarmOverlayAudioButton();
    }
  }

  stop() {
    this._pendingStart = false;
    if (!this.isPlaying) return;
    try {
      this.isPlaying = false;
      const now = this.ctx ? this.ctx.currentTime : 0;
      if (this.osc1) { try { this.osc1.stop(now); this.osc1.disconnect(); } catch (e) {} }
      if (this.osc2) { try { this.osc2.stop(now); this.osc2.disconnect(); } catch (e) {} }
      if (this.lfo) { try { this.lfo.stop(now); this.lfo.disconnect(); } catch (e) {} }
      if (this.vibrateInterval) {
        clearInterval(this.vibrateInterval);
        this.vibrateInterval = null;
      }
      if ('vibrate' in navigator) {
        try { navigator.vibrate(0); } catch (e) {}
      }
    } catch (e) {}
  }
}

const siren = new EmergencySiren();

// Distinct 2-tone radar "ping" chime for SIAGA / WASPADA warnings
async function playWarningPing() {
  try {
    siren.init();
    if (!siren.ctx) return;

    if (siren.ctx.state === 'suspended') {
      try {
        await siren.ctx.resume();
      } catch (e) {}
    }

    const now = siren.ctx.currentTime;
    
    // Note 1: 1200 Hz
    const osc1 = siren.ctx.createOscillator();
    const gain1 = siren.ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(1200, now);
    gain1.gain.setValueAtTime(0.32, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc1.connect(gain1);
    gain1.connect(siren.ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.18);

    // Note 2: 1760 Hz (Higher radar ping note)
    const osc2 = siren.ctx.createOscillator();
    const gain2 = siren.ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1760, now + 0.1);
    gain2.gain.setValueAtTime(0.001, now);
    gain2.gain.setValueAtTime(0.36, now + 0.1);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    osc2.connect(gain2);
    gain2.connect(siren.ctx.destination);
    osc2.start(now + 0.1);
    osc2.stop(now + 0.4);

    // Light subtle vibration
    if ('vibrate' in navigator) {
      navigator.vibrate([120, 60, 180]);
    }
  } catch (e) {
    console.warn('[Audio] Warning ping playback error:', e);
  }
}

// Show/hide prominent manual unmute button inside BAHAYA overlay if AudioContext is still blocked
function updateAlarmOverlayAudioButton() {
  const btn = document.getElementById('btn-alarm-enable-audio');
  if (!btn) return;
  const overlay = document.getElementById('emergency-alarm-overlay');
  const isOverlayVisible = overlay && !overlay.classList.contains('hidden');
  const isRunning = siren && siren.ctx && siren.ctx.state === 'running';
  if (isOverlayVisible && !isRunning) {
    btn.classList.remove('hidden');
  } else {
    btn.classList.add('hidden');
  }
}

async function enableAlarmSirenAudio() {
  await unlockAudioContext();
  if (!siren.isPlaying) {
    await siren.start();
  } else if (siren.ctx && siren.ctx.state === 'suspended') {
    try {
      await siren.ctx.resume();
    } catch (e) {}
  }
  updateAlarmOverlayAudioButton();
}
window.enableAlarmSirenAudio = enableAlarmSirenAudio;

// Auto-Unlock Web Audio on first user interaction (Android / iOS Safari / Desktop Chrome)
async function unlockAudioContext() {
  try {
    siren.init();
    if (!siren.ctx) return;

    if (siren.ctx.state === 'suspended') {
      await siren.ctx.resume();
    }

    // Play 1-sample silent buffer so iOS/Android genuinely unlock hardware audio playback
    try {
      const silentBuffer = siren.ctx.createBuffer(1, 1, 22050);
      const bufferSource = siren.ctx.createBufferSource();
      bufferSource.buffer = silentBuffer;
      bufferSource.connect(siren.ctx.destination);
      bufferSource.start(0);
    } catch (bufErr) {}

    if (siren.ctx.state === 'running') {
      document.removeEventListener('pointerdown', unlockAudioContext);
      document.removeEventListener('touchstart', unlockAudioContext);
      document.removeEventListener('keydown', unlockAudioContext);
      updateAlarmOverlayAudioButton();
      console.log('[Audio] AudioContext unlocked & running via user gesture.');
    }
  } catch (e) {
    console.warn('[Audio] AudioContext unlock deferred:', e);
  }
}
document.addEventListener('pointerdown', unlockAudioContext, { passive: true });
document.addEventListener('touchstart', unlockAudioContext, { passive: true });
document.addEventListener('keydown', unlockAudioContext);

// Status Badge Helper (Clean Industrial Icons, Zero Raw Emojis)
function getStatusBadge(status) {
  switch (status) {
    case 'BAHAYA':
      return {
        text: 'BAHAYA',
        color: 'bg-red-500',
        textColor: 'text-red-400',
        borderColor: 'border-red-500',
        glow: 'shadow-[0_0_15px_rgba(239,68,68,0.6)] animate-pulse',
        badgeBg: 'bg-red-500/20 text-red-300 border-red-500/40',
        icon: 'triangle-alert'
      };
    case 'WASPADA':
      return {
        text: 'WASPADA',
        color: 'bg-amber-500',
        textColor: 'text-amber-400',
        borderColor: 'border-amber-500',
        glow: 'shadow-[0_0_10px_rgba(245,158,11,0.5)]',
        badgeBg: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        icon: 'alert-circle'
      };
    case 'SIAGA':
      return {
        text: 'SIAGA',
        color: 'bg-blue-500',
        textColor: 'text-blue-400',
        borderColor: 'border-blue-500',
        glow: 'shadow-[0_0_10px_rgba(59,130,246,0.4)]',
        badgeBg: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
        icon: 'cloud-rain'
      };
    case 'OFFLINE':
      return {
        text: 'TERPUTUS',
        color: 'bg-slate-600',
        textColor: 'text-slate-400',
        borderColor: 'border-slate-600',
        glow: '',
        badgeBg: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
        icon: 'wifi-off'
      };
    default:
      return {
        text: 'AMAN',
        color: 'bg-emerald-500',
        textColor: 'text-emerald-400',
        borderColor: 'border-emerald-500',
        glow: '',
        badgeBg: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        icon: 'shield-check'
      };
  }
}

// Smooth Number Rolling / Count-Up Animation with Metric Highlight Pulse
function animateNumber(element, start, end, duration = 400, decimals = 1) {
  if (!element) return;
  const startVal = Number(start) || 0;
  const endVal = Number(end) || 0;
  if (isNaN(startVal) || isNaN(endVal) || startVal === endVal) {
    element.textContent = endVal.toFixed(decimals);
    element.dataset.val = endVal;
    return;
  }

  // Subtle highlight pulse when metric value updates live
  if (Math.abs(endVal - startVal) > 0.001) {
    element.classList.remove('metric-pulse');
    void element.offsetWidth;
    element.classList.add('metric-pulse');
    setTimeout(() => element.classList.remove('metric-pulse'), 650);
  }

  const startTime = performance.now();
  function step(currentTime) {
    const elapsed = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const ease = 1 - Math.pow(1 - progress, 3); // easeOutCubic
    const current = startVal + (endVal - startVal) * ease;
    element.textContent = current.toFixed(decimals);
    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      element.textContent = endVal.toFixed(decimals);
      element.dataset.val = endVal;
    }
  }
  requestAnimationFrame(step);
}

// Sliding Morph Pill on Desktop Navbar (Crisp Symmetrical Glass Pill with 220ms Liquid Stretch)
function updateNavSlidingPill(activeBtn) {
  const pill = document.getElementById('nav-sliding-pill');
  if (!pill || !activeBtn) return;
  if (activeBtn.offsetWidth === 0) {
    setTimeout(() => {
      if (activeBtn.offsetWidth > 0) updateNavSlidingPill(activeBtn);
    }, 50);
    return;
  }

  const targetX = activeBtn.offsetLeft;
  const targetY = activeBtn.offsetTop;
  const targetW = activeBtn.offsetWidth;
  const targetH = activeBtn.offsetHeight;

  if (pill._squishTimer) {
    clearTimeout(pill._squishTimer);
    pill._squishTimer = null;
  }

  // Ultra 120Hz Mode: Liquid Stretch only during 220ms tab transition, then snaps crisp to scale(1, 1)
  if (state.perfMode === 'ultra' && pill.dataset.lastX !== undefined) {
    const prevX = parseFloat(pill.dataset.lastX);
    const deltaX = targetX - prevX;
    if (Math.abs(deltaX) > 15) {
      pill.style.transformOrigin = deltaX > 0 ? 'left center' : 'right center';
      pill.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) scaleX(1.28) scaleY(0.80)`;
      pill.style.width = `${targetW}px`;
      pill.style.height = `${targetH}px`;
      pill.style.opacity = '1';
      pill.dataset.lastX = targetX;
      createNavDropRing(activeBtn);
      pill._squishTimer = setTimeout(() => {
        pill.style.transformOrigin = 'center center';
        pill.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) scale(1, 1)`;
        pill._squishTimer = null;
      }, 220);
      return;
    }
  }

  pill.style.transformOrigin = 'center center';
  pill.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) scale(1, 1)`;
  pill.style.width = `${targetW}px`;
  pill.style.height = `${targetH}px`;
  pill.style.opacity = '1';
  pill.dataset.lastX = targetX;
}

// Spawns expanding water ripple ring on active navbar target
function createNavDropRing(activeBtn) {
  if (!activeBtn) return;
  const existing = activeBtn.querySelector('.nav-drop-ring');
  if (existing) existing.remove();
  const ring = document.createElement('div');
  ring.className = 'nav-drop-ring';
  activeBtn.appendChild(ring);
  setTimeout(() => ring.remove(), 600);
}

// Sliding Morph Pill on Settings Sub-Tabs
function updateSettingsSlidingPill(activeBtn) {
  const pill = document.getElementById('settings-sliding-pill') || document.getElementById('subtab-sliding-pill');
  if (!pill || !activeBtn) return;
  if (activeBtn.offsetWidth === 0) {
    setTimeout(() => {
      if (activeBtn.offsetWidth > 0) updateSettingsSlidingPill(activeBtn);
    }, 50);
    return;
  }
  pill.style.transform = `translate3d(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px, 0)`;
  pill.style.width = `${activeBtn.offsetWidth}px`;
  pill.style.height = `${activeBtn.offsetHeight}px`;
  pill.style.opacity = '1';
}

// Global Sync for all sliding pills (called on resize, font ready, view switch)
function syncAllSlidingPills() {
  const activeDesktopBtn = document.querySelector('#desktop-navbar [data-nav-target].text-white') ||
                           document.querySelector(`#desktop-navbar [data-nav-target="${state.currentView}"]`);
  if (activeDesktopBtn) {
    updateNavSlidingPill(activeDesktopBtn);
  }
  const activeSettingsBtn = document.querySelector('[data-settings-tab].text-cyan-400') ||
                            document.querySelector(`[data-settings-tab="${state.currentSettingsTab || 'general'}"]`);
  if (activeSettingsBtn) {
    updateSettingsSlidingPill(activeSettingsBtn);
  }
}

// Clean 60fps Staggered Card Assembly Helper (Pure GPU CSS Keyframe - Auto Cleaned on animationend)
function triggerCardAssembly(target) {
  if (!target) return;
  let cards = [];
  if (Array.isArray(target) || target instanceof NodeList) {
    cards = Array.from(target).filter(el => el && el.nodeType === 1);
  } else if (target instanceof HTMLElement) {
    const innerCards = Array.from(target.querySelectorAll('.glass-card, .pos-card-clickable, .telemetry-card'));
    if (innerCards.length > 0) {
      cards = innerCards;
    } else if (target.classList.contains('glass-card') || target.classList.contains('pos-card-clickable')) {
      cards = [target];
    }
  }
  if (!cards || cards.length === 0) return;

  // In lite mode, skip assembly keyframes to save 100% CPU/GPU and render instantly
  if (state.perfMode === 'lite') {
    cards.forEach(card => {
      card.classList.remove('card-assemble');
      card.style.removeProperty('--assemble-idx');
    });
    return;
  }

  // Support up to 16 cards (including Bento climate card #11) with capped delay
  const maxCards = Math.min(cards.length, 16);
  for (let i = 0; i < maxCards; i++) {
    const card = cards[i];
    // Strip any lingering inline styles that could lock :hover or scroll reveal
    card.style.removeProperty('opacity');
    card.style.removeProperty('transform');
    card.style.removeProperty('transition');

    const delayIdx = Math.min(i, 11);
    card.style.setProperty('--assemble-idx', delayIdx);
    card.classList.remove('card-assemble');
    void card.offsetWidth; // synchronous reflow
    card.classList.add('card-assemble');

    const cleanUp = () => {
      card.classList.remove('card-assemble');
      card.style.removeProperty('--assemble-idx');
    };
    card.addEventListener('animationend', cleanUp, { once: true });
    setTimeout(cleanUp, (delayIdx * 70) + 850); // safety fallback (720ms duration + 70ms stagger)
  }
}

const VIEW_ORDER = { 'dashboard': 0, 'posts': 1, 'log': 2, 'settings': 3 };

// Navigation View Switcher (Directional Slide & Smooth Active Pill Indicator)
function switchView(viewName) {
  if (viewName === 'settings' && !state.operator) {
    showToast('Akses Terbatas', 'Menu Pengaturan dikunci dan hanya dapat diakses oleh Akun Operator.', 'warning');
    openLoginModal();
    return;
  }
  const oldIndex = VIEW_ORDER[state.currentView] ?? 0;
  const newIndex = VIEW_ORDER[viewName] ?? 0;
  state.currentView = viewName;

  document.querySelectorAll('.app-view').forEach(el => {
    el.classList.add('hidden');
    el.classList.remove('view-slide-right', 'view-slide-left', 'fade-morph');
  });
  const activeView = document.getElementById(`view-${viewName}`);
  if (activeView) {
    activeView.classList.remove('hidden');
    const animClass = newIndex >= oldIndex ? 'view-slide-right' : 'view-slide-left';
    activeView.classList.add(animClass);
    setTimeout(() => activeView.classList.remove(animClass), 400);

    // Clean synchronous staggered card assembly (zero setTimeout flash, zero inline styles)
    triggerCardAssembly(activeView);
    // Initialize/refresh scroll reveal for newly visible view
    initScrollReveal();
  }

  // Desktop active pill classes: rely entirely on sliding pill for glow & backdrop, text becomes crisp white
  const activeDesktopClasses = ['text-white', 'font-bold'];
  const inactiveDesktopClasses = ['text-slate-400', 'font-semibold', 'hover:text-slate-200'];

  // Mobile active pill classes
  const activeMobileClasses = ['bg-cyan-500/15', 'text-cyan-400', 'border-cyan-500/30'];
  const inactiveMobileClasses = ['text-slate-400', 'border-transparent'];

  let activeDesktopBtn = null;
  document.querySelectorAll('[data-nav-target]').forEach(btn => {
    const target = btn.getAttribute('data-nav-target');
    const isMobile = btn.closest('nav.md\\:hidden') !== null;
    const activeClasses = isMobile ? activeMobileClasses : activeDesktopClasses;
    const inactiveClasses = isMobile ? inactiveMobileClasses : inactiveDesktopClasses;

    // Remove any leftover legacy desktop static background classes
    if (!isMobile) {
      btn.classList.remove('bg-cyan-500/15', 'border-cyan-500/30', 'shadow-sm');
    }

    if (target === viewName) {
      inactiveClasses.forEach(c => btn.classList.remove(c));
      activeClasses.forEach(c => btn.classList.add(c));
      if (!isMobile) activeDesktopBtn = btn;
    } else {
      activeClasses.forEach(c => btn.classList.remove(c));
      inactiveClasses.forEach(c => btn.classList.add(c));
    }
  });

  if (activeDesktopBtn) {
    updateNavSlidingPill(activeDesktopBtn);
  }

  if (viewName === 'dashboard') {
    updateKpiBar();
    fetchDashboardRecentAlerts();
    requestAnimationFrame(() => renderDesktopSidebar());
  } else if (viewName === 'log') {
    fetchLogs();
  } else if (viewName === 'settings') {
    switchSettingsTab(state.currentSettingsTab || 'general');
    fetchSettings();
    renderSettingsPostsManagement();
    updateSimulatorTargetDropdown();
    fetchAuditLogs();
  } else if (viewName === 'posts') {
    renderPostsList();
    loadMultiPostChart();
    initOrUpdateStationMap();
    setTimeout(() => {
      if (window.floodMap) window.floodMap.invalidateSize();
    }, 120);
    setTimeout(() => {
      if (window.floodMap) window.floodMap.invalidateSize();
    }, 360);
  }
}

// Settings Sub-Tab Switcher with Sliding Pill & Card Assembly
function switchSettingsTab(tabName) {
  state.currentSettingsTab = tabName;
  document.querySelectorAll('.settings-subtab-panel').forEach(el => el.classList.add('hidden'));
  const targetPanel = document.getElementById(`settings-subtab-${tabName}`);
  if (targetPanel) {
    targetPanel.classList.remove('hidden');
    targetPanel.classList.add('fade-morph');
    setTimeout(() => targetPanel.classList.remove('fade-morph'), 300);
    triggerCardAssembly(targetPanel);
  }

  let activeBtn = null;
  document.querySelectorAll('[data-settings-tab]').forEach(btn => {
    const t = btn.getAttribute('data-settings-tab');
    if (t === tabName) {
      btn.className = 'settings-tab-btn relative z-10 flex items-center justify-center space-x-2 px-3 py-2.5 rounded-xl transition-all focus:outline-none whitespace-nowrap text-cyan-400 font-bold';
      activeBtn = btn;
    } else {
      btn.className = 'settings-tab-btn relative z-10 flex items-center justify-center space-x-2 px-3 py-2.5 rounded-xl transition-all focus:outline-none whitespace-nowrap text-slate-400 hover:text-slate-200';
    }
  });

  if (activeBtn) {
    updateSettingsSlidingPill(activeBtn);
  }

  if (tabName === 'posts') {
    renderSettingsPostsManagement();
  } else if (tabName === 'simulator') {
    updateSimulatorTargetDropdown();
  } else if (tabName === 'general') {
    fetchAuditLogs();
  } else if (tabName === 'hardware') {
    updateFirmwareSnippetUI();
    initWebSerialSupport();
  }
}

// Pedometer / Speedometer Sweep Ignition Animation (Zero-Sweep on Load & Select Post)
function triggerPedometerSweep(duration = 950) {
  const elWater = document.getElementById('metric-water-level');
  const elWaterBar = document.getElementById('metric-water-bar');
  const elWaterPct = document.getElementById('metric-water-pct') || document.getElementById('metric-water-percent');
  const elRain = document.getElementById('metric-rain-percent');
  const elRainBar = document.getElementById('metric-rain-bar');
  const elTemp = document.getElementById('metric-temperature');
  const elHum = document.getElementById('metric-humidity');
  const arcEl = document.getElementById('radial-gauge-arc');
  const waveGroup = document.getElementById('liquid-wave-group');
  const pctEl = document.getElementById('radial-gauge-pct');

  // Step 1: Instant zero-out for 1 animation frame
  if (elWater) { elWater.textContent = '0.0'; elWater.dataset.val = 0; }
  if (elWaterBar) { elWaterBar.style.width = '0%'; }
  if (elWaterPct) { elWaterPct.textContent = '0% dari kapasitas sensor'; }
  if (elRain) { elRain.textContent = '0'; elRain.dataset.val = 0; }
  if (elRainBar) { elRainBar.style.width = '0%'; }
  if (elTemp) { elTemp.textContent = '0.0'; elTemp.dataset.val = 0; }
  if (elHum) { elHum.textContent = '0'; elHum.dataset.val = 0; }
  if (arcEl) { arcEl.style.strokeDashoffset = '301.6'; }
  if (waveGroup) { waveGroup.setAttribute('transform', 'translate(0, 105)'); }
  if (pctEl) { pctEl.textContent = '0%'; }

  // Step 2: Next frame, sweep up simultaneously to actual live telemetry values over 950ms
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      updateDashboardHero(duration);
    });
  });
}

// Select Monitoring Station (with Clean 60fps CSS Keyframe Assembly & Pedometer Sweep)
function selectPost(deviceId) {
  state.selectedPost = deviceId;

  const assemblyTargets = [
    document.getElementById('hero-station-card'),
    document.getElementById('bento-water-card'),
    document.getElementById('bento-rain-card'),
    document.getElementById('bento-climate-card')
  ].filter(Boolean);

  triggerCardAssembly(assemblyTargets);

  triggerPedometerSweep(950);
  updateStationStrip();
  loadTelemetryChart(deviceId);
  if (window.updateMapSelection) {
    window.updateMapSelection(deviceId);
  }
}

// Update Top Overview Cards Strip
function updateStationStrip() {
  const container = document.getElementById('overview-stations-strip');
  if (!container) return;

  const postIds = Object.keys(state.posts);
  if (postIds.length === 0) {
    container.innerHTML = '<div class="col-span-full text-center text-slate-500 py-3 text-xs">Belum ada pos pemantauan terdaftar.</div>';
    return;
  }

  if (!state.selectedPost || !state.posts[state.selectedPost]) {
    state.selectedPost = postIds[0];
  }

  let html = '';
  postIds.forEach(pid => {
    const pInfo = state.posts[pid] || { name: pid };
    const tData = state.telemetry[pid] || {};
    const isDummy = pInfo.type === 'dummy';
    const isOverride = !!state.overrides[pid];
    // Hardware is only truly online if physical telemetry arrived within last 15s (never merely from simulation override)
    const isHardwareOnline = !isDummy && (pInfo.is_online === true || (tData.source && ['ESP32_HTTP', 'SERIAL', 'HTTP'].includes(tData.source) && tData.status !== 'OFFLINE' && pInfo.is_online !== false));
    const isRealOnline = isDummy || isHardwareOnline;
    const hasActiveData = isRealOnline || isOverride;

    const status = hasActiveData ? (tData.status || pInfo.status || 'AMAN') : 'OFFLINE';
    const badge = getStatusBadge(status);
    const isSelected = state.selectedPost === pid;

    const displayWater = hasActiveData && tData.tinggi_air !== undefined ? tData.tinggi_air.toFixed(1) : '0.0';

    html += `
      <div onclick="selectPost('${pid}')" 
           class="glass-card cursor-pointer transition-all p-3.5 rounded-2xl border ${isSelected ? 'pos-card-active border-cyan-400/60 ring-1 ring-cyan-400/40' : 'hover:border-white/20'} flex items-center justify-between">
        <div class="flex items-center space-x-3 min-w-0">
          <div class="w-2.5 h-9 rounded-full ${badge.color} ${badge.glow} shrink-0"></div>
          <div class="min-w-0">
            <div class="flex items-center space-x-1.5 flex-wrap gap-1.5">
              <span class="font-bold text-sm text-slate-100 whitespace-nowrap shrink-0">${pid}</span>
              ${isRealOnline 
                ? '<span class="text-[9px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold border border-emerald-500/30 flex items-center space-x-1 shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span><span>ONLINE</span></span>'
                : '<span class="text-[9px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 font-bold border border-rose-500/30 flex items-center space-x-1 shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span><span>TERPUTUS</span></span>'}
              ${isOverride ? '<span class="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30 flex items-center space-x-1 shrink-0"><i data-lucide="flask-conical" class="w-2.5 h-2.5 stroke-[2]"></i><span>UJI SIMULASI</span></span>' : ''}
            </div>
            <div class="text-xs text-slate-400 truncate max-w-[140px] sm:max-w-[200px] mt-0.5">${pInfo.name || pid}</div>
          </div>
        </div>
        <div class="text-right shrink-0 ml-2">
          <div class="text-sm font-black font-mono text-slate-100 tabular-nums whitespace-nowrap">${displayWater} <span class="text-xs font-normal text-slate-400">cm</span></div>
          <span class="inline-flex items-center space-x-1 text-[10px] font-black px-2.5 py-0.5 rounded-full ${badge.badgeBg} border ${badge.glow} shrink-0 whitespace-nowrap">
            <i data-lucide="${badge.icon}" class="w-3 h-3 stroke-[2]"></i>
            <span>${badge.text}</span>
          </span>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
  lucide.createIcons({ root: container });
  renderDesktopSidebar();
}

// Toggle Desktop Floating Glassy Sidebar Collapse (w-64 <-> w-[68px])
function toggleDesktopSidebar() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  localStorage.setItem('fp_sidebar_collapsed', state.sidebarCollapsed ? 'true' : 'false');
  applySidebarCollapsedState();
  renderDesktopSidebar();
}

function applySidebarCollapsedState() {
  const sidebar = document.getElementById('desktop-station-sidebar');
  const titleWrap = document.getElementById('sidebar-title-wrap');
  const footerInfo = document.getElementById('sidebar-footer-info');
  const headerRow = document.getElementById('sidebar-header-row');
  const collapseBtn = document.getElementById('btn-sidebar-collapse');
  if (!sidebar) return;

  if (state.sidebarCollapsed) {
    sidebar.classList.remove('w-64');
    sidebar.classList.add('w-[68px]');
    if (titleWrap) titleWrap.classList.add('hidden');
    if (footerInfo) footerInfo.classList.add('hidden');
    if (headerRow) {
      headerRow.classList.remove('justify-between', 'px-1.5');
      headerRow.classList.add('justify-center', 'px-0');
    }
    if (collapseBtn) {
      collapseBtn.title = 'Lebarkan Sidebar';
      collapseBtn.innerHTML = '<i data-lucide="chevron-right" class="w-3.5 h-3.5 stroke-[2.25]"></i>';
      lucide.createIcons({ root: collapseBtn });
    }
  } else {
    sidebar.classList.remove('w-[68px]');
    sidebar.classList.add('w-64');
    if (titleWrap) titleWrap.classList.remove('hidden');
    if (footerInfo) footerInfo.classList.remove('hidden');
    if (headerRow) {
      headerRow.classList.remove('justify-center', 'px-0');
      headerRow.classList.add('justify-between', 'px-1.5');
    }
    if (collapseBtn) {
      collapseBtn.title = 'Ciutkan Sidebar';
      collapseBtn.innerHTML = '<i data-lucide="chevron-left" class="w-3.5 h-3.5 stroke-[2.25]"></i>';
      lucide.createIcons({ root: collapseBtn });
    }
  }
}

// Render Desktop Floating Glassy Sidebar Station Items + Sliding Active Glass Bar
function renderDesktopSidebar() {
  const itemsWrap = document.getElementById('desktop-sidebar-items');
  const pill = document.getElementById('desktop-sidebar-active-pill');
  const countEl = document.getElementById('sidebar-total-count');
  if (!itemsWrap) return;

  const postIds = Object.keys(state.posts);
  if (countEl) countEl.textContent = `${postIds.length} Pos Terdaftar`;

  if (postIds.length === 0) {
    itemsWrap.innerHTML = '<div class="text-[11px] text-slate-500 text-center py-4">Belum ada pos</div>';
    if (pill) pill.style.opacity = '0';
    return;
  }

  if (!state.selectedPost || !state.posts[state.selectedPost]) {
    state.selectedPost = postIds[0];
  }

  let html = '';
  postIds.forEach(pid => {
    const pInfo = state.posts[pid] || { name: pid };
    const tData = state.telemetry[pid] || {};
    const isDummy = pInfo.type === 'dummy';
    const isOverride = !!state.overrides[pid];
    const isHardwareOnline = !isDummy && (pInfo.is_online === true || (tData.source && ['ESP32_HTTP', 'SERIAL', 'HTTP'].includes(tData.source) && tData.status !== 'OFFLINE' && pInfo.is_online !== false));
    const isRealOnline = isDummy || isHardwareOnline;
    const hasActiveData = isRealOnline || isOverride;

    const status = hasActiveData ? (tData.status || pInfo.status || 'AMAN') : 'OFFLINE';
    const isSelected = state.selectedPost === pid;
    const displayWater = hasActiveData && tData.tinggi_air !== undefined ? Number(tData.tinggi_air).toFixed(1) : '0.0';

    let cleanName = pInfo.name || pid;
    const matchPrefix = cleanName.match(/^(pos\s*\d+|pos-\d+)\s*[—–-]\s*/i);
    if (matchPrefix) {
      cleanName = cleanName.substring(matchPrefix[0].length).trim();
    }

    const dotClass = status === 'BAHAYA'
      ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)]'
      : status === 'WASPADA'
      ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.85)]'
      : status === 'SIAGA'
      ? 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]'
      : status === 'AMAN'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.85)]'
      : 'bg-slate-500';

    const statusLabel = hasActiveData ? status : 'TERPUTUS';
    const numMatch = pid.match(/\d+/);
    const shortNum = numMatch ? numMatch[0].padStart(2, '0') : pid.slice(0, 2).toUpperCase();

    if (state.sidebarCollapsed) {
      html += `
        <button type="button" data-sidebar-pid="${pid}" onclick="selectPost('${pid}')"
          class="no-tactile group relative w-full h-11 rounded-2xl flex flex-col items-center justify-center transition-colors focus:outline-none ${isSelected ? 'text-white' : 'text-slate-400 hover:text-white hover:bg-white/[0.06]'}">
          <span class="w-2.5 h-2.5 rounded-full ${dotClass} ${hasActiveData && status === 'BAHAYA' ? 'animate-pulse' : ''}"></span>
          <span class="text-[10px] font-mono font-bold mt-0.5 leading-none">${shortNum}</span>
          <!-- Hover Tooltip in Collapsed Mode -->
          <div class="pointer-events-none opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-200 absolute left-full ml-3 top-1/2 -translate-y-1/2 px-3 py-2 rounded-xl bg-slate-950/95 border border-white/15 shadow-2xl backdrop-blur-xl whitespace-nowrap z-50 text-left">
            <div class="flex items-center space-x-2">
              <span class="font-mono font-bold text-xs text-white">${pid}</span>
              <span class="text-[10px] font-mono font-bold text-cyan-300">${displayWater} cm</span>
            </div>
            <div class="text-[10px] text-slate-400 max-w-[170px] truncate">${cleanName}</div>
            <div class="text-[9px] font-bold mt-0.5 ${status === 'BAHAYA' ? 'text-rose-400' : status === 'WASPADA' ? 'text-amber-400' : status === 'SIAGA' ? 'text-sky-400' : status === 'AMAN' ? 'text-emerald-400' : 'text-slate-400'}">${statusLabel}</div>
          </div>
        </button>
      `;
    } else {
      html += `
        <button type="button" data-sidebar-pid="${pid}" onclick="selectPost('${pid}')"
          class="no-tactile group relative w-full px-2.5 py-2 rounded-2xl flex items-center justify-between text-left transition-colors focus:outline-none ${isSelected ? 'text-white' : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'}">
          <div class="flex items-center space-x-2.5 min-w-0">
            <span class="w-2.5 h-2.5 rounded-full shrink-0 ${dotClass} ${hasActiveData && status === 'BAHAYA' ? 'animate-pulse' : ''}"></span>
            <div class="min-w-0">
              <div class="flex items-center space-x-1.5">
                <span class="font-mono font-bold text-xs text-white">${pid}</span>
                <span class="text-[9px] font-bold px-1.5 py-0.2 rounded bg-white/5 border border-white/10 ${status === 'BAHAYA' ? 'text-rose-300' : status === 'WASPADA' ? 'text-amber-300' : status === 'SIAGA' ? 'text-sky-300' : status === 'AMAN' ? 'text-emerald-300' : 'text-slate-400'}">${statusLabel}</span>
              </div>
              <div class="text-[11px] text-slate-400 truncate max-w-[125px]">${cleanName}</div>
            </div>
          </div>
          <div class="text-right shrink-0 ml-1.5">
            <span class="font-mono font-black text-xs text-cyan-300 tabular-nums">${displayWater}</span>
            <span class="text-[9px] text-slate-400 block -mt-0.5">cm</span>
          </div>
        </button>
      `;
    }
  });

  itemsWrap.innerHTML = html;

  // Slide active glass bar smoothly to selected station button
  if (pill) {
    const activeBtn = itemsWrap.querySelector(`[data-sidebar-pid="${state.selectedPost}"]`);
    if (activeBtn && activeBtn.offsetHeight > 0) {
      pill.style.transform = `translate3d(0, ${activeBtn.offsetTop}px, 0)`;
      pill.style.height = `${activeBtn.offsetHeight}px`;
      pill.style.opacity = '1';
    } else {
      requestAnimationFrame(() => {
        const retryBtn = itemsWrap.querySelector(`[data-sidebar-pid="${state.selectedPost}"]`);
        if (retryBtn && retryBtn.offsetHeight > 0) {
          pill.style.transform = `translate3d(0, ${retryBtn.offsetTop}px, 0)`;
          pill.style.height = `${retryBtn.offsetHeight}px`;
          pill.style.opacity = '1';
        } else {
          pill.style.opacity = '0';
        }
      });
    }
  }
}

window.toggleDesktopSidebar = toggleDesktopSidebar;

// Update Selected Post Hero Banner & Metrics (Zero-out disconnected hardware)
function updateDashboardHero(duration = 450) {
  const pid = state.selectedPost;
  const pInfo = state.posts[pid] || { name: pid };
  const tData = state.telemetry[pid] || {};

  const isDummy = pInfo.type === 'dummy';
  const isOverride = !!state.overrides[pid];
  const isHardwareOnline = !isDummy && (pInfo.is_online === true || (tData.source && ['ESP32_HTTP', 'SERIAL', 'HTTP'].includes(tData.source) && tData.status !== 'OFFLINE' && pInfo.is_online !== false));
  const isRealOnline = isDummy || isHardwareOnline;
  const hasActiveData = isRealOnline || isOverride;

  const status = hasActiveData ? (tData.status || pInfo.status || 'AMAN') : 'OFFLINE';
  const badge = getStatusBadge(status);

  // Station titles (clean redundant Pos prefix if already in pInfo.name)
  const elTitle = document.getElementById('hero-station-title');
  const elSub = document.getElementById('hero-station-sub');
  let cleanName = pInfo.name || 'Monitoring Node';
  const matchPrefix = cleanName.match(/^(pos\s*\d+|pos-\d+)\s*[—–-]\s*/i);
  if (matchPrefix) {
    cleanName = cleanName.substring(matchPrefix[0].length).trim();
  }
  if (elTitle) elTitle.textContent = `${pid} — ${cleanName}`;
  if (elSub) elSub.textContent = `Sensor Tinggi d0: ${pInfo.d0 || 150} cm • Koordinat: ${pInfo.lat || '-'}, ${pInfo.lon || '-'}`;

  // Hero Connectivity & Status Badges
  const elConn = document.getElementById('hero-conn-badge');
  if (elConn) {
    if (isRealOnline) {
      elConn.innerHTML = '<span class="text-xs px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 font-bold border border-emerald-500/30 flex items-center space-x-1.5"><span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span><span>ONLINE</span></span>';
    } else {
      elConn.innerHTML = `
        <div class="flex items-center space-x-1.5">
          <span class="text-xs px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-300 font-bold border border-rose-500/30 flex items-center space-x-1.5"><span class="w-2 h-2 rounded-full bg-rose-400"></span><span>TERPUTUS</span></span>
          ${isOverride ? '<span class="text-xs px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30 flex items-center space-x-1"><i data-lucide="flask-conical" class="w-3.5 h-3.5 stroke-[2]"></i><span>UJI SIMULASI</span></span>' : ''}
        </div>
      `;
    }
    lucide.createIcons({ root: elConn });
  }

  const elStatusBadge = document.getElementById('hero-status-badge');
  if (elStatusBadge) {
    elStatusBadge.className = `inline-flex items-center space-x-2 px-4 py-1.5 rounded-full border text-sm font-extrabold ${badge.badgeBg} ${badge.glow}`;
    elStatusBadge.innerHTML = `
      <i data-lucide="${badge.icon}" class="w-4 h-4 stroke-[2]"></i>
      <span>STATUS: ${hasActiveData ? badge.text : 'TERPUTUS (OFFLINE)'}</span>
    `;
    lucide.createIcons({ root: elStatusBadge });
  }

  // Telemetry Metrics
  const elWater = document.getElementById('metric-water-level');
  const elWaterPct = document.getElementById('metric-water-pct') || document.getElementById('metric-water-percent');
  const elWaterBar = document.getElementById('metric-water-bar');
  const elUltrasonicBadge = document.getElementById('metric-ultrasonic-badge');
  const elRain = document.getElementById('metric-rain-percent');
  const elRainStatus = document.getElementById('metric-rain-status');
  const elRainBar = document.getElementById('metric-rain-bar');
  const elTemp = document.getElementById('metric-temperature');
  const elHum = document.getElementById('metric-humidity');
  const elUpdated = document.getElementById('metric-last-updated');

  const d0 = pInfo.d0 || 150.0;
  const batas_waspada = state.thresholds.batas_waspada || 30.0;
  const batas_bahaya = state.thresholds.batas_bahaya || 60.0;

  // Threshold markers in Hero Gauge
  const waspadaPct = Math.min(100, (batas_waspada / d0) * 100);
  const bahayaPct = Math.min(100, (batas_bahaya / d0) * 100);
  const markerW = document.getElementById('bar-marker-waspada');
  const markerB = document.getElementById('bar-marker-bahaya');
  const lblW = document.getElementById('marker-lbl-waspada');
  const lblB = document.getElementById('marker-lbl-bahaya');
  const elSubTh = document.getElementById('metric-water-subthreshold');

  if (markerW) markerW.style.left = `${waspadaPct}%`;
  if (markerB) markerB.style.left = `${bahayaPct}%`;
  if (lblW) lblW.textContent = `Waspada: ${batas_waspada}cm`;
  if (lblB) lblB.textContent = `Bahaya: ${batas_bahaya}cm`;
  if (elSubTh) elSubTh.textContent = `Ambang Waspada: ${batas_waspada} cm • Bahaya: ${batas_bahaya} cm`;

  // Update Smart Contextual Insight
  updateContextualInsight(pInfo, tData, hasActiveData, status, d0, batas_waspada, batas_bahaya);

  // Update Radial Arc Gauge + Animated Liquid Wave
  updateRadialWaterGauge(hasActiveData ? (tData.tinggi_air || 0) : 0, d0, status, hasActiveData, duration);

  if (!hasActiveData) {
    // Zero-out disconnected hardware node without active override
    if (elWater) animateNumber(elWater, elWater.dataset.val || 0, 0, duration, 1);
    if (elWaterPct) elWaterPct.textContent = `0% (Node Terputus / Standby)`;
    if (elWaterBar) {
      elWaterBar.style.width = `0%`;
      elWaterBar.className = `h-full rounded-full transition-all duration-500 bg-slate-700`;
    }
    if (elUltrasonicBadge) {
      elUltrasonicBadge.className = `px-2.5 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-400 border border-white/10 flex items-center space-x-1`;
      elUltrasonicBadge.innerHTML = `<i data-lucide="circle-slash" class="w-3.5 h-3.5 stroke-[1.75]"></i><span>Ultrasonik Standby / Mati</span>`;
      lucide.createIcons({ root: elUltrasonicBadge });
    }
    if (elRain) animateNumber(elRain, elRain.dataset.val || 0, 0, duration, 0);
    if (elRainStatus) elRainStatus.textContent = 'Sensor Terputus (Standby)';
    if (elRainBar) elRainBar.style.width = '0%';
    const elRainValid = document.getElementById('metric-rain-valid');
    if (elRainValid) {
      elRainValid.className = 'text-slate-500 font-medium flex items-center space-x-1';
      elRainValid.innerHTML = '<span>— Standby</span>';
      lucide.createIcons({ root: elRainValid });
    }
    // Fallback to Open-Meteo local weather when physical DHT is absent/disconnected
    const hasOpenMeteoTemp = state.weather && state.weather.temperature !== undefined;
    const hasOpenMeteoHum = state.weather && state.weather.humidity !== undefined;
    const elClimateSource = document.getElementById('metric-climate-source');
    if (elTemp) animateNumber(elTemp, elTemp.dataset.val || 0, hasOpenMeteoTemp ? Number(state.weather.temperature) : 0, duration, 1);
    if (elHum) animateNumber(elHum, elHum.dataset.val || 0, hasOpenMeteoHum ? Number(state.weather.humidity) : 0, duration, 0);
    if (elClimateSource) {
      if (hasOpenMeteoTemp || hasOpenMeteoHum) elClimateSource.classList.remove('hidden');
      else elClimateSource.classList.add('hidden');
    }
    if (elUpdated) elUpdated.textContent = 'Terputus (>15 detik)';
  } else {
    // Live online metrics
    const waterLevel = tData.tinggi_air !== undefined ? Number(tData.tinggi_air) : 0.0;
    const waterPercent = Math.min(100, Math.max(0, (waterLevel / d0) * 100));

    // Smooth count-up on numeric water level readout
    if (elWater) animateNumber(elWater, elWater.dataset.val !== undefined ? elWater.dataset.val : 0, waterLevel, duration, 1);
    if (elWaterPct) elWaterPct.textContent = `${waterPercent.toFixed(0)}% dari kapasitas sensor (${d0} cm)`;
    if (elWaterBar) {
      elWaterBar.style.width = `${waterPercent}%`;
      elWaterBar.className = `h-full rounded-full transition-all duration-500 ${badge.color} ${badge.glow}`;
    }
    if (elUltrasonicBadge) {
      elUltrasonicBadge.className = `px-2.5 py-1 rounded-full text-xs font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 flex items-center space-x-1`;
      elUltrasonicBadge.innerHTML = `<i data-lucide="radio" class="w-3.5 h-3.5 stroke-[1.75]"></i><span>Ultrasonik Aktif</span>`;
      lucide.createIcons({ root: elUltrasonicBadge });
    }

    const rainPct = tData.hujan_persen !== undefined ? Number(tData.hujan_persen) : 0.0;
    if (elRain) animateNumber(elRain, elRain.dataset.val !== undefined ? elRain.dataset.val : 0, rainPct, duration, 0);
    if (elRainBar) elRainBar.style.width = `${Math.min(100, Math.max(0, rainPct)).toFixed(0)}%`;
    if (elRainStatus) {
      if (rainPct > 70) elRainStatus.textContent = 'Hujan Deras';
      else if (rainPct > 35) elRainStatus.textContent = 'Hujan Sedang';
      else if (rainPct > 15) elRainStatus.textContent = 'Gerimis / Hujan Ringan';
      else elRainStatus.textContent = 'Tidak Ada Hujan';
    }

    // Fix Bug #5: Validasi Tetesan - <20% is Kering, >=20% validated if hujan_valid
    const elRainValid = document.getElementById('metric-rain-valid');
    if (elRainValid) {
      if (rainPct < 20) {
        elRainValid.className = 'text-slate-400 font-medium flex items-center space-x-1';
        elRainValid.innerHTML = '<span>— Kering</span>';
      } else {
        const isValid = tData.hujan_valid !== false;
        if (isValid) {
          elRainValid.className = 'text-emerald-400 font-bold flex items-center space-x-1';
          elRainValid.innerHTML = '<i data-lucide="check" class="w-3 h-3 stroke-[2]"></i><span>Tervalidasi</span>';
        } else {
          elRainValid.className = 'text-amber-400 font-bold flex items-center space-x-1';
          elRainValid.innerHTML = '<i data-lucide="alert-circle" class="w-3 h-3 stroke-[2]"></i><span>Fluktuatif</span>';
        }
      }
      lucide.createIcons({ root: elRainValid });
    }

    // Sync Climate Card: Fallback automatically to Open-Meteo when physical DHT telemetry is null/undefined
    const hasPhysicalTemp = tData.suhu !== null && tData.suhu !== undefined;
    const hasPhysicalHum = tData.kelembapan !== null && tData.kelembapan !== undefined;
    const tempVal = hasPhysicalTemp
      ? Number(tData.suhu)
      : (state.weather && state.weather.temperature !== undefined ? Number(state.weather.temperature) : null);
    const humVal = hasPhysicalHum
      ? Number(tData.kelembapan)
      : (state.weather && state.weather.humidity !== undefined ? Number(state.weather.humidity) : null);

    const elClimateSource = document.getElementById('metric-climate-source');
    if (elClimateSource) {
      if (!hasPhysicalTemp || !hasPhysicalHum) {
        elClimateSource.classList.remove('hidden');
      } else {
        elClimateSource.classList.add('hidden');
      }
    }

    if (elTemp && tempVal !== null) animateNumber(elTemp, elTemp.dataset.val !== undefined ? elTemp.dataset.val : 0, tempVal, duration, 1);
    if (elHum && humVal !== null) animateNumber(elHum, elHum.dataset.val !== undefined ? elHum.dataset.val : 0, humVal, duration, 0);
    if (elUpdated) elUpdated.textContent = tData.timestamp || 'Menunggu data...';
  }

  updateLogFilterDeviceOptions();
  updateKpiBar();
}

// -------------------------------------------------------------
// RADIAL ARC GAUGE + ANIMATED LIQUID WAVE INDICATOR
// -------------------------------------------------------------
function updateRadialWaterGauge(waterLevel, d0, status, hasActiveData, duration = 800) {
  const arcEl = document.getElementById('radial-gauge-arc');
  const pctEl = document.getElementById('radial-gauge-pct');
  const statusEl = document.getElementById('radial-gauge-status');
  const waveGroup = document.getElementById('liquid-wave-group');
  const frontWave = document.getElementById('liquid-wave-front-path');
  const backWave = document.getElementById('liquid-wave-back-path');

  if (!arcEl || !pctEl) return;

  const validD0 = Number(d0) > 0 ? Number(d0) : 150;
  const pct = hasActiveData ? Math.min(100, Math.max(0, (waterLevel / validD0) * 100)) : 0;

  // Arc circumference: 2 * PI * 48 = 301.6
  const circumference = 301.6;
  const sec = (duration / 1000).toFixed(2);
  arcEl.style.transition = `stroke-dashoffset ${sec}s cubic-bezier(0.16, 1, 0.3, 1), stroke 0.4s ease`;
  if (waveGroup) {
    waveGroup.style.transition = `transform ${sec}s cubic-bezier(0.16, 1, 0.3, 1)`;
  }
  // Subtle minimum glow arc (2.5%) when active data is present so gauge looks alive even at low levels (e.g. 0.2cm)
  const visualPct = hasActiveData ? Math.min(100, Math.max(2.5, pct)) : 0;
  const offset = circumference - (visualPct / 100) * circumference;
  arcEl.style.strokeDashoffset = offset.toFixed(1);

  pctEl.textContent = `${pct.toFixed(0)}%`;

  // Wave group vertical position: 0% -> y=105 (empty bottom), 100% -> y=22 (full top)
  const waveY = 105 - (pct / 100) * 83;
  if (waveGroup) {
    waveGroup.setAttribute('transform', `translate(0, ${waveY.toFixed(1)})`);
  }

  // Color mapping based on status
  let strokeGradient = 'url(#gauge-gradient-cyan)';
  let frontColor = '#0ea5e9';
  let backColor = '#06b6d4';
  let glowColor = 'drop-shadow(0 0 10px rgba(6, 182, 212, 0.45))';
  let statusText = 'AMAN';
  let statusColorClass = 'text-emerald-400';

  if (!hasActiveData) {
    arcEl.setAttribute('stroke', '#475569');
    arcEl.style.filter = 'none';
    if (frontWave) frontWave.setAttribute('fill', '#1e293b');
    if (backWave) backWave.setAttribute('fill', '#334155');
    if (statusEl) {
      statusEl.textContent = 'OFFLINE';
      statusEl.className = 'text-[8px] font-bold text-slate-500 tracking-wider uppercase';
    }
    return;
  }

  if (status === 'BAHAYA') {
    strokeGradient = 'url(#gauge-gradient-crimson)';
    frontColor = '#dc2626';
    backColor = '#f43f5e';
    glowColor = 'drop-shadow(0 0 12px rgba(239, 68, 68, 0.75))';
    statusText = 'BAHAYA';
    statusColorClass = 'text-rose-400';
  } else if (status === 'WASPADA') {
    strokeGradient = 'url(#gauge-gradient-amber)';
    frontColor = '#d97706';
    backColor = '#fbbf24';
    glowColor = 'drop-shadow(0 0 10px rgba(245, 158, 11, 0.5))';
    statusText = 'WASPADA';
    statusColorClass = 'text-amber-400';
  } else if (status === 'SIAGA') {
    strokeGradient = 'url(#gauge-gradient-blue)';
    frontColor = '#0284c7';
    backColor = '#38bdf8';
    glowColor = 'drop-shadow(0 0 10px rgba(14, 165, 233, 0.5))';
    statusText = 'SIAGA';
    statusColorClass = 'text-sky-400';
  } else {
    // AMAN
    strokeGradient = 'url(#gauge-gradient-cyan)';
    frontColor = '#0ea5e9';
    backColor = '#10b981';
    glowColor = 'drop-shadow(0 0 10px rgba(16, 185, 129, 0.45))';
    statusText = 'AMAN';
    statusColorClass = 'text-emerald-400';
  }

  arcEl.setAttribute('stroke', strokeGradient);
  arcEl.style.filter = glowColor;
  if (frontWave) frontWave.setAttribute('fill', frontColor);
  if (backWave) backWave.setAttribute('fill', backColor);
  if (statusEl) {
    statusEl.textContent = statusText;
    statusEl.className = `text-[8px] font-bold ${statusColorClass} tracking-wider uppercase drop-shadow`;
  }
}

// -------------------------------------------------------------
// SMART CONTEXTUAL INSIGHTS & FLOOD ETA PREDICTOR
// -------------------------------------------------------------

// Calculate Rate of Water Rise (cm / minute) from Recent Station History
function calculateWaterRateOfRise(deviceId) {
  const history = state.stationHistory && state.stationHistory[deviceId];
  if (!history || history.length < 2) return null;

  // Use the last 4 to 12 data points
  const sample = history.slice(-10);
  if (sample.length < 2) return null;

  const firstPt = sample[0];
  const lastPt = sample[sample.length - 1];

  const firstVal = Number(firstPt.tinggi_air);
  const lastVal = Number(lastPt.tinggi_air);
  if (isNaN(firstVal) || isNaN(lastVal)) return null;

  const dWater = lastVal - firstVal; // in cm

  // Calculate elapsed time in minutes
  let dMinutes = 0;
  if (firstPt.timestamp && lastPt.timestamp) {
    const t0 = new Date(firstPt.timestamp.replace(' ', 'T')).getTime();
    const t1 = new Date(lastPt.timestamp.replace(' ', 'T')).getTime();
    if (!isNaN(t0) && !isNaN(t1) && t1 > t0) {
      dMinutes = (t1 - t0) / 60000;
    }
  }

  // Fallback: assume ~2.5s telemetry interval if timestamps are identical
  if (dMinutes <= 0.05) {
    dMinutes = ((sample.length - 1) * 2.5) / 60;
  }

  const ratePerMin = dWater / dMinutes; // cm / minute
  return {
    rate: ratePerMin,
    delta: dWater,
    minutes: dMinutes
  };
}

function updateContextualInsight(pInfo, tData, hasActiveData, status, d0, batas_waspada, batas_bahaya) {
  const elText = document.getElementById('hero-insight-text');
  const elIcon = document.getElementById('hero-insight-icon');
  const container = document.getElementById('hero-contextual-insight');
  if (!elText || !container) return;

  const water = Number(tData.tinggi_air) || 0;
  const rain = Number(tData.hujan_persen) || 0;
  const thWaspada = Number(batas_waspada) || 30;
  const thBahaya = Number(batas_bahaya) || 60;

  // Calculate Rate of Rise (cm/min) & Flood ETA
  const rateInfo = calculateWaterRateOfRise(state.selectedPost);
  const rate = rateInfo ? rateInfo.rate : 0;

  let text = '';
  let iconName = 'shield-check';
  let badgeColor = 'text-emerald-400';
  let borderBg = 'border-emerald-500/20 bg-emerald-950/20';

  if (!hasActiveData) {
    text = 'Node hardware tidak mengirim heartbeat >15 detik — cek daya/WiFi';
    iconName = 'wifi-off';
    badgeColor = 'text-rose-400';
    borderBg = 'border-rose-500/30 bg-rose-950/25';
  } else if (status === 'BAHAYA' || water >= thBahaya) {
    text = `Banjir kritis terdeteksi (${water.toFixed(1)} cm)! Melebihi ambang batas bahaya (${thBahaya} cm) — Segera ambil tindakan darurat`;
    iconName = 'alert-triangle';
    badgeColor = 'text-rose-400';
    borderBg = 'border-rose-500/35 bg-rose-950/35';
  } else if (rate >= 0.3 && water < thBahaya) {
    // Water is actively rising towards Bahaya threshold!
    const sisa = Math.max(0, thBahaya - water);
    const etaMin = Math.max(1, Math.round(sisa / rate));
    text = `↗ Naik +${rate.toFixed(1)} cm/mnt • Estimasi capai Bahaya dalam ~${etaMin} menit (Sisa ${sisa.toFixed(1)} cm)`;
    iconName = 'trending-up';
    badgeColor = status === 'WASPADA' ? 'text-amber-400' : 'text-cyan-400';
    borderBg = status === 'WASPADA' ? 'border-amber-500/30 bg-amber-950/25' : 'border-cyan-500/30 bg-cyan-950/25';
  } else if (status === 'WASPADA' || water >= thWaspada) {
    const sisa = Math.max(0, thBahaya - water).toFixed(1);
    text = `Mendekati ambang batas • Siaga kenaikan debit air (Sisa ${sisa} cm menuju status Bahaya)`;
    iconName = 'alert-circle';
    badgeColor = 'text-amber-400';
    borderBg = 'border-amber-500/30 bg-amber-950/25';
  } else if (rate <= -0.3) {
    // Water is actively receding
    text = `↘ Surut ${rate.toFixed(1)} cm/mnt • Tren ketinggian air menurun & kondisi berangsur surut`;
    iconName = 'trending-down';
    badgeColor = 'text-cyan-300';
    borderBg = 'border-cyan-500/25 bg-cyan-950/20';
  } else if (rain >= 20 || status === 'SIAGA') {
    text = `Hujan aktif (${rain.toFixed(0)}%) • Pemantauan ultrasonik siaga penuh`;
    iconName = 'cloud-rain';
    badgeColor = 'text-sky-400';
    borderBg = 'border-sky-500/30 bg-sky-950/25';
  } else {
    const safeMargin = Math.max(0, thWaspada - water).toFixed(1);
    const rateTxt = Math.abs(rate) > 0 ? ` (${rate >= 0 ? '+' : ''}${rate.toFixed(1)} cm/mnt)` : '';
    text = `→ Stabil${rateTxt} • Jarak aman ${safeMargin} cm menuju ambang Waspada (${thWaspada} cm)`;
    iconName = 'shield-check';
    badgeColor = 'text-emerald-400';
    borderBg = 'border-emerald-500/20 bg-emerald-950/20';
  }

  elText.textContent = text;
  container.className = `xl:col-span-6 px-2.5 py-1.5 rounded-xl border flex items-center space-x-2 text-[11px] text-slate-200 transition-all duration-300 min-w-0 ${borderBg}`;
  if (elIcon) {
    elIcon.setAttribute('data-lucide', iconName);
    elIcon.className = `w-3.5 h-3.5 ${badgeColor} shrink-0`;
    lucide.createIcons({ root: container });
  }
}

// -------------------------------------------------------------
// INTERACTIVE RADAR & SATELLITE MAP (LEAFLET + ZERO-KEY TILES)
// -------------------------------------------------------------
window.stationMarkers = {};
window.mapLayers = {
  radar: null,
  satellite: null
};
window.currentMapLayerType = 'radar';

function setMapLayer(layerType) {
  if (!window.floodMap) return;
  const mapContainer = document.getElementById('station-map');
  const btnRadar = document.getElementById('map-btn-radar');
  const btnSat = document.getElementById('map-btn-sat');

  if (layerType === 'satellite') {
    window.currentMapLayerType = 'satellite';
    if (mapContainer) mapContainer.classList.add('mode-satellite');
    if (window.mapLayers.radar && window.floodMap.hasLayer(window.mapLayers.radar)) {
      window.floodMap.removeLayer(window.mapLayers.radar);
    }
    if (window.mapLayers.satellite && !window.floodMap.hasLayer(window.mapLayers.satellite)) {
      window.mapLayers.satellite.addTo(window.floodMap);
    }
    if (btnSat) {
      btnSat.className = 'px-2.5 py-1 rounded-md bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 transition-all flex items-center space-x-1 focus:outline-none';
    }
    if (btnRadar) {
      btnRadar.className = 'px-2.5 py-1 rounded-md text-slate-400 hover:text-slate-200 transition-all flex items-center space-x-1 focus:outline-none';
    }
  } else {
    window.currentMapLayerType = 'radar';
    if (mapContainer) mapContainer.classList.remove('mode-satellite');
    if (window.mapLayers.satellite && window.floodMap.hasLayer(window.mapLayers.satellite)) {
      window.floodMap.removeLayer(window.mapLayers.satellite);
    }
    if (window.mapLayers.radar && !window.floodMap.hasLayer(window.mapLayers.radar)) {
      window.mapLayers.radar.addTo(window.floodMap);
    }
    if (btnRadar) {
      btnRadar.className = 'px-2.5 py-1 rounded-md bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 transition-all flex items-center space-x-1 focus:outline-none';
    }
    if (btnSat) {
      btnSat.className = 'px-2.5 py-1 rounded-md text-slate-400 hover:text-slate-200 transition-all flex items-center space-x-1 focus:outline-none';
    }
  }
}

function initOrUpdateStationMap() {
  const mapContainer = document.getElementById('station-map');
  if (!mapContainer || mapContainer.offsetWidth === 0 || typeof L === 'undefined') return;

  if (!window.floodMap) {
    // Center Pamulang Barat
    window.floodMap = L.map('station-map', {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false
    }).setView([-6.3465, 106.728], 13);

    // 100% Free Standard OpenStreetMap (Dark Radar filtered via CSS on tile-pane)
    window.mapLayers.radar = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
    });

    // Esri World Imagery (Real Satellite view without filter)
    window.mapLayers.satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS'
    });

    // Default layer: Radar Gelap
    if (window.currentMapLayerType === 'satellite') {
      window.mapLayers.satellite.addTo(window.floodMap);
      mapContainer.classList.add('mode-satellite');
    } else {
      window.mapLayers.radar.addTo(window.floodMap);
      mapContainer.classList.remove('mode-satellite');
    }

    setTimeout(() => {
      if (window.floodMap) window.floodMap.invalidateSize();
    }, 200);
  }

  const postIds = Object.keys(state.posts);
  const counterEl = document.getElementById('map-posts-counter');
  if (counterEl) counterEl.textContent = `${postIds.length} Pos`;

  postIds.forEach(pid => {
    const p = state.posts[pid];
    if (!p || p.lat === undefined || p.lon === undefined) return;

    const lat = Number(p.lat);
    const lon = Number(p.lon);
    if (isNaN(lat) || isNaN(lon)) return;

    const t = state.telemetry[pid] || {};
    const isDummy = p.type === 'dummy';
    const isOverride = !!state.overrides[pid];
    const isHardwareOnline = !isDummy && (p.is_online === true || (t.source && ['ESP32_HTTP', 'SERIAL', 'HTTP'].includes(t.source) && t.status !== 'OFFLINE' && p.is_online !== false));
    const isRealOnline = isDummy || isHardwareOnline;
    const hasActiveData = isRealOnline || isOverride;
    const status = hasActiveData ? (t.status || p.status || 'AMAN') : 'OFFLINE';
    const isSelected = (state.selectedPost === pid);

    let pulseColor = 'bg-emerald-400';
    let dotColor = 'bg-emerald-500';
    let glowShadow = 'shadow-[0_0_12px_rgba(16,185,129,0.8)]';

    if (!hasActiveData) {
      pulseColor = 'bg-slate-500';
      dotColor = 'bg-slate-600';
      glowShadow = 'shadow-none';
    } else if (status === 'BAHAYA') {
      pulseColor = 'bg-rose-500';
      dotColor = 'bg-rose-600';
      glowShadow = 'shadow-[0_0_14px_rgba(239,68,68,0.9)]';
    } else if (status === 'WASPADA') {
      pulseColor = 'bg-amber-400';
      dotColor = 'bg-amber-500';
      glowShadow = 'shadow-[0_0_12px_rgba(245,158,11,0.85)]';
    } else if (status === 'SIAGA') {
      pulseColor = 'bg-sky-400';
      dotColor = 'bg-sky-500';
      glowShadow = 'shadow-[0_0_12px_rgba(14,165,233,0.8)]';
    }

    const waterLevel = (hasActiveData && t.tinggi_air !== undefined) ? Number(t.tinggi_air).toFixed(1) : '0.0';

    const iconHtml = `
      <div class="relative flex items-center justify-center cursor-pointer group">
        ${hasActiveData ? `<span class="radar-pulse-ring absolute w-7 h-7 rounded-full ${pulseColor} opacity-75"></span>` : ''}
        ${isSelected ? `<span class="absolute w-8 h-8 rounded-full border-2 border-cyan-400 animate-pulse"></span>` : ''}
        <span class="relative w-4 h-4 rounded-full ${dotColor} border-2 ${isSelected ? 'border-cyan-300 ring-2 ring-cyan-400/50' : 'border-white'} ${glowShadow}"></span>
        <span class="absolute -bottom-5 px-1.5 py-0.5 rounded-md bg-slate-950/90 text-[9px] font-mono font-bold ${isSelected ? 'text-cyan-300 border border-cyan-400/60' : 'text-slate-300 border border-white/10'} whitespace-nowrap shadow-md">${pid}</span>
      </div>
    `;

    const customIcon = L.divIcon({
      className: 'custom-station-icon',
      html: iconHtml,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });

    const popupHtml = `
      <div class="p-3 space-y-2 min-w-[200px] font-sans">
        <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-1.5">
          <span class="font-black text-sm text-white font-mono">${pid}</span>
          <span class="text-[9px] font-bold px-2 py-0.5 rounded-full ${hasActiveData ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'}">${status}</span>
        </div>
        <div class="text-xs text-slate-300 font-medium">${p.name || pid}</div>
        <div class="grid grid-cols-2 gap-2 text-[11px] pt-1">
          <div>
            <div class="text-[9px] text-slate-400 font-semibold uppercase">Tinggi Air</div>
            <div class="font-mono font-bold text-white">${waterLevel} cm</div>
          </div>
          <div>
            <div class="text-[9px] text-slate-400 font-semibold uppercase">Sensor d0</div>
            <div class="font-mono text-slate-300">${p.d0 || 150} cm</div>
          </div>
        </div>
        <button onclick="selectPost('${pid}'); switchView('dashboard');" class="w-full mt-2 py-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-cyan-500 hover:from-sky-400 hover:to-cyan-400 text-white text-[11px] font-bold transition-all flex items-center justify-center space-x-1 shadow-md shadow-cyan-500/20">
          <span>Buka di Dashboard</span>
        </button>
      </div>
    `;

    if (window.stationMarkers[pid]) {
      window.stationMarkers[pid].setIcon(customIcon);
      window.stationMarkers[pid].setLatLng([lat, lon]);
      window.stationMarkers[pid].setPopupContent(popupHtml);
    } else {
      const marker = L.marker([lat, lon], { icon: customIcon }).addTo(window.floodMap);
      marker.bindPopup(popupHtml, { maxWidth: 260 });
      marker.on('click', () => {
        selectPost(pid);
      });
      window.stationMarkers[pid] = marker;
    }
  });
}

function resetMapBounds() {
  if (!window.floodMap) return;
  const postIds = Object.keys(state.posts);
  const latLngs = [];
  postIds.forEach(pid => {
    const p = state.posts[pid];
    if (p && !isNaN(p.lat) && !isNaN(p.lon)) {
      latLngs.push([Number(p.lat), Number(p.lon)]);
    }
  });
  if (latLngs.length > 0) {
    window.floodMap.fitBounds(latLngs, { padding: [40, 40], maxZoom: 15 });
  }
}

window.updateMapSelection = function(deviceId) {
  const mapContainer = document.getElementById('station-map');
  if (!window.floodMap || !window.stationMarkers || !mapContainer || mapContainer.offsetWidth === 0) return;
  const m = window.stationMarkers[deviceId];
  if (m) {
    window.floodMap.panTo(m.getLatLng(), { animate: true, duration: 0.8 });
  }
  // Re-render markers to update active selection ring
  initOrUpdateStationMap();
};

// Update Top Compact KPI Bar
function updateKpiBar() {
  const postIds = Object.keys(state.posts);
  let onlineCount = 0;
  let highestStatusPriority = 0;
  let highestStatus = 'AMAN';

  const statusPriority = {
    'BAHAYA': 4,
    'WASPADA': 3,
    'SIAGA': 2,
    'AMAN': 1,
    'OFFLINE': 0
  };

  postIds.forEach(pid => {
    const pInfo = state.posts[pid] || {};
    const tData = state.telemetry[pid] || {};
    const isDummy = pInfo.type === 'dummy';
    const isOverride = !!state.overrides[pid];
    const isHardwareOnline = !isDummy && (pInfo.is_online === true || (tData.source && ['ESP32_HTTP', 'SERIAL', 'HTTP'].includes(tData.source) && tData.status !== 'OFFLINE' && pInfo.is_online !== false));
    const isRealOnline = isDummy || isHardwareOnline;
    const hasActiveData = isRealOnline || isOverride;
    
    if (isRealOnline) {
      onlineCount++;
    }

    if (hasActiveData) {
      const st = tData.status || pInfo.status || 'AMAN';
      const prio = statusPriority[st] || 1;
      if (prio > highestStatusPriority) {
        highestStatusPriority = prio;
        highestStatus = st;
      }
    }
  });

  // KPI 1: Active Posts
  const elActive = document.getElementById('kpi-active-posts');
  const elActiveSub = document.getElementById('kpi-active-sub');
  if (elActive) elActive.textContent = `${onlineCount}/${postIds.length}`;
  if (elActiveSub) {
    if (onlineCount === postIds.length && postIds.length > 0) {
      elActiveSub.textContent = 'Semua Online';
      elActiveSub.className = 'text-[10px] text-emerald-400 font-semibold';
    } else if (onlineCount > 0) {
      elActiveSub.textContent = 'Sebagian Online';
      elActiveSub.className = 'text-[10px] text-amber-400 font-semibold';
    } else {
      elActiveSub.textContent = 'Semua Terputus';
      elActiveSub.className = 'text-[10px] text-rose-400 font-semibold';
    }
  }

  // KPI 2: Global Status
  const elStatus = document.getElementById('kpi-global-status');
  const elIconWrap = document.getElementById('kpi-status-icon-wrap');
  const elIcon = document.getElementById('kpi-status-icon');
  if (elStatus) {
    if (onlineCount === 0 && postIds.length > 0) {
      elStatus.textContent = 'OFFLINE';
      elStatus.className = 'text-sm sm:text-base font-black text-slate-400 tracking-tight';
      if (elIconWrap) elIconWrap.className = 'p-2.5 rounded-xl bg-slate-800 border border-white/10 text-slate-400 shrink-0';
      if (elIcon) elIcon.setAttribute('data-lucide', 'wifi-off');
    } else {
      const b = getStatusBadge(highestStatus);
      elStatus.textContent = highestStatus;
      elStatus.className = `text-sm sm:text-base font-black ${b.textColor} tracking-tight`;
      if (elIconWrap) elIconWrap.className = `p-2.5 rounded-xl ${b.color}/10 border ${b.borderColor}/30 ${b.textColor} shrink-0`;
      if (elIcon) elIcon.setAttribute('data-lucide', b.icon);
    }
  }

  // KPI 3: Weather
  const elWeatherTemp = document.getElementById('kpi-weather-temp');
  const elWeatherCond = document.getElementById('kpi-weather-cond');
  if (elWeatherTemp) elWeatherTemp.textContent = `${state.weather.temperature !== undefined ? state.weather.temperature : '--'}°C`;
  if (elWeatherCond) elWeatherCond.textContent = state.weather.condition || 'Memuat...';

  // KPI 4: Stream Status
  const isWsOpen = state.ws && state.ws.readyState === WebSocket.OPEN;
  updateWebSocketStatus(isWsOpen);

  // Status-Reactive Atmosphere: update data-global-status on body
  const reactiveStatus = ['AMAN', 'SIAGA', 'WASPADA', 'BAHAYA'].includes(highestStatus) ? highestStatus : 'AMAN';
  document.body.setAttribute('data-global-status', reactiveStatus);

  lucide.createIcons();
}

// Fetch and Render Recent Alerts Mini-Feed on Dashboard
async function fetchDashboardRecentAlerts() {
  const container = document.getElementById('dashboard-recent-alerts');
  if (!container) return;

  try {
    const resp = await fetch('/api/v1/alerts?limit=5');
    const res = await resp.json();
    const alerts = res.alerts || [];

    if (alerts.length === 0) {
      container.innerHTML = '<div class="text-xs text-slate-500 text-center py-6">Belum ada aktivitas peringatan atau transisi status.</div>';
      return;
    }

    let html = '';
    alerts.forEach(a => {
      const badge = getStatusBadge(a.new_status);
      const timeStr = a.timestamp ? a.timestamp.split(' ')[1] : '--:--:--';
      html += `
        <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/5 flex items-center justify-between text-xs hover:border-white/10 transition-colors">
          <div class="flex items-center space-x-2.5 min-w-0">
            <span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-black ${badge.badgeBg} border shrink-0">
              <i data-lucide="${badge.icon}" class="w-3 h-3 stroke-[2]"></i>
              <span>${badge.text}</span>
            </span>
            <div class="min-w-0 truncate">
              <span class="font-bold text-slate-200 text-xs">${a.device_id}</span>
              <span class="text-[11px] text-slate-400 ml-1 truncate">${a.message || 'Perubahan status'}</span>
            </div>
          </div>
          <span class="text-[10px] font-mono text-slate-400 tabular-nums shrink-0 ml-2">${timeStr}</span>
        </div>
      `;
    });

    container.innerHTML = html;
    lucide.createIcons({ root: container });
    triggerCardAssembly(container);
  } catch (e) {
    console.error('[Dashboard Alerts] Error:', e);
  }
}

// Toggle Siren Test in Settings
async function testEmergencySirenToggle() {
  const label = document.getElementById('test-siren-label');
  const btn = document.getElementById('btn-test-siren');
  if (siren.isPlaying) {
    siren.stop();
    if (label) label.textContent = 'Uji Sirine Bahaya (Siren)';
    if (btn) btn.className = 'p-3.5 rounded-xl bg-red-950/30 hover:bg-red-900/40 border border-red-500/30 text-red-300 font-bold text-xs flex items-center justify-center space-x-2 transition-all';
    showToast('Sirine Dimatikan', 'Uji coba sirine audio dihentikan.', 'info');
  } else {
    await siren.start();
    if (label) label.textContent = 'Hentikan Uji Sirine';
    if (btn) btn.className = 'p-3.5 rounded-xl bg-red-600 hover:bg-red-500 border border-red-400 text-white font-bold text-xs flex items-center justify-center space-x-2 shadow-lg shadow-red-600/40 transition-all animate-pulse';
    showToast('Uji Sirine Aktif', 'Sirine dual-tone civil defense sedang berbunyi.', 'danger');
  }
}

function updateLogFilterDeviceOptions() {
  const sel = document.getElementById('log-filter-device');
  if (!sel) return;

  const currentVal = sel.value;
  const postIds = Object.keys(state.posts);

  const existingValues = Array.from(sel.options).map(o => o.value);
  const needsRebuild = postIds.some(pid => !existingValues.includes(pid)) || existingValues.length !== postIds.length + 1;

  if (needsRebuild) {
    sel.innerHTML = '<option value="">Semua Pos</option>';
    postIds.forEach(pid => {
      const p = state.posts[pid] || {};
      const opt = document.createElement('option');
      opt.value = pid;
      opt.textContent = `${pid} (${p.name || pid})`;
      sel.appendChild(opt);
    });
    sel.value = currentVal;
  }
}

function updateSimulatorTargetDropdown() {
  const sel = document.getElementById('sim-target-device');
  if (!sel) return;

  const currentVal = sel.value || state.selectedPost;
  const postIds = Object.keys(state.posts);

  sel.innerHTML = '';
  postIds.forEach(pid => {
    const p = state.posts[pid] || {};
    const opt = document.createElement('option');
    opt.value = pid;
    opt.textContent = `${pid} (${p.name || pid})`;
    sel.appendChild(opt);
  });
  if (postIds.includes(currentVal)) {
    sel.value = currentVal;
  }
}

// Update Open-Meteo Weather Widget
function updateWeatherWidget(wData) {
  if (!wData) return;
  state.weather = wData;

  const elTime = document.getElementById('weather-time');
  const elPrecip = document.getElementById('weather-precip');

  if (elTime) elTime.textContent = `${wData.location} • ${wData.source || 'Open-Meteo'}`;
  if (elPrecip) elPrecip.textContent = `Hujan: ${wData.precipitation_mm || 0} mm • Angin: ${wData.wind_speed_kmh || 5} km/j`;

  // Update KPI Weather Readouts
  const elWeatherTemp = document.getElementById('kpi-weather-temp');
  const elWeatherCond = document.getElementById('kpi-weather-cond');
  if (elWeatherTemp) elWeatherTemp.textContent = `${wData.temperature !== undefined ? wData.temperature : 28}°C`;
  if (elWeatherCond) elWeatherCond.textContent = wData.condition || 'Cerah Berawan';

  // Render 24-Hour Forecast Horizontal Strip (3-hour intervals)
  const elHourlyStrip = document.getElementById('weather-hourly-strip');
  if (elHourlyStrip && Array.isArray(wData.hourly_forecast) && wData.hourly_forecast.length > 0) {
    elHourlyStrip.innerHTML = wData.hourly_forecast.map(slot => {
      const isHighRain = (slot.pop || 0) >= 40;
      return `
        <div class="w-full flex flex-col items-center justify-between p-2.5 rounded-xl bg-slate-950/70 border border-white/10 space-y-1.5 transition-all hover:border-cyan-500/30 hover:bg-slate-900/60">
          <span class="text-[10px] text-slate-400 font-mono font-semibold">${slot.time}</span>
          <div class="p-1 rounded-lg ${isHighRain ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-900 text-slate-300'}">
            <i data-lucide="${slot.icon || 'cloud'}" class="w-4 h-4 stroke-[1.75]"></i>
          </div>
          <div class="text-xs font-bold text-slate-200 font-mono tabular-nums">${slot.temp}°C</div>
          <div class="text-[9px] font-bold ${isHighRain ? 'text-cyan-300 bg-cyan-500/20 border border-cyan-500/30' : 'text-slate-400 bg-slate-900 border border-white/5'} px-1.5 py-0.5 rounded-full flex items-center space-x-0.5">
            <span>💧</span>
            <span>${slot.pop}%</span>
          </div>
        </div>
      `;
    }).join('');
    lucide.createIcons({ root: elHourlyStrip });
  }

  updateKpiBar();
  updateDashboardHero(300);
}

// ==========================================
// DYNAMIC CALL-STYLE EMERGENCY OVERLAY
// ==========================================

function triggerEmergencyOverlay(show = true, deviceId = null, data = null) {
  const overlay = document.getElementById('emergency-alarm-overlay');
  if (!overlay) return;

  if (show) {
    const targetDevId = deviceId || state.selectedPost;
    const postInfo = state.posts[targetDevId] || {};
    const tData = data || state.telemetry[targetDevId] || {};

    const elStation = document.getElementById('alarm-overlay-station');
    const elWater = document.getElementById('alarm-overlay-water');
    const elRain = document.getElementById('alarm-overlay-rain');
    const elTime = document.getElementById('alarm-overlay-time');

    if (elStation) elStation.textContent = `${targetDevId} — ${postInfo.name || 'Pos Pemantauan'}`;
    if (elWater) elWater.textContent = `${tData.tinggi_air !== undefined ? Number(tData.tinggi_air).toFixed(1) : '--'} cm`;
    if (elRain) elRain.textContent = `${tData.hujan_persen !== undefined ? Number(tData.hujan_persen).toFixed(0) : '--'}%`;
    if (elTime) elTime.textContent = tData.timestamp || new Date().toLocaleTimeString('id-ID') + ' WIB';

    state.activeAlarmDevice = targetDevId;

    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
    lucide.createIcons({ root: overlay });
    siren.start();
    updateAlarmOverlayAudioButton();
  } else {
    overlay.classList.add('hidden');
    overlay.classList.remove('flex');
    siren.stop();
    updateAlarmOverlayAudioButton();
    state.activeAlarmDevice = null;
  }
}

function openAlarmStationDetail() {
  if (state.activeAlarmDevice) {
    selectPost(state.activeAlarmDevice);
  }
  switchView('dashboard');
  acknowledgeEmergencyAlarm();
}

async function acknowledgeEmergencyAlarm() {
  try {
    const resp = await fetch('/api/v1/alarm/acknowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: state.activeAlarmDevice || state.selectedPost })
    });
    const data = await resp.json();
    console.log('[Alarm] Acknowledged:', data);
    showToast('Alarm Dikonfirmasi', 'Sirine darurat dimatikan dan peringatan diakui.', 'info');
  } catch (e) {
    console.error('[Alarm] Acknowledge failed:', e);
  }
  triggerEmergencyOverlay(false);
  state.isAlarmActive = false;
}

// ==========================================
// SIMULATOR IN SETTINGS VIEW
// ==========================================

async function triggerSimulationSettings(status) {
  const sel = document.getElementById('sim-target-device');
  const targetId = sel ? sel.value : state.selectedPost;
  await executeSimulation(targetId, status);
}

async function executeSimulation(deviceId, status) {
  try {
    const resp = await authFetch('/api/v1/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: deviceId,
        status: status === 'AUTO' ? null : status
      })
    });
    const res = await resp.json();
    if (res.ok) {
      if (status === 'AUTO') {
        delete state.overrides[deviceId];
        showToast('Simulator Direset', `Pos ${deviceId} dikembalikan ke mode otomatis/normal.`, 'info');
      } else {
        state.overrides[deviceId] = status;
        const toastType = status === 'BAHAYA' ? 'danger' : (status === 'WASPADA' ? 'warning' : 'info');
        showToast(`Simulasi ${status} Aktif`, `Pos ${deviceId} diatur ke kondisi ${status}.`, toastType);
      }
      updateDashboardHero();
      updateStationStrip();
      updateKpiBar();
      if (state.currentView === 'posts') renderPostsList();
    }
  } catch (e) {
    showToast('Error Simulasi', 'Gagal mengirim simulasi: ' + e, 'danger');
  }
}

// Crosshair Plugin for Chart.js (Vertical Dotted Line & Interaction Index Mode)
const crosshairPlugin = {
  id: 'crosshairPlugin',
  afterDraw: (chart) => {
    if (chart.tooltip?._active?.length) {
      const activePoint = chart.tooltip._active[0];
      const ctx = chart.ctx;
      const x = activePoint.element.x;
      const topY = chart.scales.y.top;
      const bottomY = chart.scales.y.bottom;

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.moveTo(x, topY);
      ctx.lineTo(x, bottomY);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)'; // cyan-400
      ctx.stroke();
      ctx.restore();
    }
  }
};

// Switch Telemetry Range (Live, 1 Jam, 24 Jam)
async function setTelemetryRange(range) {
  state.chartRange = range;
  
  const btnLive = document.getElementById('chart-btn-live');
  const btn1h = document.getElementById('chart-btn-1h');
  const btn24h = document.getElementById('chart-btn-24h');

  const activeClasses = ['bg-cyan-500/20', 'text-cyan-400', 'border-cyan-500/30'];
  const inactiveClasses = ['text-slate-400'];

  [btnLive, btn1h, btn24h].forEach(btn => {
    if (!btn) return;
    activeClasses.forEach(c => btn.classList.remove(c));
    inactiveClasses.forEach(c => btn.classList.add(c));
  });

  const activeBtn = range === '24h' ? btn24h : (range === '1h' ? btn1h : btnLive);
  if (activeBtn) {
    inactiveClasses.forEach(c => activeBtn.classList.remove(c));
    activeClasses.forEach(c => activeBtn.classList.add(c));
  }

  let limit = 30;
  if (range === '1h') limit = 60;
  if (range === '24h') limit = 288;

  await loadTelemetryChart(state.selectedPost, limit);
}

// Chart.js Telemetry Initializer
async function loadTelemetryChart(deviceId, limit = null) {
  try {
    let lim = limit;
    if (!lim) {
      lim = state.chartRange === '24h' ? 288 : (state.chartRange === '1h' ? 60 : 30);
    }
    const resp = await fetch(`/api/v1/telemetry/history?device_id=${deviceId}&limit=${lim}`);
    const history = await resp.json();
    if (!state.stationHistory) state.stationHistory = {};
    state.stationHistory[deviceId] = history;

    const labels = history.map(h => (h.timestamp ? h.timestamp.split(' ')[1] : ''));
    const waterData = history.map(h => h.tinggi_air);

    const canvas = document.getElementById('telemetry-chart');
    if (!canvas) return;

    if (state.chart) {
      state.chart.destroy();
    }

    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, 300);
    gradient.addColorStop(0, 'rgba(6, 182, 212, 0.45)');
    gradient.addColorStop(1, 'rgba(6, 182, 212, 0.0)');

    const pInfo = state.posts[deviceId] || {};
    const rawD0 = Number(pInfo.d0 || state.thresholds.sensor_height_d0 || 150);
    // Fix Bug #3: Neat scale multiples of 20 or 30 (e.g. 150 -> 160) so top tick numbers never collide
    const stepSize = rawD0 <= 100 ? 20 : (rawD0 <= 160 ? 20 : 30);
    const niceMaxY = Math.ceil(rawD0 / stepSize) * stepSize;

    state.chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{
          label: 'Tinggi Air (cm)',
          data: waterData,
          borderColor: '#06b6d4',
          backgroundColor: gradient,
          borderWidth: 2.5,
          tension: 0.35,
          fill: true,
          pointRadius: history.length > 80 ? 0 : 2,
          pointHoverRadius: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: state.perfMode === 'lite' ? false : (state.perfMode === 'balanced' ? { duration: 250 } : { duration: 550, easing: 'easeOutCubic' }),
        interaction: {
          mode: 'index',
          intersect: false
        },
        scales: {
          x: {
            grid: { color: 'rgba(255, 255, 255, 0.05)' },
            ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 10 }, maxTicksLimit: 8 }
          },
          y: {
            min: 0,
            max: niceMaxY,
            grid: { color: 'rgba(255, 255, 255, 0.08)' },
            ticks: {
              stepSize: stepSize,
              color: '#94a3b8',
              font: { family: 'JetBrains Mono', size: 11 }
            }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(8, 13, 26, 0.96)',
            borderColor: 'rgba(6, 182, 212, 0.45)',
            borderWidth: 1,
            titleColor: '#f1f5f9',
            bodyColor: '#38bdf8',
            titleFont: { family: 'Inter', weight: 'bold', size: 12 },
            bodyFont: { family: 'JetBrains Mono', size: 11 },
            padding: 12,
            displayColors: false,
            callbacks: {
              title: (items) => {
                if (!items.length) return '';
                return `Waktu: ${items[0].label} WIB`;
              },
              label: (context) => {
                const val = context.parsed.y;
                let statusLabel = 'AMAN';
                const waspada = state.thresholds.batas_waspada || 30.0;
                const bahaya = state.thresholds.batas_bahaya || 60.0;
                if (val >= bahaya) statusLabel = 'BAHAYA';
                else if (val >= waspada) statusLabel = 'WASPADA';
                return [
                  `Tinggi Air: ${val.toFixed(1)} cm`,
                  `Status: ${statusLabel}`
                ];
              }
            }
          }
        }
      },
      plugins: [crosshairPlugin]
    });

    // Update Mini Hydrology Trend Strip (Max, Avg, Trend)
    updateHydrologyTrendStrip(history);

    // Re-evaluate insight with freshly calculated rate of rise
    const curPInfo = state.posts[deviceId] || {};
    const curTData = state.telemetry[deviceId] || {};
    const hasActive = isDeviceActive(deviceId);
    const d0Val = Number(curPInfo.d0 || state.thresholds.sensor_height_d0 || 150);
    const wVal = Number(curPInfo.threshold_waspada || state.thresholds.batas_waspada || 30);
    const bVal = Number(curPInfo.threshold_bahaya || state.thresholds.batas_bahaya || 60);
    updateContextualInsight(curPInfo, curTData, hasActive, curTData.status || 'AMAN', d0Val, wVal, bVal);
  } catch (e) {
    console.error('[Chart] Error loading history:', e);
  }
}

function appendTelemetryToChart(deviceId, reading) {
  if (state.selectedPost !== deviceId || !state.chart) return;

  if (!state.stationHistory) state.stationHistory = {};
  if (!state.stationHistory[deviceId]) state.stationHistory[deviceId] = [];
  state.stationHistory[deviceId].push(reading);
  if (state.stationHistory[deviceId].length > 40) {
    state.stationHistory[deviceId].shift();
  }

  if (state.chartRange !== 'live') return; // Only stream-append when on Live view

  const timeLabel = reading.timestamp ? reading.timestamp.split(' ')[1] : '';
  state.chart.data.labels.push(timeLabel);
  state.chart.data.datasets[0].data.push(reading.tinggi_air);

  if (state.chart.data.labels.length > 35) {
    state.chart.data.labels.shift();
    state.chart.data.datasets[0].data.shift();
  }

  state.chart.data.datasets[0].borderColor = reading.status === 'BAHAYA' ? '#ef4444' : (reading.status === 'WASPADA' ? '#f59e0b' : '#06b6d4');
  state.chart.update('none');

  if (state.chart.data.datasets[0].data.length > 0) {
    const currentPoints = state.chart.data.datasets[0].data.map(val => ({ tinggi_air: val }));
    updateHydrologyTrendStrip(currentPoints);
  }
}

// =============================================================
// MULTI-NODE COMPARISON CHART (TAB DAFTAR POS)
// =============================================================
const MULTI_POST_FIXED_COLORS = {
  'POS-01': '#06b6d4', // Cyan
  'POS-02': '#818cf8', // Violet/Indigo
  'POS-03': '#10b981'  // Emerald
};
const MULTI_POST_FALLBACK_COLORS = ['#f59e0b', '#f43f5e', '#38bdf8'];

function getMultiPostColor(deviceId, fallbackIdx = 0) {
  if (MULTI_POST_FIXED_COLORS[deviceId]) return MULTI_POST_FIXED_COLORS[deviceId];
  return MULTI_POST_FALLBACK_COLORS[fallbackIdx % MULTI_POST_FALLBACK_COLORS.length];
}

// Dashed Reference Lines Plugin (Waspada 30cm & Bahaya 60cm)
const thresholdLinesPlugin = {
  id: 'thresholdLinesPlugin',
  afterDatasetsDraw: (chart) => {
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales || !scales.y) return;
    const waspada = Number(state.thresholds?.batas_waspada || 30);
    const bahaya = Number(state.thresholds?.batas_bahaya || 60);

    const drawLine = (val, color, text) => {
      if (val < scales.y.min || val > scales.y.max) return;
      const yPos = scales.y.getPixelForValue(val);
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([5, 4]);
      ctx.moveTo(chartArea.left, yPos);
      ctx.lineTo(chartArea.right, yPos);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = color;
      ctx.stroke();

      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.fillStyle = color;
      ctx.textAlign = 'right';
      ctx.fillText(text, chartArea.right - 4, yPos - 4);
      ctx.restore();
    };

    drawLine(waspada, 'rgba(251, 191, 36, 0.72)', `Waspada ${waspada}cm`);
    drawLine(bahaya, 'rgba(244, 63, 94, 0.78)', `Bahaya ${bahaya}cm`);
  }
};

window._multiChartLoadToken = 0;

async function loadMultiPostChart() {
  const canvas = document.getElementById('multi-post-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  const loadToken = ++window._multiChartLoadToken;

  try {
    let postIds = Object.keys(state.posts);
    if (postIds.length === 0) {
      const resp = await fetch('/api/v1/posts');
      const posts = await resp.json();
      posts.forEach(p => { state.posts[p.device_id] = p; });
      postIds = Object.keys(state.posts);
    }
    if (postIds.length === 0) return;

    // Fetch last 20 readings for every registered post in parallel
    const histories = await Promise.all(postIds.map(async (pid) => {
      try {
        const r = await fetch(`/api/v1/telemetry/history?device_id=${encodeURIComponent(pid)}&limit=20`);
        const data = await r.json();
        if (!state.stationHistory) state.stationHistory = {};
        state.stationHistory[pid] = Array.isArray(data) ? data : [];
        return { pid, data: state.stationHistory[pid] };
      } catch (err) {
        return { pid, data: (state.stationHistory && state.stationHistory[pid]) || [] };
      }
    }));

    // Abort if a newer load request superseded this one
    if (loadToken !== window._multiChartLoadToken) return;

    // Determine longest history for shared timeline labels
    let primaryEntry = histories.reduce((best, cur) => (cur.data.length > best.data.length ? cur : best), histories[0]);
    const maxLen = Math.min(20, Math.max(primaryEntry.data.length, 1));
    const labels = [];
    for (let i = 0; i < maxLen; i++) {
      const h = primaryEntry.data[primaryEntry.data.length - maxLen + i];
      labels.push(h && h.timestamp ? (h.timestamp.split(' ')[1] || h.timestamp) : '--:--');
    }

    let maxObserved = 0;
    let fallbackColorCounter = 0;
    const datasets = histories.map(({ pid, data }) => {
      const color = getMultiPostColor(pid, MULTI_POST_FIXED_COLORS[pid] ? 0 : fallbackColorCounter++);
      // Align station values right-aligned to shared maxLen slots
      const slice = data.slice(-maxLen);
      const padCount = Math.max(0, maxLen - slice.length);
      const values = new Array(padCount).fill(null).concat(
        slice.map(h => {
          const v = Number(h.tinggi_air);
          if (!isNaN(v) && v > maxObserved) maxObserved = v;
          return isNaN(v) ? null : v;
        })
      );

      return {
        label: pid,
        _deviceId: pid,
        data: values,
        borderColor: color,
        backgroundColor: color + '22',
        borderWidth: 2.2,
        tension: 0.35,
        fill: false,
        spanGaps: true,
        pointRadius: 2,
        pointHoverRadius: 5,
        pointBackgroundColor: color,
        pointBorderColor: '#0f172a',
        pointBorderWidth: 1
      };
    });

    const bahaya = Number(state.thresholds?.batas_bahaya || 60);
    const niceMaxY = Math.ceil(Math.max(80, bahaya + 20, maxObserved + 10) / 20) * 20;

    if (state.multiChart) {
      state.multiChart.destroy();
      state.multiChart = null;
    }

    const ctx = canvas.getContext('2d');
    state.multiChart = new Chart(ctx, {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: state.perfMode === 'lite' ? false : { duration: 400, easing: 'easeOutCubic' },
        interaction: {
          mode: 'index',
          intersect: false
        },
        scales: {
          x: {
            grid: { color: 'rgba(255, 255, 255, 0.05)' },
            ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 10 }, maxTicksLimit: 6 }
          },
          y: {
            min: 0,
            max: niceMaxY,
            grid: { color: 'rgba(255, 255, 255, 0.08)' },
            ticks: {
              stepSize: 20,
              color: '#94a3b8',
              font: { family: 'JetBrains Mono', size: 10 },
              callback: (v) => `${v}`
            }
          }
        },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            align: 'start',
            labels: {
              color: '#e2e8f0',
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 12,
              font: { family: 'JetBrains Mono', size: 11, weight: '700' }
            }
          },
          tooltip: {
            backgroundColor: 'rgba(6, 10, 22, 0.96)',
            borderColor: 'rgba(56, 189, 248, 0.45)',
            borderWidth: 1,
            titleColor: '#f8fafc',
            bodyColor: '#e2e8f0',
            titleFont: { family: 'Inter', weight: 'bold', size: 11 },
            bodyFont: { family: 'JetBrains Mono', size: 11 },
            padding: 10,
            displayColors: true,
            boxWidth: 8,
            boxHeight: 8,
            callbacks: {
              title: (items) => (items.length ? `Waktu: ${items[0].label} WIB` : ''),
              label: (context) => {
                const v = context.parsed.y;
                if (v === null || v === undefined) return `${context.dataset.label}: --`;
                return ` ${context.dataset.label}: ${Number(v).toFixed(1)} cm`;
              }
            }
          }
        }
      },
      plugins: [crosshairPlugin, thresholdLinesPlugin]
    });

    // Pick first active/available station as clock driver for synchronized WS appends
    const firstActive = postIds.find(id => isDeviceActive(id)) || postIds[0];
    state.multiChart._primaryDeviceId = firstActive;
  } catch (e) {
    console.error('[MultiChart] Error loading multi-post chart:', e);
  }
}

function appendMultiPostChart(deviceId, reading) {
  if (!state.multiChart || state.currentView !== 'posts') return;

  const chart = state.multiChart;
  const ds = chart.data.datasets.find(d => d._deviceId === deviceId);
  if (!ds) return;

  const val = Number(reading?.tinggi_air);
  const cleanVal = isNaN(val) ? null : val;
  const timeLabel = reading?.timestamp ? (reading.timestamp.split(' ')[1] || reading.timestamp) : new Date().toLocaleTimeString('en-GB', { hour12: false });

  // Verify primary driver is still online; fallback if disconnected
  if (!chart._primaryDeviceId || !isDeviceActive(chart._primaryDeviceId)) {
    const fallbackId = Object.keys(state.posts).find(id => isDeviceActive(id));
    if (fallbackId) chart._primaryDeviceId = fallbackId;
  }

  if (deviceId === chart._primaryDeviceId) {
    chart.data.labels.push(timeLabel);
    if (chart.data.labels.length > 20) chart.data.labels.shift();

    chart.data.datasets.forEach(d => {
      const latest = d._deviceId === deviceId
        ? cleanVal
        : (state.telemetry[d._deviceId]?.tinggi_air !== undefined ? Number(state.telemetry[d._deviceId].tinggi_air) : (d.data[d.data.length - 1] ?? null));
      d.data.push(latest);
      if (d.data.length > 20) d.data.shift();
    });
  } else if (ds.data.length > 0) {
    ds.data[ds.data.length - 1] = cleanVal;
  }

  if (cleanVal !== null && cleanVal + 10 > chart.options.scales.y.max) {
    chart.options.scales.y.max = Math.ceil((cleanVal + 15) / 20) * 20;
  }

  chart.update('none');
}

// Mini Strip Statistik & Laju Tren Hidrologi
function updateHydrologyTrendStrip(history) {
  const elMax = document.getElementById('chart-stat-max');
  const elAvg = document.getElementById('chart-stat-avg');
  const elTrend = document.getElementById('chart-stat-trend');
  const elTrendIcon = document.getElementById('chart-stat-trend-icon');
  const elTrendText = document.getElementById('chart-stat-trend-text');
  if (!elMax || !elAvg || !elTrend) return;

  if (!history || history.length === 0) {
    elMax.textContent = 'Puncak: -- cm';
    elAvg.textContent = 'Rerata: -- cm';
    if (elTrendText) elTrendText.textContent = 'Stabil';
    if (elTrendIcon) elTrendIcon.textContent = '→';
    elTrend.className = 'px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/10 text-emerald-400 font-bold tabular-nums flex items-center space-x-0.5';
    return;
  }

  const validVals = history.map(h => Number(h.tinggi_air)).filter(v => !isNaN(v));
  if (validVals.length === 0) return;

  const maxVal = Math.max(...validVals);
  const avgVal = validVals.reduce((acc, v) => acc + v, 0) / validVals.length;

  elMax.textContent = `Puncak: ${maxVal.toFixed(1)} cm`;
  elAvg.textContent = `Rerata: ${avgVal.toFixed(1)} cm`;

  // Compare earliest reading to latest reading in the window
  const firstVal = validVals[0];
  const lastVal = validVals[validVals.length - 1];
  const delta = lastVal - firstVal;

  if (delta >= 1.5) {
    if (elTrendIcon) elTrendIcon.textContent = '↗';
    if (elTrendText) elTrendText.textContent = `Naik (+${delta.toFixed(1)} cm)`;
    elTrend.className = 'px-2 py-0.5 rounded-md bg-amber-950/40 border border-amber-500/30 text-amber-400 font-bold tabular-nums flex items-center space-x-0.5';
  } else if (delta <= -1.5) {
    if (elTrendIcon) elTrendIcon.textContent = '↘';
    if (elTrendText) elTrendText.textContent = `Surut (${delta.toFixed(1)} cm)`;
    elTrend.className = 'px-2 py-0.5 rounded-md bg-cyan-950/40 border border-cyan-500/30 text-cyan-300 font-bold tabular-nums flex items-center space-x-0.5';
  } else {
    if (elTrendIcon) elTrendIcon.textContent = '→';
    const sign = delta > 0 ? `+${delta.toFixed(1)}` : (delta < 0 ? `${delta.toFixed(1)}` : '0.0');
    if (elTrendText) elTrendText.textContent = `Stabil (${sign} cm)`;
    elTrend.className = 'px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/10 text-emerald-400 font-bold tabular-nums flex items-center space-x-0.5';
  }
}

// WebSocket Status Indicator Sync
function updateWebSocketStatus(connected) {
  const badge = document.getElementById('ws-status-badge');
  const text = document.getElementById('ws-status-text');
  const pill = document.getElementById('ws-pill');

  if (badge) {
    badge.className = connected
      ? 'w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse'
      : 'w-1.5 h-1.5 rounded-full bg-rose-400 shadow-[0_0_6px_rgba(244,63,94,0.6)]';
    badge.title = connected ? 'WebSocket Connected (Live Stream)' : 'WebSocket Disconnected (Reconnecting)';
  }
  if (text) {
    text.textContent = connected ? 'LIVE' : 'OFFLINE';
  }
  if (pill) {
    pill.className = connected
      ? 'inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-400 tracking-wide transition-all shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
      : 'inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-[10px] font-bold text-rose-400 tracking-wide transition-all shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]';
  }

  // Sync with KPI Stream Card if present
  const elStreamStatus = document.getElementById('kpi-stream-status');
  const elStreamDot = document.getElementById('kpi-stream-dot');
  if (elStreamStatus) {
    elStreamStatus.textContent = connected ? 'Real-Time (WS)' : 'Reconnecting...';
    if (elStreamDot) {
      elStreamDot.className = connected
        ? 'w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)] animate-pulse'
        : 'w-2 h-2 rounded-full bg-rose-500 animate-ping';
    }
  }
}

// WebSocket Connection
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;

  state.ws = new WebSocket(wsUrl);

  state.ws.onopen = () => {
    console.log('[WS] Connected to FloodPing WebSocket');
    updateWebSocketStatus(true);
    dismissPreloader();
  };

  state.ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      handleWebSocketMessage(msg);
    } catch (e) {
      console.error('[WS] Parse error:', e);
    }
  };

  state.ws.onclose = () => {
    console.warn('[WS] Closed. Reconnecting in 2.5s...');
    updateWebSocketStatus(false);
    setTimeout(connectWebSocket, 2500);
  };

  state.ws.onerror = (err) => {
    console.error('[WS] Error:', err);
    updateWebSocketStatus(false);
  };
}

function handleWebSocketMessage(msg) {
  pulseTelemetryWave();

  if (msg.type === 'INITIAL_STATE') {
    dismissPreloader();
    state.posts = msg.posts || {};
    state.telemetry = msg.latest_telemetry || {};
    state.thresholds = msg.thresholds || state.thresholds;
    state.overrides = msg.overrides || {};
    state.isAlarmActive = !!msg.is_alarm_active;

    updateStationStrip();
    triggerPedometerSweep(950);
    updateWeatherWidget(msg.weather);
    loadTelemetryChart(state.selectedPost);
    updateKpiBar();
    fetchDashboardRecentAlerts();
    initOrUpdateStationMap();

    if (state.currentView === 'settings') {
      renderSettingsPostsManagement();
      updateSimulatorTargetDropdown();
    }

    if (state.isAlarmActive || window.location.search.includes('alarm=1')) {
      triggerEmergencyOverlay(true);
    }
  } else if (msg.type === 'POSTS_UPDATED') {
    state.posts = msg.posts || {};
    if (!state.posts[state.selectedPost]) {
      state.selectedPost = Object.keys(state.posts)[0] || 'POS-01';
    }
    updateStationStrip();
    updateDashboardHero();
    updateKpiBar();
    initOrUpdateStationMap();
    if (state.currentView === 'posts') {
      renderPostsList();
      loadMultiPostChart();
    }
    if (state.currentView === 'settings') {
      renderSettingsPostsManagement();
      updateSimulatorTargetDropdown();
    }
  } else if (msg.type === 'TELEMETRY_UPDATE') {
    const devId = msg.device_id;
    state.telemetry[devId] = msg.data;
    if (msg.is_online !== undefined && state.posts[devId]) {
      state.posts[devId].is_online = msg.is_online;
    }

    // Keep stationHistory fresh for all stations (used by multi-post chart & rate-of-rise)
    if (!state.stationHistory) state.stationHistory = {};
    if (!state.stationHistory[devId]) state.stationHistory[devId] = [];
    if (devId !== state.selectedPost || !state.chart) {
      state.stationHistory[devId].push(msg.data);
      if (state.stationHistory[devId].length > 40) state.stationHistory[devId].shift();
    }

    updateStationStrip();
    updateKpiBar();
    initOrUpdateStationMap();
    if (devId === state.selectedPost) {
      updateDashboardHero();
      appendTelemetryToChart(devId, msg.data);
    }
    if (state.currentView === 'posts') {
      appendMultiPostChart(devId, msg.data);
    }

    if (msg.is_alarm_active && !state.isAlarmActive) {
      state.isAlarmActive = true;
      triggerEmergencyOverlay(true, devId, msg.data);
    }
  } else if (msg.type === 'OVERRIDE_UPDATE') {
    if (msg.status) {
      state.overrides[msg.device_id] = msg.status;
    } else {
      delete state.overrides[msg.device_id];
    }
    updateStationStrip();
    updateDashboardHero();
    updateKpiBar();
    initOrUpdateStationMap();
    if (state.currentView === 'posts') {
      renderPostsList();
      loadMultiPostChart();
    }
  } else if (msg.type === 'STATUS_TRANSITION') {
    console.log(`[Alert] ${msg.device_id} transitioned: ${msg.old_status} -> ${msg.new_status}`);
    fetchDashboardRecentAlerts();
    updateKpiBar();
    
    if (msg.new_status === 'BAHAYA') {
      state.isAlarmActive = true;
      triggerEmergencyOverlay(true, msg.device_id, {
        tinggi_air: msg.tinggi_air,
        hujan_persen: msg.hujan_persen || 85,
        timestamp: new Date().toLocaleTimeString('id-ID') + ' WIB'
      });
      showToast('BAHAYA BANJIR!', `${msg.station_name || msg.device_id}: Air meluap melebihi batas bahaya!`, 'danger', 6000);
    } else if (msg.new_status === 'SIAGA' || msg.new_status === 'WASPADA') {
      playWarningPing();
      const toastType = msg.new_status === 'WASPADA' ? 'warning' : 'info';
      showToast(`Status ${msg.new_status}`, `${msg.station_name || msg.device_id}: ${msg.message || 'Perubahan kondisi air terdeteksi.'}`, toastType);
    }

    // Trigger local Service Worker system notification when tab is in background for WASPADA / BAHAYA
    if (
      document.hidden &&
      (msg.new_status === 'WASPADA' || msg.new_status === 'BAHAYA') &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      'serviceWorker' in navigator
    ) {
      navigator.serviceWorker.ready.then(reg => {
        const isBahaya = msg.new_status === 'BAHAYA';
        const waterStr = msg.tinggi_air !== undefined && msg.tinggi_air !== null
          ? `${Number(msg.tinggi_air).toFixed(1)} cm`
          : 'meningkat';
        reg.showNotification(
          isBahaya
            ? `🚨 BAHAYA BANJIR — ${msg.station_name || msg.device_id}`
            : `⚠️ WASPADA BANJIR — ${msg.station_name || msg.device_id}`,
          {
            body: msg.message || `Ketinggian air terpantau ${waterStr}. Segera periksa kondisi stasiun.`,
            icon: '/static/favicon.svg',
            badge: '/static/favicon.svg',
            tag: `floodping-bg-${msg.device_id}-${msg.new_status}`,
            renotify: true,
            requireInteraction: isBahaya,
            vibrate: isBahaya ? [500, 150, 500, 150, 800] : [200, 100, 200],
            data: { device_id: msg.device_id, status: msg.new_status, url: '/' }
          }
        ).catch(err => console.warn('[Push] Background showNotification failed:', err));
      }).catch(() => {});
    }
  } else if (msg.type === 'ALARM_ACKNOWLEDGED') {
    state.isAlarmActive = false;
    triggerEmergencyOverlay(false);
  } else if (msg.type === 'CONFIG_UPDATE') {
    state.thresholds = msg.thresholds;
    if (state.chart) {
      state.chart.options.scales.y.max = state.thresholds.sensor_height_d0 || 150;
      state.chart.update();
    }
    updateDashboardHero();
  }
}

// Quick Filter for Stations View ('all' | 'online' | 'offline')
function setPostsFilter(filter) {
  state.postsFilter = filter;
  ['all', 'online', 'offline'].forEach(f => {
    const btn = document.getElementById(`posts-filter-${f}`);
    if (btn) {
      if (f === filter) {
        btn.className = 'px-3 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 transition-all focus:outline-none';
      } else {
        btn.className = 'px-3 py-1.5 rounded-lg text-slate-400 hover:text-slate-200 transition-all focus:outline-none';
      }
    }
  });
  renderPostsList();
}

// Focus Post on Map (Scrolls smoothly to Map at top of Daftar Pos, invalidates size, flies to marker with zoom 16, and opens popup)
function focusPostOnMap(deviceId) {
  state.selectedPost = deviceId;
  updateStationStrip();
  if (state.currentView !== 'posts') {
    switchView('posts');
  }
  setTimeout(() => {
    initOrUpdateStationMap();
    const mapCard = document.getElementById('station-map-card') || document.getElementById('station-map');
    if (mapCard) {
      mapCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (window.floodMap) {
      window.floodMap.invalidateSize();
      if (window.stationMarkers && window.stationMarkers[deviceId]) {
        const marker = window.stationMarkers[deviceId];
        window.floodMap.flyTo(marker.getLatLng(), 16, { animate: true, duration: 1.1 });
        setTimeout(() => {
          marker.openPopup();
        }, 550);
      }
    }
  }, 140);
}

// Render "Daftar Pos" (Stations List View with Mini Semi-Circular Speedometer Gauge & Top Status Aura)
async function renderPostsList() {
  const container = document.getElementById('posts-list-cards');
  if (!container) return;

  try {
    const resp = await fetch('/api/v1/posts');
    const posts = await resp.json();

    // Calculate Summary Statistics
    const totalStations = posts.length;
    let onlineCount = 0;
    let offlineCount = 0;
    let peakWater = -1;
    let peakNode = '-';

    posts.forEach(p => {
      const isDummy = p.type === 'dummy';
      const isRealOnline = isDummy ? true : !!p.is_online;
      if (isRealOnline) {
        onlineCount++;
      } else {
        offlineCount++;
      }
      const t = p.telemetry || state.telemetry[p.device_id] || {};
      const waterVal = t.tinggi_air !== undefined ? Number(t.tinggi_air) : 0;
      if (waterVal > peakWater) {
        peakWater = waterVal;
        peakNode = p.device_id;
      }
    });

    // Update Summary Bar
    const elSummaryTotal = document.getElementById('posts-summary-total');
    if (elSummaryTotal) elSummaryTotal.textContent = totalStations;
    const elSummaryOnline = document.getElementById('posts-summary-online');
    if (elSummaryOnline) elSummaryOnline.textContent = onlineCount;
    const elSummaryOffline = document.getElementById('posts-summary-offline');
    if (elSummaryOffline) elSummaryOffline.textContent = offlineCount;
    const elSummaryPeak = document.getElementById('posts-summary-peak');
    if (elSummaryPeak) elSummaryPeak.textContent = peakWater >= 0 ? `${peakWater.toFixed(1)} cm` : '0.0 cm';
    const elSummaryPeakNode = document.getElementById('posts-summary-peak-node');
    if (elSummaryPeakNode) elSummaryPeakNode.textContent = peakNode !== '-' ? `(${peakNode})` : '(-)';

    // Update Quick Filter Counts
    const elFilterAll = document.getElementById('posts-filter-count-all');
    if (elFilterAll) elFilterAll.textContent = totalStations;
    const elFilterOnline = document.getElementById('posts-filter-count-online');
    if (elFilterOnline) elFilterOnline.textContent = onlineCount;
    const elFilterOffline = document.getElementById('posts-filter-count-offline');
    if (elFilterOffline) elFilterOffline.textContent = offlineCount;

    // Filter posts according to current filter
    const activeFilter = state.postsFilter || 'all';
    const filteredPosts = posts.filter(p => {
      const isDummy = p.type === 'dummy';
      const isRealOnline = isDummy ? true : !!p.is_online;
      if (activeFilter === 'online') return isRealOnline;
      if (activeFilter === 'offline') return !isRealOnline;
      return true;
    });

    if (filteredPosts.length === 0) {
      container.innerHTML = `<div class="col-span-full text-center text-slate-500 py-10 text-xs">Tidak ada pos pemantauan dengan filter "${activeFilter}".</div>`;
      return;
    }

    let html = '';
    filteredPosts.forEach((p, idx) => {
      const isDummy = p.type === 'dummy';
      const isOverride = !!state.overrides[p.device_id] || !!p.override;
      const isRealOnline = isDummy ? true : !!p.is_online;
      const t = p.telemetry || state.telemetry[p.device_id] || {};
      const status = isRealOnline || isOverride ? (p.status || t.status || 'AMAN') : 'OFFLINE';
      const badge = getStatusBadge(status);

      // Top Status Aura Glow Border
      const auraClass = status === 'BAHAYA' 
        ? 'border-t-2 border-t-rose-500/80 shadow-[0_-4px_16px_-2px_rgba(244,63,94,0.35)]'
        : status === 'WASPADA'
        ? 'border-t-2 border-t-amber-500/80 shadow-[0_-4px_16px_-2px_rgba(245,158,11,0.35)]'
        : status === 'SIAGA'
        ? 'border-t-2 border-t-sky-500/80 shadow-[0_-4px_16px_-2px_rgba(14,165,233,0.35)]'
        : status === 'AMAN'
        ? 'border-t-2 border-t-emerald-500/80 shadow-[0_-4px_16px_-2px_rgba(16,185,129,0.3)]'
        : 'border-t-2 border-t-slate-500/50 shadow-[0_-4px_16px_-2px_rgba(100,116,139,0.2)]';

      // Mini Semi-Circular Speedometer Gauge (180-degree SVG Arc Gauge)
      const hasLive = isRealOnline || isOverride;
      const waterVal = hasLive && t.tinggi_air !== undefined ? Math.max(0, Number(t.tinggi_air)) : 0;
      const maxSensor = Number(p.d0) || 150;
      const waterPct = hasLive ? Math.min(100, Math.max(0, (waterVal / maxSensor) * 100)) : 0;
      const visualPct = hasLive ? Math.min(100, Math.max(2, waterPct)) : 0;

      const arcRadius = 56;
      const arcLen = Math.PI * arcRadius; // ~175.93
      const dashOffset = arcLen * (1 - visualPct / 100);
      const theta = Math.PI * (1 - visualPct / 100);
      const cx = 75, cy = 76;
      const tipX = cx + arcRadius * Math.cos(theta);
      const tipY = cy - arcRadius * Math.sin(theta);

      // Threshold tick angles on 180-deg track
      const wPct = Math.min(100, ((state.thresholds.batas_waspada || 30) / maxSensor) * 100);
      const bPct = Math.min(100, ((state.thresholds.batas_bahaya || 60) / maxSensor) * 100);
      const wTheta = Math.PI * (1 - wPct / 100);
      const bTheta = Math.PI * (1 - bPct / 100);
      const wX1 = cx + (arcRadius - 5) * Math.cos(wTheta), wY1 = cy - (arcRadius - 5) * Math.sin(wTheta);
      const wX2 = cx + (arcRadius + 5) * Math.cos(wTheta), wY2 = cy - (arcRadius + 5) * Math.sin(wTheta);
      const bX1 = cx + (arcRadius - 5) * Math.cos(bTheta), bY1 = cy - (arcRadius - 5) * Math.sin(bTheta);
      const bX2 = cx + (arcRadius + 5) * Math.cos(bTheta), bY2 = cy - (arcRadius + 5) * Math.sin(bTheta);

      const gaugeColor = !hasLive ? '#64748b'
                       : status === 'BAHAYA' ? '#f43f5e'
                       : status === 'WASPADA' ? '#fbbf24'
                       : status === 'SIAGA' ? '#38bdf8'
                       : '#10b981';
      const gaugeColor2 = !hasLive ? '#475569'
                        : status === 'BAHAYA' ? '#fb7185'
                        : status === 'WASPADA' ? '#f59e0b'
                        : status === 'SIAGA' ? '#06b6d4'
                        : '#06b6d4';

      html += `
        <div class="glass-card ${auraClass} p-4 sm:p-5 rounded-2xl flex flex-col justify-between space-y-3 hover:border-cyan-500/30 transition-all duration-300 group">
          <!-- Card Header -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center space-x-1.5 flex-wrap gap-y-1">
                <span class="font-black text-base sm:text-lg font-mono text-white">${p.device_id}</span>
                ${isRealOnline 
                  ? '<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold border border-emerald-500/30 flex items-center space-x-1"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span><span>ONLINE</span></span>'
                  : '<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 font-bold border border-rose-500/30 flex items-center space-x-1"><span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span><span>TERPUTUS</span></span>'}
                ${isOverride ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30 flex items-center space-x-1"><i data-lucide="flask-conical" class="w-3 h-3 stroke-[2]"></i><span>SIMULASI</span></span>' : ''}
              </div>
              <span class="inline-flex items-center space-x-1 text-[11px] font-black px-2.5 py-0.5 rounded-full ${badge.badgeBg} border ${badge.glow} shrink-0">
                <i data-lucide="${badge.icon}" class="w-3 h-3 stroke-[2]"></i>
                <span>${badge.text}</span>
              </span>
            </div>

            <div>
              <h3 class="font-bold text-sm sm:text-base text-slate-100 line-clamp-1 group-hover:text-cyan-300 transition-colors">${p.name}</h3>
              <p class="text-[11px] text-slate-400 flex items-center space-x-1 mt-0.5">
                <i data-lucide="map-pin" class="w-3 h-3 text-slate-500 shrink-0"></i>
                <span class="truncate">${p.lat}, ${p.lon} • d0: ${p.d0} cm</span>
              </p>
            </div>
          </div>

          <!-- Mini Semi-Circular Speedometer Gauge (SVG 180° Arc Gauge) -->
          <div class="relative py-2 px-3 rounded-xl bg-slate-950/65 border border-white/10 flex flex-col items-center justify-center">
            <svg class="w-44 h-24 overflow-visible" viewBox="0 0 150 86" fill="none">
              <defs>
                <linearGradient id="post-spd-grad-${idx}" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stop-color="${gaugeColor2}" />
                  <stop offset="100%" stop-color="${gaugeColor}" />
                </linearGradient>
              </defs>
              <!-- Background 180-deg Track -->
              <path d="M 19 76 A 56 56 0 0 1 131 76" stroke="rgba(255,255,255,0.08)" stroke-width="9" stroke-linecap="round" />
              <!-- Threshold Ticks (Waspada & Bahaya) -->
              <line x1="${wX1.toFixed(1)}" y1="${wY1.toFixed(1)}" x2="${wX2.toFixed(1)}" y2="${wY2.toFixed(1)}" stroke="rgba(251,191,36,0.75)" stroke-width="1.8" stroke-linecap="round" />
              <line x1="${bX1.toFixed(1)}" y1="${bY1.toFixed(1)}" x2="${bX2.toFixed(1)}" y2="${bY2.toFixed(1)}" stroke="rgba(244,63,94,0.85)" stroke-width="1.8" stroke-linecap="round" />
              <!-- Foreground Active Speedometer Arc -->
              <path d="M 19 76 A 56 56 0 0 1 131 76" stroke="url(#post-spd-grad-${idx})" stroke-width="9" stroke-linecap="round"
                    stroke-dasharray="${arcLen.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"
                    style="transition: stroke-dashoffset 0.7s cubic-bezier(0.16,1,0.3,1); filter: drop-shadow(0 0 8px ${gaugeColor}80);" />
              <!-- Glowing Tip Indicator / Needle Dot -->
              ${hasLive ? `<circle cx="${tipX.toFixed(1)}" cy="${tipY.toFixed(1)}" r="4.5" fill="${gaugeColor}" stroke="#ffffff" stroke-width="1.5" style="filter: drop-shadow(0 0 6px ${gaugeColor}); transition: cx 0.7s ease, cy 0.7s ease;" />` : ''}
            </svg>
            <!-- Centered Water Level Readout -->
            <div class="-mt-11 text-center pointer-events-none select-none">
              <div class="flex items-baseline justify-center space-x-1">
                <span class="text-2xl font-black font-mono text-white tabular-nums">${hasLive ? waterVal.toFixed(1) : '--'}</span>
                <span class="text-xs font-bold text-slate-400">cm</span>
              </div>
              <div class="text-[10px] font-bold tracking-wide" style="color: ${gaugeColor};">
                ${hasLive ? `${waterPct.toFixed(0)}% dari ${maxSensor} cm` : 'SENSOR TERPUTUS'}
              </div>
            </div>
          </div>

          <!-- Compact 3-Column Secondary Metrics (Hujan / Suhu / Lembap with Open-Meteo Fallback) -->
          ${(() => {
            const hasPhysicalTemp = t.suhu !== null && t.suhu !== undefined && (hasLive || Number(t.suhu) !== 0);
            const hasPhysicalHum = t.kelembapan !== null && t.kelembapan !== undefined && (hasLive || Number(t.kelembapan) !== 0);
            const omTemp = state.weather && state.weather.temperature !== undefined ? Number(state.weather.temperature) : null;
            const omHum = state.weather && state.weather.humidity !== undefined ? Number(state.weather.humidity) : null;
            const dispTemp = hasPhysicalTemp ? Number(t.suhu) : omTemp;
            const dispHum = hasPhysicalHum ? Number(t.kelembapan) : omHum;
            return `
              <div class="grid grid-cols-3 gap-2 text-center">
                <div class="p-2 rounded-xl bg-slate-950/55 border border-white/5">
                  <div class="text-[9px] font-bold text-slate-400 uppercase flex items-center justify-center space-x-1">
                    <i data-lucide="cloud-rain" class="w-3 h-3 text-sky-400"></i>
                    <span>Hujan</span>
                  </div>
                  <div class="text-sm font-black font-mono text-sky-400 tabular-nums mt-0.5">${hasLive && t.hujan_persen !== undefined ? Number(t.hujan_persen).toFixed(0) + '%' : '--'}</div>
                </div>

                <div class="p-2 rounded-xl bg-slate-950/55 border border-white/5">
                  <div class="text-[9px] font-bold text-slate-400 uppercase flex items-center justify-center space-x-1">
                    <i data-lucide="thermometer" class="w-3 h-3 text-amber-400"></i>
                    <span>Suhu</span>
                  </div>
                  <div class="text-sm font-black font-mono text-slate-200 tabular-nums mt-0.5">${dispTemp !== null ? dispTemp.toFixed(1) + '°C' : '--'}</div>
                  ${!hasPhysicalTemp && dispTemp !== null ? '<span class="block text-[8px] font-semibold text-cyan-300/90 mt-0.5">Open-Meteo</span>' : ''}
                </div>

                <div class="p-2 rounded-xl bg-slate-950/55 border border-white/5">
                  <div class="text-[9px] font-bold text-slate-400 uppercase flex items-center justify-center space-x-1">
                    <i data-lucide="droplets" class="w-3 h-3 text-indigo-400"></i>
                    <span>Lembap</span>
                  </div>
                  <div class="text-sm font-black font-mono text-slate-200 tabular-nums mt-0.5">${dispHum !== null ? dispHum.toFixed(0) + '%' : '--'}</div>
                  ${!hasPhysicalHum && dispHum !== null ? '<span class="block text-[8px] font-semibold text-cyan-300/90 mt-0.5">Open-Meteo</span>' : ''}
                </div>
              </div>
            `;
          })()}

          <!-- Card Footer with 2 Action Buttons -->
          <div class="flex items-center justify-between pt-2.5 border-t border-white/10 text-xs gap-2">
            <button type="button" onclick="focusPostOnMap('${p.device_id}')" class="px-2.5 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-white/10 hover:border-cyan-500/30 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center space-x-1.5 transition-all focus:outline-none shrink-0 shadow-sm">
              <i data-lucide="crosshair" class="w-3.5 h-3.5 text-cyan-400"></i>
              <span>Fokus di Peta</span>
            </button>
            <button type="button" onclick="selectPost('${p.device_id}'); switchView('dashboard');" class="px-3 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/30 text-[11px] font-bold text-cyan-300 flex items-center space-x-1.5 transition-all focus:outline-none shadow-sm">
              <span>Buka Dashboard</span>
              <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
    lucide.createIcons({ root: container });
    triggerCardAssembly(container);
  } catch (e) {
    console.error('[Posts] Error:', e);
  }
}

// Fetch and Render Log Panel (Desktop Table + Mobile Cards)
async function fetchLogs() {
  const container = document.getElementById('log-table-body');
  const mobileContainer = document.getElementById('log-mobile-cards');
  if (!container && !mobileContainer) return;

  const filterDevice = document.getElementById('log-filter-device')?.value || '';
  const filterStatus = document.getElementById('log-filter-status')?.value || '';

  let url = `/api/v1/logs?limit=80`;
  if (filterDevice) url += `&device_id=${encodeURIComponent(filterDevice)}`;
  if (filterStatus) url += `&status=${encodeURIComponent(filterStatus)}`;

  try {
    const resp = await fetch(url);
    const logs = await resp.json();
    state.currentLogs = logs || [];

    if (!logs || logs.length === 0) {
      if (container) {
        container.innerHTML = `<tr><td colspan="6" class="p-4 text-center text-slate-500 font-sans text-xs">Belum ada riwayat telemetri.</td></tr>`;
      }
      if (mobileContainer) {
        mobileContainer.innerHTML = `<div class="p-6 text-center text-slate-500 font-sans text-xs rounded-xl bg-slate-950/40 border border-white/5">Belum ada riwayat telemetri.</div>`;
      }
      return;
    }

    let tableHtml = '';
    let mobileHtml = '';

    logs.forEach(l => {
      const badge = getStatusBadge(l.status);
      const devId = escapeHtml(l.device_id || '--');
      const timeStr = escapeHtml(l.timestamp || '--');
      const waterVal = l.tinggi_air !== null && l.tinggi_air !== undefined ? l.tinggi_air.toFixed(1) : '--';
      const rainVal = l.hujan_persen !== null && l.hujan_persen !== undefined ? l.hujan_persen.toFixed(0) : '--';
      const tempVal = l.suhu !== null && l.suhu !== undefined ? l.suhu.toFixed(1) : '--';
      const humVal = l.kelembapan !== null && l.kelembapan !== undefined ? l.kelembapan.toFixed(0) : '--';

      // Desktop table row
      tableHtml += `
        <tr class="border-b border-white/5 hover:bg-slate-800/40 text-xs transition-colors">
          <td class="p-3.5 font-mono text-slate-400 tabular-nums">${timeStr}</td>
          <td class="p-3.5 font-bold text-slate-200">${devId}</td>
          <td class="p-3.5 font-mono font-bold text-cyan-400 tabular-nums">${waterVal} cm</td>
          <td class="p-3.5 font-mono text-blue-400 tabular-nums">${rainVal}%</td>
          <td class="p-3.5 text-slate-300 tabular-nums">${tempVal}°C / ${humVal}%</td>
          <td class="p-3.5">
            <span class="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-black ${badge.badgeBg} border">
              <i data-lucide="${badge.icon}" class="w-3 h-3 stroke-[2]"></i>
              <span>${badge.text}</span>
            </span>
          </td>
        </tr>
      `;

      // Mobile Card
      mobileHtml += `
        <div class="p-3.5 rounded-xl bg-slate-900/70 border border-white/5 space-y-2.5">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-2">
              <span class="font-bold text-xs text-white font-mono">${devId}</span>
              <span class="text-[10px] text-slate-400 font-mono tabular-nums">${timeStr}</span>
            </div>
            <span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[9px] font-black ${badge.badgeBg} border shrink-0">
              <i data-lucide="${badge.icon}" class="w-2.5 h-2.5 stroke-[2]"></i>
              <span>${badge.text}</span>
            </span>
          </div>
          <div class="grid grid-cols-3 gap-2 pt-1 border-t border-white/5 text-[11px]">
            <div>
              <span class="text-[9px] text-slate-500 block uppercase font-bold">Air</span>
              <span class="font-mono font-bold text-cyan-400 tabular-nums">${waterVal} cm</span>
            </div>
            <div>
              <span class="text-[9px] text-slate-500 block uppercase font-bold">Hujan</span>
              <span class="font-mono font-bold text-blue-400 tabular-nums">${rainVal}%</span>
            </div>
            <div>
              <span class="text-[9px] text-slate-500 block uppercase font-bold">Suhu / RH</span>
              <span class="font-mono text-slate-300 tabular-nums">${tempVal}°C / ${humVal}%</span>
            </div>
          </div>
        </div>
      `;
    });

    if (container) {
      container.innerHTML = tableHtml;
      lucide.createIcons({ root: container });
    }
    if (mobileContainer) {
      mobileContainer.innerHTML = mobileHtml;
      lucide.createIcons({ root: mobileContainer });
      triggerCardAssembly(mobileContainer);
    }
  } catch (e) {
    console.error('[Logs] Error:', e);
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// Fetch and Render Operator Audit Trail
async function fetchAuditLogs() {
  const container = document.getElementById('audit-log-body');
  if (!container) return;

  try {
    const res = await authFetch('/api/v1/audit-logs?limit=50');
    if (!res.ok) {
      if (res.status === 401) {
        container.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-amber-400 font-sans text-xs">Silakan login sebagai Operator untuk melihat riwayat audit keamanan.</td></tr>`;
      } else {
        container.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-red-400 font-sans text-xs">Gagal memuat catatan audit: HTTP ${res.status}</td></tr>`;
      }
      return;
    }
    const logs = await res.json();
    if (!logs || logs.length === 0) {
      container.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-slate-500 font-sans text-xs">Belum ada riwayat aktivitas operator.</td></tr>`;
      return;
    }

    let html = '';
    logs.forEach(l => {
      let badgeClass = 'bg-slate-800 text-slate-300 border border-white/10';
      const action = l.action || '';
      if (action.includes('SUCCESS') || action.includes('CREATE') || action.includes('UPDATE')) {
        badgeClass = 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30';
      } else if (action.includes('FAILED') || action.includes('LOCKOUT') || action.includes('DELETE')) {
        badgeClass = 'bg-red-500/15 text-red-400 border border-red-500/30';
      } else if (action.includes('SIMULAT') || action.includes('CALIBRAT')) {
        badgeClass = 'bg-purple-500/15 text-purple-400 border border-purple-500/30';
      }

      html += `
        <tr class="border-b border-white/5 hover:bg-slate-850/40 text-xs transition-colors">
          <td class="p-3 font-mono text-slate-400 whitespace-nowrap">${escapeHtml(l.timestamp || '')}</td>
          <td class="p-3 font-bold text-slate-200 whitespace-nowrap">
            ${escapeHtml(l.name || l.username || 'System')}
            <span class="text-[10px] text-slate-500 block font-normal font-sans">@${escapeHtml(l.username || '-')}</span>
          </td>
          <td class="p-3 whitespace-nowrap">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${badgeClass}">
              ${escapeHtml(action)}
            </span>
          </td>
          <td class="p-3 text-slate-300 max-w-xs truncate" title="${escapeHtml(l.detail || '')}">${escapeHtml(l.detail || '-')}</td>
          <td class="p-3 text-slate-400 whitespace-nowrap font-mono text-[10px]">${escapeHtml(l.ip || '-')}</td>
        </tr>
      `;
    });
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-red-400 font-sans text-xs">Koneksi riwayat audit gagal: ${escapeHtml(String(err))}</td></tr>`;
  }
}

// ==========================================
// PENGATURAN: MANAJEMEN POS & DUMMY CONTROLLER
// ==========================================

async function renderSettingsPostsManagement() {
  const container = document.getElementById('settings-posts-list');
  if (!container) return;

  try {
    const resp = await fetch('/api/v1/posts');
    const posts = await resp.json();

    let html = '';
    posts.forEach(p => {
      const isDummy = p.type === 'dummy';
      const dummyCfg = p.dummy_config || {
        tinggi_air: 15.0,
        hujan_persen: 5.0,
        suhu: 28.0,
        kelembapan: 70.0,
        auto_fluctuate: true
      };

      html += `
        <div id="post-card-${p.device_id}" class="glass-card p-4 rounded-xl border border-white/10 space-y-4">
          <!-- Card Header: ID, Name, Actions -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div class="space-y-0.5">
              <div class="flex items-center space-x-2">
                <span class="font-black text-sm text-white">${p.device_id}</span>
                <span class="text-[10px] px-2 py-0.5 rounded-full ${isDummy ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'} font-bold">
                  ${isDummy ? 'MODE DUMMY' : 'MODE LIVE ESP32'}
                </span>
                <span class="text-[10px] text-slate-400">Sensor d0: ${p.d0} cm • Coords: ${p.lat}, ${p.lon}</span>
              </div>
              <h4 class="font-bold text-slate-200 text-xs">${p.name}</h4>
            </div>

            <!-- Edit & Delete Post Actions -->
            <div class="flex items-center space-x-2">
              <button onclick="openEditPostModal('${p.device_id}')" class="px-3 py-1.5 rounded-lg bg-cyan-950/50 hover:bg-cyan-900/70 text-cyan-300 border border-cyan-800/60 text-xs font-semibold flex items-center space-x-1.5 transition-all">
                <i data-lucide="edit-3" class="w-3.5 h-3.5 stroke-[1.75]"></i>
                <span>Edit Pos</span>
              </button>
              <button onclick="deletePostPrompt('${p.device_id}', '${p.name}')" class="px-3 py-1.5 rounded-lg bg-red-950/50 hover:bg-red-900/70 text-red-300 border border-red-800/60 text-xs font-semibold flex items-center space-x-1.5 transition-all">
                <i data-lucide="trash-2" class="w-3.5 h-3.5 stroke-[1.75]"></i>
                <span>Hapus Pos</span>
              </button>
            </div>
          </div>

          <!-- Mode Switcher Controls -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div class="flex items-center space-x-1.5 text-slate-300 font-semibold">
              <i data-lucide="cpu" class="w-4 h-4 text-cyan-400 stroke-[1.75]"></i>
              <span>Mode Operasi Stasiun:</span>
            </div>
            <div class="inline-flex rounded-xl bg-slate-950/80 p-1 border border-white/10">
              <button onclick="updatePostMode('${p.device_id}', 'hardware')" 
                      class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${!isDummy ? 'bg-emerald-600 text-white shadow-md' : 'text-slate-400 hover:text-white'}">
                <i data-lucide="cpu" class="w-3.5 h-3.5 stroke-[1.75]"></i>
                <span>Mode LIVE ESP32</span>
              </button>
              <button onclick="updatePostMode('${p.device_id}', 'dummy')" 
                      class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${isDummy ? 'bg-purple-600 text-white shadow-md' : 'text-slate-400 hover:text-white'}">
                <i data-lucide="sliders" class="w-3.5 h-3.5 stroke-[1.75]"></i>
                <span>Mode DUMMY</span>
              </button>
            </div>
          </div>

          <!-- Dummy Controller Panel (Visible when Mode is DUMMY) -->
          ${isDummy ? `
            <div class="p-4 rounded-xl bg-slate-950/70 border border-purple-500/20 space-y-3.5 text-xs">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/5 pb-2">
                <div class="flex items-center space-x-1.5">
                  <i data-lucide="sliders" class="w-4 h-4 text-purple-400 stroke-[1.75]"></i>
                  <span class="font-bold text-purple-300">Kontrol Fine-Tuning Simulator:</span>
                </div>
                
                <!-- Auto Fluctuasi Toggle -->
                <label class="flex items-center space-x-2 cursor-pointer bg-slate-900/80 px-3 py-1.5 rounded-lg border border-white/10">
                  <input id="autofluc-${p.device_id}" type="checkbox" ${dummyCfg.auto_fluctuate ? 'checked' : ''} 
                         class="w-4 h-4 rounded border-slate-700 text-purple-500 focus:ring-0">
                  <span class="font-bold text-slate-200">Fluktuasi Otomatis (Naik-Turun Tiap 3s)</span>
                </label>
              </div>

              <!-- Sliders & Inputs for Baseline Values -->
              <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <!-- Water Height Baseline -->
                <div class="space-y-1.5 p-2.5 rounded-lg bg-slate-900/60 border border-white/5">
                  <div class="flex justify-between items-center text-[11px]">
                    <span class="text-cyan-400 font-bold">Rata-Rata Air</span>
                    <span id="val-water-${p.device_id}" class="font-mono font-bold text-white tabular-nums">${dummyCfg.tinggi_air} cm</span>
                  </div>
                  <input id="range-water-${p.device_id}" type="range" min="0" max="${p.d0 || 150}" step="0.5" value="${dummyCfg.tinggi_air}" 
                         oninput="syncSliderVal('${p.device_id}', 'water', 'cm')" class="w-full">
                  <input id="num-water-${p.device_id}" type="number" step="0.5" value="${dummyCfg.tinggi_air}"
                         oninput="syncInputVal('${p.device_id}', 'water', 'cm')" class="glass-input w-full rounded-md px-2 py-1 text-white font-mono text-center tabular-nums">
                </div>

                <!-- Rain Baseline -->
                <div class="space-y-1.5 p-2.5 rounded-lg bg-slate-900/60 border border-white/5">
                  <div class="flex justify-between items-center text-[11px]">
                    <span class="text-blue-400 font-bold">Rata-Rata Hujan</span>
                    <span id="val-rain-${p.device_id}" class="font-mono font-bold text-white tabular-nums">${dummyCfg.hujan_persen}%</span>
                  </div>
                  <input id="range-rain-${p.device_id}" type="range" min="0" max="100" step="1" value="${dummyCfg.hujan_persen}" 
                         oninput="syncSliderVal('${p.device_id}', 'rain', '%')" class="w-full">
                  <input id="num-rain-${p.device_id}" type="number" step="1" value="${dummyCfg.hujan_persen}"
                         oninput="syncInputVal('${p.device_id}', 'rain', '%')" class="glass-input w-full rounded-md px-2 py-1 text-white font-mono text-center tabular-nums">
                </div>

                <!-- Temperature Baseline -->
                <div class="space-y-1.5 p-2.5 rounded-lg bg-slate-900/60 border border-white/5">
                  <div class="flex justify-between items-center text-[11px]">
                    <span class="text-amber-400 font-bold">Rata-Rata Suhu</span>
                    <span id="val-temp-${p.device_id}" class="font-mono font-bold text-white tabular-nums">${dummyCfg.suhu}°C</span>
                  </div>
                  <input id="range-temp-${p.device_id}" type="range" min="15" max="45" step="0.5" value="${dummyCfg.suhu}" 
                         oninput="syncSliderVal('${p.device_id}', 'temp', '°C')" class="w-full">
                  <input id="num-temp-${p.device_id}" type="number" step="0.5" value="${dummyCfg.suhu}"
                         oninput="syncInputVal('${p.device_id}', 'temp', '°C')" class="glass-input w-full rounded-md px-2 py-1 text-white font-mono text-center tabular-nums">
                </div>

                <!-- Humidity Baseline -->
                <div class="space-y-1.5 p-2.5 rounded-lg bg-slate-900/60 border border-white/5">
                  <div class="flex justify-between items-center text-[11px]">
                    <span class="text-emerald-400 font-bold">Rata-Rata Lembap</span>
                    <span id="val-hum-${p.device_id}" class="font-mono font-bold text-white tabular-nums">${dummyCfg.kelembapan}%</span>
                  </div>
                  <input id="range-hum-${p.device_id}" type="range" min="20" max="100" step="1" value="${dummyCfg.kelembapan}" 
                         oninput="syncSliderVal('${p.device_id}', 'hum', '%')" class="w-full">
                  <input id="num-hum-${p.device_id}" type="number" step="1" value="${dummyCfg.kelembapan}"
                         oninput="syncInputVal('${p.device_id}', 'hum', '%')" class="glass-input w-full rounded-md px-2 py-1 text-white font-mono text-center tabular-nums">
                </div>
              </div>

              <!-- Save Dummy Controller Config Button -->
              <div class="flex justify-end pt-1">
                <button onclick="saveDummyConfig('${p.device_id}')" class="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center space-x-1.5 shadow-md shadow-purple-600/30 transition-all">
                  <i data-lucide="save" class="w-3.5 h-3.5 stroke-[1.75]"></i>
                  <span>Terapkan Pengaturan Dummy (${p.device_id})</span>
                </button>
              </div>
            </div>
          ` : `
            <div class="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/20 text-xs text-emerald-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span class="flex items-center space-x-2">
                <i data-lucide="wifi" class="w-4 h-4 text-emerald-400 stroke-[1.75] shrink-0"></i>
                <span>Pos ini menerima pembacaan sensor langsung dari hardware ESP32 melalui WiFi HTTP POST atau direct USB Serial.</span>
              </span>
              <button onclick="calibratePostD0('${p.device_id}')" class="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-bold text-xs flex items-center space-x-1.5 shrink-0 transition-all shadow-sm">
                <i data-lucide="crosshair" class="w-3.5 h-3.5"></i>
                <span>Kalibrasi Titik Nol (D0)</span>
              </button>
            </div>
          `}
        </div>
      `;
    });

    container.innerHTML = html;
    lucide.createIcons({ root: container });
    triggerCardAssembly(container);
  } catch (e) {
    console.error('[Settings Posts] Error:', e);
  }
}

// Synchronize Range Slider and Number Input
function syncSliderVal(deviceId, param, unit) {
  const range = document.getElementById(`range-${param}-${deviceId}`);
  const num = document.getElementById(`num-${param}-${deviceId}`);
  const label = document.getElementById(`val-${param}-${deviceId}`);
  if (range && num && label) {
    num.value = range.value;
    label.textContent = `${range.value} ${unit}`;
  }
}

function syncInputVal(deviceId, param, unit) {
  const range = document.getElementById(`range-${param}-${deviceId}`);
  const num = document.getElementById(`num-${param}-${deviceId}`);
  const label = document.getElementById(`val-${param}-${deviceId}`);
  if (range && num && label) {
    range.value = num.value;
    label.textContent = `${num.value} ${unit}`;
  }
}

// Switch Post Mode live between hardware and dummy
async function updatePostMode(deviceId, newType) {
  try {
    const resp = await authFetch(`/api/v1/posts/${deviceId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: newType })
    });
    const res = await resp.json();
    if (res.ok) {
      if (state.posts[deviceId]) {
        state.posts[deviceId].type = newType;
      }
      showToast('Mode Berubah', `Pos ${deviceId} beralih ke Mode ${newType.toUpperCase()}.`, 'success');
      renderSettingsPostsManagement();
      updateStationStrip();
      updateDashboardHero();
    }
  } catch (e) {
    showToast('Gagal Ubah Mode', String(e), 'danger');
  }
}

// Save Dummy Baseline and Auto-fluctuation settings
async function saveDummyConfig(deviceId) {
  const autoFluc = document.getElementById(`autofluc-${deviceId}`)?.checked ?? true;
  const water = parseFloat(document.getElementById(`num-water-${deviceId}`)?.value || 15.0);
  const rain = parseFloat(document.getElementById(`num-rain-${deviceId}`)?.value || 5.0);
  const temp = parseFloat(document.getElementById(`num-temp-${deviceId}`)?.value || 28.0);
  const hum = parseFloat(document.getElementById(`num-hum-${deviceId}`)?.value || 70.0);

  const payload = {
    dummy_config: {
      tinggi_air: water,
      hujan_persen: rain,
      suhu: temp,
      kelembapan: hum,
      auto_fluctuate: autoFluc
    }
  };

  try {
    const resp = await authFetch(`/api/v1/posts/${deviceId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const res = await resp.json();
    if (res.ok) {
      showToast('Dummy Tersimpan', `Pengaturan baseline pos ${deviceId} berhasil disinkronkan langsung ke simulator.`, 'success');
      renderSettingsPostsManagement();
    } else {
      showToast('Gagal Menyimpan', String(res.detail || 'Error'), 'danger');
    }
  } catch (e) {
    showToast('Error', 'Gagal menyimpan: ' + e, 'danger');
  }
}

// Delete Post Action
async function deletePostPrompt(deviceId, name) {
  const ok = confirm(`Hapus pos pemantauan ${deviceId} (${name})? Data telemetri terkait akan dinonaktifkan.`);
  if (!ok) return;

  try {
    const resp = await authFetch(`/api/v1/posts/${deviceId}`, { method: 'DELETE' });
    const res = await resp.json();
    if (res.ok) {
      delete state.posts[deviceId];
      delete state.telemetry[deviceId];
      if (state.selectedPost === deviceId) {
        state.selectedPost = Object.keys(state.posts)[0] || 'POS-01';
      }
      showToast('Pos Dihapus', `Pos pemantauan ${deviceId} berhasil dihapus.`, 'info');
      renderSettingsPostsManagement();
      updateStationStrip();
      updateDashboardHero();
    } else {
      showToast('Gagal Menghapus', String(res.detail || 'Error'), 'danger');
    }
  } catch (e) {
    showToast('Error', 'Gagal menghapus pos: ' + e, 'danger');
  }
}

// Edit Post Modal Handlers
function openEditPostModal(deviceId) {
  const p = state.posts[deviceId];
  if (!p) return;

  const elIdDisplay = document.getElementById('edit-post-id-display');
  const elId = document.getElementById('edit-post-id');
  const elName = document.getElementById('edit-post-name');
  const elLat = document.getElementById('edit-post-lat');
  const elLon = document.getElementById('edit-post-lon');
  const elD0 = document.getElementById('edit-post-d0');

  if (elIdDisplay) elIdDisplay.textContent = deviceId;
  if (elId) elId.value = deviceId;
  if (elName) elName.value = p.name || '';
  if (elLat) elLat.value = p.lat !== undefined ? p.lat : -6.3442;
  if (elLon) elLon.value = p.lon !== undefined ? p.lon : 106.7372;
  if (elD0) elD0.value = p.d0 !== undefined ? p.d0 : 150;

  const m = document.getElementById('modal-edit-post');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
    lucide.createIcons({ root: m });
  }
}

function closeEditPostModal() {
  const m = document.getElementById('modal-edit-post');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
}

async function submitEditPost(event) {
  event.preventDefault();
  const deviceId = document.getElementById('edit-post-id')?.value;
  const name = document.getElementById('edit-post-name')?.value.trim();
  const lat = parseFloat(document.getElementById('edit-post-lat')?.value);
  const lon = parseFloat(document.getElementById('edit-post-lon')?.value);
  const d0 = parseFloat(document.getElementById('edit-post-d0')?.value);

  if (!deviceId) return;

  try {
    const resp = await fetch(`/api/v1/posts/${deviceId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, lat, lon, d0 })
    });
    const res = await resp.json();
    if (res.ok) {
      if (state.posts[deviceId]) {
        state.posts[deviceId].name = name;
        state.posts[deviceId].lat = lat;
        state.posts[deviceId].lon = lon;
        state.posts[deviceId].d0 = d0;
      }
      closeEditPostModal();
      showToast('Pos Berhasil Diperbarui', `Informasi ${deviceId} berhasil disimpan.`, 'success');
      updateStationStrip();
      updateDashboardHero();
      renderSettingsPostsManagement();
      if (state.currentView === 'posts') renderPostsList();
      updateSimulatorTargetDropdown();
    } else {
      showToast('Gagal Memperbarui', String(res.detail || 'Error'), 'danger');
    }
  } catch (e) {
    showToast('Error', 'Gagal memperbarui pos: ' + e, 'danger');
  }
}

// Add Post Modal Handlers
function openAddPostModal() {
  const m = document.getElementById('modal-add-post');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
    lucide.createIcons({ root: m });
  }
}

function closeAddPostModal() {
  const m = document.getElementById('modal-add-post');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
}

function toggleNewPostDummyFields() {
  const type = document.getElementById('new-post-type')?.value;
  const dummySection = document.getElementById('new-post-dummy-fields');
  if (dummySection) {
    if (type === 'hardware') {
      dummySection.classList.add('hidden');
    } else {
      dummySection.classList.remove('hidden');
    }
  }
}

async function submitAddPost(event) {
  event.preventDefault();
  const devId = document.getElementById('new-post-id')?.value.trim().toUpperCase();
  const name = document.getElementById('new-post-name')?.value.trim();
  const type = document.getElementById('new-post-type')?.value || 'dummy';
  const lat = parseFloat(document.getElementById('new-post-lat')?.value || -6.42);
  const lon = parseFloat(document.getElementById('new-post-lon')?.value || 106.73);
  const d0 = parseFloat(document.getElementById('new-post-d0')?.value || 150.0);

  const autoFluc = document.getElementById('new-post-autofluc')?.checked ?? true;
  const water = parseFloat(document.getElementById('new-post-water')?.value || 15.0);
  const rain = parseFloat(document.getElementById('new-post-rain')?.value || 5.0);
  const temp = parseFloat(document.getElementById('new-post-temp')?.value || 28.0);
  const hum = parseFloat(document.getElementById('new-post-hum')?.value || 70.0);

  const payload = {
    device_id: devId,
    name: name,
    type: type,
    lat: lat,
    lon: lon,
    d0: d0,
    status: 'AMAN',
    dummy_config: {
      tinggi_air: water,
      hujan_persen: rain,
      suhu: temp,
      kelembapan: hum,
      auto_fluctuate: autoFluc
    }
  };

  try {
    const resp = await authFetch('/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const res = await resp.json();
    if (res.ok) {
      showToast('Pos Berhasil Didaftarkan', `Pos ${devId} (${name}) aktif dalam sistem.`, 'success');
      closeAddPostModal();
      document.getElementById('form-add-post')?.reset();

      state.selectedPost = devId;
      renderSettingsPostsManagement();
      updateStationStrip();
      updateDashboardHero();
    } else {
      showToast('Gagal Menambah Pos', String(res.detail || 'Error'), 'danger');
    }
  } catch (e) {
    showToast('Error', 'Gagal menambah pos: ' + e, 'danger');
  }
}

// Fetch and Setup Settings Panel
async function fetchSettings() {
  try {
    const resp = await authFetch('/api/v1/config');
    const cfg = await resp.json();

    state.apiKey = cfg.api_key;
    state.thresholds = cfg.thresholds;

    const elKey = document.getElementById('setting-api-key');
    if (elKey) elKey.value = cfg.api_key || '';

    const elThWaspada = document.getElementById('setting-th-waspada');
    const elThBahaya = document.getElementById('setting-th-bahaya');
    const elThRain = document.getElementById('setting-th-rain');
    const elThD0 = document.getElementById('setting-th-d0');

    if (elThWaspada) elThWaspada.value = cfg.thresholds?.batas_waspada || 30.0;
    if (elThBahaya) elThBahaya.value = cfg.thresholds?.batas_bahaya || 60.0;
    if (elThRain) elThRain.value = cfg.thresholds?.batas_siaga_hujan || 20.0;
    if (elThD0) elThD0.value = cfg.thresholds?.sensor_height_d0 || 150.0;

    updateFirmwareSnippetUI();
    initWebSerialSupport();
  } catch (e) {
    console.error('[Settings] Error:', e);
  }
}

// Save Thresholds
async function saveThresholds(event) {
  if (event) event.preventDefault();
  const waspada = parseFloat(document.getElementById('setting-th-waspada')?.value);
  const bahaya = parseFloat(document.getElementById('setting-th-bahaya')?.value);
  const rain = parseFloat(document.getElementById('setting-th-rain')?.value);
  const d0 = parseFloat(document.getElementById('setting-th-d0')?.value);

  try {
    const resp = await authFetch('/api/v1/config/thresholds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        batas_waspada: waspada,
        batas_bahaya: bahaya,
        batas_siaga_hujan: rain,
        sensor_height_d0: d0
      })
    });
    const res = await resp.json();
    if (res.ok) {
      state.thresholds = res.thresholds;
      showToast('Ambang Batas Tersimpan', 'Ambang batas banjir berhasil disinkronkan ke seluruh sistem.', 'success');
    }
  } catch (e) {
    showToast('Gagal Menyimpan', String(e), 'danger');
  }
}

// Regenerate API Key
async function regenerateApiKey() {
  if (!confirm('Peringatan: Regenerasi API Key akan memutuskan koneksi ESP32 hingga firmware diperbarui. Lanjutkan?')) {
    return;
  }
  try {
    const resp = await authFetch('/api/v1/config/regenerate-key', { method: 'POST' });
    const res = await resp.json();
    if (res.ok) {
      state.apiKey = res.api_key;
      const el = document.getElementById('setting-api-key');
      if (el) el.value = res.api_key;
      updateFirmwareSnippetUI();
      showToast('API Key Baru', 'API Key baru berhasil dibuat: ' + res.api_key, 'warning');
    }
  } catch (e) {
    showToast('Gagal Regenerasi Key', String(e), 'danger');
  }
}

function copyApiKey() {
  const el = document.getElementById('setting-api-key');
  if (el) {
    navigator.clipboard.writeText(el.value).then(() => {
      showToast('Tersalin', 'API Key rahasia disalin ke clipboard.', 'success');
    });
  }
}

// ==========================================
// FIRMWARE SNIPPET & API TESTING
// ==========================================

function updateFirmwareSnippetUI() {
  const urlEl = document.getElementById('firmware-server-url');
  const keyEl = document.getElementById('firmware-api-key');
  if (urlEl) {
    urlEl.textContent = `${window.location.origin}/api/v1/telemetry`;
  }
  if (keyEl) {
    keyEl.textContent = state.apiKey || window.API_KEY || '{{ api_key }}';
  }
}

function copyFirmwareSnippet() {
  const block = document.getElementById('firmware-code-block');
  if (block) {
    navigator.clipboard.writeText(block.textContent.trim()).then(() => {
      showToast('Cuplikan Tersalin', 'Kode inisialisasi ESP32 disalin ke clipboard.', 'success');
    });
  }
}

async function testSendTelemetryPacket() {
  const btn = document.getElementById('btn-test-api-telemetry');
  const resBox = document.getElementById('test-api-result-box');
  const apiKey = state.apiKey || window.API_KEY;

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="animate-spin inline-block mr-1">⏳</span> Menguji...`;
  }

  const payload = {
    device_id: "POS-01",
    suhu: 29.5,
    kelembapan: 72.0,
    hujan_persen: 0.0,
    hujan_valid: true,
    tinggi_air: 18.5,
    d0: 150.0,
    status: "AMAN"
  };

  const startTime = performance.now();
  try {
    const resp = await fetch('/api/v1/telemetry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey
      },
      body: JSON.stringify(payload)
    });
    const latency = Math.round(performance.now() - startTime);
    const data = await resp.json();

    if (resp.ok && data.ok) {
      showToast('Endpoint API Aktif', `Paket POS-01 diterima (${latency}ms, status: ${data.status || 'AMAN'}).`, 'success');
      if (resBox) {
        resBox.classList.remove('hidden');
        resBox.innerHTML = `
          <div class="flex items-center justify-between text-emerald-400 font-bold mb-1">
            <span class="flex items-center space-x-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>HTTP ${resp.status} OK (${latency}ms)</span>
            </span>
            <span class="text-[10px] text-slate-400 font-normal">Railway Cloud Telemetry API</span>
          </div>
          <div class="text-slate-300 text-[11px] font-mono break-all leading-relaxed">
            Response: ${JSON.stringify(data)}
          </div>
          <div class="text-[10px] text-emerald-400/90 pt-1">
            Status POS-01 di Dashboard otomatis terbarui menjadi ONLINE.
          </div>
        `;
      }
    } else {
      const err = data.detail || resp.statusText || 'Gagal mengirim paket';
      showToast('API Ditolak', `Server menolak paket: ${err}`, 'danger');
      if (resBox) {
        resBox.classList.remove('hidden');
        resBox.innerHTML = `
          <div class="text-red-400 font-bold mb-1">HTTP ${resp.status} Error (${latency}ms)</div>
          <div class="text-slate-300 text-[11px] font-mono">${escapeHtml(err)}</div>
        `;
      }
    }
  } catch (err) {
    showToast('Koneksi Gagal', String(err.message || err), 'danger');
    if (resBox) {
      resBox.classList.remove('hidden');
      resBox.innerHTML = `<div class="text-red-400 font-bold">Network Error: ${escapeHtml(String(err.message || err))}</div>`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i data-lucide="send" class="w-3.5 h-3.5 stroke-[2]"></i><span>Tes Endpoint API POS-01</span>`;
      lucide.createIcons({ root: btn });
    }
  }
}

// ==========================================
// WEB SERIAL API BRIDGE & LIVE SERIAL MONITOR
// ==========================================

let webSerialPort = null;
let webSerialReader = null;
let webSerialReadableClosed = null;
let webSerialKeepReading = false;
let webSerialBuffer = '';

function initWebSerialSupport() {
  const note = document.getElementById('serial-unsupported-note');
  const btnConnect = document.getElementById('btn-serial-connect');
  if (!('serial' in navigator)) {
    if (note) note.classList.remove('hidden');
    if (btnConnect) {
      btnConnect.disabled = true;
      btnConnect.classList.add('opacity-50', 'cursor-not-allowed');
    }
  } else {
    if (note) note.classList.add('hidden');
    if (btnConnect) {
      btnConnect.disabled = false;
      btnConnect.classList.remove('opacity-50', 'cursor-not-allowed');
    }
  }
}

function updateSerialBridgeUI(connected) {
  const dot = document.getElementById('serial-status-dot');
  const text = document.getElementById('serial-status-text');
  const badge = document.getElementById('serial-bridge-status');
  const btnConn = document.getElementById('btn-serial-connect');
  const btnDisconn = document.getElementById('btn-serial-disconnect');

  if (connected) {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse';
    if (text) text.textContent = 'TERHUBUNG (115200 Baud)';
    if (badge) badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center space-x-1.5';
    if (btnConn) btnConn.disabled = true;
    if (btnDisconn) btnDisconn.disabled = false;
  } else {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-500';
    if (text) text.textContent = 'TERPUTUS';
    if (badge) badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-slate-400 border border-white/10 flex items-center space-x-1.5';
    if (btnConn) btnConn.disabled = false;
    if (btnDisconn) btnDisconn.disabled = true;
  }
}

function appendSerialLog(msg, type = 'raw') {
  const terminal = document.getElementById('serial-terminal-output');
  if (!terminal) return;

  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];

  let formatted = '';
  if (type === 'success') {
    formatted = `\n[${timeStr}] ✔ ${msg}`;
  } else if (type === 'error') {
    formatted = `\n[${timeStr}] ✖ ${msg}`;
  } else if (type === 'info') {
    formatted = `\n[${timeStr}] ℹ ${msg}`;
  } else {
    formatted = msg;
  }

  terminal.textContent += formatted;

  // Max 500 lines to prevent memory bloat
  const lines = terminal.textContent.split('\n');
  if (lines.length > 500) {
    terminal.textContent = lines.slice(-400).join('\n');
  }

  terminal.scrollTop = terminal.scrollHeight;
}

function clearSerialMonitor() {
  const terminal = document.getElementById('serial-terminal-output');
  if (terminal) {
    terminal.textContent = '[Sistem] Live Serial Monitor dibersihkan.\n';
  }
}

async function connectWebSerial() {
  if (!('serial' in navigator)) {
    showToast('Tidak Didukung', 'Web Serial API membutuhkan browser Chrome atau Edge di Desktop/Laptop.', 'warning');
    return;
  }

  try {
    webSerialPort = await navigator.serial.requestPort();
    await webSerialPort.open({ baudRate: 115200 });

    webSerialKeepReading = true;
    updateSerialBridgeUI(true);
    appendSerialLog('=== ESP32 USB Terhubung via Web Serial (115200 Baud) ===\n', 'info');
    showToast('USB Terhubung', 'ESP32 berhasil terhubung. Data serial otomatis diteruskan ke server.', 'success');

    readWebSerialLoop();
  } catch (err) {
    console.error('[WebSerial] Connection failed:', err);
    if (err.name !== 'NotFoundError') {
      showToast('Koneksi USB Gagal', String(err.message || err), 'danger');
      appendSerialLog(`[Koneksi Gagal: ${err.message || err}]\n`, 'error');
    }
    updateSerialBridgeUI(false);
  }
}

async function disconnectWebSerial() {
  webSerialKeepReading = false;
  if (webSerialReader) {
    try {
      await webSerialReader.cancel();
    } catch (e) {}
  }
  if (webSerialReadableClosed) {
    try {
      await webSerialReadableClosed;
    } catch (e) {}
  }
  if (webSerialPort) {
    try {
      await webSerialPort.close();
    } catch (e) {}
    webSerialPort = null;
  }
  updateSerialBridgeUI(false);
  appendSerialLog('\n=== Port USB ESP32 Diputuskan ===\n', 'info');
  showToast('USB Diputuskan', 'Koneksi serial ke ESP32 telah diputus.', 'info');
}

async function readWebSerialLoop() {
  const textDecoder = new TextDecoderStream();
  webSerialReadableClosed = webSerialPort.readable.pipeTo(textDecoder.writable);
  webSerialReader = textDecoder.readable.getReader();

  try {
    while (webSerialKeepReading) {
      const { value, done } = await webSerialReader.read();
      if (done) break;
      if (value) {
        processIncomingSerialChunk(value);
      }
    }
  } catch (err) {
    if (webSerialKeepReading) {
      console.warn('[WebSerial] Read loop error:', err);
      appendSerialLog(`\n[Serial Error: ${err.message || err}]\n`, 'error');
    }
  } finally {
    try {
      webSerialReader.releaseLock();
    } catch (e) {}
  }
}

function processIncomingSerialChunk(chunk) {
  webSerialBuffer += chunk;
  const lines = webSerialBuffer.split(/\r?\n/);
  // Keep the last partial line in the buffer
  webSerialBuffer = lines.pop() || '';

  lines.forEach(line => {
    const trimmed = line.trim();
    if (!trimmed) return;

    appendSerialLog(trimmed + '\n');

    // Auto-detect JSON telemetry packet containing "device_id"
    if (trimmed.includes('device_id')) {
      const match = trimmed.match(/\{.*"device_id".*\}/);
      if (match) {
        try {
          const telemetryObj = JSON.parse(match[0]);
          forwardSerialTelemetryToServer(telemetryObj);
        } catch (parseErr) {
          console.debug('[WebSerial] Partial JSON ignored:', trimmed);
        }
      }
    }
  });
}

async function forwardSerialTelemetryToServer(telemetryObj) {
  try {
    const apiKey = state.apiKey || window.API_KEY;
    const resp = await fetch('/api/v1/telemetry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey
      },
      body: JSON.stringify(telemetryObj)
    });
    const res = await resp.json();
    if (resp.ok && res.ok) {
      appendSerialLog(`[Bridge Cloud] Diteruskan ke Railway -> ${telemetryObj.device_id || 'POS-01'} ONLINE (${res.status || 'OK'})\n`, 'success');
    } else {
      appendSerialLog(`[Bridge Cloud] Ditolak server: ${res.detail || resp.statusText}\n`, 'error');
    }
  } catch (netErr) {
    appendSerialLog(`[Bridge Cloud] Network error: ${netErr.message}\n`, 'error');
  }
}

// ==========================================
// WEB PUSH NOTIFICATIONS & SERVICE WORKER
// ==========================================

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/\-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Silently re-sync existing browser PushSubscription to server (e.g. after Railway SQLite reset/redeploy)
async function autoSyncPushSubscription(registration = null) {
  if (
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  try {
    const reg = registration || await navigator.serviceWorker.ready;
    if (!reg || !reg.pushManager) return false;

    const subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      state.isPushSubscribed = false;
      updatePushSubscriptionUI(false, 'Belum Berlangganan');
      return false;
    }

    state.isPushSubscribed = true;
    state.pushSubscription = subscription;
    updatePushSubscriptionUI(true, 'Aktif Terdaftar');

    await fetch('/api/v1/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(subscription.toJSON())
    });
    console.log('[PWA] Push subscription auto-synced silently to backend.');
    return true;
  } catch (syncErr) {
    console.warn('[PWA] Silent push auto-sync error:', syncErr);
    return false;
  }
}

async function initServiceWorkerAndPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    console.warn('[PWA] Push Notifications not supported in this browser context.');
    updatePushSubscriptionUI(false, 'Tidak Didukung');
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    console.log('[PWA] Service Worker registered with scope:', registration.scope);

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'ALARM_SILENCED') {
        siren.stop();
        triggerEmergencyOverlay(false);
      } else if (event.data?.type === 'TRIGGER_ALARM_OVERLAY') {
        triggerEmergencyOverlay(true);
      }
    });

    const synced = await autoSyncPushSubscription(registration);
    if (!synced) {
      const sub = await registration.pushManager.getSubscription();
      if (sub) {
        state.isPushSubscribed = true;
        state.pushSubscription = sub;
        updatePushSubscriptionUI(true, 'Aktif Terdaftar');
      } else {
        state.isPushSubscribed = false;
        updatePushSubscriptionUI(false, 'Belum Berlangganan');
      }
    }
  } catch (e) {
    console.warn('[PWA] Service Worker registration failed:', e);
    if (!window.isSecureContext) {
      updatePushSubscriptionUI(false, 'Fallback Local HTTP');
    } else {
      updatePushSubscriptionUI(false, 'Gagal: ' + (e.message || 'Error'));
    }
  }
}

async function subscribePushNotification() {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) {
    showToast('Tidak Didukung', 'Browser ini tidak mendukung Service Worker / Push Notification.', 'warning');
    return;
  }

  // 1. Explicitly request Notification permission FIRST so native browser popup is triggered
  let permission;
  try {
    permission = await Notification.requestPermission();
  } catch (permErr) {
    console.warn('[Push] Error requesting Notification permission:', permErr);
    permission = Notification.permission;
  }

  if (permission === 'denied') {
    showToast('Izin Ditolak', 'Izin notifikasi diblokir oleh browser. Silakan aktifkan izin notifikasi di setelan situs untuk menerima peringatan.', 'warning', 6000);
    updatePushSubscriptionUI(false, 'Izin Ditolak');
    return;
  }

  if (permission === 'default') {
    showToast('Izin Belum Diberikan', 'Silakan pilih "Izinkan" saat browser meminta izin untuk mengaktifkan notifikasi.', 'info');
    return;
  }

  if (permission !== 'granted') {
    return;
  }

  // 2. Perform Service Worker Subscription with VAPID Key (auto-renew if key changed)
  try {
    const registration = await navigator.serviceWorker.ready;
    let vapidKey = state.vapidPublicKey;

    if (!vapidKey) {
      const vResp = await fetch('/api/v1/vapid-public-key');
      const vData = await vResp.json();
      vapidKey = vData.public_key;
      state.vapidPublicKey = vapidKey;
    }

    const convertedVapidKey = urlBase64ToUint8Array(vapidKey);
    let subscription = null;
    const existingSub = await registration.pushManager.getSubscription();

    if (existingSub) {
      try {
        // Try subscribing with current VAPID key
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey
        });
      } catch (keyMismatchErr) {
        console.warn('[Push] Existing subscription key mismatch or error, unsubscribing first...', keyMismatchErr);
        try {
          await existingSub.unsubscribe();
        } catch (unsubErr) {
          console.warn('[Push] Unsubscribe old sub error:', unsubErr);
        }
        // Resubscribe cleanly with latest VAPID key
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey
        });
      }
    } else {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey
      });
    }

    const resp = await fetch('/api/v1/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(subscription.toJSON())
    });

    const res = await resp.json();
    if (res.ok) {
      state.isPushSubscribed = true;
      state.pushSubscription = subscription;
      updatePushSubscriptionUI(true, 'Aktif Terdaftar');
      showToast('Push Aktif', 'PWA berhasil berlangganan notifikasi layar kunci & sirine darurat!', 'success');
    } else {
      throw new Error(res.detail || 'Gagal menyimpan subscription ke server.');
    }
  } catch (e) {
    console.error('[Push] Subscription failed:', e);
    showToast('Gagal Berlangganan', 'Gagal mendaftarkan push: ' + (e.message || e), 'danger');
    if (!window.isSecureContext) {
      updatePushSubscriptionUI(false, 'Fallback Local HTTP');
    } else {
      updatePushSubscriptionUI(false, 'Gagal: ' + (e.message || 'Error'));
    }
  }
}

async function sendTestPush() {
  try {
    // 1. Check whether active subscription exists; if yes sync to server, if not trigger subscription
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        showToast('Mendaftarkan Perangkat', 'Meminta izin & mendaftarkan push browser...', 'info');
        await subscribePushNotification();
        sub = await reg.pushManager.getSubscription();
      } else {
        // Auto-sync existing subscription to server before triggering test push
        try {
          await fetch('/api/v1/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sub.toJSON())
          });
        } catch (syncErr) {
          console.warn('[Push] Auto-sync before test-push error:', syncErr);
        }
      }
    }

    // 2. Trigger test-push on backend
    const resp = await authFetch('/api/v1/test-push', { method: 'POST' });
    const res = await resp.json();

    if (resp.ok && res.ok) {
      showToast('Uji Push Terkirim', res.message || `Notifikasi berhasil dikirim (${res.sent_count || 1} perangkat).`, 'success');
    } else {
      const errMsg = res.detail || res.message || 'Gagal mengirim push dari server.';
      showToast('Uji Push Gagal', errMsg, 'warning', 6000);

      // Fallback: show local notification via Service Worker if permission granted
      if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification('Uji Push (Fallback Lokal)', {
            body: 'Server push: ' + errMsg + '. Notifikasi ditampilkan via Service Worker.',
            icon: '/static/favicon.svg',
            badge: '/static/favicon.svg',
            tag: 'test-push-fallback',
            vibrate: [200, 100, 200]
          });
        } catch (swErr) {
          console.warn('[Push] Local notification fallback error:', swErr);
        }
      }
    }
  } catch (e) {
    console.error('[Push] Test push error:', e);
    showToast('Uji Push Gagal', 'Gagal mengirim test push: ' + (e.message || e), 'danger');

    // Fallback: show local notification via Service Worker if permission granted
    if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification('FloodPing: Uji Coba Peringatan', {
          body: 'Sistem peringatan dini aktif di perangkat Anda (Mode Fallback Lokal).',
          icon: '/static/favicon.svg',
          badge: '/static/favicon.svg',
          tag: 'test-push-local',
          vibrate: [200, 100, 200]
        });
      } catch (swErr) {
        console.warn('[Push] Local notification fallback error:', swErr);
      }
    }
  }
}

function updatePushSubscriptionUI(isSubscribed, label) {
  const badge = document.getElementById('push-status-badge');
  const btn = document.getElementById('btn-push-toggle');
  if (badge) {
    badge.textContent = label;
    badge.className = isSubscribed
      ? 'px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
      : 'px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-800 text-slate-400 border border-white/10';
  }
  if (btn) {
    const btnText = isSubscribed ? 'Perbarui Izin Push' : 'Aktifkan Push Notification';
    btn.innerHTML = `<i data-lucide="bell" class="w-4 h-4 stroke-[1.75]"></i><span>${btnText}</span>`;
    lucide.createIcons({ root: btn });
  }

  // Drawer push button & label sync
  const drawerPushStatus = document.getElementById('drawer-push-status');
  const drawerPushBtnText = document.getElementById('drawer-push-btn-text');
  if (drawerPushStatus) {
    drawerPushStatus.textContent = label;
    drawerPushStatus.className = isSubscribed ? 'text-[10px] font-bold text-emerald-400' : 'text-[10px] font-bold text-slate-400';
  }
  if (drawerPushBtnText) {
    drawerPushBtnText.textContent = isSubscribed ? 'Perbarui Izin Notifikasi' : 'Aktifkan Notifikasi';
  }

  // Header Bell Icon & Dot sync (SAFE FOR SVG: uses setAttribute instead of .className)
  const headerBell = document.getElementById('header-bell-icon');
  const headerBellDot = document.getElementById('header-bell-dot');
  const btnHeaderNotif = document.getElementById('btn-header-notif');
  if (headerBell) {
    headerBell.setAttribute('class', isSubscribed ? 'w-4 h-4 text-emerald-400 stroke-[1.75]' : 'w-4 h-4 text-slate-400 stroke-[1.75]');
  }
  if (headerBellDot) {
    headerBellDot.className = isSubscribed
      ? 'absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
      : 'absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-slate-500';
  }
  if (btnHeaderNotif) {
    btnHeaderNotif.setAttribute('title', isSubscribed ? 'Notifikasi Web Push: Aktif' : 'Klik untuk Aktifkan Notifikasi Web Push');
  }
}

// ==========================================
// QUICK COMMAND PALETTE CONTROLLER (Ctrl + K)
// ==========================================

const COMMAND_REGISTRY = [
  // Navigation
  {
    id: 'nav-dashboard',
    title: 'Buka Dashboard',
    subtitle: 'Lihat telemetri live, grafik & ringkasan hidrologi',
    icon: 'layout-dashboard',
    category: 'Navigasi',
    action: () => switchView('dashboard')
  },
  {
    id: 'nav-posts',
    title: 'Daftar Pos Terdaftar',
    subtitle: 'Pantau seluruh stasiun sensor & status jaringan',
    icon: 'radio-tower',
    category: 'Navigasi',
    action: () => switchView('posts')
  },
  {
    id: 'nav-log',
    title: 'Log & Riwayat Telemetri',
    subtitle: 'Tabel dan kartu rekaman data historis',
    icon: 'table',
    category: 'Navigasi',
    action: () => switchView('log')
  },
  {
    id: 'nav-settings',
    title: 'Buka Pengaturan',
    subtitle: 'Kelola pos, sensor, kalibrasi D0 & audit log',
    icon: 'sliders',
    category: 'Navigasi',
    action: () => switchView('settings')
  },
  // Quick Stations
  {
    id: 'pos-1',
    title: 'Pilih Pos 1 — Witana Harja',
    subtitle: 'POS-01 • Pamulang Barat (Sensor Hardware)',
    icon: 'radio',
    category: 'Stasiun',
    action: () => { switchView('dashboard'); selectPost('POS-01'); }
  },
  {
    id: 'pos-2',
    title: 'Pilih Pos 2 — Kampus Pusat',
    subtitle: 'POS-02 • Pamulang Barat (Stasiun Pendukung)',
    icon: 'radio',
    category: 'Stasiun',
    action: () => { switchView('dashboard'); selectPost('POS-02'); }
  },
  {
    id: 'pos-3',
    title: 'Pilih Pos 3 — Buaran / Viktor',
    subtitle: 'POS-03 • Hilir Drainase Pamulang',
    icon: 'radio',
    category: 'Stasiun',
    action: () => { switchView('dashboard'); selectPost('POS-03'); }
  },
  // Actions & Controls
  {
    id: 'act-csv',
    title: 'Download CSV Telemetri',
    subtitle: 'Ekspor rekaman data telemetri format spreadsheet',
    icon: 'download',
    category: 'Aksi',
    action: () => downloadCsv()
  },
  {
    id: 'act-test-push',
    title: 'Tes Notifikasi Web Push',
    subtitle: 'Kirim broadcast notifikasi uji coba ke browser',
    icon: 'bell-ring',
    category: 'Aksi',
    action: () => sendTestPush()
  },
  {
    id: 'act-simulate-alarm',
    title: 'Uji Peringatan Bahaya (Alarm)',
    subtitle: 'Tampilkan overlay darurat visual status BAHAYA',
    icon: 'siren',
    category: 'Aksi',
    action: () => triggerEmergencyOverlay(true)
  },
  {
    id: 'act-toggle-map',
    title: 'Ganti Tampilan Peta Radar / Satelit',
    subtitle: 'Beralih antara peta gelap dan citra satelit Esri',
    icon: 'map',
    category: 'Tampilan',
    action: () => {
      const mode = (state.mapTileMode === 'satellite') ? 'dark' : 'satellite';
      setMapTileMode(mode);
    }
  },
  {
    id: 'act-login',
    title: 'Buka Modal Login Operator',
    subtitle: 'Masuk dengan kredensial untuk membuka fitur operator',
    icon: 'lock',
    category: 'Keamanan',
    action: () => openLoginModal()
  },
  {
    id: 'act-web-serial',
    title: 'Buka Web Serial Monitor',
    subtitle: 'Hubungkan ESP32 langsung via USB di browser Chrome/Edge',
    icon: 'cpu',
    category: 'Hardware',
    action: () => {
      switchView('settings');
      switchSettingsTab('hardware');
    }
  }
];

let cmdPaletteSelectedIndex = 0;
let filteredCommands = [];

function openCommandPalette() {
  const modal = document.getElementById('command-palette-modal');
  const input = document.getElementById('cmd-palette-input');
  if (!modal) return;
  modal.classList.remove('hidden');
  cmdPaletteSelectedIndex = 0;
  if (input) {
    input.value = '';
    renderCommandPaletteList('');
    setTimeout(() => input.focus(), 50);
  } else {
    renderCommandPaletteList('');
  }
}

function closeCommandPalette() {
  const modal = document.getElementById('command-palette-modal');
  if (!modal) return;
  modal.classList.add('hidden');
}

function toggleCommandPalette() {
  const modal = document.getElementById('command-palette-modal');
  if (!modal) return;
  if (modal.classList.contains('hidden')) {
    openCommandPalette();
  } else {
    closeCommandPalette();
  }
}

function handleCommandPaletteBackdrop(event) {
  if (event.target.id === 'command-palette-modal') {
    closeCommandPalette();
  }
}

function renderCommandPaletteList(query = '') {
  const listContainer = document.getElementById('cmd-palette-list');
  if (!listContainer) return;

  const q = (query || '').toLowerCase().trim();
  filteredCommands = COMMAND_REGISTRY.filter(cmd => {
    if (!q) return true;
    return cmd.title.toLowerCase().includes(q) ||
           cmd.subtitle.toLowerCase().includes(q) ||
           cmd.category.toLowerCase().includes(q);
  });

  if (filteredCommands.length === 0) {
    listContainer.innerHTML = `
      <div class="p-6 text-center text-slate-500 text-xs">
        Tidak ada perintah yang sesuai dengan "<strong>${escapeHtml(query)}</strong>".
      </div>
    `;
    return;
  }

  if (cmdPaletteSelectedIndex >= filteredCommands.length) {
    cmdPaletteSelectedIndex = 0;
  }

  let html = '';
  filteredCommands.forEach((cmd, idx) => {
    const isSelected = idx === cmdPaletteSelectedIndex;
    html += `
      <div onclick="executeCommand(${idx})" 
           class="flex items-center justify-between p-3 rounded-xl cursor-pointer transition-all ${isSelected ? 'bg-cyan-500/20 border border-cyan-500/40 text-white' : 'hover:bg-slate-800/50 text-slate-300 border border-transparent'}">
        <div class="flex items-center space-x-3 min-w-0">
          <div class="p-2 rounded-lg ${isSelected ? 'bg-cyan-500/30 text-cyan-300' : 'bg-slate-900 text-slate-400'} shrink-0">
            <i data-lucide="${cmd.icon}" class="w-4 h-4 stroke-[1.75]"></i>
          </div>
          <div class="min-w-0">
            <div class="text-xs font-bold truncate flex items-center space-x-2">
              <span>${escapeHtml(cmd.title)}</span>
              <span class="text-[9px] font-mono px-1.5 py-0.5 rounded ${isSelected ? 'bg-cyan-500/30 text-cyan-200' : 'bg-slate-800 text-slate-500'}">${escapeHtml(cmd.category)}</span>
            </div>
            <div class="text-[11px] text-slate-400 truncate">${escapeHtml(cmd.subtitle)}</div>
          </div>
        </div>
        <kbd class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 text-slate-500 shrink-0 hidden sm:inline-block">ENTER</kbd>
      </div>
    `;
  });

  listContainer.innerHTML = html;
  lucide.createIcons({ root: listContainer });
}

function executeCommand(index) {
  if (index >= 0 && index < filteredCommands.length) {
    const cmd = filteredCommands[index];
    closeCommandPalette();
    try {
      cmd.action();
    } catch (e) {
      console.error('[CommandPalette] Error executing command:', e);
    }
  }
}

function initCommandPaletteListeners() {
  const input = document.getElementById('cmd-palette-input');
  if (input) {
    input.addEventListener('input', (e) => {
      cmdPaletteSelectedIndex = 0;
      renderCommandPaletteList(e.target.value);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filteredCommands.length > 0) {
          cmdPaletteSelectedIndex = (cmdPaletteSelectedIndex + 1) % filteredCommands.length;
          renderCommandPaletteList(input.value);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filteredCommands.length > 0) {
          cmdPaletteSelectedIndex = (cmdPaletteSelectedIndex - 1 + filteredCommands.length) % filteredCommands.length;
          renderCommandPaletteList(input.value);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeCommand(cmdPaletteSelectedIndex);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }

  // Global Keyboard Shortcuts (Ctrl + K / Cmd + K, Esc)
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      toggleCommandPalette();
    } else if (e.key === 'Escape') {
      const modal = document.getElementById('command-palette-modal');
      if (modal && !modal.classList.contains('hidden')) {
        closeCommandPalette();
      }
    }
  });
}

// Live Clock WIB (Command Center Real-time Clock)
function initLiveClockWIB() {
  const el = document.getElementById('clock-wib-text');
  if (!el) return;

  const updateClock = () => {
    try {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).replace(/\./g, ':');
      el.textContent = `${timeStr} WIB`;
    } catch (e) {
      const d = new Date();
      const pad = n => String(n).padStart(2, '0');
      el.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} WIB`;
    }
  };

  updateClock();
  setInterval(updateClock, 1000);
}

// Print Official Telemetry Report (Clean PDF-Ready Layout)
async function printTelemetryReport() {
  let logsToPrint = state.currentLogs || [];
  if (!logsToPrint || logsToPrint.length === 0) {
    try {
      const resp = await fetch('/api/v1/logs?limit=30');
      logsToPrint = await resp.json();
    } catch (e) {
      logsToPrint = [];
    }
  }
  logsToPrint = logsToPrint.slice(0, 30);

  const now = new Date();
  const printTimeStr = now.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }) + ', ' + now.toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).replace(/\./g, ':') + ' WIB';

  const postsList = Object.keys(state.posts).map(pid => {
    const p = state.posts[pid] || {};
    const t = state.telemetry[pid] || {};
    const isOnline = p.is_online !== undefined ? p.is_online : false;
    const st = t.status || (isOnline ? 'AMAN' : 'OFFLINE');
    const water = t.tinggi_air !== undefined ? `${Number(t.tinggi_air).toFixed(1)} cm` : '--';
    const rain = t.hujan_persen !== undefined ? `${Number(t.hujan_persen).toFixed(0)}%` : '--';
    const d0 = p.d0 || 150;
    return `
      <tr>
        <td style="padding: 8px 10px; font-weight: bold; border-bottom: 1px solid #e2e8f0;">${escapeHtml(pid)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(p.name || pid)}<br><small style="color: #64748b;">D0: ${d0} cm | Lat: ${p.latitude || '--'}, Lon: ${p.longitude || '--'}</small></td>
        <td style="padding: 8px 10px; font-weight: bold; border-bottom: 1px solid #e2e8f0;">
          <span style="display: inline-block; padding: 2px 8px; border-radius: 9999px; font-size: 11px; font-weight: bold; ${
            st === 'BAHAYA' ? 'background: #fee2e2; color: #dc2626; border: 1px solid #f87171;' :
            st === 'WASPADA' ? 'background: #fef3c7; color: #d97706; border: 1px solid #fbbf24;' :
            st === 'SIAGA' ? 'background: #dbeafe; color: #2563eb; border: 1px solid #60a5fa;' :
            'background: #dcfce7; color: #16a34a; border: 1px solid #86efac;'
          }">${st}</span>
        </td>
        <td style="padding: 8px 10px; font-family: monospace; border-bottom: 1px solid #e2e8f0;">${water}</td>
        <td style="padding: 8px 10px; font-family: monospace; border-bottom: 1px solid #e2e8f0;">${rain}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-size: 11px;">${isOnline ? '<span style="color: #16a34a; font-weight: bold;">● ONLINE</span>' : '<span style="color: #64748b;">○ STANDBY</span>'}</td>
      </tr>
    `;
  }).join('');

  const logsRows = logsToPrint.map((l, idx) => {
    const st = l.status || 'AMAN';
    return `
      <tr>
        <td style="padding: 6px 8px; font-size: 11px; border-bottom: 1px solid #f1f5f9; text-align: center; color: #64748b;">${idx + 1}</td>
        <td style="padding: 6px 8px; font-size: 11px; font-family: monospace; border-bottom: 1px solid #f1f5f9;">${escapeHtml(l.timestamp || '--')}</td>
        <td style="padding: 6px 8px; font-size: 11px; font-weight: bold; border-bottom: 1px solid #f1f5f9;">${escapeHtml(l.device_id || '--')}</td>
        <td style="padding: 6px 8px; font-size: 11px; font-family: monospace; border-bottom: 1px solid #f1f5f9; font-weight: 600;">${l.tinggi_air !== undefined ? Number(l.tinggi_air).toFixed(1) + ' cm' : '--'}</td>
        <td style="padding: 6px 8px; font-size: 11px; font-family: monospace; border-bottom: 1px solid #f1f5f9;">${l.hujan_persen !== undefined ? Number(l.hujan_persen).toFixed(0) + '%' : '--'}</td>
        <td style="padding: 6px 8px; font-size: 11px; border-bottom: 1px solid #f1f5f9;">${l.suhu ? l.suhu.toFixed(1) + '°C' : '--'} / ${l.kelembapan ? l.kelembapan.toFixed(0) + '%' : '--'}</td>
        <td style="padding: 6px 8px; font-size: 11px; border-bottom: 1px solid #f1f5f9;">
          <span style="font-size: 10px; font-weight: bold; padding: 2px 6px; border-radius: 4px; ${
            st === 'BAHAYA' ? 'background: #fee2e2; color: #b91c1c;' :
            st === 'WASPADA' ? 'background: #fef3c7; color: #b45309;' :
            st === 'SIAGA' ? 'background: #e0f2fe; color: #0369a1;' :
            'background: #f0fdf4; color: #15803d;'
          }">${st}</span>
        </td>
      </tr>
    `;
  }).join('');

  const reportHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Laporan Telemetri — FloodPing-Py Early-Warning</title>
  <style>
    @page { size: A4; margin: 15mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 24px;
      line-height: 1.45;
    }
    .header-box {
      border-bottom: 3px double #0284c7;
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    .header-box h1 {
      margin: 0 0 4px 0;
      font-size: 18px;
      font-weight: 800;
      color: #0369a1;
      letter-spacing: -0.5px;
      text-transform: uppercase;
    }
    .header-box p {
      margin: 0;
      font-size: 11px;
      color: #475569;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 14px;
      margin-bottom: 18px;
      font-size: 11px;
    }
    .meta-item b {
      display: block;
      color: #64748b;
      font-size: 10px;
      text-transform: uppercase;
    }
    h2 {
      font-size: 13px;
      font-weight: 700;
      color: #0f172a;
      margin: 16px 0 8px 0;
      border-left: 3px solid #0284c7;
      padding-left: 8px;
      text-transform: uppercase;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
      font-size: 11px;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-align: left;
      padding: 8px 10px;
      border-top: 1px solid #cbd5e1;
      border-bottom: 2px solid #94a3b8;
      font-size: 10px;
      text-transform: uppercase;
    }
    .signature-grid {
      margin-top: 28px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 30px;
      font-size: 11px;
      page-break-inside: avoid;
    }
    .sig-box {
      border: 1px dashed #cbd5e1;
      border-radius: 6px;
      padding: 14px;
      min-height: 90px;
    }
    .no-print {
      margin-bottom: 16px;
      padding: 10px;
      background: #e0f2fe;
      border: 1px solid #7dd3fc;
      border-radius: 6px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
    }
    .btn-print {
      background: #0284c7;
      color: white;
      border: none;
      padding: 6px 16px;
      border-radius: 4px;
      font-weight: bold;
      cursor: pointer;
    }
    @media print {
      .no-print { display: none; }
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <span>Dokumen Siap Cetak / Simpan sebagai PDF</span>
    <button class="btn-print" onclick="window.print()">Cetak / Save PDF</button>
  </div>

  <div class="header-box">
    <h1>Sistem Pemantauan & Peringatan Dini Banjir IoT (FloodPing-Py)</h1>
    <p>Laporan Resmi Telemetri Hidrologi & Status Siaga Banjir Pamulang, Tangerang Selatan</p>
  </div>

  <div class="meta-grid">
    <div class="meta-item">
      <b>Waktu Cetak Dokumen</b>
      <span>${printTimeStr}</span>
    </div>
    <div class="meta-item">
      <b>Wilayah Pemantauan</b>
      <span>Pamulang, Tangerang Selatan</span>
    </div>
    <div class="meta-item">
      <b>Sistem Akuisisi</b>
      <span>ESP32-C3 Ultra-Low Latency Telemetry</span>
    </div>
  </div>

  <h2>1. Ringkasan Status Terkini Pos Pemantauan</h2>
  <table>
    <thead>
      <tr>
        <th style="width: 10%;">ID Pos</th>
        <th style="width: 38%;">Nama Pos & Lokasi Geografis</th>
        <th style="width: 15%;">Status</th>
        <th style="width: 13%;">Tinggi Air</th>
        <th style="width: 12%;">Hujan</th>
        <th style="width: 12%;">Node IoT</th>
      </tr>
    </thead>
    <tbody>
      ${postsList}
    </tbody>
  </table>

  <h2>2. Log Telemetri Terfilter (Sampel 30 Data Terkini)</h2>
  <table>
    <thead>
      <tr>
        <th style="width: 5%; text-align: center;">No</th>
        <th style="width: 25%;">Waktu (WIB)</th>
        <th style="width: 12%;">ID Pos</th>
        <th style="width: 15%;">Tinggi Air</th>
        <th style="width: 13%;">Sensor Hujan</th>
        <th style="width: 18%;">Suhu & Lembap</th>
        <th style="width: 12%;">Status</th>
      </tr>
    </thead>
    <tbody>
      ${logsRows}
    </tbody>
  </table>

  <div class="signature-grid">
    <div class="sig-box">
      <b>Catatan Lapangan & Petugas Piket:</b>
      <div style="height: 50px;"></div>
      <div style="border-top: 1px dotted #94a3b8; padding-top: 4px; color: #64748b; font-size: 10px;">
        Nama Petugas: .....................................................
      </div>
    </div>
    <div class="sig-box" style="text-align: right;">
      <b>Pengesahan Sistem & Supervisor:</b>
      <div style="height: 50px;"></div>
      <div style="border-top: 1px dotted #94a3b8; padding-top: 4px; color: #64748b; font-size: 10px;">
        Tanggal & Tanda Tangan: ...........................................
      </div>
    </div>
  </div>

  <div style="margin-top: 24px; text-align: center; font-size: 10px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 8px;">
    Dokumen ini dicetak otomatis oleh FloodPing-Py Command Center Engine • Laporan Hidrologi Berbasis IoT
  </div>

  <script>
    window.addEventListener('load', () => {
      setTimeout(() => { window.print(); }, 400);
    });
  </script>
</body>
</html>`;

  const printWin = window.open('', '_blank');
  if (printWin) {
    printWin.document.open();
    printWin.document.write(reportHtml);
    printWin.document.close();
  } else {
    showToast('Pop-up Terblokir', 'Izinkan pop-up browser untuk mencetak atau menyimpan laporan PDF.', 'warning');
  }
}

// Liquid Glass Boot Preloader Dismiss Controller
function dismissPreloader() {
  const preloader = document.getElementById('app-preloader');
  if (!preloader || preloader.dataset.dismissed) return;
  preloader.dataset.dismissed = 'true';
  const statusText = document.getElementById('preloader-status-text');
  if (statusText) {
    statusText.innerHTML = '<span class="text-emerald-400 font-bold">✓ Telemetri Terhubung</span>';
  }
  setTimeout(() => {
    preloader.classList.add('preloader-hidden');
    setTimeout(() => {
      if (preloader.parentNode) {
        preloader.parentNode.removeChild(preloader);
      }
    }, 650);
  }, 280);
}

// Liquid Water Ripple Effect on Click (Apple Liquid Glass Water Aesthetics)
function initWaterRippleEffect() {
  document.addEventListener('click', (e) => {
    // Disable in lite or balanced mode to eliminate GPU strain
    if (state.perfMode === 'lite' || state.perfMode === 'balanced') return;

    const target = e.target.closest('.glass-card, button, .pos-card-clickable, .tactile-btn');
    if (!target) return;

    // Do not trigger ripple on form inputs, selects, textareas, leaflets, or explicit no-ripple
    if (e.target.closest('input, select, textarea, .leaflet-control, .no-ripple')) return;

    const rect = target.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const ripple = document.createElement('span');
    ripple.className = 'water-ripple';
    const size = Math.max(rect.width, rect.height) * 1.4;
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;

    // Ensure the container clips the ripple inside its borders
    const comp = window.getComputedStyle(target);
    if (comp.overflow !== 'hidden') {
      target.style.overflow = 'hidden';
    }
    const prevPos = comp.position;
    if (prevPos === 'static') {
      target.style.position = 'relative';
    }

    target.appendChild(ripple);
    setTimeout(() => {
      ripple.remove();
    }, 650);
  }, { passive: true });
}

let scrollRevealObserver = null;

// Full Staggered Bidirectional Scroll Reveal (Spring Physics & Observer for Scroll Down & Up)
function initScrollReveal() {
  const elements = document.querySelectorAll('.reveal-on-scroll');
  if (!elements || elements.length === 0) return;

  // In lite mode or reduced motion, immediately show all elements without transitions
  if (state.perfMode === 'lite' || !('IntersectionObserver' in window) || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    elements.forEach(el => el.classList.add('is-revealed'));
    return;
  }

  const isMobile = window.innerWidth < 768;
  const isBalanced = state.perfMode === 'balanced';
  const oneWayReveal = isMobile || isBalanced;

  // Stagger siblings automatically if not manually assigned
  elements.forEach(el => {
    if (!el.style.getPropertyValue('--stagger-index')) {
      const parent = el.parentElement;
      if (parent) {
        const siblings = Array.from(parent.querySelectorAll(':scope > .reveal-on-scroll'));
        const idx = siblings.indexOf(el);
        if (idx >= 0) {
          el.style.setProperty('--stagger-index', Math.min(idx, 6));
        }
      }
    }
  });

  if (scrollRevealObserver) {
    try { scrollRevealObserver.disconnect(); } catch (e) {}
    scrollRevealObserver = null;
  }

  scrollRevealObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-revealed');
        if (oneWayReveal) {
          scrollRevealObserver.unobserve(entry.target);
        }
      } else if (!oneWayReveal) {
        const rect = entry.target.getBoundingClientRect();
        const vh = window.innerHeight || document.documentElement.clientHeight;
        if (rect.top > vh || rect.bottom < 0) {
          entry.target.classList.remove('is-revealed');
        }
      }
    });
  }, {
    rootMargin: '0px 0px -30px 0px',
    threshold: 0.05
  });

  elements.forEach(el => {
    if (oneWayReveal && el.classList.contains('is-revealed')) {
      // Already revealed, keep it visible
    } else {
      scrollRevealObserver.observe(el);
    }
  });
}

// ==========================================
// 3-TIER GRAPHICS & PERFORMANCE MODE SYSTEM
// ==========================================

function detectOptimalGraphicsMode() {
  try {
    const isMobile = window.innerWidth < 768 || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const cores = navigator.hardwareConcurrency || 4;
    const memory = navigator.deviceMemory || 4; // in GB

    // Low spec device or battery saver
    if (cores <= 2 || memory <= 2) {
      return 'lite';
    }
    // Mobile or mid-spec device: balanced is best (0% mobile blur glitch)
    if (isMobile || cores <= 4 || memory <= 4) {
      return 'balanced';
    }
    // High spec desktop
    return 'ultra';
  } catch (e) {
    return 'ultra';
  }
}

function getStoredGraphicsMode() {
  const saved = localStorage.getItem('fp_perf_mode');
  if (saved && ['ultra', 'balanced', 'lite'].includes(saved)) {
    return saved;
  }
  return detectOptimalGraphicsMode();
}

function togglePerfMenu(forceClose = false) {
  const dropdown = document.getElementById('header-perf-dropdown');
  if (!dropdown) return;
  if (forceClose || !dropdown.classList.contains('hidden')) {
    dropdown.classList.add('hidden');
  } else {
    dropdown.classList.remove('hidden');
  }
}

function setGraphicsMode(mode, showNotification = true) {
  if (!['ultra', 'balanced', 'lite'].includes(mode)) {
    mode = 'ultra';
  }

  state.perfMode = mode;
  document.body.dataset.perfMode = mode;
  localStorage.setItem('fp_perf_mode', mode);

  // Close header dropdown if open
  togglePerfMenu(true);

  // 1. Update Header UI
  const headerLabel = document.getElementById('header-perf-label');
  const headerIcon = document.getElementById('header-perf-icon');
  if (headerLabel) {
    headerLabel.textContent = mode === 'ultra' ? 'Ultra 120Hz' : mode === 'balanced' ? 'Seimbang 60Hz' : 'Hemat / Kentang';
  }
  if (headerIcon) {
    const iconName = mode === 'ultra' ? 'sparkles' : mode === 'balanced' ? 'gauge' : 'zap-off';
    const iconColor = mode === 'ultra' ? 'text-cyan-400' : mode === 'balanced' ? 'text-emerald-400' : 'text-amber-400';
    headerIcon.setAttribute('data-lucide', iconName);
    headerIcon.setAttribute('class', `w-3.5 h-3.5 ${iconColor} stroke-[1.75]`);
  }

  // Update Header Dropdown active state & checkmarks
  document.querySelectorAll('[data-perf-opt]').forEach(btn => {
    const opt = btn.getAttribute('data-perf-opt');
    const check = btn.querySelector('.perf-check');
    const isSelected = opt === mode;
    if (check) {
      check.classList.toggle('hidden', !isSelected);
    }
    if (isSelected) {
      btn.classList.add('bg-white/10', 'text-white', 'font-bold');
      btn.classList.remove('text-slate-300');
    } else {
      btn.classList.remove('bg-white/10', 'text-white', 'font-bold');
      btn.classList.add('text-slate-300');
    }
  });

  // 2. Update Drawer UI
  const drawerIcon = document.getElementById('drawer-perf-icon');
  const drawerBadge = document.getElementById('drawer-perf-badge');
  if (drawerIcon) {
    const iconName = mode === 'ultra' ? 'sparkles' : mode === 'balanced' ? 'gauge' : 'zap-off';
    const iconColor = mode === 'ultra' ? 'text-cyan-400' : mode === 'balanced' ? 'text-emerald-400' : 'text-amber-400';
    drawerIcon.setAttribute('data-lucide', iconName);
    drawerIcon.setAttribute('class', `w-3.5 h-3.5 ${iconColor}`);
  }
  if (drawerBadge) {
    drawerBadge.textContent = mode === 'ultra' ? 'Ultra' : mode === 'balanced' ? '60Hz' : 'Hemat';
    drawerBadge.className = `text-[10px] px-2 py-0.5 rounded-full font-mono font-bold border ${
      mode === 'ultra' ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' :
      mode === 'balanced' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' :
      'bg-amber-500/15 text-amber-300 border-amber-500/30'
    }`;
  }

  document.querySelectorAll('[data-perf-drawer]').forEach(btn => {
    const opt = btn.getAttribute('data-perf-drawer');
    const isSelected = opt === mode;
    if (isSelected) {
      btn.className = `py-1.5 rounded-lg text-center transition-all font-bold ${
        mode === 'ultra' ? 'bg-cyan-500/20 text-cyan-300 shadow-sm' :
        mode === 'balanced' ? 'bg-emerald-500/20 text-emerald-300 shadow-sm' :
        'bg-amber-500/20 text-amber-300 shadow-sm'
      }`;
    } else {
      btn.className = 'py-1.5 rounded-lg text-center transition-all text-slate-400 hover:text-slate-200';
    }
  });

  // 3. Update Settings Tab UI
  const settingsStatus = document.getElementById('settings-perf-status');
  if (settingsStatus) {
    settingsStatus.textContent = mode === 'ultra' ? 'Ultra (120Hz)' : mode === 'balanced' ? 'Seimbang (60Hz)' : 'Hemat / Kentang';
    settingsStatus.className = `px-2.5 py-1 rounded-full text-xs font-bold font-mono border self-start sm:self-auto ${
      mode === 'ultra' ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30' :
      mode === 'balanced' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
      'bg-amber-500/20 text-amber-300 border-amber-500/30'
    }`;
  }

  document.querySelectorAll('[data-perf-setting]').forEach(card => {
    const opt = card.getAttribute('data-perf-setting');
    const indicator = card.querySelector('.perf-active-indicator');
    const isSelected = opt === mode;
    if (indicator) {
      indicator.classList.toggle('hidden', !isSelected);
    }
    if (isSelected) {
      card.classList.remove('border-white/10', 'bg-slate-950/60');
      if (mode === 'ultra') {
        card.classList.add('border-cyan-500/50', 'bg-cyan-950/30', 'shadow-[0_0_20px_rgba(6,182,212,0.18)]');
      } else if (mode === 'balanced') {
        card.classList.add('border-emerald-500/50', 'bg-emerald-950/30', 'shadow-[0_0_20px_rgba(16,185,129,0.18)]');
      } else {
        card.classList.add('border-amber-500/50', 'bg-amber-950/30', 'shadow-[0_0_20px_rgba(245,158,11,0.18)]');
      }
    } else {
      card.classList.remove(
        'border-cyan-500/50', 'bg-cyan-950/30', 'shadow-[0_0_20px_rgba(6,182,212,0.18)]',
        'border-emerald-500/50', 'bg-emerald-950/30', 'shadow-[0_0_20px_rgba(16,185,129,0.18)]',
        'border-amber-500/50', 'bg-amber-950/30', 'shadow-[0_0_20px_rgba(245,158,11,0.18)]'
      );
      card.classList.add('border-white/10', 'bg-slate-950/60');
    }
  });

  // Chart animation adjustment based on tier
  if (state.chart) {
    if (mode === 'lite') {
      state.chart.options.animation = false;
      state.chart.update('none');
    } else if (mode === 'balanced') {
      state.chart.options.animation = { duration: 250, easing: 'easeOutQuad' };
      state.chart.update();
    } else {
      state.chart.options.animation = { duration: 550, easing: 'easeOutCubic' };
      state.chart.update();
    }
  }

  // Preloader instant dismissal in lite mode
  if (mode === 'lite') {
    dismissPreloader();
  }

  // Refresh scroll reveal
  initScrollReveal();

  // Re-render Lucide icons for replaced elements
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }

  if (showNotification) {
    const titles = {
      ultra: 'Mode Ultra (120Hz) Aktif',
      balanced: 'Mode Seimbang (60Hz) Aktif',
      lite: 'Mode Hemat / Kentang Aktif'
    };
    const messages = {
      ultra: 'Visual Liquid Glass penuh, pendaran air & animasi 120fps.',
      balanced: 'Optimal untuk HP: latar statis, 0% glitch, hemat daya.',
      lite: 'Animasi & blur dinonaktifkan untuk efisiensi baterai & CPU maksimal.'
    };
    showToast(titles[mode], messages[mode], mode === 'lite' ? 'warning' : 'success', 3200);
  }
}

window.setGraphicsMode = setGraphicsMode;
window.togglePerfMenu = togglePerfMenu;

// Live Telemetry Pulse Wave Trigger
function pulseTelemetryWave() {
  const wave = document.getElementById('telemetry-ekg-wave');
  if (!wave) return;
  wave.classList.remove('ekg-pulse-active');
  void wave.offsetWidth;
  wave.classList.add('ekg-pulse-active');
  setTimeout(() => wave.classList.remove('ekg-pulse-active'), 550);
}
window.pulseTelemetryWave = pulseTelemetryWave;

// Window Load Bootstrap
window.addEventListener('DOMContentLoaded', () => {
  // Check active operator auth session on load
  checkAuthStatus();

  // Apply persisted desktop sidebar collapse state
  applySidebarCollapsedState();

  // Liquid Glass Cursor Optical Sheen Tracker (Clean lens sheen without edge-warping 3D tilt)
  document.addEventListener('mousemove', (e) => {
    if (state.perfMode === 'lite') return;
    const card = e.target.closest('.glass-card, .glass-sidebar');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    card.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
    card.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
  }, { passive: true });

  // Navigation event listeners
  document.querySelectorAll('[data-nav-target]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-nav-target');
      switchView(target);
    });
  });

  // Explicitly activate dashboard active pill styling on load
  switchView('dashboard');

  // Initialize Live Clock WIB, Ripple Effect & Scroll Reveal
  initLiveClockWIB();
  initWaterRippleEffect();
  initScrollReveal();

  // Initialize Graphics & Performance Mode (Tier: Ultra 120Hz / Balanced 60Hz / Lite)
  const initialPerfMode = getStoredGraphicsMode();
  setGraphicsMode(initialPerfMode, false);

  // Safety fallback for Preloader dismissal
  setTimeout(dismissPreloader, 850);

  // Initialize Quick Command Palette
  initCommandPaletteListeners();

  // Initialize Station Radar Map
  initOrUpdateStationMap();

  window.addEventListener('resize', () => {
    if (window.floodMap) {
      window.floodMap.invalidateSize();
    }
    syncAllSlidingPills();
  });

  // Re-synchronize sliding pills once fonts and layout metrics are fully computed
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      syncAllSlidingPills();
    });
  }
  window.addEventListener('load', () => {
    syncAllSlidingPills();
  });

  // Initialize dynamic firmware snippet URL & Web Serial support check
  updateFirmwareSnippetUI();
  initWebSerialSupport();

  // Check URL param ?alarm=1
  if (window.location.search.includes('alarm=1')) {
    setTimeout(() => {
      triggerEmergencyOverlay(true);
    }, 600);
  }

  // Connect WebSocket
  connectWebSocket();

  // Init PWA & Push
  initServiceWorkerAndPush();

  // Periodic weather update every 10 min
  setInterval(async () => {
    try {
      const resp = await fetch('/api/v1/weather');
      const w = await resp.json();
      updateWeatherWidget(w);
    } catch (e) {}
  }, 600000);
});
