import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';

import * as api from '../api';
import { COLORS } from '../config';
import { useInsets } from '../insets';
import { s } from '../styles';

const REMINDERS = [
  { value: null, label: 'Aucun' },
  { value: 0, label: "À l'heure" },
  { value: 5, label: '5 min' },
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 h' },
  { value: 120, label: '2 h' },
  { value: 1440, label: '1 jour' },
];

const f = {
  label: { color: COLORS.muted, fontSize: 13, marginTop: 12, marginBottom: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: COLORS.line, marginRight: 8, marginBottom: 8, backgroundColor: COLORS.card },
  chipOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { color: COLORS.text, fontSize: 14 },
  chipTextOn: { color: COLORS.primaryText, fontWeight: '700' },
  day: { color: COLORS.muted, fontSize: 13, fontWeight: '700', marginTop: 14, marginBottom: 6, marginHorizontal: 12, textTransform: 'capitalize' },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.card, marginHorizontal: 12, marginBottom: 6, padding: 12, borderRadius: 12 },
};

// « 2026-12-14 » -> « 14/12/2026 »
function toDisplay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

// « 14/12/2026 » (ou 14/12/26, 14-12-2026) -> « 2026-12-14 », ou '' si invalide.
function toIso(text) {
  const m = /^\s*(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{2}|\d{4})\s*$/.exec(text || '');
  if (!m) {
    return '';
  }
  const year = m[3].length === 2 ? '20' + m[3] : m[3];
  return year + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
}

// « 9:5 », « 930 », « 9h30 » -> « 09:30 » ; '' si vide ; null si invalide.
function cleanTime(text) {
  const t = (text || '').trim().replace('h', ':').replace('H', ':');
  if (t === '') {
    return '';
  }
  const m = /^(\d{1,2}):?(\d{2})$/.exec(t);
  return m ? m[1].padStart(2, '0') + ':' + m[2] : null;
}

function todayDisplay() {
  const d = new Date();
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
}

