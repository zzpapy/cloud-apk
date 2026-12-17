import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, KeyboardAvoidingView, Modal, PermissionsAndroid, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';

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

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const WEEK = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const f = {
  label: { color: COLORS.muted, fontSize: 13, marginTop: 12, marginBottom: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: COLORS.line, marginRight: 8, marginBottom: 8, backgroundColor: COLORS.card },
  chipOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { color: COLORS.text, fontSize: 14 },
  chipTextOn: { color: COLORS.primaryText, fontWeight: '700' },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, marginTop: 10 },
  monthTitle: { color: COLORS.text, fontSize: 18, fontWeight: '700', textTransform: 'capitalize', flex: 1, textAlign: 'center' },
  weekRow: { flexDirection: 'row', paddingHorizontal: 8, marginTop: 12 },
  weekCell: { width: '14.2857%', alignItems: 'center' },
  weekText: { color: COLORS.muted, fontSize: 13, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8, marginTop: 4 },
  cellBox: { width: '14.2857%', padding: 2 },
  cell: { height: 56, borderRadius: 10, backgroundColor: COLORS.card, alignItems: 'center', paddingTop: 6 },
  cellOut: { opacity: 0.4 },
  cellToday: { borderWidth: 2, borderColor: COLORS.primary },
  cellNum: { color: COLORS.text, fontSize: 16, fontWeight: '600' },
  dots: { flexDirection: 'row', marginTop: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.primary, marginHorizontal: 1 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: COLORS.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: '88%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  sheetTitle: { color: COLORS.text, fontSize: 17, fontWeight: '700', flex: 1, textTransform: 'capitalize' },
  evRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  evTime: { color: COLORS.text, fontSize: 18, fontWeight: '700' },
};

function pad(n) {
  return String(n).padStart(2, '0');
}

