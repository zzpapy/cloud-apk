import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Image, Text, TouchableOpacity, View } from 'react-native';

import * as api from '../api';
import { COLORS } from '../config';
import { formatDate, formatSize } from '../format';
import { useInsets } from '../insets';
import { s } from '../styles';

// Corbeille : restaurer, supprimer définitivement, vider.
export default function TrashScreen({ onBack }) {
  const insets = useInsets();
  const [items, setItems] = useState(null);
  const [retention, setRetention] = useState(30);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.trashList();
      setItems(res.items || []);
      setRetention(res.retention || 30);
    } catch (e) {
      setError(e.message);
      setItems((cur) => cur || []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const run = async (action, successMessage) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await action();
      setMessage(successMessage || (res && res.message) || '');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const restore = (item) => run(() => api.trashRestore(item.id));

  const removeForever = (item) =>
    Alert.alert('Supprimer définitivement ?', '« ' + item.name + ' » sera supprimé du NAS. Cette action est irréversible.', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => run(() => api.trashDelete(item.id), 'Supprimé définitivement.') },
    ]);

  const emptyAll = () =>
    Alert.alert('Vider la corbeille ?', 'Tout sera supprimé définitivement. Cette action est irréversible.', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Vider', style: 'destructive', onPress: () => run(() => api.trashEmpty(), 'Corbeille vidée.') },
    ]);

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={onBack}>
          <Text style={s.iconBtnText}>‹ Retour</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>
          Corbeille
        </Text>
        {items && items.length > 0 ? (
          <TouchableOpacity style={s.iconBtn} onPress={emptyAll} disabled={busy}>
            <Text style={[s.iconBtnText, { color: COLORS.danger }]}>Vider</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={[s.info, { margin: 12 }]}>Les éléments supprimés sont conservés {retention} jours.</Text>
      {error ? <Text style={s.error}>{error}</Text> : null}
      {message ? <Text style={[s.info, { color: COLORS.ok, marginBottom: 8 }]}>{message}</Text> : null}

      {items === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={COLORS.primary} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => String(it.id)}
          contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
          ListEmptyComponent={<Text style={s.empty}>La corbeille est vide.</Text>}
          renderItem={({ item }) => (
            <View style={[s.row, { alignItems: 'flex-start' }]}>
              {item.thumb ? (
                <Image source={api.trashThumbSource(item.id)} style={s.rowThumb} />
              ) : (
                <View style={s.rowIcon}>
                  <Text style={s.rowIconText}>{item.kind === 'folder' ? '📁' : '📄'}</Text>
                </View>
              )}
              <View style={s.rowBody}>
                <Text style={s.rowName} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={s.rowMeta}>
                  {item.kind === 'folder' ? item.count + ' fichier' + (item.count > 1 ? 's' : '') + ' · ' : ''}
                  {formatSize(item.size)} · venait de « {item.parent || 'Mon cloud'} » · supprimé le {formatDate(item.date)} · reste {item.daysLeft} j
                </Text>
                <View style={{ flexDirection: 'row', marginTop: 8 }}>
                  <TouchableOpacity style={[s.btnLight, { marginRight: 8, paddingVertical: 8 }]} onPress={() => restore(item)} disabled={busy}>
                    <Text style={s.btnLightText}>Restaurer</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btnLight, { paddingVertical: 8 }]} onPress={() => removeForever(item)} disabled={busy}>
                    <Text style={[s.btnLightText, { color: COLORS.danger }]}>Supprimer</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
        />
      )}
    </View>
  );
}
