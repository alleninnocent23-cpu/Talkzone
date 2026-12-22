import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vibechat.app',
  appName: 'VibeChat',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    url: 'https://ais-pre-5qnepskpqb7aiklcr6bjwa-110663197264.us-east5.run.app',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0c0d0c',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_vibechat',
      iconColor: '#25d366',
    },
  },
};

export default config;
