import * as FileSystem from 'expo-file-system/legacy';
import { StatusBar } from 'expo-status-bar';
import { useIncomingShare } from 'expo-sharing';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Text, TouchableOpacity, View } from 'react-native';

import * as api from './src/api';
import { COLORS } from './src/config';
import BrowserScreen from './src/screens/BrowserScreen';
import LoginScreen from './src/screens/LoginScreen';
import ShareScreen from './src/screens/ShareScreen';
import { clearSession, loadSaved } from './src/session';
import { s } from './src/styles';

const EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'video/mp4': '.mp4',
  'audio/mpeg': '.mp3',
  'application/pdf': '.pdf',
};

function nameOf(payload) {
  const mime = payload.contentMimeType || payload.mimeType || 'application/octet-stream';
  let name = payload.originalName || '';
  if (!name) {
    const last = String(payload.contentUri).split('?')[0].split('/').pop() || 'fichier';
    try {
      name = decodeURIComponent(last);
    } catch (e) {
      name = last;
    }
  }
  if (!/\.[A-Za-z0-9]{1,5}$/.test(name) && EXTENSIONS[mime]) {
    name += EXTENSIONS[mime];
  }
  return name;
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;

// Adresse web contenue dans ce qui a été partagé (lien ou texte contenant un lien), sinon null.
function linkOf(payload) {
  const match = URL_RE.exec(String(payload.value || ''));
  return match ? match[0] : null;
}

function isHtml(payload) {
  return /html/i.test(String(payload.contentMimeType || ''));
}

// Un contenu partagé est un « vrai fichier » s'il a une adresse locale et n'est pas une page web.
function isFile(payload) {
  if (!payload.contentUri) {
    return false;
  }
  if (['image', 'video', 'audio', 'file'].includes(payload.contentType)) {
    return true;
  }
  // Fichier texte (.txt, .csv…) copié sur le téléphone par le module de partage : c'est un fichier.
  if (payload.contentType === 'text' && /^file:/i.test(String(payload.contentUri))) {
    return true;
  }
  return payload.contentType === 'website' && !!payload.contentMimeType && !isHtml(payload);
}

// Fichier de rendez-vous ouvert avec « Ouvrir avec Mon cloud » : adresse locale (content:// ou file://).
function isLocalFileUrl(url) {
  return /^(content|file):\/\//i.test(String(url || ''));
}

async function readText(uri) {
  try {
    return await FileSystem.readAsStringAsync(uri);
  } catch (e) {
    const res = await fetch(uri);
    return await res.text();
  }
}

function linkFileName(link, index) {
  const host = (/^https?:\/\/([^\/?#]+)/i.exec(link) || [])[1] || 'lien';
  return ('Lien ' + host.replace(/^www\./i, '')).replace(/[\\/:*?"<>|\x00-\x1F]+/g, '_') + '.txt';
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(null); // compte mémorisé (jeton dans le coffre du téléphone)
  const [session, setSession] = useState(null); // connecté
  const [notice, setNotice] = useState('');
  const [linkFiles, setLinkFiles] = useState([]); // liens partagés, convertis en petits fichiers texte

  const [pendingIcs, setPendingIcs] = useState([]); // fichiers .ics ouverts avec l'appli, en attente d'être ajoutés à l'agenda

  const { sharedPayloads, resolvedSharedPayloads, clearSharedPayloads, error: shareError } = useIncomingShare();

  useEffect(() => {
    loadSaved().then((value) => {
      setSaved(value);
      setReady(true);
    });
  }, []);

  // « Ouvrir avec Mon cloud » sur un fichier de rendez-vous : on garde son adresse jusqu'à ce qu'on soit connecté.
  useEffect(() => {
    const add = (url) => {
      if (isLocalFileUrl(url)) {
        setPendingIcs((cur) => (cur.includes(url) ? cur : [...cur, url]));
      }
    };
    Linking.getInitialURL()
      .then(add)
      .catch(() => {});
    const sub = Linking.addEventListener('url', (event) => add(event.url));
    return () => sub.remove();
  }, []);

  // Connecté : le rendez-vous est envoyé à l'agenda, puis on le dit à l'écran.
  useEffect(() => {
    if (!session || pendingIcs.length === 0) {
      return;
    }
    const batch = pendingIcs;
    setPendingIcs([]);
    (async () => {
      let added = 0;
      let skipped = 0;
      let first = null;
      let failure = '';
      for (const uri of batch) {
        try {
          const data = await api.agendaImport(await readText(uri));
          added += data.added || 0;
          skipped += data.skipped || 0;
          if (!first && data.events && data.events.length > 0) {
            first = data.events[0];
          }
        } catch (e) {
          failure = e.message || "Ce fichier n'a pas pu être lu.";
        }
      }
      if (added > 0 && first) {
        Alert.alert(
          'Ajouté à ton agenda',
          first.title + '\n' + first.label + ' à ' + first.start + (first.remindLabel ? '\nAlerte : ' + first.remindLabel.toLowerCase() : '') + (added > 1 ? '\n(+' + (added - 1) + ' autre(s))' : '')
        );
      } else if (skipped > 0) {
        Alert.alert('Agenda', 'Ce rendez-vous est déjà dans ton agenda.');
      } else {
        Alert.alert('Agenda', failure || "Aucun rendez-vous trouvé dans ce fichier.");
      }
    })();
  }, [session, pendingIcs]);

  // Jeton refusé par le serveur : on oublie le compte et on redemande le mot de passe.
  useEffect(() => {
    if (!session) {
      api.setUnauthorizedHandler(null);
      return;
    }
    api.setUnauthorizedHandler(() => {
      clearSession();
      api.setToken(null);
      setSaved(null);
      setSession(null);
      setNotice('Session expirée, reconnecte-toi avec ton mot de passe.');
    });
  }, [session]);

  const fileFiles = useMemo(
    () =>
      (resolvedSharedPayloads || []).filter(isFile).map((p) => ({
        uri: p.contentUri,
        name: nameOf(p),
        mime: p.contentMimeType || p.mimeType || 'application/octet-stream',
      })),
    [resolvedSharedPayloads]
  );

  // Liens : ce qui n'est pas un fichier mais contient une adresse web.
  const links = useMemo(
    () =>
      (resolvedSharedPayloads || [])
        .filter((p) => !isFile(p))
        .map(linkOf)
        .filter(Boolean),
    [resolvedSharedPayloads]
  );
  const linksKey = links.join('|');

  useEffect(() => {
    let alive = true;
    if (links.length === 0) {
      setLinkFiles([]);
      return () => {
        alive = false;
      };
    }
    (async () => {
      const dir = FileSystem.cacheDirectory + 'liens/';
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
      const out = [];
      for (let i = 0; i < links.length; i++) {
        const name = linkFileName(links[i], i);
        const uri = dir + i + '-' + name;
        try {
          await FileSystem.writeAsStringAsync(uri, links[i] + '\n');
          out.push({ uri, name, mime: 'text/plain' });
        } catch (e) {
          // ce lien est ignoré
        }
      }
      if (alive) {
        setLinkFiles(out);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linksKey]);

  const files = useMemo(() => [...fileFiles, ...linkFiles], [fileFiles, linkFiles]);
  const preparingLinks = links.length > 0 && linkFiles.length === 0;

  const hasShare = sharedPayloads.length > 0;
  const closeShare = useCallback(() => clearSharedPayloads(), [clearSharedPayloads]);

  const lock = () => {
    api.setToken(null);
    setSession(null);
  };

  let content;
  if (!ready) {
    content = (
      <View style={s.center}>
        <ActivityIndicator color={COLORS.primary} />
      </View>
    );
  } else if (!session) {
    content = (
      <LoginScreen
        key={saved ? 'saved' : 'new'}
        saved={saved}
        notice={notice}
        hasIncomingShare={hasShare}
        onLoggedIn={(value) => {
          setNotice('');
          setSaved(value);
          setSession(value);
        }}
        onForget={(message) => {
          setSaved(null);
          setNotice(message);
        }}
      />
    );
  } else if (hasShare) {
    if (shareError || (resolvedSharedPayloads.length > 0 && files.length === 0 && !preparingLinks)) {
      content = (
        <View style={s.center}>
          <Text style={s.error}>
            {shareError ? 'Impossible de lire ce qui a été partagé.' : 'Seuls les fichiers et les liens peuvent être envoyés (pas les textes simples).'}
          </Text>
          <TouchableOpacity style={s.btn} onPress={closeShare}>
            <Text style={s.btnText}>OK</Text>
          </TouchableOpacity>
        </View>
      );
    } else if (files.length === 0) {
      content = (
        <View style={s.center}>
          <ActivityIndicator color={COLORS.primary} />
          <Text style={[s.info, { marginTop: 12, marginBottom: 20 }]}>Préparation des fichiers…</Text>
          <TouchableOpacity style={s.btnLight} onPress={closeShare}>
            <Text style={s.btnLightText}>Annuler</Text>
          </TouchableOpacity>
        </View>
      );
    } else {
      content = <ShareScreen key={files.map((f) => f.uri).join('|')} files={files} onDone={closeShare} />;
    }
  } else {
    content = <BrowserScreen onLock={lock} />;
  }

  return (
    <>
      <StatusBar style="dark" />
      <View style={s.screen}>{content}</View>
    </>
  );
}
