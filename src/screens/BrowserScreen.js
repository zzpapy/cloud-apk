import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  PanResponder,
  BackHandler,
  FlatList,
  Image,
  Linking,
  Modal,
  RefreshControl,
  Share,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import * as api from '../api';
import { useInsets } from '../insets';
import UploadPanel from '../components/UploadPanel';
import FolderPicker from '../components/FolderPicker';
import NasSpaceScreen from './NasSpaceScreen';
import ShareListScreen from './ShareListScreen';
import TrashScreen from './TrashScreen';
import { COLORS } from '../config';
import { formatDate, formatSize, iconFor } from '../format';
import { ICON_MAIL, ICON_SMS, ICON_WHATSAPP } from '../icons';
import { s } from '../styles';

const send = {
  row: { flexDirection: 'row', marginBottom: 10 },
  btn: { flexDirection: 'row', flex: 1, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  text: { color: '#fff', fontSize: 14, fontWeight: '700' },
  icon: { width: 18, height: 18, marginRight: 8 },
  whatsapp: { backgroundColor: '#25d366', marginRight: 8 },
  sms: { backgroundColor: '#2563eb', marginRight: 8 },
  mail: { backgroundColor: '#6b7785' },
};

export default function BrowserScreen({ onLock }) {
  const insets = useInsets();
  const [path, setPath] = useState('');
  const [data, setData] = useState({ parent: null, folders: [], files: [], nasFree: null, nasTotal: null, cloudSize: '' });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null); // fichier dont on affiche les actions
  const [uploads, setUploads] = useState(null); // fichiers choisis à envoyer
  const [showTrash, setShowTrash] = useState(false);
  const [showShares, setShowShares] = useState(false);
  const [showNas, setShowNas] = useState(false);
  const [query, setQuery] = useState(''); // recherche en cours
  const queryRef = useRef('');
  const reqRef = useRef(0);
  const searchTimer = useRef(null);

  // Glisser-déposer : appui long sur un fichier, puis on le fait glisser sur un dossier (ou sur « Retour »).
  const [dragFile, setDragFile] = useState(null);
  const [hoverKey, setHoverKey] = useState(null);
  const [folderShare, setFolderShare] = useState(null); // dossier dont on crée un lien de partage
  const dragRef = useRef(null);
  const capturingRef = useRef(false);
  const hoverRef = useRef(null);
  const folderRefs = useRef({});
  const upRef = useRef(null);
  const dropRects = useRef([]);
  const ghost = useRef(new Animated.ValueXY({ x: -500, y: -500 })).current;
  const finishRef = useRef(() => {});
  const dropRef = useRef(() => {});
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: () => {
        if (dragRef.current) {
          capturingRef.current = true;
          return true;
        }
        return false;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (e) => {
        const { pageX, pageY } = e.nativeEvent;
        ghost.setValue({ x: pageX - 90, y: pageY - 70 });
        const hit = dropRects.current.find((r) => pageX >= r.x && pageX <= r.x + r.w && pageY >= r.y && pageY <= r.y + r.h);
        const key = hit ? hit.key : null;
        if (key !== hoverRef.current) {
          hoverRef.current = key;
          setHoverKey(key);
        }
      },
      onPanResponderRelease: () => finishRef.current(true),
      onPanResponderTerminate: () => finishRef.current(false),
    })
  ).current;
  const [creating, setCreating] = useState(false); // saisie d'un nouveau dossier
  const [folderName, setFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);

  const load = useCallback(async (p, silent) => {
    if (!silent) {
      // navigation vers un autre dossier : la recherche est effacée
      queryRef.current = '';
      setQuery('');
      setLoading(true);
    }
    setError('');
    const reqId = ++reqRef.current;
    try {
      const res = await api.list(p, queryRef.current);
      if (reqId !== reqRef.current) {
        return; // une réponse plus récente a pris la place
      }
      setData({ parent: res.parent, folders: res.folders || [], files: res.files || [], nasFree: res.nasFree || null, nasTotal: res.nasTotal || null, cloudSize: res.cloudSize || '' });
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

  const finishDrag = (drop) => {
    const f = dragRef.current;
    const target = dropRects.current.find((r) => r.key === hoverRef.current);
    dragRef.current = null;
    capturingRef.current = false;
    hoverRef.current = null;
    dropRects.current = [];
    setDragFile(null);
    setHoverKey(null);
    ghost.setValue({ x: -500, y: -500 });
    if (drop && f && target) {
      dropRef.current(f, target.dest, '');
    }
  };
  finishRef.current = finishDrag;

  const startDrag = (item) => {
    dragRef.current = item;
    capturingRef.current = false;
    setDragFile(item);
    const rects = [];
    const add = (key, dest, node) => {
      if (node) {
        node.measure((x, y, w, h, px, py) => rects.push({ key, dest, x: px, y: py, w, h }));
      }
    };
    Object.keys(folderRefs.current).forEach((p) => add('d:' + p, p, folderRefs.current[p]));
    if (path !== '') {
      add('up', data.parent || '', upRef.current);
    }
    dropRects.current = rects;
  };

  const dropFile = async (f, dest, mode) => {
    try {
      await api.moveFile(f.id, dest, mode);
      load(path, true);
    } catch (e) {
      if (e.status === 409) {
        Alert.alert('Fichier déjà présent', e.message, [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Garder les deux', onPress: () => dropFile(f, dest, 'rename') },
          { text: 'Remplacer', style: 'destructive', onPress: () => dropFile(f, dest, 'replace') },
        ]);
      } else {
        setError(e.message);
      }
    }
  };
  dropRef.current = dropFile;

  if (showNas) {
    return <NasSpaceScreen onBack={() => setShowNas(false)} />;
  }

  if (showShares) {
    return <ShareListScreen onBack={() => setShowShares(false)} />;
  }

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

  const createDir = async () => {
    if (!folderName.trim() || folderBusy) {
      return;
    }
    setFolderBusy(true);
    setError('');
    try {
      await api.createFolder(folderName.trim(), path);
      setCreating(false);
      setFolderName('');
      load(path, true);
    } catch (e) {
      setError(e.message);
    } finally {
      setFolderBusy(false);
    }
  };

  const items = [
    ...data.folders.map((f) => ({ kind: 'dir', key: 'd:' + f.path, ...f })),
    ...data.files.map((f) => ({ kind: 'file', key: 'f:' + f.id, ...f })),
  ];

  const onSearch = (text) => {
    setQuery(text);
    queryRef.current = text.trim();
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => load(path, true), 300);
  };

  const title = path ? path.slice(path.lastIndexOf('/') + 1) : 'Mon cloud';

  return (
    <View style={[s.screen, { paddingTop: insets.top }]} {...pan.panHandlers}>
      <View style={s.header}>
        {path !== '' ? (
          <View ref={upRef} collapsable={false}>
            <TouchableOpacity
              style={[s.iconBtn, hoverKey === 'up' ? { backgroundColor: '#dbeafe', borderRadius: 8 } : null]}
              onPress={() => load(data.parent || '')}
            >
              <Text style={s.iconBtnText}>‹ Retour</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {path !== '' ? (
          <Text style={s.headerTitle} numberOfLines={1}>
            {title}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <TouchableOpacity style={s.iconBtn} onPress={pickFiles}>
          <Text style={s.iconBtnText}>＋ Envoyer</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={s.iconBtn}
          onPress={() => {
            setError('');
            setCreating(true);
          }}
        >
          <Text style={s.iconBtnText}>📁＋</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.iconBtn} onPress={() => setShowNas(true)}>
          <Text style={s.iconBtnText}>💽</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.iconBtn} onPress={() => setShowShares(true)}>
          <Text style={s.iconBtnText}>🔗</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.iconBtn} onPress={() => setShowTrash(true)}>
          <Text style={s.iconBtnText}>🗑️</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.iconBtn} onPress={onLock}>
          <Text style={s.iconBtnText}>Verrouiller</Text>
        </TouchableOpacity>
      </View>

      <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
        <TextInput
          style={s.input}
          placeholder="Rechercher un fichier, ex. facture"
          placeholderTextColor={COLORS.muted}
          value={query}
          onChangeText={onSearch}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {data.nasFree && data.nasTotal ? (
          <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 6 }}>
            Cloud : {data.cloudSize} sur {data.nasTotal} · NAS : {data.nasFree} libres
          </Text>
        ) : null}
      </View>

      {creating ? (
        <View style={{ padding: 14, backgroundColor: COLORS.card, borderBottomWidth: 1, borderBottomColor: COLORS.line }}>
          <TextInput
            style={s.input}
            placeholder="Nom du nouveau dossier"
            placeholderTextColor={COLORS.muted}
            value={folderName}
            onChangeText={setFolderName}
            autoFocus
            maxLength={60}
            onSubmitEditing={createDir}
          />
          <View style={{ flexDirection: 'row' }}>
            <TouchableOpacity
              style={[s.btnLight, { flex: 1, marginRight: 8 }]}
              onPress={() => {
                setCreating(false);
                setFolderName('');
              }}
            >
              <Text style={s.btnLightText}>Annuler</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btn, { flex: 1, width: undefined }]} onPress={createDir} disabled={folderBusy}>
              <Text style={s.btnText}>{folderBusy ? 'Création…' : 'Créer'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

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
          ListEmptyComponent={error ? null : <Text style={s.empty}>{query.trim() ? 'Aucun résultat.' : 'Ce dossier est vide.'}</Text>}
          extraData={hoverKey + '|' + (dragFile ? dragFile.id : '')}
          scrollEnabled={!dragFile}
          renderItem={({ item }) =>
            item.kind === 'dir' ? (
              <View
                ref={(r) => {
                  if (r) {
                    folderRefs.current[item.path] = r;
                  } else {
                    delete folderRefs.current[item.path];
                  }
                }}
                collapsable={false}
              >
                <TouchableOpacity
                  style={[s.row, hoverKey === 'd:' + item.path ? { backgroundColor: '#dbeafe' } : null]}
                  onPress={() => load(item.path)}
                  onLongPress={() => setFolderShare(item)}
                  delayLongPress={450}
                >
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
              </View>
            ) : (
              <TouchableOpacity
                style={[s.row, dragFile && dragFile.id === item.id ? { opacity: 0.4 } : null]}
                onPress={() => setFile(item)}
                onLongPress={() => startDrag(item)}
                delayLongPress={350}
                onPressOut={() => {
                  if (dragRef.current && !capturingRef.current) {
                    finishDrag(false);
                  }
                }}
              >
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

      {dragFile ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            transform: ghost.getTranslateTransform(),
            backgroundColor: '#fff',
            borderRadius: 10,
            paddingHorizontal: 12,
            paddingVertical: 8,
            maxWidth: 220,
            elevation: 8,
          }}
        >
          <Text style={s.rowName} numberOfLines={1}>
            {dragFile.name}
          </Text>
        </Animated.View>
      ) : null}

      {folderShare ? (
        <FileSheet
          file={folderShare}
          isFolder
          onClose={() => setFolderShare(null)}
          onDeleted={() => {
            setFolderShare(null);
            load(path, true);
          }}
          onMoved={() => {
            setFolderShare(null);
            load(path, true);
          }}
        />
      ) : null}

      {file ? (
        <FileSheet
          file={file}
          onClose={() => setFile(null)}
          onDeleted={() => {
            setFile(null);
            load(path, true);
          }}
          onMoved={() => {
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
function FileSheet({ file, onClose, onDeleted, onMoved, isFolder }) {
  const insets = useInsets();
  const [view, setView] = useState('menu'); // menu | days | link
  const [mode, setMode] = useState('share'); // dossier : share (téléchargement) | deposit (dépôt)
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [link, setLink] = useState(null);

  // Ouvre le fichier avec l'application par défaut du téléphone (il est d'abord téléchargé dans le cache).
  const download = async () => {
    setBusy('download');
    setError('');
    setProgress(0);
    try {
      const uri = await api.downloadFile(file, setProgress);
      // Fichier « Lien ….txt » (créé par un partage de lien) : on ouvre l'adresse dans le navigateur.
      if (/^Lien .*\.txt$/i.test(file.name)) {
        const text = await FileSystem.readAsStringAsync(uri);
        const match = /https?:\/\/[^\s<>"']+/i.exec(text);
        if (match) {
          await Linking.openURL(match[0]);
          return;
        }
      }
      // Autres fichiers : ouverture directe avec l'application par défaut du téléphone.
      try {
        const contentUri = await FileSystem.getContentUriAsync(uri);
        await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
          data: contentUri,
          type: file.mime || '*/*',
          flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
        });
        return;
      } catch (e) {
        // Aucune appli pour ce type de fichier : menu de partage en secours.
      }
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

  // Télécharge le fichier et l'enregistre dans un dossier du téléphone, choisi à chaque fois.
  const save = async () => {
    if (busy) {
      return;
    }
    const SAF = FileSystem.StorageAccessFramework;
    setError('');

    try {
      const perm = await SAF.requestDirectoryPermissionsAsync();
      if (!perm.granted) {
        return;
      }

      setBusy('download');
      setProgress(0);
      const uri = await api.downloadFile(file, setProgress);

      const generic = !file.mime || file.mime === 'application/octet-stream';
      const base = generic ? file.name : file.name.replace(/\.[^./]+$/, '');
      const target = await SAF.createFileAsync(perm.directoryUri, base, file.mime || 'application/octet-stream');
      try {
        await FileSystem.copyAsync({ from: uri, to: target });
      } catch (e) {
        const data = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
        await FileSystem.writeAsStringAsync(target, data, { encoding: FileSystem.EncodingType.Base64 });
      }
      Alert.alert('Fichier enregistré', '« ' + file.name + ' » est enregistré dans le dossier choisi.');
    } catch (e) {
      setError(e.message || "Impossible d'enregistrer le fichier.");
    } finally {
      setBusy('');
    }
  };

  const makeLink = async (days) => {
    setBusy('link');
    setError('');
    try {
      const res = isFolder
        ? mode === 'deposit'
          ? await api.createDepositLink(file.path, days)
          : await api.createFolderShareLink(file.path, days)
        : await api.createShareLink(file.id, days);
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
      if (isFolder) {
        await api.deleteFolder(file.path);
      } else {
        await api.deleteFile(file.id);
      }
      onDeleted();
    } catch (e) {
      setError(e.message);
      setBusy('');
    }
  };

  // Déplace le fichier dans un autre dossier ; si le nom existe déjà, on demande quoi faire.
  const moveTo = async (dest, mode) => {
    if (busy) {
      return;
    }
    setBusy('move');
    setError('');
    try {
      if (isFolder) {
        await api.moveFolder(file.path, dest);
      } else {
        await api.moveFile(file.id, dest, mode);
      }
      onMoved();
    } catch (e) {
      setBusy('');
      setView('menu');
      if (e.status === 409) {
        Alert.alert('Fichier déjà présent', e.message, [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Garder les deux', onPress: () => moveTo(dest, 'rename') },
          { text: 'Remplacer', style: 'destructive', onPress: () => moveTo(dest, 'replace') },
        ]);
      } else {
        setError(e.message);
      }
    }
  };

  // Envoie le lien par une appli précise (WhatsApp, SMS, e-mail).
  const sendVia = async (kind) => {
    const text = (isFolder && mode === 'deposit' ? 'Dépose tes fichiers dans « ' : 'Voici « ') + file.name + ' » : ' + link.url;
    const enc = encodeURIComponent(text);
    const url =
      kind === 'whatsapp'
        ? 'whatsapp://send?text=' + enc
        : kind === 'sms'
          ? 'sms:?body=' + enc
          : 'mailto:?subject=' + encodeURIComponent(file.name) + '&body=' + enc;
    try {
      await Linking.openURL(url);
    } catch (e) {
      setError(kind === 'whatsapp' ? "WhatsApp n'est pas installé sur ce téléphone." : "Impossible d'ouvrir cette application.");
    }
  };

  const sendLink = async () => {
    try {
      await Share.share({ message: link.url });
    } catch (e) {
      setError('Impossible de partager le lien.');
    }
  };

  if (view === 'move') {
    return (
      <Modal visible animationType="slide" onRequestClose={() => setView('menu')}>
        <View style={[s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <FolderPicker
            subtitle={file.name}
            chooseLabel="Déplacer dans"
            onChoose={(dest) => moveTo(dest, '')}
            onCancel={() => setView('menu')}
          />
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={busy ? () => {} : onClose}>
      <View style={s.overlay}>
        <View style={[s.sheet, { paddingBottom: insets.bottom + 18 }]}>
          <Text style={s.sheetTitle} numberOfLines={2}>
            {file.name}
          </Text>
          <Text style={s.sheetMeta}>
            {isFolder ? 'Dossier · ' + file.count + ' élément' + (file.count > 1 ? 's' : '') : formatSize(file.size) + ' · ' + formatDate(file.date)}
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

          {view === 'menu' && isFolder ? (
            <>
              <TouchableOpacity
                style={s.sheetBtn}
                onPress={() => {
                  setMode('share');
                  setView('days');
                }}
              >
                <Text style={s.sheetBtnPrimary}>Lien de partage (télécharger le dossier)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={s.sheetBtn}
                onPress={() => {
                  setMode('deposit');
                  setView('days');
                }}
              >
                <Text style={s.sheetBtnText}>Lien de dépôt (recevoir des fichiers)</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('move')}>
                <Text style={s.sheetBtnText}>Déplacer vers…</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('delete')}>
                <Text style={s.sheetBtnDanger}>Supprimer</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={onClose}>
                <Text style={s.sheetBtnText}>Fermer</Text>
              </TouchableOpacity>
            </>
          ) : null}

          {view === 'menu' && !isFolder ? (
            <>
              <TouchableOpacity style={s.sheetBtn} onPress={download} disabled={busy !== ''}>
                <Text style={s.sheetBtnPrimary}>Ouvrir</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={save} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Télécharger</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('days')} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Créer un lien de partage</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('move')} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Déplacer vers…</Text>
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
              <Text style={s.sheetMeta}>{isFolder ? 'Mettre ce dossier et son contenu à la corbeille ? Tu pourras le restaurer depuis le site.' : 'Mettre ce fichier à la corbeille ? Tu pourras le restaurer depuis le site.'}</Text>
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
              <View style={send.row}>
                <TouchableOpacity style={[send.btn, send.whatsapp]} onPress={() => sendVia('whatsapp')}>
                  <Image source={{ uri: ICON_WHATSAPP }} style={send.icon} />
                  <Text style={send.text} numberOfLines={1}>WhatsApp</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[send.btn, send.sms]} onPress={() => sendVia('sms')}>
                  <Image source={{ uri: ICON_SMS }} style={send.icon} />
                  <Text style={send.text} numberOfLines={1}>SMS</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[send.btn, send.mail]} onPress={() => sendVia('mail')}>
                  <Image source={{ uri: ICON_MAIL }} style={send.icon} />
                  <Text style={send.text} numberOfLines={1}>E-mail</Text>
                </TouchableOpacity>
              </View>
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
