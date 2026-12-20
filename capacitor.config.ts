import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.chathub.app',
  appName: 'ChatHub',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0c0d0c',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_chathub',
      iconColor: '#25d366',
    },
  },
};

export default config;
