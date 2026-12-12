import { StatusBar } from 'react-native';

// Marges réservées en haut (barre d'état) et en bas (barre de navigation) :
// Android dessine l'appli sous ces barres. Valeurs fixes, sans module natif.
const INSETS = { top: StatusBar.currentHeight || 28, bottom: 48 };

export function useInsets() {
  return INSETS;
}
