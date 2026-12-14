import * as FileSystem from 'expo-file-system/legacy';

import { BASE_URL } from './config';
import { refresh as refreshWatch } from './watch';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

let token = null;
let onUnauthorized = null;

// Le jeton est aussi déposé dans un fichier privé de l'appli (provider.json) pour que « Mon cloud »
// apparaisse dans le sélecteur de fichiers d'Android. Verrouiller l'appli le supprime.
export function setToken(value) {
  token = value;
  const file = FileSystem.documentDirectory + 'provider.json';
  if (value) {
    FileSystem.writeAsStringAsync(file, JSON.stringify({ base: BASE_URL, token: value })).catch(() => {});
    refreshWatch(value);
  } else {
    FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {});
  }
}

// Appelé quand le serveur répond 401 alors qu'on était connecté (jeton révoqué ou expiré).
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

function authHeaders() {
  return token ? { Authorization: 'Bearer ' + token } : {};
}

async function request(path, { method = 'GET', body, raw } = {}) {
  let res;
  try {
    res = await fetch(BASE_URL + path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(raw ? { 'Content-Type': 'text/calendar' } : body ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders(),
      },
      body: raw ? raw : body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError('Serveur injoignable. Vérifie ta connexion.', 0);
  }
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = null;
  }
  if (res.status === 401 && token && onUnauthorized) {
    onUnauthorized();
  }
  if (!res.ok || !data || data.ok === false) {
    throw new ApiError((data && data.error) || 'Erreur ' + res.status, res.status);
  }
  return data;
}

export function login(email, password) {
  return request('/api/login', {
    method: 'POST',
    body: { email: email.trim(), password, device: 'Téléphone Android' },
  });
}

export function me() {
  return request('/api/me');
}

export function logout() {
  return request('/api/logout', { method: 'POST' });
}

export function list(path, q) {
  return request('/api/list?d=' + encodeURIComponent(path || '') + (q ? '&q=' + encodeURIComponent(q) : ''));
}

export function nasSpace(refresh) {
  return request('/api/nas-space' + (refresh ? '?refresh=1' : ''));
}

export async function allFolders() {
  const data = await request('/api/folders');
  return data.folders || [];
}

export function createFolder(name, parent) {
  return request('/api/folders', { method: 'POST', body: { name, parent: parent || '' } });
}

export function deleteFile(id) {
  return request('/api/files/' + id + '/delete', { method: 'POST' });
}

export function moveFile(id, dest, mode) {
  return request('/api/files/' + id + '/move', { method: 'POST', body: { dest: dest || '', mode: mode || '' } });
}

export function deleteFolder(path) {
  return request('/api/folders/delete', { method: 'POST', body: { path } });
}

export function moveFolder(path, dest) {
  return request('/api/folders/move', { method: 'POST', body: { path, dest: dest || '' } });
}

export function renameFile(id, name) {
  return request('/api/files/' + id + '/rename', { method: 'POST', body: { name } });
}

export function renameFolder(path, name) {
  return request('/api/folders/rename', { method: 'POST', body: { path, name } });
}

export function shareList() {
  return request('/api/shares');
}

export function deleteShare(id) {
  return request('/api/shares/' + id + '/delete', { method: 'POST' });
}

export function agendaList() {
  return request('/api/agenda?all=1');
}

export function agendaSave(id, event) {
  return request(id ? '/api/agenda/' + id : '/api/agenda', { method: 'POST', body: event });
}

// Envoie le contenu d'un fichier .ics : les rendez-vous qu'il contient sont ajoutés à l'agenda.
export function agendaImport(ics) {
  return request('/api/agenda/import', { method: 'POST', raw: ics });
}

export function agendaDelete(id) {
  return request('/api/agenda/' + id + '/delete', { method: 'POST' });
}

export function trashList() {
  return request('/api/trash');
}

export function trashRestore(id) {
  return request('/api/trash/' + id + '/restore', { method: 'POST' });
}

export function trashDelete(id) {
  return request('/api/trash/' + id + '/delete', { method: 'POST' });
}

export function trashEmpty() {
  return request('/api/trash/empty', { method: 'POST' });
}

export function trashThumbSource(id) {
  return { uri: BASE_URL + '/api/trash/' + id + '/thumb', headers: authHeaders() };
}

export function createShareLink(id, days) {
  return request('/api/files/' + id + '/share', { method: 'POST', body: { days } });
}

export function createFolderShareLink(path, days) {
  return request('/api/folders/share', { method: 'POST', body: { path, days } });
}

