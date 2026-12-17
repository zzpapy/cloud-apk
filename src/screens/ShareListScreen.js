import * as FileSystem from 'expo-file-system/legacy';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, FlatList, Image, Linking, PermissionsAndroid, Platform, Share, Switch, Text, TouchableOpacity, View } from 'react-native';

import * as api from '../api';
import FolderPicker from '../components/FolderPicker';
import { COLORS } from '../config';
import { formatDate } from '../format';
import { useInsets } from '../insets';
import { ICON_MAIL, ICON_SMS, ICON_WHATSAPP } from '../icons';
import { s } from '../styles';
import * as watch from '../watch';

const CALENDAR_PERMISSIONS = [PermissionsAndroid.PERMISSIONS.READ_CALENDAR, PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR];

async function calendarGranted() {
  if (Platform.OS !== 'android') {
    return false;
  }
  try {
    const read = await PermissionsAndroid.check(CALENDAR_PERMISSIONS[0]);
    const write = await PermissionsAndroid.check(CALENDAR_PERMISSIONS[1]);
    return read && write;
  } catch (e) {
    return false;
  }
}

// Service « lecture de France Travail » (accessibilité) : il écrit ce petit fichier quand Android l'a activé.
async function ftServiceOn() {
  try {
    return (await FileSystem.getInfoAsync(FileSystem.documentDirectory + 'ft-service.json')).exists;
  } catch (e) {
    return false;
  }
}

