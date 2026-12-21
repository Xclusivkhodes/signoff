import { createApp, store } from "./server.js";

const PORT = Number(process.env.PORT || 7860);

if (store.backend === "blob") {
  console.log("Signoff storage: Vercel Blob (persistent)");
} else if (store.ephemeral) {
  console.warn("Signoff storage: /tmp on Vercel WITHOUT Blob — reports are ephemeral. Connect a Vercel Blob store (BLOB_READ_WRITE_TOKEN).");
} else {
  console.log("Signoff storage: local disk");
}

if (process.env.SIGNOFF_NO_LISTEN !== "1") {
  const app = createApp();
  app.listen(PORT, "0.0.0.0", () => {
    console.log("Signoff listening on http://0.0.0.0:" + PORT);
  });
}
