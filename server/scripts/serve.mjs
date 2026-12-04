import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const port = Number(process.env.PORT ?? 4321);
const types = {
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".bin": "application/octet-stream",
};

createServer(async (req, res) => {
  console.log(new Date().toISOString(), req.socket.remoteAddress, req.method, req.url);
  const name = req.url === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]).slice(1);
  try {
    const body = await readFile(path.join(root, path.basename(name)));
    res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, () => console.log(`http://localhost:${port}/ (frame.bin: /frame.bin)`));
