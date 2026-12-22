import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vibechat.app',
  appName: 'VibeChat',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    url: 'https://chathubapp.ai.studio',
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
