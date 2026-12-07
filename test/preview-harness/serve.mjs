// Minimal static server for the preview harness: node serve.mjs <dir> <port>
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const [dir, port] = [path.resolve(process.argv[2]), Number(process.argv[3] ?? 5178)];
const types = { '.html': 'text/html', '.js': 'text/javascript' };
createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname) || 'index.html';
  try {
    const body = await readFile(path.join(dir, name));
    res.writeHead(200, { 'Content-Type': types[path.extname(name)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, '127.0.0.1');