function iso(y, m, d) {
  return y + '-' + pad(m + 1) + '-' + pad(d);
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

// Saisie d'une heure : on tape les chiffres, le « : » se met tout seul (« 1000 » -> « 10:00 », « 930 » -> « 9:30 »).
function maskTime(text) {
  const all = (text || '').replace(/\D/g, '');
  if (all === '') {
    return '';
  }
  const hourLen = all[0] > '2' ? 1 : 2;
  const d = all.slice(0, hourLen + 2);
  return d.length <= hourLen ? d : d.slice(0, hourLen) + ':' + d.slice(hourLen);
}

// « 2026-12-14 » -> « lundi 14 décembre 2026 »
function dayLabel(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return DAYS[new Date(y, m - 1, d).getDay()] + ' ' + d + ' ' + MONTHS[m - 1] + ' ' + y;
}

const EMPTY_FORM = { id: null, title: '', start: '', end: '', remind: 15 };

// Agenda : calendrier du mois ; on touche un jour pour voir ses événements et en ajouter.
export default function AgendaScreen({ onBack }) {
  const insets = useInsets();
  const now = new Date();
  const todayIso = iso(now.getFullYear(), now.getMonth(), now.getDate());
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null); // « 2026-12-14 » quand la fenêtre du jour est ouverte
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false); // formulaire visible seulement après « Ajouter » ou « Modifier » quand le jour a déjà des événements

  const load = useCallback(async (silent) => {
    try {
      const data = await api.agendaList();
      setItems(data.items || []);
      setError('');
    } catch (e) {
      if (!silent) {
        setError(e.message);
      }
      setItems((cur) => cur || []);
    }
  }, []);

  // Mise à jour automatique : à l'ouverture, toutes les 15 secondes tant que l'appli est au premier plan, et au retour dans l'appli.
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        load(true);
      }
    }, 15000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        load(true);
      }
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [load]);

  // Autorisation d'accès à l'agenda du téléphone : sert à l'agenda « Mon cloud » proposé aux autres applis.
  useEffect(() => {
    if (Platform.OS === 'android') {
      PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.READ_CALENDAR, PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR]).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const byDay = {};
  for (const it of items || []) {
    (byDay[it.date] = byDay[it.date] || []).push(it);
  }

  const shift = (delta) => {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  };

  const goToday = () => {
    setYear(now.getFullYear());
    setMonth(now.getMonth());
  };

  const openDay = (day) => {
    setError('');
    setForm(EMPTY_FORM);
    setFormOpen(false);
    setSelected(day);
  };

  const closeDay = () => {
    setSelected(null);
    setForm(EMPTY_FORM);
    setFormOpen(false);
    setError('');
  };

  const editItem = (item) => {
    setError('');
    setForm({ id: item.id, title: item.title, start: item.start, end: item.end || '', remind: item.remind });
    setFormOpen(true);
  };

  const save = async () => {
    const start = cleanTime(form.start);
    const end = cleanTime(form.end);
    if (form.title.trim() === '') {
      setError("Donne un titre à l'événement.");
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
      await api.agendaSave(form.id, { title: form.title.trim(), date: selected, start, end, remind: form.remind });
      setForm(EMPTY_FORM);
      setFormOpen(false);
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
            if (form.id === item.id) {
              setForm(EMPTY_FORM);
              setFormOpen(false);
            }
          } catch (e) {
            setError(e.message);
          }
        },
      },
    ]);
  };

  // Grille du mois, semaine commençant le lundi.
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const total = Math.ceil((lead + daysInMonth) / 7) * 7;
  const cells = [];
  for (let i = 0; i < total; i++) {
    const d = new Date(year, month, 1 - lead + i);
    cells.push({ key: i, date: iso(d.getFullYear(), d.getMonth(), d.getDate()), num: d.getDate(), out: d.getMonth() !== month });
  }

  const dayItems = selected ? byDay[selected] || [] : [];
  const showForm = formOpen || dayItems.length === 0;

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

      <View style={f.monthBar}>
        <TouchableOpacity style={s.iconBtn} onPress={() => shift(-1)} accessibilityLabel="Mois précédent">
          <Text style={s.iconBtnText}>‹</Text>
        </TouchableOpacity>
        <Text style={f.monthTitle}>
          {MONTHS[month]} {year}
        </Text>
        <TouchableOpacity style={s.iconBtn} onPress={() => shift(1)} accessibilityLabel="Mois suivant">
          <Text style={s.iconBtnText}>›</Text>
        </TouchableOpacity>
      </View>
      <View style={{ alignItems: 'center' }}>
        <TouchableOpacity style={s.iconBtn} onPress={goToday}>
          <Text style={s.iconBtnText}>Aujourd'hui</Text>
        </TouchableOpacity>
      </View>

      <View style={f.weekRow}>
        {WEEK.map((w, i) => (
          <View key={i} style={f.weekCell}>
            <Text style={f.weekText}>{w}</Text>
          </View>
        ))}
      </View>

      {items === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={COLORS.primary} />
      ) : (
        <View style={f.grid}>
          {cells.map((c) => {
            const n = (byDay[c.date] || []).length;
            return (
              <View key={c.key} style={f.cellBox}>
                <TouchableOpacity style={[f.cell, c.out ? f.cellOut : null, c.date === todayIso ? f.cellToday : null]} onPress={() => openDay(c.date)}>
                  <Text style={f.cellNum}>{c.num}</Text>
                  {n > 0 ? (
                    <View style={f.dots}>
                      {Array.from({ length: Math.min(n, 3) }).map((_, i) => (
                        <View key={i} style={f.dot} />
                      ))}
                    </View>
                  ) : null}
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      )}

      {error && !selected ? <Text style={[s.error, { marginTop: 10 }]}>{error}</Text> : null}

      <Modal visible={selected !== null} transparent animationType="slide" onRequestClose={closeDay}>
        <KeyboardAvoidingView style={f.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={closeDay} />
          <View style={[f.sheet, { paddingBottom: insets.bottom }]}>
            <View style={f.sheetHead}>
              <Text style={f.sheetTitle}>{selected ? dayLabel(selected) : ''}</Text>
              <TouchableOpacity style={s.iconBtn} onPress={closeDay}>
                <Text style={s.iconBtnText}>Fermer</Text>
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
              {dayItems.map((it) => (
                <View key={it.id} style={f.evRow}>
                  <TouchableOpacity style={{ flex: 1 }} onPress={() => editItem(it)}>
                    <Text style={f.evTime}>
                      {it.start}
                      {it.end ? ' – ' + it.end : ''}
                    </Text>
                    <Text style={s.rowName}>{it.title}</Text>
                    {it.remindLabel ? <Text style={s.rowMeta}>🔔 {it.remindLabel}</Text> : null}
                  </TouchableOpacity>
                  <TouchableOpacity style={s.iconBtn} onPress={() => editItem(it)}>
                    <Text style={s.iconBtnText}>Modifier</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.iconBtn} onPress={() => remove(it)} accessibilityLabel="Supprimer">
                    <Text style={s.iconBtnText}>🗑️</Text>
                  </TouchableOpacity>
                </View>
              ))}

              {!showForm && error ? <Text style={[s.error, { marginTop: 10 }]}>{error}</Text> : null}
              {showForm ? (
                <View>
                <Text style={[f.sheetTitle, { marginTop: 14, textTransform: 'none' }]}>{form.id ? "Modifier l'événement" : 'Nouvel événement'}</Text>
                <Text style={f.label}>Titre</Text>
                <TextInput style={s.input} placeholder="Ex. Rendez-vous dentiste" value={form.title} onChangeText={(v) => setForm({ ...form, title: v })} maxLength={150} />
                <Text style={f.label}>Heure de début</Text>
                <TextInput style={s.input} placeholder="HH:MM, ex. 14:30" value={form.start} onChangeText={(v) => setForm({ ...form, start: maskTime(v) })} keyboardType="number-pad" maxLength={5} />
                <Text style={f.label}>Heure de fin (facultatif)</Text>
                <TextInput style={s.input} placeholder="HH:MM, ex. 15:30" value={form.end} onChangeText={(v) => setForm({ ...form, end: maskTime(v) })} keyboardType="number-pad" maxLength={5} />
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
                {form.id || (formOpen && dayItems.length > 0) ? (
                  <TouchableOpacity
                    style={{ marginTop: 10, alignItems: 'center' }}
                    onPress={() => {
                      setForm(EMPTY_FORM);
                      setFormOpen(false);
                      setError('');
                    }}
                  >
                    <Text style={s.iconBtnText}>{form.id ? 'Annuler la modification' : 'Annuler'}</Text>
                  </TouchableOpacity>
                ) : null}
                </View>
              ) : (
                <TouchableOpacity style={[s.btn, { marginTop: 16 }]} onPress={() => setFormOpen(true)}>
                  <Text style={s.btnText}>Ajouter un événement</Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