export function createDepositLink(path, days) {
  return request('/api/folders/deposit', { method: 'POST', body: { path, days } });
}

// Source d'image pour <Image> : le jeton part dans l'en-tête, jamais dans l'adresse.
export function thumbSource(id) {
  return { uri: BASE_URL + '/api/files/' + id + '/thumb', headers: authHeaders() };
}

function safeName(name) {
  return (name || 'fichier').replace(/[\\/:*?"<>|\x00-\x1F]+/g, '_');
}

// Télécharge le fichier dans le cache du téléphone et renvoie son adresse locale.
export async function downloadFile(file, onProgress) {
  // Un dossier par version du fichier (id, taille, date) : si on l'a déjà téléchargé, on le rouvre sans le retélécharger.
  const version = [file.id, file.size || 0, String(file.date || '').replace(/\D/g, '')].join('-');
  const dir = FileSystem.cacheDirectory + 'telechargements/' + version + '/';
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const dest = dir + safeName(file.name);
  const known = await FileSystem.getInfoAsync(dest).catch(() => null);
  if (known && known.exists && known.size > 0 && (!file.size || known.size === file.size)) {
    return dest;
  }
  await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});

  const task = FileSystem.createDownloadResumable(
    BASE_URL + '/api/files/' + file.id + '/download',
    dest,
    { headers: authHeaders() },
    (p) => {
      if (onProgress && p.totalBytesExpectedToWrite > 0) {
        onProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
      }
    }
  );

  let result;
  try {
    result = await task.downloadAsync();
  } catch (e) {
    throw new ApiError('Téléchargement impossible. Vérifie ta connexion.', 0);
  }
  if (!result || result.status !== 200) {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    if (result && result.status === 401 && onUnauthorized) {
      onUnauthorized();
    }
    throw new ApiError('Téléchargement refusé (' + (result ? result.status : '?') + ').', result ? result.status : 0);
  }
  return result.uri;
}

// Télécharge dans le cache du téléphone le zip d'une sélection (fichiers et dossiers) et renvoie son adresse locale.
export async function downloadSelectionZip(items) {
  const dir = FileSystem.cacheDirectory + 'telechargements/zip-' + Date.now() + '/';
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const dest = dir + 'selection.zip';
  const query = items.map((it) => 'items[]=' + encodeURIComponent((it.kind === 'dir' ? 'd:' + it.path : 'f:' + it.id))).join('&');
  let result;
  try {
    result = await FileSystem.createDownloadResumable(BASE_URL + '/api/selection/zip?' + query, dest, { headers: authHeaders() }).downloadAsync();
  } catch (e) {
    throw new ApiError('Téléchargement impossible. Vérifie ta connexion.', 0);
  }
  if (!result || result.status !== 200) {
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {});
    if (result && result.status === 401 && onUnauthorized) {
      onUnauthorized();
    }
    throw new ApiError('Zip refusé par le serveur (' + (result ? result.status : '?') + ').', result ? result.status : 0);
  }
  return { uri: result.uri, dir };
}

// Envoie UN fichier. Renvoie { id, name, renamed }.
// `control.task` permet d'annuler l'envoi en cours.
export async function uploadFile({ uri, name, mime }, folder, onProgress, control) {
  const task = FileSystem.createUploadTask(
    BASE_URL + '/api/upload',
    uri,
    {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName: 'file',
      mimeType: mime || undefined,
      parameters: { d: folder || '', name: name || '' },
      headers: { Accept: 'application/json', ...authHeaders() },
    },
    (p) => {
      if (onProgress && p.totalBytesExpectedToSend > 0) {
        onProgress(p.totalBytesSent / p.totalBytesExpectedToSend);
      }
    }
  );
  if (control) {
    control.task = task;
  }

  let res;
  try {
    res = await task.uploadAsync();
  } catch (e) {
    throw new ApiError('Envoi interrompu. Vérifie ta connexion.', 0);
  } finally {
    if (control) {
      control.task = null;
    }
  }
  if (!res) {
    throw new ApiError('Envoi annulé.', 0);
  }

  let data = null;
  try {
    data = JSON.parse(res.body);
  } catch (e) {
    data = null;
  }
  if (res.status === 401 && onUnauthorized) {
    onUnauthorized();
  }
  if (res.status !== 200 || !data || data.ok === false) {
    const fallback = res.status === 413 ? 'Fichier trop gros pour le serveur.' : 'Erreur ' + res.status;
    throw new ApiError((data && data.error) || fallback, res.status);
  }
  return data;
}
