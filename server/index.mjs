import { createApp } from './app.mjs';

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';
const { server } = createApp({ dataDir: process.env.DATA_DIR ?? './data' });
server.listen(port, host, () => console.log(`time tracking listens on http://${host}:${port}`));