// Agenda : événements à venir, ajout / modification, rappel par notification (via l'alerte de dépôt).
export default function AgendaScreen({ onBack }) {
  const insets = useInsets();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // null = liste ; sinon formulaire { id, title, date, start, end, remind }
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.agendaList();
      setItems(data.items || []);
      setError('');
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
      if (form) {
        setForm(null);
      } else {
        onBack();
      }
      return true;
    });
    return () => sub.remove();
  }, [onBack, form]);

  const openNew = () => {
    setError('');
    setForm({ id: null, title: '', date: todayDisplay(), start: '', end: '', remind: 15 });
  };

  const openEdit = (item) => {
    setError('');
    setForm({ id: item.id, title: item.title, date: toDisplay(item.date), start: item.start, end: item.end || '', remind: item.remind });
  };

  const save = async () => {
    const date = toIso(form.date);
    const start = cleanTime(form.start);
    const end = cleanTime(form.end);
    if (form.title.trim() === '') {
      setError("Donne un titre à l'événement.");
      return;
    }
    if (!date) {
      setError('La date doit ressembler à 24/12/2026.');
      return;
    }
    if (!start) {
      setError("L'heure de début doit ressembler à 14:30.");
      return;
    }
    if (end === null) {
      setError("L'heure de fin doit ressembler à 15:30.");
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.agendaSave(form.id, { title: form.title.trim(), date, start, end, remind: form.remind });
      setForm(null);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = (item) => {
    Alert.alert('Supprimer cet événement ?', '« ' + item.title + ' »', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          setError('');
          try {
            await api.agendaDelete(item.id);
            setItems((cur) => (cur || []).filter((x) => x.id !== item.id));
          } catch (e) {
            setError(e.message);
          }
        },
      },
    ]);
  };

  if (form) {
    return (
      <KeyboardAvoidingView style={[s.screen, { paddingTop: insets.top }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.header}>
          <TouchableOpacity style={s.iconBtn} onPress={() => setForm(null)}>
            <Text style={s.iconBtnText}>‹ Retour</Text>
          </TouchableOpacity>
          <Text style={s.headerTitle} numberOfLines={1}>
            {form.id ? "Modifier l'événement" : 'Nouvel événement'}
          </Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: insets.bottom + 30 }} keyboardShouldPersistTaps="handled">
          <Text style={f.label}>Titre</Text>
          <TextInput style={s.input} placeholder="Ex. Rendez-vous dentiste" value={form.title} onChangeText={(v) => setForm({ ...form, title: v })} maxLength={150} />
          <Text style={f.label}>Date</Text>
          <TextInput style={s.input} placeholder="JJ/MM/AAAA, ex. 24/12/2026" value={form.date} onChangeText={(v) => setForm({ ...form, date: v })} keyboardType="numbers-and-punctuation" />
          <Text style={f.label}>Heure de début</Text>
          <TextInput style={s.input} placeholder="HH:MM, ex. 14:30" value={form.start} onChangeText={(v) => setForm({ ...form, start: v })} keyboardType="numbers-and-punctuation" />
          <Text style={f.label}>Heure de fin (facultatif)</Text>
          <TextInput style={s.input} placeholder="HH:MM, ex. 15:30" value={form.end} onChangeText={(v) => setForm({ ...form, end: v })} keyboardType="numbers-and-punctuation" />
          <Text style={f.label}>Rappel sur le téléphone</Text>
          <View style={f.chips}>
            {REMINDERS.map((r) => (
              <TouchableOpacity key={String(r.value)} style={[f.chip, form.remind === r.value ? f.chipOn : null]} onPress={() => setForm({ ...form, remind: r.value })}>
                <Text style={[f.chipText, form.remind === r.value ? f.chipTextOn : null]}>{r.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {error ? <Text style={[s.error, { marginTop: 10 }]}>{error}</Text> : null}
          <TouchableOpacity style={[s.btn, { marginTop: 16 }]} onPress={save} disabled={busy}>
            {busy ? <ActivityIndicator color={COLORS.primaryText} /> : <Text style={s.btnText}>Enregistrer</Text>}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // La liste est regroupée par jour.
  const rows = [];
  let lastDate = '';
  for (const it of items || []) {
    if (it.date !== lastDate) {
      rows.push({ key: 'd' + it.date, day: it.label });
      lastDate = it.date;
    }
    rows.push({ key: 'e' + it.id, item: it });
  }

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={onBack}>
          <Text style={s.iconBtnText}>‹ Retour</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>
          Agenda
        </Text>
      </View>

      <View style={{ paddingHorizontal: 12, marginTop: 10 }}>
        <TouchableOpacity style={s.btn} onPress={openNew}>
          <Text style={s.btnText}>＋ Nouvel événement</Text>
        </TouchableOpacity>
      </View>

      {error ? <Text style={[s.error, { marginTop: 10 }]}>{error}</Text> : null}

      {items === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={COLORS.primary} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={<Text style={s.empty}>Aucun événement à venir.</Text>}
          renderItem={({ item: r }) =>
            r.day ? (
              <Text style={f.day}>{r.day}</Text>
            ) : (
              <TouchableOpacity style={f.card} onPress={() => openEdit(r.item)} onLongPress={() => remove(r.item)}>
                <View style={s.rowBody}>
                  <Text style={s.rowName}>{r.item.title}</Text>
                  <Text style={s.rowMeta}>
                    {r.item.start}
                    {r.item.end ? ' – ' + r.item.end : ''}
                    {r.item.remindLabel ? '  ·  🔔 ' + r.item.remindLabel : ''}
                  </Text>
                </View>
                <TouchableOpacity style={s.iconBtn} onPress={() => remove(r.item)} accessibilityLabel="Supprimer">
                  <Text style={s.iconBtnText}>🗑️</Text>
                </TouchableOpacity>
              </TouchableOpacity>
            )
          }
        />
      )}
    </View>
  );
}
