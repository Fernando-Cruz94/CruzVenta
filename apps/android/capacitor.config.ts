import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.cruzventa.app",
  appName: "CruzVenta",
  webDir: "dist",
  // Business data must not end up in the device log.
  loggingBehavior: "none",
  android: { allowMixedContent: false },
  plugins: {
    CapacitorSQLite: { androidIsEncryption: false, androidBiometric: { biometricAuth: false } },
  },
};

export default config;
