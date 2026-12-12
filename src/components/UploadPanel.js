import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';

import { uploadFile } from '../api';
import { COLORS } from '../config';
import { s } from '../styles';

const LABELS = { wait: 'En attente', up: 'Envoi…', ok: 'Envoyé', err: 'Échec' };

// Envoie les fichiers un par un dans le dossier `folder` (chemin, '' = racine).
// Démarre tout seul. `onClose(nombreEnvoyés)` est appelé par le bouton « Fermer ».
export default function UploadPanel({ files, folder, onClose }) {
  const [items, setItems] = useState(() =>
    files.map((f, i) => ({ ...f, key: String(i), state: 'wait', progress: 0, error: '', finalName: '' }))
  );
  const [running, setRunning] = useState(false);
  const itemsRef = useRef(items);
  const runningRef = useRef(false);
  const cancelled = useRef(false);
  const control = useRef({ task: null });
  const lastPct = useRef({});
  const alive = useRef(true);

  itemsRef.current = items;

  const patch = useCallback((key, p) => {
    if (alive.current) {
      setItems((cur) => cur.map((it) => (it.key === key ? { ...it, ...p } : it)));
    }
  }, []);

  const run = useCallback(async () => {
    if (runningRef.current) {
      return;
    }
    runningRef.current = true;
    cancelled.current = false;
    setRunning(true);

    const todo = itemsRef.current.filter((it) => it.state === 'wait' || it.state === 'err');
    for (const it of todo) {
      if (cancelled.current || !alive.current) {
        break;
      }
      patch(it.key, { state: 'up', progress: 0, error: '' });
      try {
        const res = await uploadFile(
          it,
          folder,
          (p) => {
            const pct = Math.round(p * 100);
            if (lastPct.current[it.key] !== pct) {
              lastPct.current[it.key] = pct;
              patch(it.key, { progress: p });
            }
          },
          control.current
        );
        patch(it.key, { state: 'ok', progress: 1, finalName: res.renamed ? res.name : '' });
      } catch (e) {
        patch(it.key, cancelled.current ? { state: 'wait', progress: 0 } : { state: 'err', error: e.message });
      }
    }

    runningRef.current = false;
    if (alive.current) {
      setRunning(false);
    }
  }, [folder, patch]);

  useEffect(() => {
    alive.current = true;
    run();
    return () => {
      alive.current = false;
    };
  }, [run]);

  const cancel = () => {
    cancelled.current = true;
    if (control.current.task) {
      control.current.task.cancelAsync().catch(() => {});
    }
  };

  const okCount = items.filter((it) => it.state === 'ok').length;
  const pending = items.filter((it) => it.state === 'wait' || it.state === 'err').length;

  return (
    <View style={{ flex: 1 }}>
      <Text style={s.sheetTitle}>
        {okCount} / {items.length} envoyé{okCount > 1 ? 's' : ''}
      </Text>
      <Text style={s.sheetMeta}>Dossier : {folder ? folder : 'Mon cloud'}</Text>

      <ScrollView style={{ flexGrow: 0 }}>
        {items.map((it) => (
          <View key={it.key} style={{ paddingVertical: 8 }}>
            <Text style={s.rowName} numberOfLines={1}>
              {it.name}
            </Text>
            <Text style={[s.rowMeta, it.state === 'err' && { color: COLORS.danger }, it.state === 'ok' && { color: COLORS.ok }]}>
              {it.state === 'err' ? it.error : LABELS[it.state]}
              {it.state === 'ok' && it.finalName ? ' (enregistré sous « ' + it.finalName + ' »)' : ''}
              {it.state === 'up' ? ' ' + Math.round(it.progress * 100) + ' %' : ''}
            </Text>
            {it.state === 'up' || it.state === 'ok' ? (
              <View style={s.bar}>
                <View style={[s.barFill, { width: Math.round(it.progress * 100) + '%' }]} />
              </View>
            ) : null}
          </View>
        ))}
      </ScrollView>

      <View style={{ marginTop: 14 }}>
        {running ? (
          <TouchableOpacity style={s.btnLight} onPress={cancel}>
            <Text style={s.btnLightText}>Annuler l'envoi</Text>
          </TouchableOpacity>
        ) : (
          <>
            {pending > 0 ? (
              <TouchableOpacity style={[s.btn, { marginBottom: 10 }]} onPress={run}>
                <Text style={s.btnText}>{items.some((it) => it.state === 'err') ? 'Réessayer' : 'Envoyer'}</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity style={s.btnLight} onPress={() => onClose(okCount)}>
              <Text style={s.btnLightText}>Fermer</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}
