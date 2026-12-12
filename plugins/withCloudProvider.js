const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const PACKAGE = 'com.zzpapy.cloud';
const PROVIDER = PACKAGE + '.CloudDocumentsProvider';

// Ajoute « Mon cloud » au sélecteur de fichiers d'Android : copie le fournisseur Kotlin dans le projet
// Android généré et le déclare dans le manifeste.
module.exports = function withCloudProvider(config) {
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const source = path.join(cfg.modRequest.projectRoot, 'plugins', 'CloudDocumentsProvider.kt');
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java', ...PACKAGE.split('.'));
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(source, path.join(dir, 'CloudDocumentsProvider.kt'));
      return cfg;
    },
  ]);

  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application[0];
    app.provider = app.provider || [];
    if (!app.provider.some((p) => p.$['android:name'] === PROVIDER)) {
      app.provider.push({
        $: {
          'android:name': PROVIDER,
          'android:authorities': PACKAGE + '.documents',
          'android:exported': 'true',
          'android:grantUriPermissions': 'true',
          'android:permission': 'android.permission.MANAGE_DOCUMENTS',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.content.action.DOCUMENTS_PROVIDER' } }],
          },
        ],
      });
    }
    return cfg;
  });

  return config;
};
