export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) {
    return n + ' o';
  }
  if (n < 1024 * 1024) {
    return Math.round(n / 1024) + ' Ko';
  }
  if (n < 1024 * 1024 * 1024) {
    return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo';
  }
  return (n / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',') + ' Go';
}

export function formatDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) {
    return '';
  }
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function iconFor(mime) {
  const m = mime || '';
  if (m.startsWith('image/')) return '🖼️';
  if (m.startsWith('video/')) return '🎞️';
  if (m.startsWith('audio/')) return '🎵';
  if (m === 'application/pdf') return '📕';
  if (m.startsWith('text/')) return '📄';
  if (m.includes('zip') || m.includes('compressed')) return '🗜️';
  return '📎';
}
