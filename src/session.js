import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

const K_TOKEN = 'cloud_token';
const K_EMAIL = 'cloud_email';

export async function loadSaved() {
  try {
    const token = await SecureStore.getItemAsync(K_TOKEN);
    const email = await SecureStore.getItemAsync(K_EMAIL);
    return token && email ? { token, email } : null;
  } catch (e) {
    return null;
  }
}

export async function saveSession(token, email) {
  await SecureStore.setItemAsync(K_TOKEN, token);
  await SecureStore.setItemAsync(K_EMAIL, email);
}

export async function clearSession() {
  try {
    await SecureStore.deleteItemAsync(K_TOKEN);
    await SecureStore.deleteItemAsync(K_EMAIL);
  } catch (e) {
    // rien à supprimer
  }
}

// 'ok' = empreinte validée, 'none' = téléphone sans empreinte enregistrée, 'cancel' = refusée ou annulée.
export async function askFingerprint() {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    if (!hasHardware || !enrolled) {
      return 'none';
    }
    const res = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Connexion à Mon cloud',
      cancelLabel: 'Annuler',
    });
    return res.success ? 'ok' : 'cancel';
  } catch (e) {
    return 'cancel';
  }
}
