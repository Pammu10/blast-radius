import { createApp } from './app';

const PORT = Number(process.env.PORT ?? 8080);
const { server } = createApp();
server.listen(PORT, () => {
  console.log(`Blast Radius server on http://localhost:${PORT}`);
});
