import { createHyzeroniServer } from "./server.ts";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new RangeError("PORT must be an integer between 1 and 65535.");
}

const { httpServer } = createHyzeroniServer();
httpServer.listen(port, () => {
  console.log(`Hyzeroni server listening on http://localhost:${port}`);
});
