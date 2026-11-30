import { createApp } from "./create-app.js";

const port = Number(process.env.PORT ?? 3000);
const app = createApp({
  baseUrl: process.env.APP_BASE_URL ?? "https://objectid.app",
  cronSecret: process.env.CRON_SECRET ?? "cambiar-en-el-panel",
});

app.listen(port, () => {
  console.log(`ObjectID v1.0.0 escuchando en ${port}`);
});
