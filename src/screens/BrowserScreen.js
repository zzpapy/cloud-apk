import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  PanResponder,
  BackHandler,
  FlatList,
  Image,
  Keyboard,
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
import AgendaScreen from './AgendaScreen';
import TrashScreen from './TrashScreen';
import { COLORS } from '../config';
import { formatDate, formatSize, iconFor } from '../format';
import { ICON_MAIL, ICON_SMS, ICON_WHATSAPP } from '../icons';
import { ICON_LOGOUT, ICON_UPLOAD } from '../navIcons';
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

const bar = {
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#e5eaf1', paddingTop: 8, paddingHorizontal: 8 },
  row: { flexDirection: 'row' },
  btn: { flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginHorizontal: 3, backgroundColor: '#eef2f8' },
  text: { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  danger: { color: '#d93025', fontSize: 13, fontWeight: '700' },
  link: { color: '#2563eb', fontSize: 14, fontWeight: '700', marginLeft: 16 },
};

// Écrit un fichier déjà téléchargé dans un dossier du téléphone choisi (accès Android par dossier).
async function writeIntoFolder(dirUri, file, cacheUri) {
  const SAF = FileSystem.StorageAccessFramework;
  const generic = !file.mime || file.mime === 'application/octet-stream';
  const base = generic ? file.name : file.name.replace(/\.[^./]+$/, '');
  const target = await SAF.createFileAsync(dirUri, base, file.mime || 'application/octet-stream');
  try {
    await FileSystem.copyAsync({ from: cacheUri, to: target });
  } catch (e) {
    const data = await FileSystem.readAsStringAsync(cacheUri, { encoding: FileSystem.EncodingType.Base64 });
    await FileSystem.writeAsStringAsync(target, data, { encoding: FileSystem.EncodingType.Base64 });
  }
}

// Empreinte de la liste affichée : sert à ne remplacer la liste que si quelque chose a changé.
function listSignature(res) {
  return JSON.stringify([(res.folders || []).map((f) => [f.path, f.count]), (res.files || []).map((f) => [f.id, f.name])]);
}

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
  const [showAgenda, setShowAgenda] = useState(false);
  const [showNas, setShowNas] = useState(false);
  const [selecting, setSelecting] = useState(false); // mode sélection multiple
  const [selected, setSelected] = useState({}); // éléments cochés, par clé
  const [bulk, setBulk] = useState(''); // action de groupe en cours
  const [bulkPanel, setBulkPanel] = useState(null); // move | days
  const selectingRef = useRef(false);
  selectingRef.current = selecting;
  const selectedList = Object.values(selected);
  const count = selectedList.length;
  const [query, setQuery] = useState(''); // recherche en cours
  const queryRef = useRef('');
  const reqRef = useRef(0);
  const sigRef = useRef('');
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
      setSelected({});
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
      sigRef.current = listSignature(res);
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

  // La liste se met à jour toute seule (un fichier déposé ou envoyé d'ailleurs apparaît sans rien faire) :
  // toutes les 10 secondes, appli ouverte, sauf pendant une action (sélection, envoi, déplacement, fenêtre ouverte…).
  const busyRef = useRef(false);
  busyRef.current =
    loading || selecting || !!uploads || !!file || !!bulkPanel || bulk !== '' || !!folderShare || !!dragFile || creating || folderBusy || showTrash || showShares || showAgenda || showNas;
  useEffect(() => {
    const timer = setInterval(async () => {
      if (AppState.currentState !== 'active' || busyRef.current) {
        return;
      }
      const reqId = reqRef.current;
      try {
        const res = await api.list(pathRef.current, queryRef.current);
        if (reqId !== reqRef.current || busyRef.current) {
          return; // l'utilisateur a navigué ou commencé une action entre-temps
        }
        const sig = listSignature(res);
        if (sig === sigRef.current) {
          return;
        }
        sigRef.current = sig;
        setData({ parent: res.parent, folders: res.folders || [], files: res.files || [], nasFree: res.nasFree || null, nasTotal: res.nasTotal || null, cloudSize: res.cloudSize || '' });
      } catch (e) {
        // réseau coupé : on réessaie au prochain tour, sans message
      }
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  // Le bouton retour d'Android remonte d'un dossier ; à la racine il quitte l'appli.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectingRef.current) {
        setSelecting(false);
        setSelected({});
        return true;
      }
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

  const toggle = (item) => {
    setSelected((cur) => {
      const next = { ...cur };
      if (next[item.key]) {
        delete next[item.key];
      } else {
        next[item.key] = item;
      }
      return next;
    });
  };

  const stopSelect = () => {
    setSelecting(false);
    setSelected({});
    setBulkPanel(null);
  };

  // Applique une action à chaque élément coché, un par un ; renvoie le bilan.
  const runEach = async (list, label, fn) => {
    let ok = 0;
    let fail = 0;
    let firstError = '';
    for (let i = 0; i < list.length; i++) {
      setBulk(label + ' ' + (i + 1) + '/' + list.length + '…');
      try {
        await fn(list[i]);
        ok++;
      } catch (e) {
        fail++;
        if (!firstError) {
          firstError = e.message;
        }
      }
    }
    setBulk('');
    return { ok, fail, firstError };
  };

  const report = (r) => {
    if (r.fail > 0) {
      setError(r.fail + ' élément' + (r.fail > 1 ? 's' : '') + ' en échec sur ' + (r.ok + r.fail) + ' : ' + r.firstError);
    }
  };

  // Déplace tout dans le dossier choisi ; en cas de nom déjà pris, les deux sont gardés (renommé « (1) »).
  const bulkMove = async (dest) => {
    setBulkPanel(null);
    const list = selectedList;
    const r = await runEach(list, 'Déplacement', (it) => (it.kind === 'dir' ? api.moveFolder(it.path, dest) : api.moveFile(it.id, dest, 'rename')));
    stopSelect();
    await load(path, true);
    report(r);
  };

  const bulkDelete = () => {
    const list = selectedList;
    Alert.alert('Mettre à la corbeille ?', list.length + ' élément' + (list.length > 1 ? 's' : '') + ' (les dossiers avec leur contenu). Tu pourras les restaurer depuis le site.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Mettre à la corbeille',
        style: 'destructive',
        onPress: async () => {
          const r = await runEach(list, 'Suppression', (it) => (it.kind === 'dir' ? api.deleteFolder(it.path) : api.deleteFile(it.id)));
          stopSelect();
          await load(path, true);
          report(r);
        },
      },
    ]);
  };

  // Télécharge la sélection dans un dossier du téléphone choisi à chaque fois : les fichiers un par un,
  // ou un seul zip dès qu'un dossier est coché.
  const bulkDownload = async () => {
    const list = selectedList;
    const withFolders = list.some((it) => it.kind === 'dir');
    setError('');
    let perm;
    try {
      perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    } catch (e) {
      setError("Impossible d'ouvrir le stockage du téléphone.");
      return;
    }
    if (!perm.granted) {
      return;
    }

    if (withFolders) {
      let zip = null;
      try {
        setBulk('Préparation du zip…');
        zip = await api.downloadSelectionZip(list);
        const name = list.length === 1 ? list[0].name + '.zip' : 'Mon cloud.zip';
        await writeIntoFolder(perm.directoryUri, { name, mime: 'application/zip' }, zip.uri);
        setBulk('');
        stopSelect();
        Alert.alert('Zip enregistré', name + ' est dans le dossier choisi.');
      } catch (e) {
        setBulk('');
        stopSelect();
        setError(e.message || 'Le zip n\'a pas pu être créé.');
      } finally {
        if (zip) {
          FileSystem.deleteAsync(zip.dir, { idempotent: true }).catch(() => {});
        }
      }
      return;
    }

    const r = await runEach(list, 'Téléchargement', async (it) => {
      const uri = await api.downloadFile(it);
      await writeIntoFolder(perm.directoryUri, it, uri);
    });
    stopSelect();
    if (r.fail > 0) {
      report(r);
    } else {
      Alert.alert('Fichiers enregistrés', r.ok + ' fichier' + (r.ok > 1 ? 's' : '') + ' dans le dossier choisi.');
    }
  };

  // Crée un lien de partage par élément coché, puis ouvre le menu Android pour envoyer la liste des liens.
  const bulkShare = async (days) => {
    setBulkPanel(null);
    const lines = [];
    const r = await runEach(selectedList, 'Création des liens', async (it) => {
      const res = it.kind === 'dir' ? await api.createFolderShareLink(it.path, days) : await api.createShareLink(it.id, days);
      lines.push(it.name + ' : ' + res.url);
    });
    stopSelect();
    report(r);
    if (lines.length > 0) {
      try {
        await Share.share({ message: lines.join('\n') });
      } catch (e) {
        setError('Impossible de partager les liens.');
      }
    }
  };

  if (showNas) {
    return <NasSpaceScreen onBack={() => setShowNas(false)} />;
  }

  if (showShares) {
    return <ShareListScreen onBack={() => setShowShares(false)} />;
  }

  if (showAgenda) {
    return <AgendaScreen onBack={() => setShowAgenda(false)} />;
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
        <TouchableOpacity style={[s.iconBtn, { marginHorizontal: 5 }]} onPress={pickFiles} accessibilityLabel="Envoyer des fichiers">
          <Image source={{ uri: ICON_UPLOAD }} style={{ width: 26, height: 26 }} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.iconBtn, { marginHorizontal: 5 }]}
          onPress={() => {
            setError('');
            setCreating(true);
          }}
        >
          <Text style={s.iconBtnText}>📁＋</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.iconBtn, { marginHorizontal: 5 }]} onPress={() => setShowNas(true)}>
          <Text style={s.iconBtnText}>💽</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.iconBtn, { marginHorizontal: 5 }]} onPress={() => setShowAgenda(true)} accessibilityLabel="Agenda">
          <Text style={s.iconBtnText}>📅</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.iconBtn, { marginHorizontal: 5 }]} onPress={() => setShowShares(true)}>
          <Text style={s.iconBtnText}>🔗</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.iconBtn, { marginHorizontal: 5 }]} onPress={() => setShowTrash(true)}>
          <Text style={s.iconBtnText}>🗑️</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.iconBtn, { marginHorizontal: 5 }]} onPress={onLock} accessibilityLabel="Verrouiller">
          <Image source={{ uri: ICON_LOGOUT }} style={{ width: 26, height: 26 }} />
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
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
          <Text style={{ flex: 1, color: COLORS.muted, fontSize: 13 }}>
            {selecting
              ? count + ' sélectionné' + (count > 1 ? 's' : '')
              : data.nasFree && data.nasTotal
                ? 'Cloud : ' + data.cloudSize + ' sur ' + data.nasTotal + ' · NAS : ' + data.nasFree + ' libres'
                : ''}
          </Text>
          {selecting ? (
            <>
              <TouchableOpacity
                onPress={() => {
                  const all = {};
                  items.forEach((it) => {
                    all[it.key] = it;
                  });
                  setSelected(all);
                }}
              >
                <Text style={bar.link}>Tout</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={stopSelect}>
                <Text style={bar.link}>Annuler</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity
              onPress={() => {
                setError('');
                setSelecting(true);
              }}
            >
              <Text style={bar.link}>☑️ Sélectionner</Text>
            </TouchableOpacity>
          )}
        </View>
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
          contentContainerStyle={{ paddingBottom: insets.bottom + (selecting ? 90 : 16) }}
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
          extraData={hoverKey + '|' + (dragFile ? dragFile.id : '') + '|' + selecting + '|' + Object.keys(selected).join(',')}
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
                  style={[s.row, hoverKey === 'd:' + item.path || selected[item.key] ? { backgroundColor: '#dbeafe' } : null]}
                  onPress={() => (selecting ? toggle(item) : load(item.path))}
                  onLongPress={selecting ? undefined : () => setFolderShare(item)}
                  delayLongPress={450}
                >
                  {selecting ? <Text style={{ fontSize: 22, marginRight: 10 }}>{selected[item.key] ? '☑️' : '⬜'}</Text> : null}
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
                style={[s.row, dragFile && dragFile.id === item.id ? { opacity: 0.4 } : null, selected[item.key] ? { backgroundColor: '#dbeafe' } : null]}
                onPress={() => (selecting ? toggle(item) : setFile(item))}
                onLongPress={selecting ? undefined : () => startDrag(item)}
                delayLongPress={350}
                onPressOut={() => {
                  if (dragRef.current && !capturingRef.current) {
                    finishDrag(false);
                  }
                }}
              >
                {selecting ? <Text style={{ fontSize: 22, marginRight: 10 }}>{selected[item.key] ? '☑️' : '⬜'}</Text> : null}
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

      {selecting ? (
        <View style={[bar.wrap, { paddingBottom: insets.bottom + 8 }]}>
          {bulk ? <Text style={[s.rowMeta, { textAlign: 'center', marginBottom: 6 }]}>{bulk}</Text> : null}
          <View style={bar.row}>
            <TouchableOpacity style={bar.btn} onPress={() => setBulkPanel('move')} disabled={count === 0 || bulk !== ''}>
              <Text style={bar.text}>Déplacer</Text>
            </TouchableOpacity>
            <TouchableOpacity style={bar.btn} onPress={bulkDelete} disabled={count === 0 || bulk !== ''}>
              <Text style={bar.danger}>Supprimer</Text>
            </TouchableOpacity>
            <TouchableOpacity style={bar.btn} onPress={bulkDownload} disabled={count === 0 || bulk !== ''}>
              <Text style={bar.text}>Télécharger</Text>
            </TouchableOpacity>
            <TouchableOpacity style={bar.btn} onPress={() => setBulkPanel('days')} disabled={count === 0 || bulk !== ''}>
              <Text style={bar.text}>Partager</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      <Modal visible={bulkPanel === 'move'} animationType="slide" onRequestClose={() => setBulkPanel(null)}>
        <View style={[s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <FolderPicker
            subtitle={count + ' élément' + (count > 1 ? 's' : '')}
            chooseLabel="Déplacer dans"
            onChoose={bulkMove}
            onCancel={() => setBulkPanel(null)}
          />
        </View>
      </Modal>

      <Modal visible={bulkPanel === 'days'} transparent animationType="slide" onRequestClose={() => setBulkPanel(null)}>
        <View style={s.overlay}>
          <View style={[s.sheet, { paddingBottom: insets.bottom + 18 }]}>
            <Text style={s.sheetTitle}>Créer les liens de partage</Text>
            <Text style={s.sheetMeta}>
              {count} élément{count > 1 ? 's' : ''} · durée de validité des liens :
            </Text>
            {[1, 7, 30].map((d) => (
              <TouchableOpacity key={d} style={s.sheetBtn} onPress={() => bulkShare(d)}>
                <Text style={s.sheetBtnText}>{d === 1 ? '1 jour' : d + ' jours'}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={s.sheetBtn} onPress={() => setBulkPanel(null)}>
              <Text style={s.sheetBtnText}>Annuler</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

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
  const [newName, setNewName] = useState(file.name);
  const [kb, setKb] = useState(0); // hauteur du clavier : la feuille remonte pour que le champ reste visible
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setKb(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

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

  // Renomme le fichier ou le dossier (rien n'est écrasé : un nom déjà pris est refusé avec un message).
  const rename = async () => {
    const name = newName.trim();
    if (!name || busy) {
      return;
    }
    if (name === file.name) {
      setView('menu');
      return;
    }
    setBusy('rename');
    setError('');
    try {
      if (isFolder) {
        await api.renameFolder(file.path, name);
      } else {
        await api.renameFile(file.id, name);
      }
      onMoved();
    } catch (e) {
      setBusy('');
      setError(e.message);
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
        <View style={[s.sheet, { paddingBottom: kb > 0 ? kb + 12 : insets.bottom + 18 }]}>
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
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('rename')}>
                <Text style={s.sheetBtnText}>Renommer</Text>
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
              <TouchableOpacity style={s.sheetBtn} onPress={() => setView('rename')} disabled={busy !== ''}>
                <Text style={s.sheetBtnText}>Renommer</Text>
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

          {view === 'rename' ? (
            <>
              <TextInput
                style={s.input}
                value={newName}
                onChangeText={setNewName}
                placeholder={isFolder ? 'Nouveau nom du dossier' : 'Nouveau nom du fichier'}
                placeholderTextColor={COLORS.muted}
                autoFocus
                selectTextOnFocus
                maxLength={isFolder ? 60 : 200}
                onSubmitEditing={rename}
              />
              <TouchableOpacity style={s.sheetBtn} onPress={rename} disabled={busy !== '' || !newName.trim()}>
                <Text style={s.sheetBtnPrimary}>{busy === 'rename' ? 'Renommage…' : 'Renommer'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={s.sheetBtn}
                onPress={() => {
                  setNewName(file.name);
                  setError('');
                  setView('menu');
                }}
                disabled={busy !== ''}
              >
                <Text style={s.sheetBtnText}>Annuler</Text>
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
