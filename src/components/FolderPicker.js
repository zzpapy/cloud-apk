import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';

import { allFolders, createFolder } from '../api';
import { COLORS } from '../config';
import { s } from '../styles';

function parentOf(path) {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

function leaf(path) {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

// Choix d'un dossier existant (on navigue dedans) ou création d'un nouveau dossier.
export default function FolderPicker({ subtitle, onChoose, onCancel, chooseLabel = 'Envoyer dans' }) {
  const [folders, setFolders] = useState(null);
  const [current, setCurrent] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      setFolders(await allFolders());
    } catch (e) {
      setError(e.message);
      setFolders([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async () => {
    if (!name.trim() || busy) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await createFolder(name.trim(), current);
      await load();
      setCurrent(res.path);
      setName('');
      setCreating(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const children = (folders || []).filter((p) => parentOf(p) === current).sort((a, b) => a.localeCompare(b, 'fr'));
  const rows = current ? [{ up: true, path: parentOf(current) }, ...children.map((p) => ({ path: p }))] : children.map((p) => ({ path: p }));

  return (
    <View style={s.screen}>
      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={onCancel}>
          <Text style={s.iconBtnText}>Annuler</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>
          Choisir le dossier
        </Text>
      </View>

      <View style={{ padding: 14 }}>
        {subtitle ? <Text style={s.rowMeta}>{subtitle}</Text> : null}
        <Text style={[s.rowName, { marginTop: 4 }]} numberOfLines={2}>
          {current ? 'Mon cloud › ' + current.split('/').join(' › ') : 'Mon cloud'}
        </Text>
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}

      {folders === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={COLORS.primary} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => (r.up ? '..' : r.path)}
          ListEmptyComponent={<Text style={s.empty}>Aucun sous-dossier ici.</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity style={s.row} onPress={() => setCurrent(item.path)}>
              <View style={s.rowIcon}>
                <Text style={s.rowIconText}>{item.up ? '↩️' : '📁'}</Text>
              </View>
              <Text style={s.rowName}>{item.up ? 'Dossier parent' : leaf(item.path)}</Text>
            </TouchableOpacity>
          )}
        />
      )}

      <View style={{ padding: 14, backgroundColor: COLORS.card, borderTopWidth: 1, borderTopColor: COLORS.line }}>
        {creating ? (
          <View>
            <TextInput
              style={s.input}
              placeholder="Nom du nouveau dossier"
              placeholderTextColor={COLORS.muted}
              value={name}
              onChangeText={setName}
              autoFocus
              maxLength={60}
              onSubmitEditing={submit}
            />
            <View style={{ flexDirection: 'row' }}>
              <TouchableOpacity
                style={[s.btnLight, { flex: 1, marginRight: 8 }]}
                onPress={() => {
                  setCreating(false);
                  setName('');
                }}
              >
                <Text style={s.btnLightText}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btn, { flex: 1, width: undefined }]} onPress={submit} disabled={busy}>
                <Text style={s.btnText}>{busy ? 'Création…' : 'Créer'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View>
            <TouchableOpacity style={[s.btnLight, { marginBottom: 10 }]} onPress={() => setCreating(true)}>
              <Text style={s.btnLightText}>＋ Nouveau dossier{current ? ' dans « ' + leaf(current) + ' »' : ''}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.btn} onPress={() => onChoose(current)}>
              <Text style={s.btnText}>{chooseLabel} « {current ? leaf(current) : 'Mon cloud'} »</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}
