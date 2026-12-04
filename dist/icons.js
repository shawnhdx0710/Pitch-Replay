const paths = {
  workspace: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M3 9h12"/>',
  library: '<path d="M3 4v16m4-16v16m4-16v16m4-15 5 14"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .3c0 1.8-2.5 2-2.5 4M12 16.5h.01"/>',
  link: '<path d="m9 15 6-6m-4-2 2-2a4 4 0 0 1 6 6l-2 2m-4 4-2 2a4 4 0 0 1-6-6l2-2"/>',
  switch: '<path d="M3 7h16m-4-4 4 4-4 4M21 17H5m4-4-4 4 4 4"/>',
  pitch: '<rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M12 5v14M2 9h4v6H2m20-6h-4v6h4"/>',
  top: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M12 5v14"/><circle cx="12" cy="12" r="2.4"/>',
  camera: '<path d="m3 9 9-5 9 5-9 5-9-5Zm0 0v7l9 5 9-5V9m-9 5v7"/>',
  trail: '<path d="M2 17h6l5-10h8M4 11h4m8 2h4"/>',
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5h4v14H7zm6 0h4v14h-4z" fill="currentColor" stroke="none"/>',
  back: '<path d="M6 5v14m12-14-9 7 9 7Z"/>',next:'<path d="M18 5v14M6 5l9 7-9 7Z"/>',
  loop:'<path d="M4 10a5 5 0 0 1 5-5h8l3 3m0-6v6h-6M20 14a5 5 0 0 1-5 5H7l-3-3m0 6v-6h6"/>',
  inspect:'<circle cx="10" cy="8" r="3"/><path d="M4 19v-2a5 5 0 0 1 5-5h2m6 0v8m-4-4h8"/>',
  ruler:'<path d="m3 16 13-13 5 5L8 21zM8 12l3 3m0-6 2 2m1-5 3 3"/>',
  event:'<path d="M2 12h4l3-7 5 14 3-7h5"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>'
};
export function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[name]+'</svg>';
}
for (const item of document.querySelectorAll('[data-icon]')) item.innerHTML = icon(item.dataset.icon);
