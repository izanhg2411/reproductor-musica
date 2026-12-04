// Iconos SVG propios. Usamos SVG en lugar de caracteres como ⏸ o ⏭ porque iOS
// los dibuja como emojis de colores.

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

const PATHS = {
  play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>',
  prev: '<rect x="5" y="5" width="2.5" height="14" rx="1" fill="currentColor"/><path d="M19 6.2v11.6a1 1 0 0 1-1.5.86L9 13a1.2 1.2 0 0 1 0-2l8.5-5.66A1 1 0 0 1 19 6.2z" fill="currentColor"/>',
  next: '<rect x="16.5" y="5" width="2.5" height="14" rx="1" fill="currentColor"/><path d="M5 6.2v11.6a1 1 0 0 0 1.5.86L15 13a1.2 1.2 0 0 0 0-2L6.5 5.34A1 1 0 0 0 5 6.2z" fill="currentColor"/>',
  shuffle: `<path ${S} d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>`,
  repeat: `<path ${S} d="M17 2l4 4-4 4M3 11V10a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3"/>`,
  repeatOne: `<path ${S} d="M17 2l4 4-4 4M3 11V10a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3"/><path ${S} d="M11 10.5l1.5-1v5"/>`,
  heart: `<path ${S} d="M12 20.5s-7.5-4.6-9.3-9.4A5 5 0 0 1 12 6.6a5 5 0 0 1 9.3 4.5c-1.8 4.8-9.3 9.4-9.3 9.4z"/>`,
  heartFill: '<path fill="currentColor" d="M12 20.5s-7.5-4.6-9.3-9.4A5 5 0 0 1 12 6.6a5 5 0 0 1 9.3 4.5c-1.8 4.8-9.3 9.4-9.3 9.4z"/>',
  queue: `<path ${S} d="M3 6h14M3 12h14M3 18h8"/><path fill="currentColor" d="M15 15v6l5-3z"/>`,
  down: `<path ${S} d="M6 9l6 6 6-6"/>`,
  more: '<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>',
  music: `<path ${S} d="M9 18V5l11-2v13"/><circle ${S} cx="6" cy="18" r="3"/><circle ${S} cx="17" cy="16" r="3"/>`,
  list: `<path ${S} d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1.3" fill="currentColor"/><circle cx="3.5" cy="12" r="1.3" fill="currentColor"/><circle cx="3.5" cy="18" r="1.3" fill="currentColor"/>`,
  storage: `<circle ${S} cx="12" cy="12" r="9"/><path ${S} d="M12 3v9l6.4 6.4"/>`,
  close: `<path ${S} d="M6 6l12 12M18 6 6 18"/>`,
  plus: `<path ${S} d="M12 5v14M5 12h14"/>`,
  search: `<circle ${S} cx="11" cy="11" r="7"/><path ${S} d="M20 20l-3.5-3.5"/>`,
  settings: `<path ${S} d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle ${S} cx="16" cy="7" r="2"/><circle ${S} cx="10" cy="17" r="2"/>`,
  sort: `<path ${S} d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>`,
};

export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || ''}</svg>`;
}

// Rellena los elementos con data-icon="nombre".
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const label = el.dataset.label ? `<span>${el.dataset.label}</span>` : '';
    el.innerHTML = icon(el.dataset.icon) + label;
  }
}
