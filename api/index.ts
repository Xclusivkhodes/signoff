// Vercel serverless entry: every route is rewritten here (see vercel.json).
import { createApp } from "../src/server.js";

const app = createApp();

export default app;
