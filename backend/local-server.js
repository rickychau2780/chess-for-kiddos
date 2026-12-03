const http = require('http');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT_DIR = path.resolve(__dirname, '..');

// 1. Load .env from project root
const envPath = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([^=#]+?)\s*=\s*(.*)\s*$/);
    if (match) {
      const key = match[1];
      const val = match[2].replace(/^['"]|['"]$/g, '');
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

// 2. Intercept @google-cloud/functions-framework to register all 4 HTTP handlers
const handlers = {};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@google-cloud/functions-framework') {
    return {
      http(name, handler) {
        handlers[`/${name}`] = handler;
      }
    };
  }
  return origLoad.apply(this, arguments);
};

require('./ai-move/index.js');
require('./hint/index.js');
require('./puzzle/index.js');
require('./teach/index.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function handleRequest(req, res) {
  const urlPath = req.url.split('?')[0];
  const handler = handlers[urlPath];

  // If it matches one of the 4 API endpoints (/ai-move, /hint, /puzzle, /teach)
  if (handler) {
    const startMs = Date.now();
    const wrappedRes = {
      statusCode: 200,
      set(k, v) {
        res.setHeader(k, v);
        return this;
      },
      status(code) {
        this.statusCode = code;
        res.statusCode = code;
        return this;
      },
      send(body) {
        res.statusCode = this.statusCode;
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
        console.log(`[API] ${req.method} ${urlPath} -> ${this.statusCode} (${Date.now() - startMs}ms)`);
        return this;
      },
      json(obj) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = this.statusCode;
        res.end(JSON.stringify(obj));
        console.log(`[API] ${req.method} ${urlPath} -> ${this.statusCode} (${Date.now() - startMs}ms)`);
        return this;
      }
    };

    let rawBody = '';
    req.on('data', chunk => { rawBody += chunk; });
    req.on('end', async () => {
      try {
        req.body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        req.body = {};
      }
      try {
        await handler(req, wrappedRes);
      } catch (err) {
        console.error(err);
        wrappedRes.status(500).json({ error: 'Internal server error' });
      }
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method not allowed');
    return;
  }

  // Strictly resolve static frontend files under project root
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return;
  }
  const relRequest = decodedPath.replace(/^[/\\]+/, '') || 'index.html';
  const filePath = path.resolve(ROOT_DIR, relRequest);
  const relFromRoot = path.relative(ROOT_DIR, filePath);
  const segments = relFromRoot.split(path.sep).filter(Boolean);
  const blockedTopDirs = new Set(['backend', 'tests', 'node_modules', 'test-results']);

  if (
    !relFromRoot ||
    relFromRoot.startsWith('..') ||
    path.isAbsolute(relFromRoot) ||
    segments.some(seg => seg.startsWith('.')) ||
    blockedTopDirs.has(segments[0])
  ) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    if (req.method === 'HEAD') {
      res.end();
    } else {
      fs.createReadStream(filePath).pipe(res);
    }
  } else {
    res.statusCode = 404;
    res.end('Not found');
  }
}

const HOST = process.env.HOST || '127.0.0.1';
const configuredPort = Number(process.env.PORT);
if (configuredPort) {
  const singleServer = http.createServer(handleRequest);
  singleServer.listen(configuredPort, HOST, () => {
    console.log(`Local Chess server running at http://${HOST}:${configuredPort}`);
  });
} else {
  // Listen on 8080 (backend API) AND 8000 (frontend + API)
  const apiServer = http.createServer(handleRequest);
  apiServer.listen(8080, HOST, () => {
    console.log(`Local Chess Backend running at http://${HOST}:8080`);
  });

  const webServer = http.createServer(handleRequest);
  webServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log('Port 8000 is already in use by another web server.');
    }
  });
  webServer.listen(8000, HOST, () => {
    console.log(`Local Chess Frontend running at http://${HOST}:8000`);
  });
}
