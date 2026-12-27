import fs from 'node:fs';
import path from 'node:path';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { VitePlugin } from '@electron-forge/plugin-vite';

const config = {
  packagerConfig: {
    name: 'Sellnoww',
    executableName: 'sellnoww',
    appBundleId: 'com.sellnoww.desktop',
    icon: './assets/icon',
    extraResource: ['./assets/icon.png'],
    asar: true,
  },
  rebuildConfig: {},
  hooks: {
    packageAfterCopy: async (_forgeConfig: unknown, buildPath: string) => {
      const src = path.resolve(__dirname, 'node_modules', 'playwright-core');
      if (!fs.existsSync(src)) {
        throw new Error(`playwright-core not found at ${src}`);
      }
      const dest = path.join(buildPath, 'node_modules', 'playwright-core');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(src, dest, { recursive: true });
    },
  },
  makers: [
    new MakerSquirrel({
      name: 'sellnoww',
      authors: 'Sellnoww',
      description: 'Sellnoww Desktop — Utilidad local para republicación asistida de anuncios',
      setupExe: 'Sellnoww-0.1.2-Setup.exe',
      setupIcon: './assets/icon.ico',
    }),
    new MakerZIP({}, ['win32', 'linux']),
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: 'src/main/index.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload/index.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
