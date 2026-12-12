import React, { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';

import { useInsets } from '../insets';
import FolderPicker from '../components/FolderPicker';
import UploadPanel from '../components/UploadPanel';
import { s } from '../styles';

// Fichiers reçus par le menu « Partager » d'Android : choix du dossier puis envoi.
export default function ShareScreen({ files, onDone }) {
  const insets = useInsets();
  const [folder, setFolder] = useState(null); // null = pas encore choisi

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (folder === null) {
        onDone();
      }
      return true;
    });
    return () => sub.remove();
  }, [folder, onDone]);

  if (folder === null) {
    return (
      <View style={[s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <FolderPicker
          subtitle={files.length + ' fichier' + (files.length > 1 ? 's' : '') + ' à envoyer'}
          onChoose={setFolder}
          onCancel={onDone}
        />
      </View>
    );
  }

  return (
    <View style={[s.screen, { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 18, paddingHorizontal: 18 }]}>
      <UploadPanel files={files} folder={folder} onClose={onDone} />
    </View>
  );
}
