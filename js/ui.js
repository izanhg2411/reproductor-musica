// Utilidades de interfaz: hoja de acciones, diálogo de texto, avisos y formato.

const $ = (sel) => document.querySelector(sel);

export function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

// Quita tildes y pasa a minúsculas para buscar sin importar acentos.
export function normalize(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// ---------- Aviso breve ----------
let toastTimer = null;
export function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

// ---------- Hoja de acciones ----------
// items: [{ label, danger?, action }]
export function openSheet(title, items) {
  const dlg = $('#sheet');
  $('#sheet-title').textContent = title || '';
  const box = $('#sheet-items');
  box.innerHTML = '';
  for (const item of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sheet-item' + (item.danger ? ' danger' : '');
    b.textContent = item.label;
    b.addEventListener('click', () => {
      dlg.close();
      item.action();
    });
    box.appendChild(b);
  }
  dlg.showModal();
}

export function confirmSheet(title, label) {
  return new Promise((resolve) => {
    const dlg = $('#sheet');
    const onClose = () => { dlg.removeEventListener('close', onClose); setTimeout(() => resolve(false), 0); };
    dlg.addEventListener('close', onClose);
    openSheet(title, [{ label, danger: true, action: () => { dlg.removeEventListener('close', onClose); resolve(true); } }]);
  });
}

// ---------- Pedir un texto ----------
export function askText(title, value = '') {
  return new Promise((resolve) => {
    const dlg = $('#prompt');
    const input = $('#prompt-input');
    $('#prompt-title').textContent = title;
    input.value = value;
    let result = null;
    const form = $('#prompt-form');
    const onSubmit = (e) => {
      e.preventDefault();
      result = input.value.trim() || null;
      dlg.close();
    };
    const onCancel = () => dlg.close();
    const onClose = () => {
      form.removeEventListener('submit', onSubmit);
      $('#prompt-cancel').removeEventListener('click', onCancel);
      dlg.removeEventListener('close', onClose);
      resolve(result);
    };
    form.addEventListener('submit', onSubmit);
    $('#prompt-cancel').addEventListener('click', onCancel);
    dlg.addEventListener('close', onClose);
    dlg.showModal();
    input.focus();
  });
}

export function initDialogs() {
  $('#sheet-cancel').addEventListener('click', () => $('#sheet').close());
  // Tocar fuera de la hoja la cierra.
  for (const dlg of [$('#sheet'), $('#prompt')]) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  }
}
