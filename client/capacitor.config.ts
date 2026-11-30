import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.matchdaypro.app',
  appName: 'MatchDay Pro',
  webDir: 'dist',
  plugins: {
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#090b0f',
      overlaysWebView: false,
    },
    SplashScreen: {
      launchShowDuration: 500,
      launchAutoHide: true,
      backgroundColor: '#090b0f',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: false,
    },
  },
}

export default config
