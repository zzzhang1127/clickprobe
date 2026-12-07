import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const demoPath = fileURLToPath(new URL("./demo.html", import.meta.url));
const port = Number(process.env.PORT ?? 4173);

const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  createReadStream(demoPath).pipe(response);
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`ClickProbe demo: http://127.0.0.1:${port}\n`);
});
