// Звук уведомлений (перенесён из старой CRM). Браузер разрешает звук только после
// клика или нажатия клавиши, поэтому звук «разблокируется» первым действием на странице.
let ctx = null;
const listeners = new Set();

export function soundOn() { return !!ctx && ctx.state === 'running'; }
export function onSoundChange(fn) { listeners.add(fn); }
const emit = () => listeners.forEach((fn) => fn(soundOn()));

export function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return Promise.resolve();
  if (!ctx) {
    ctx = new Ctx();
    ctx.onstatechange = emit;
    // Safari открывает звук, только если что-то проиграть прямо по клику
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, 22050);
    src.connect(ctx.destination);
    src.start(0);
  }
  const p = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
  return Promise.resolve(p).catch(() => {}).then(emit);
}

for (const type of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(type, unlockAudio, true);

// Три ноты, дважды
export function playChime() {
  if (!ctx) return;
  const ready = ctx.state === 'running' ? Promise.resolve() : Promise.resolve(ctx.resume()).catch(() => {});
  ready.then(() => {
    emit();
    if (ctx.state !== 'running') return;
    const start = ctx.currentTime + 0.05;
    [0, 0.18, 0.36, 1.1, 1.28, 1.46].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = start + offset;
      osc.type = 'triangle';
      osc.frequency.value = [880, 1108.73, 1318.51][i % 3];
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  });
}

// Уведомление браузера (если разрешено), работает и при свёрнутой вкладке
export function browserNotify(title, body, onClick) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, requireInteraction: false });
    n.onclick = () => { window.focus(); onClick && onClick(); n.close(); };
  } catch (e) { /* некоторые мобильные браузеры не поддерживают */ }
}

export function askNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}
