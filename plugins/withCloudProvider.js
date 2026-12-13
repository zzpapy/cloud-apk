const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const PACKAGE = 'com.zzpapy.cloud';
const PROVIDER = PACKAGE + '.CloudDocumentsProvider';
const WATCH_SERVICE = PACKAGE + '.DepositWatchService';
const WATCH_ACTIVITY = PACKAGE + '.WatchActivity';
const KOTLIN_FILES = ['CloudDocumentsProvider.kt', 'DepositWatchService.kt', 'WatchActivity.kt'];
const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
];

// Ajoute « Mon cloud » au sélecteur de fichiers d'Android (fournisseur Kotlin) et la surveillance des
// dépôts (service Kotlin + activité invisible qui le démarre) : copie les fichiers Kotlin dans le projet
// Android généré et les déclare dans le manifeste.
module.exports = function withCloudProvider(config) {
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java', ...PACKAGE.split('.'));
      fs.mkdirSync(dir, { recursive: true });
      for (const file of KOTLIN_FILES) {
        fs.copyFileSync(path.join(cfg.modRequest.projectRoot, 'plugins', file), path.join(dir, file));
      }
      return cfg;
    },
  ]);

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const app = manifest.application[0];

    manifest['uses-permission'] = manifest['uses-permission'] || [];
    for (const name of PERMISSIONS) {
      if (!manifest['uses-permission'].some((p) => p.$['android:name'] === name)) {
        manifest['uses-permission'].push({ $: { 'android:name': name } });
      }
    }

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

    app.service = app.service || [];
    if (!app.service.some((x) => x.$['android:name'] === WATCH_SERVICE)) {
      app.service.push({
        $: {
          'android:name': WATCH_SERVICE,
          'android:exported': 'false',
          'android:foregroundServiceType': 'specialUse',
        },
        property: [
          {
            $: {
              'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
              'android:value': 'Surveillance des dépôts de fichiers (vérification toutes les minutes)',
            },
          },
        ],
      });
    }

    app.activity = app.activity || [];
    if (!app.activity.some((x) => x.$['android:name'] === WATCH_ACTIVITY)) {
      app.activity.push({
        $: {
          'android:name': WATCH_ACTIVITY,
          'android:exported': 'false',
          'android:excludeFromRecents': 'true',
          'android:theme': '@android:style/Theme.NoDisplay',
        },
      });
    }
    return cfg;
  });

  return config;
};
