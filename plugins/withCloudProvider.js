const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withMainActivity } = require('expo/config-plugins');

const SHARED_TEXT_FILE_KOTLIN = `  override fun onNewIntent(intent: android.content.Intent) {
    markSharedTextFile(intent)
    super.onNewIntent(intent)
  }

  // Un fichier .txt partagé arrive en text/plain, et expo-sharing ne lit alors que le texte : on le présente comme un fichier.
  private fun markSharedTextFile(intent: android.content.Intent?) {
    if (intent?.action == android.content.Intent.ACTION_SEND && intent.type == "text/plain") {
      @Suppress("DEPRECATION")
      val stream = intent.getParcelableExtra<android.os.Parcelable>(android.content.Intent.EXTRA_STREAM)
      if (stream is android.net.Uri) {
        intent.type = "application/octet-stream"
      }
    }
  }
`;

const PACKAGE = 'com.zzpapy.cloud';
const PROVIDER = PACKAGE + '.CloudDocumentsProvider';
const WATCH_SERVICE = PACKAGE + '.DepositWatchService';
const WATCH_ACTIVITY = PACKAGE + '.WatchActivity';
const FT_SERVICE = PACKAGE + '.FtCalendarService';
const ADD_EVENT_ACTIVITY = PACKAGE + '.AddEventActivity';
const KOTLIN_FILES = ['CloudDocumentsProvider.kt', 'DepositWatchService.kt', 'WatchActivity.kt', 'CalendarBridge.kt', 'FtCalendarService.kt', 'AddEventActivity.kt'];
const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.READ_CALENDAR',
  'android.permission.WRITE_CALENDAR',
];

const FT_ACCESSIBILITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeViewClicked|typeWindowContentChanged|typeWindowStateChanged|typeNotificationStateChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagIncludeNotImportantViews|flagReportViewIds"
    android:canRetrieveWindowContent="true"
    android:notificationTimeout="200" />
`;

// Ajoute « Mon cloud » au sélecteur de fichiers d'Android (fournisseur Kotlin) et la surveillance des
// dépôts (service Kotlin + activité invisible qui le démarre) : copie les fichiers Kotlin dans le projet
// Android généré et les déclare dans le manifeste.
module.exports = function withCloudProvider(config) {
  // Partage d'un fichier .txt vers « Mon cloud » : ajout dans MainActivity.
  config = withMainActivity(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes('markSharedTextFile')) {
      const call = /^([ \t]*)super\.onCreate\(null\)/m;
      const head = /^class MainActivity.*\{[ \t]*\r?\n/m;
      if (!call.test(src) || !head.test(src)) {
        throw new Error('withCloudProvider : MainActivity.kt ne ressemble pas à ce qui est attendu');
      }
      src = src.replace(call, '$1markSharedTextFile(intent)\n$1super.onCreate(null)');
      src = src.replace(head, (m) => m + SHARED_TEXT_FILE_KOTLIN + '\n');
      cfg.modResults.contents = src;
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java', ...PACKAGE.split('.'));
      fs.mkdirSync(dir, { recursive: true });
      for (const file of KOTLIN_FILES) {
        fs.copyFileSync(path.join(cfg.modRequest.projectRoot, 'plugins', file), path.join(dir, file));
      }
      // Réglages du service d'accessibilité qui lit les pages de rendez-vous (bouton « Ajouter à l'agenda »).
      const xmlDir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, 'ft_accessibility.xml'), FT_ACCESSIBILITY_XML);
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

    if (!app.service.some((x) => x.$['android:name'] === FT_SERVICE)) {
      app.service.push({
        $: {
          'android:name': FT_SERVICE,
          'android:label': 'Mon cloud – agenda France Travail',
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
        },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.accessibilityservice.AccessibilityService' } }] }],
        'meta-data': [{ $: { 'android:name': 'android.accessibilityservice', 'android:resource': '@xml/ft_accessibility' } }],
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

    // « Mon cloud » dans la liste « Ajouter à l'agenda » des applis (demande standard d'Android).
    if (!app.activity.some((x) => x.$['android:name'] === ADD_EVENT_ACTIVITY)) {
      app.activity.push({
        $: {
          'android:name': ADD_EVENT_ACTIVITY,
          'android:label': 'Mon cloud (agenda)',
          'android:exported': 'true',
          'android:excludeFromRecents': 'true',
          'android:theme': '@android:style/Theme.NoDisplay',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.intent.action.INSERT' } }],
            category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
            data: [{ $: { 'android:mimeType': 'vnd.android.cursor.dir/event' } }, { $: { 'android:mimeType': 'vnd.android.cursor.item/event' } }],
          },
        ],
      });
    }

    // « Ouvrir avec Mon cloud » pour les fichiers de rendez-vous (.ics) : l'appli les ajoute à l'agenda.
    const main = (app.activity || []).find((x) => x.$['android:name'] === '.MainActivity');
    if (main) {
      main['intent-filter'] = main['intent-filter'] || [];
      const already = main['intent-filter'].some((f) => (f.data || []).some((d) => d.$['android:mimeType'] === 'text/calendar'));
      if (!already) {
        main['intent-filter'].push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
          data: [
            { $: { 'android:mimeType': 'text/calendar' } },
            { $: { 'android:mimeType': 'text/x-vcalendar' } },
            { $: { 'android:mimeType': 'application/ics' } },
          ],
        });
        main['intent-filter'].push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
          data: [
            { $: { 'android:scheme': 'file' } },
            { $: { 'android:scheme': 'content' } },
            { $: { 'android:host': '*' } },
            { $: { 'android:mimeType': '*/*' } },
            { $: { 'android:pathPattern': '.*\\\\.ics' } },
          ],
        });
      }
    }
    return cfg;
  });

  return config;
};
