import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Image,
  Modal,
  RefreshControl,
  Share,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import * as api from '../api';
import { useInsets } from '../insets';
import UploadPanel from '../components/UploadPanel';
import TrashScreen from './TrashScreen';
import { COLORS } from '../config';
import { formatDate, formatSize, iconFor } from '../format';
import { s } from '../styles';

export default function BrowserScreen({ onLock }) {
  const insets = useInsets();
  const [path, setPath] = useState('');
  const [data, setData] = useState({ parent: null, folders: [], files: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null); // fichier dont on affiche les actions
  const [uploads, setUploads] = useState(null); // fichiers choisis à envoyer
  const [showTrash, setShowTrash] = useState(false);

  const load = useCallback(async (p, silent) => {
    if (!silent) {
      setLoading(true);
    }
    setError('');
    try {
      const res = await api.list(p);
      setData({ parent: res.parent, folders: res.folders || [], files: res.files || [] });
      setPath(res.path || '');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const pathRef = useRef(path);
  const parentRef = useRef(data.parent);
  pathRef.current = path;
  parentRef.current = data.parent;

  // Le bouton retour d'Android remonte d'un dossier ; à la racine il quitte l'appli.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (pathRef.current !== '') {
        load(parentRef.current || '');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [load]);

  const pickFiles = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: '*/*' });
      if (res.canceled || !res.assets || res.assets.length === 0) {
        return;
      }
      setUploads(res.assets.map((a) => ({ uri: a.uri, name: a.name, mime: a.mimeType || 'application/octet-stream' })));
    } catch (e) {
      setError('Impossible d\'ouvrir le sélecteur de fichiers.');
    }
  };

  if (showTrash) {
    return (
      <TrashScreen
        onBack={() => {
          setShowTrash(false);
          load(path, true);
        }}
      />
    );
  }

  const items = [
    ...data.folders.map((f) => ({ kind: 'dir', key: 'd:' + f.path, ...f })),
    ...data.files.map((f) => ({ kind: 'file', key: 'f:' + f.id, ...f })),
  ];

  const title = path ? path.slice(path.lastIndexOf('/') + 1) : 'Mon cloud';

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        {path !== '' ? (
          <TouchableOpacity style={s.iconBtn} onPress={() => load(data.parent || '')}>
            <Text style={s.iconBtnText}>‹ Retour</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={s.headerTitle} numberOfLines={1}>
          {title}
        </Text>
        <TouchableOpacity style={s.iconBtn} onPress={pickFiles}>
          <Text style={s.iconBtnText}>＋ Envoyer</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.iconBtn} onPress={() => setShowTrash(true)}>
          <Text style={s.iconBtnText}>🗑️</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.iconBtn} onPress={onLock}>
          <Text style={s.iconBtnText}>Verrouiller</Text>
        </TouchableOpacity>
      </View>

      {error ? (
        <Text style={[s.error, { marginTop: 12 }]}>{error}</Text>
      ) : null}

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={COLORS.primary} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => it.key}
          contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load(path, true);
              }}
            />
          }
          ListEmptyComponent={error ? null : <Text style={s.empty}>Ce dossier est vide.</Text>}
          renderItem={({ item }) =>
            item.kind === 'dir' ? (
              <TouchableOpacity style={s.row} onPress={() => load(item.path)}>
                <View style={s.rowIcon}>
                  <Text style={s.rowIconText}>📁</Text>
                </View>
                <View style={s.rowBody}>
                  <Text style={s.rowName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={s.rowMeta}>
                    {item.count} élément{item.count > 1 ? 's' : ''}
                  </Text>
                </View>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={s.row} onPress={() => setFile(item)}>
                {item.thumb ? (
                  <Image source={api.thumbSource(item.id)} style={s.rowThumb} />
                ) : (
                  <View style={s.rowIcon}>
                    <Text style={s.rowIconText}>{iconFor(item.mime)}</Text>
                  </View>
                )}
                <View style={s.rowBody}>
                  <Text style={s.rowName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={s.rowMeta}>
                    {formatSize(item.size)} · {formatDate(item.date)}
                  </Text>
                </View>
              </TouchableOpacity>
            )
          }
        />
      )}

      {file ? (
        <FileSheet
          file={file}
          onClose={() => setFile(null)}
          onDeleted={() => {
            setFile(null);
            load(path, true);
          }}
        />
      ) : null}

      <Modal visible={uploads !== null} transparent animationType="slide" onRequestClose={() => {}}>
        <View style={s.overlay}>
          <View style={[s.sheet, { paddingBottom: insets.bottom + 18 }]}>
            {uploads ? (
              <UploadPanel
                files={uploads}
                folder={path}
                onClose={(ok) => {
                  setUploads(null);
                  if (ok > 0) {
                    load(path, true);
                  }
                }}
              />
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Actions sur un fichier : ouvrir / enregistrer, ou créer un lien de partage.
function FileSheet({ file, onClose, onDeleted }) {
  const insets = useInsets();
  const [view, setView] = useState('menu'); // menu | days | link
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [link, setLink] = useState(null);

  const download = async () => {
    setBusy('download');
    setError('');
    setProgress(0);
    try {
      const uri = await api.downloadFile(file, setProgress);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: file.mime, dialogTitle: file.name });
      } else {
        setError('Aucune application ne peut ouvrir ce fichier.');
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const makeLink = async (days) => {
    setBusy('link');
    setError('');
    try {
      const res = await api.createShareLink(file.id, days);
      setLink(res);
      setView('link');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const remove = async () => {
    setBusy('delete');
    setError('');
    try {
      await api.deleteFile(file.id);
      onDeleted();
    } catch (e) {
      setError(e.message);
      setBusy('');
    }
  };

  const sendLink = async () => {
    try {
      await Share.share({ message: link.url });
    } catch (e) {
      setError('Impossible de partager le lien.');
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={busy ? () => {} : onClose}>
      <View style={s.overlay}>
        <View style={[s.sheet, { paddingBottom: insets.bottom + 18 }]}>
          <Text style={s.sheetTitle} numberOfLines={2}>
            {file.name}
          </Text>
          <Text style={s.sheetMeta}>
            {formatSize(file.size)} · {formatDate(file.date)}
          </Text>

          {error ? <Text style={s.error}>{error}</Text> : null}

          {busy === 'download' ? (
            <View style={{ marginBottom: 12 }}>
              <Text style={s.rowMeta}>Téléchargement… {Math.round(progress * 100)} %</Text>
              <View style={s.bar}>
                <View style={[s.barFill, { width: Math.round(progress * 100) + '%' }]} />
              </View>
            </View>
          ) : null}

          {view === 'menu' ? (
            <>
              <TouchableOpacity style={s.sheetBtn} onPress={download} disabled={busy !== ''}>
                <Text style={s.sheetBtnPrimary}>Télécharger / ouvrir</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('days')} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Créer un lien de partage</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('delete')} disabled={busy !== ''}>
                <Text style={s.sheetBtnDanger}>Supprimer</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={onClose} disabled={busy === 'download'}>
                <Text style={s.sheetBtnText}>Fermer</Text>
              </TouchableOpacity>
            </>
          ) : null}

          {view === 'delete' ? (
            <>
              <Text style={s.sheetMeta}>Mettre ce fichier à la corbeille ? Tu pourras le restaurer depuis le site.</Text>
              <TouchableOpacity style={s.sheetBtn} onPress={remove} disabled={busy !== ''}>
                <Text style={s.sheetBtnDanger}>{busy === 'delete' ? 'Suppression…' : 'Mettre à la corbeille'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('menu')} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Annuler</Text>
              </TouchableOpacity>
            </>
          ) : null}

          {view === 'days' ? (
            <>
              <Text style={s.sheetMeta}>Durée de validité du lien :</Text>
              {[1, 7, 30].map((d) => (
                <TouchableOpacity key={d} style={s.sheetBtn} onPress={() => makeLink(d)} disabled={busy !== ''}>
                  <Text style={s.sheetBtnText}>{d === 1 ? '1 jour' : d + ' jours'}</Text>
                </TouchableOpacity>
              ))}
              {busy === 'link' ? <ActivityIndicator style={{ marginTop: 10 }} color={COLORS.primary} /> : null}
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('menu')} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Retour</Text>
              </TouchableOpacity>
            </>
          ) : null}

          {view === 'link' && link ? (
            <>
              <Text style={s.sheetMeta}>
                Lien valable {link.days === 1 ? '1 jour' : link.days + ' jours'} (jusqu'au {formatDate(link.expires)}) :
              </Text>
              <Text selectable style={[s.rowName, { marginBottom: 14 }]}>
                {link.url}
              </Text>
              <TouchableOpacity style={s.btn} onPress={sendLink}>
                <Text style={s.btnText}>Envoyer le lien…</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.sheetBtn, { marginTop: 10 }]} onPress={onClose}>
                <Text style={s.sheetBtnText}>Fermer</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
