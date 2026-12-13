import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { PermissionsAndroid, Platform } from 'react-native';

import { BASE_URL } from './config';

// Alerte de dépôt sur le téléphone : un petit service Android (DepositWatchService) interroge le site
// toutes les minutes. Il lit son jeton dans watch.json, fichier privé de l'appli : le fichier existe =
// l'alerte est activée. Le service est démarré / arrêté par une activité invisible (WatchActivity).
const WATCH_FILE = FileSystem.documentDirectory + 'watch.json';
const PROVIDER_FILE = FileSystem.documentDirectory + 'provider.json';
const ACTIVITY = 'com.zzpapy.cloud.WatchActivity';

function launch(mode) {
  return IntentLauncher.startActivityAsync('com.zzpapy.cloud.WATCH', { className: ACTIVITY, extra: { mode } });
}

export async function isEnabled() {
  try {
    return (await FileSystem.getInfoAsync(WATCH_FILE)).exists;
  } catch (e) {
    return false;
  }
}

// Active l'alerte (nécessite d'être connecté : le jeton est lu dans provider.json).
export async function enable() {
  let token = '';
  try {
    token = JSON.parse(await FileSystem.readAsStringAsync(PROVIDER_FILE)).token || '';
  } catch (e) {
    token = '';
  }
  if (!token) {
    throw new Error('Connecte-toi d\'abord, puis réessaie.');
  }
  if (Platform.OS === 'android' && Platform.Version >= 33) {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
  await FileSystem.writeAsStringAsync(WATCH_FILE, JSON.stringify({ base: BASE_URL, token, stamp: Date.now() }));
  await launch('start');
  // Demande à Android de ne pas endormir l'appli (sinon la vérification peut s'arrêter écran éteint).
  try {
    await IntentLauncher.startActivityAsync('android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', {
      data: 'package:com.zzpapy.cloud',
    });
  } catch (e) {
    // fenêtre indisponible : l'alerte fonctionne quand même
  }
}

export async function disable() {
  await FileSystem.deleteAsync(WATCH_FILE, { idempotent: true });
  try {
    await launch('stop');
  } catch (e) {
    // le service se coupera de lui-même à la prochaine vérification (fichier absent)
  }
}

// Appelé à chaque connexion / déverrouillage : met à jour le jeton du service et le redémarre s'il a été arrêté
// (redémarrage du téléphone, application fermée de force…).
export async function refresh(token) {
  try {
    if (!(await isEnabled())) {
      return;
    }
    let stamp = Date.now();
    try {
      stamp = JSON.parse(await FileSystem.readAsStringAsync(WATCH_FILE)).stamp || stamp;
    } catch (e) {
      // fichier illisible : on repart sur un nouveau point de départ
    }
    await FileSystem.writeAsStringAsync(WATCH_FILE, JSON.stringify({ base: BASE_URL, token, stamp }));
    await launch('start');
  } catch (e) {
    // sans effet : l'interrupteur dans « Mes liens » permet de réessayer
  }
}
