// Line icons (Lucide, ISC licence) from the sprite in index.html; see tools/build_icons.py.
// They look the same on every phone, unlike emoji and text symbols.
export const icon = (name, cls = '') => `<svg class="i${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
