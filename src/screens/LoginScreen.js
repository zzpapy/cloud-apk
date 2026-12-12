import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';

import * as api from '../api';
import { COLORS } from '../config';
import { askFingerprint, clearSession, saveSession } from '../session';
import { s } from '../styles';

// Première connexion : e-mail + mot de passe. Ensuite : « Connexion » demande directement l'empreinte.
export default function LoginScreen({ saved, notice, hasIncomingShare, onLoggedIn, onForget }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(notice || '');
  const [busy, setBusy] = useState(false);

  const connectWithPassword = async () => {
    if (busy) {
      return;
    }
    if (!email.trim() || !password) {
      setError('Renseigne ton e-mail et ton mot de passe.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api.login(email, password);
      await saveSession(res.token, res.email);
      api.setToken(res.token);
      onLoggedIn({ token: res.token, email: res.email });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const connectWithFingerprint = async () => {
    if (busy) {
      return;
    }
    setError('');
    const check = await askFingerprint();
    if (check === 'cancel') {
      return;
    }
    setBusy(true);
    try {
      api.setToken(saved.token);
      await api.me();
      onLoggedIn({ token: saved.token, email: saved.email });
    } catch (e) {
      if (e.status === 401) {
        api.setToken(null);
        await clearSession();
        onForget('Session expirée, reconnecte-toi avec ton mot de passe.');
      } else {
        setError(e.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const otherAccount = async () => {
    if (saved) {
      api.setToken(saved.token);
      await api.logout().catch(() => {});
      api.setToken(null);
    }
    await clearSession();
    onForget('');
  };

  return (
    <ScrollView contentContainerStyle={s.center} keyboardShouldPersistTaps="handled" style={s.screen}>
      <Text style={s.title}>Mon cloud</Text>
      <Text style={s.subtitle}>
        {hasIncomingShare ? 'Connecte-toi pour envoyer les fichiers reçus.' : saved ? saved.email : 'Connecte-toi à ton espace.'}
      </Text>

      {saved ? null : (
        <>
          <TextInput
            style={s.input}
            placeholder="Adresse e-mail"
            placeholderTextColor={COLORS.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            value={email}
            onChangeText={setEmail}
          />
          <TextInput
            style={s.input}
            placeholder="Mot de passe"
            placeholderTextColor={COLORS.muted}
            secureTextEntry
            autoCapitalize="none"
            textContentType="password"
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={connectWithPassword}
          />
        </>
      )}

      {error ? <Text style={s.error}>{error}</Text> : null}

      <TouchableOpacity style={s.btn} onPress={saved ? connectWithFingerprint : connectWithPassword} disabled={busy}>
        {busy ? <ActivityIndicator color={COLORS.primaryText} /> : <Text style={s.btnText}>Connexion</Text>}
      </TouchableOpacity>

      {saved ? (
        <TouchableOpacity onPress={otherAccount}>
          <Text style={s.link}>Utiliser un autre compte</Text>
        </TouchableOpacity>
      ) : null}
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}
