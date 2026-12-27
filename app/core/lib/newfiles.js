// Oakbloom Core - files a program made in the workspace: which ones the chat shows (2.162). Pages and pictures get a card
// of their own; the rest (PDF, tables, sound, archives, parts…) a Show in folder button and a place under Files.
'use strict';
const PREVIEW = ['html', 'htm', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp'];
const OTHER = ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub', 'txt', 'md', 'csv', 'tsv', 'json', 'xml', 'ics', 'srt', 'bmp', 'tif', 'tiff', 'ico',
  'mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'webm', 'mkv', 'mov', 'avi', 'zip', '7z', 'gz', 'tar', 'stl', 'step', 'stp', '3mf', 'obj', 'dxf', 'gcode', 'sqlite', 'db'];
const TYPES = [...PREVIEW, ...OTHER];
const ext = f => (/\.([a-z0-9]+)$/i.exec(f) || ['', ''])[1].toLowerCase();
const SKIP_DIRS = ['node_modules', '__pycache__', 'site-packages', 'venv'];
const isMade = f => TYPES.includes(ext(f)) && !/(^|\/)(package(-lock)?|tsconfig)\.json$|(^|\/)requirements\.txt$/i.test(f) && !f.split('/').some(d => SKIP_DIRS.includes(d));
// At most 4 pages and pictures (each is drawn in the chat) and 8 others.
function pick(list) {
  const ok = list.filter(isMade), pre = ok.filter(f => PREVIEW.includes(ext(f)));
  return [...pre.slice(0, 4), ...ok.filter(f => !pre.includes(f)).slice(0, 8)];
}
// The same as a find command, for the Full workspace: files newer than the marker file.
const findNew = marker => `find . -maxdepth 3 \\( -path '*/.*' -o ${SKIP_DIRS.map(d => `-name ${d}`).join(' -o ')} \\) -prune -o -type f \\( ${TYPES.map(t => `-iname '*.${t}'`).join(' -o ')} \\) -newer "${marker}" -print 2>/dev/null`;
module.exports = { findNew, SKIP_DIRS, isMade, pick };
