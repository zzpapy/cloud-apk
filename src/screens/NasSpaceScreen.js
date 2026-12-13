import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, Text, TouchableOpacity, View } from 'react-native';

import * as api from '../api';
import { COLORS } from '../config';
import { useInsets } from '../insets';
import { s } from '../styles';

const bar = {
  track: { height: 10, borderRadius: 5, backgroundColor: '#e5eaf1', overflow: 'hidden', marginTop: 6 },
  fill: { height: 10, borderRadius: 5, backgroundColor: '#2563eb' },
};

// Espace du NAS : chaque disque et chacun de ses dossiers partagés avec sa taille.
export default function NasSpaceScreen({ onBack }) {
  const insets = useInsets();
  const [volumes, setVolumes] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (refresh) => {
    setBusy(true);
    setError('');
    try {
      const res = await api.nasSpace(refresh);
      setVolumes(res.volumes || []);
    } catch (e) {
      setError(e.message);
      setVolumes((cur) => cur || []);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={onBack}>
          <Text style={s.iconBtnText}>‹ Retour</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>
          Espace NAS
        </Text>
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}

      {volumes === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={COLORS.primary} />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}>
          {volumes.map((v, i) => (
            <View key={i} style={{ marginTop: 14 }}>
              <View style={{ paddingHorizontal: 16 }}>
                <Text style={s.rowName}>Disque de {v.total}</Text>
                <Text style={s.rowMeta}>
                  {v.used} utilisés · {v.free} libres
                </Text>
                <View style={bar.track}>
                  <View style={[bar.fill, { width: Math.max(v.percent, 1) + '%' }]} />
                </View>
              </View>
              {v.folders.map((f) => (
                <View key={f.name} style={[s.row, { flexDirection: 'column', alignItems: 'stretch' }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={[s.rowName, f.cloud ? { color: COLORS.primary } : null]} numberOfLines={1}>
                      {f.cloud ? '☁️ ' : '📁 '}
                      {f.name}
                    </Text>
                    <Text style={s.rowMeta}>{f.size}</Text>
                  </View>
                  <View style={bar.track}>
                    <View style={[bar.fill, { width: Math.max(f.percent, 1) + '%' }]} />
                  </View>
                </View>
              ))}
            </View>
          ))}
          {volumes.length === 0 && !error ? <Text style={s.empty}>L'espace du NAS n'est pas disponible.</Text> : null}
          <TouchableOpacity style={[s.btnLight, { margin: 16 }]} onPress={() => load(true)} disabled={busy}>
            <Text style={s.btnLightText}>{busy ? 'Mesure en cours…' : 'Actualiser'}</Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </View>
  );
}