const send = {
  row: { flexDirection: 'row', marginTop: 10 },
  btn: { flexDirection: 'row', flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  text: { color: '#fff', fontSize: 14, fontWeight: '700' },
  icon: { width: 18, height: 18, marginRight: 8 },
  whatsapp: { backgroundColor: '#25d366', marginRight: 8 },
  sms: { backgroundColor: '#2563eb', marginRight: 8 },
  mail: { backgroundColor: '#6b7785' },
  remove: { marginTop: 8, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fdecec' },
  removeText: { color: '#d93025', fontSize: 15, fontWeight: '700' },
};

const alertBox = {
  box: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.card, marginHorizontal: 12, marginTop: 10, padding: 14, borderRadius: 14 },
  title: { color: COLORS.text, fontSize: 15, fontWeight: '700' },
  hint: { color: COLORS.muted, fontSize: 12, marginTop: 3 },
};

// Liste des liens de partage actifs : on peut les renvoyer par WhatsApp, SMS ou e-mail.
export default function ShareListScreen({ onBack }) {
  const insets = useInsets();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [watching, setWatching] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const [calendarOn, setCalendarOn] = useState(false);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [ftOn, setFtOn] = useState(false);
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.shareList();
      setItems(res.items || []);
    } catch (e) {
      setError(e.message);
      setItems((cur) => cur || []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    watch.isEnabled().then(setWatching);
  }, []);

  // Autorisation de l'agenda du téléphone : relue à l'ouverture et au retour depuis les paramètres d'Android.
  useEffect(() => {
    calendarGranted().then(setCalendarOn);
    ftServiceOn().then(setFtOn);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        calendarGranted().then(setCalendarOn);
        ftServiceOn().then(setFtOn);
      }
    });
    return () => sub.remove();
  }, []);

  const toggleCalendar = async (value) => {
    setError('');
    setCalendarBusy(true);
    try {
      if (value) {
        await PermissionsAndroid.requestMultiple(CALENDAR_PERMISSIONS);
        const granted = await calendarGranted();
        setCalendarOn(granted);
        if (!granted) {
          setError("L'accès à l'agenda a été refusé. Autorise « Agenda » dans les paramètres de l'application.");
          Linking.openSettings();
        }
      } else {
        // Android ne permet pas de retirer une autorisation depuis l'appli : on ouvre ses paramètres.
        Linking.openSettings();
      }
    } catch (e) {
      setError(e.message || "Impossible de changer l'autorisation de l'agenda.");
      setCalendarOn(await calendarGranted());
    }
    setCalendarBusy(false);
  };

  // Android n'active un service d'accessibilité que depuis ses propres paramètres : on les ouvre.
  const toggleFt = async () => {
    setError('');
    try {
      await Linking.sendIntent('android.settings.ACCESSIBILITY_SETTINGS');
    } catch (e) {
      setError("Impossible d'ouvrir les réglages d'accessibilité. Ouvre Paramètres > Accessibilité > Applications installées > Mon cloud.");
    }
  };

  const toggleWatch = async (value) => {
    setError('');
    setWatchBusy(true);
    try {
      if (value) {
        await watch.enable();
      } else {
        await watch.disable();
      }
      setWatching(await watch.isEnabled());
    } catch (e) {
      setError(e.message || "Impossible de changer l'alerte.");
      setWatching(await watch.isEnabled());
    }
    setWatchBusy(false);
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (picking) {
        setPicking(false);
      } else {
        onBack();
      }
      return true;
    });
    return () => sub.remove();
  }, [onBack, picking]);

  // Nouveau lien de dépôt : on choisit le dossier, puis la durée.
  const createDeposit = async (folder, days) => {
    setError('');
    try {
      await api.createDepositLink(folder, days);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };

  const chooseFolder = (folder) => {
    setPicking(false);
    if (!folder) {
      setError('Choisis un dossier précis : un lien de dépôt ne peut pas viser la racine de Mon cloud.');
      return;
    }
    const name = folder.split('/').pop();
    Alert.alert('Durée du lien', '« ' + name + ' »', [
      { text: '1 jour', onPress: () => createDeposit(folder, 1) },
      { text: '7 jours', onPress: () => createDeposit(folder, 7) },
      { text: '30 jours', onPress: () => createDeposit(folder, 30) },
    ]);
  };

  const sendVia = async (item, kind) => {
    const text = (item.kind === 'deposit' ? 'Dépose tes fichiers dans « ' : 'Voici « ') + item.name + ' » : ' + item.url;
    const enc = encodeURIComponent(text);
    const url =
      kind === 'whatsapp'
        ? 'whatsapp://send?text=' + enc
        : kind === 'sms'
          ? 'sms:?body=' + enc
          : 'mailto:?subject=' + encodeURIComponent(item.name) + '&body=' + enc;
    setError('');
    try {
      await Linking.openURL(url);
    } catch (e) {
      setError(kind === 'whatsapp' ? "WhatsApp n'est pas installé sur ce téléphone." : "Impossible d'ouvrir cette application.");
    }
  };

  const sendOther = async (item) => {
    try {
      await Share.share({ message: item.url });
    } catch (e) {
      setError('Impossible de partager le lien.');
    }
  };

  const remove = (item) => {
    Alert.alert('Supprimer ce lien ?', '« ' + item.name + ' » : le lien ne fonctionnera plus. Les fichiers restent dans ton cloud.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          setError('');
          try {
            await api.deleteShare(item.id);
            setItems((cur) => (cur || []).filter((x) => x.id !== item.id));
          } catch (e) {
            setError(e.message);
          }
        },
      },
    ]);
  };

  if (picking) {
    return (
      <View style={[s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <FolderPicker
          subtitle="Les personnes qui ont le lien pourront envoyer des fichiers dans ce dossier, sans compte."
          chooseLabel="Lien de dépôt pour"
          onChoose={chooseFolder}
          onCancel={() => setPicking(false)}
        />
      </View>
    );
  }

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={onBack}>
          <Text style={s.iconBtnText}>‹ Retour</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>
          Mes liens
        </Text>
      </View>

      <View style={alertBox.box}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <Text style={alertBox.title}>Alerte de dépôt</Text>
          <Text style={alertBox.hint}>
            Une notification à chaque envoi reçu via un lien de dépôt (vérifié toutes les minutes). Une petite icône reste affichée en haut de l'écran tant que l'alerte est active.
          </Text>
        </View>
        <Switch value={watching} onValueChange={toggleWatch} disabled={watchBusy} />
      </View>

      <View style={alertBox.box}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <Text style={alertBox.title}>Agenda du téléphone</Text>
          <Text style={alertBox.hint}>
            Autorise l'accès à l'agenda du téléphone : l'agenda « Mon cloud » y est créé, et les rendez-vous qu'on y ajoute (par exemple depuis France Travail) arrivent dans l'Agenda du cloud. Demande aussi « Alerte de dépôt » activée.
          </Text>
        </View>
        <Switch value={calendarOn} onValueChange={toggleCalendar} disabled={calendarBusy} />
      </View>

      <View style={alertBox.box}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <Text style={alertBox.title}>Rendez-vous des autres applis</Text>
          <Text style={alertBox.hint}>
            Quand une appli (France Travail, etc.) a un bouton « Ajouter à mon agenda » et que tu le touches, « Mon cloud » lit la date, l'heure et l'adresse de la page et crée le rendez-vous dans l'agenda. Android demande d'activer « Mon cloud » dans Accessibilité ; le service ne retient que les pages qui ont ce bouton et une date avec une heure.
          </Text>
        </View>
        <Switch value={ftOn} onValueChange={toggleFt} />
      </View>

      <View style={{ paddingHorizontal: 12, marginTop: 10 }}>
        <TouchableOpacity style={s.btn} onPress={() => setPicking(true)}>
          <Text style={s.btnText}>＋ Nouveau lien de dépôt</Text>
        </TouchableOpacity>
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}

      {items === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={COLORS.primary} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => String(it.id)}
          contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
          ListEmptyComponent={<Text style={s.empty}>Aucun lien de partage actif.</Text>}
          renderItem={({ item }) => (
            <View style={[s.row, { flexDirection: 'column', alignItems: 'stretch' }]}>
              <Text style={s.rowName} numberOfLines={2}>
                {item.kind === 'folder' ? '📁 ' : item.kind === 'deposit' ? '📥 ' : ''}
                {item.name}
              </Text>
              <Text style={s.rowMeta}>Valable jusqu'au {formatDate(item.expires)}</Text>
              <Text selectable style={[s.rowMeta, { color: COLORS.text, marginTop: 6 }]}>
                {item.url}
              </Text>
              <View style={send.row}>
                <TouchableOpacity style={[send.btn, send.whatsapp]} onPress={() => sendVia(item, 'whatsapp')}>
                  <Image source={{ uri: ICON_WHATSAPP }} style={send.icon} />
                  <Text style={send.text} numberOfLines={1}>WhatsApp</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[send.btn, send.sms]} onPress={() => sendVia(item, 'sms')}>
                  <Image source={{ uri: ICON_SMS }} style={send.icon} />
                  <Text style={send.text} numberOfLines={1}>SMS</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[send.btn, send.mail]} onPress={() => sendVia(item, 'mail')}>
                  <Image source={{ uri: ICON_MAIL }} style={send.icon} />
                  <Text style={send.text} numberOfLines={1}>E-mail</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity style={[s.btnLight, { marginTop: 8 }]} onPress={() => sendOther(item)}>
                <Text style={s.btnLightText}>Envoyer le lien…</Text>
              </TouchableOpacity>
              <TouchableOpacity style={send.remove} onPress={() => remove(item)}>
                <Text style={send.removeText}>Supprimer le lien</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      )}
    </View>
  );
}
