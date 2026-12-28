# Locat

Locat is a self-hosted app for messaging, personal media libraries, file transfers, and attended remote access. The web app uses React and TypeScript, and the local server runs on Node.js. Messaging can use a private Matrix service.

## First public version

Version **1.0.0** is in release preparation. See [self-hosting](docs/SELF_HOSTING.md), [Windows desktop](desktop/README.md), [Android](android/README.md), and [Raspberry Pi](deploy/README-PI.md).

## Develop from the repository root

```sh
npm ci
npm run check
npm run lint
npm run test:all
npm run build
npm start
```
