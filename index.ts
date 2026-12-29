import "dotenv/config";

import { app, createRetrievalServer } from "@/app";

import { isLocalRetrieval } from "@/lib/retrievalEnvironment";

const PORT: number = parseInt(process.env.PORT ?? "3001", 10);
const retrievalServer = createRetrievalServer();
const host = isLocalRetrieval() ? "127.0.0.1" : "0.0.0.0";
retrievalServer?.listen(8443, host, () => {
  console.log("Retrieval listening on port 8443");
});

app.listen(PORT, () => {
  console.log(`Running on Port ${PORT}`);
});
