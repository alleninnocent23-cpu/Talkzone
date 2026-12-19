import type { CapacitorConfig } from '@capacitor/cli';
import '@capacitor-firebase/authentication';

const config: CapacitorConfig = {
  appId: 'com.talkzone.app',
  appName: 'TalkZone',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0c0d0c',
  },
  plugins: {
    FirebaseAuthentication: {
      providers: ['google.com', 'phone'],
    },
  },
};

export default config;
