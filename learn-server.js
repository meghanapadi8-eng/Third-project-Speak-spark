'use strict';

const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const port = Number(process.env.LEARN_PORT || 8001);
const pages = new Map([
  ['/', ['learn.html', 'text/html']],
  ['/learn.html', ['learn.html', 'text/html']],
  ['/learn.css', ['learn.css', 'text/css']],
  ['/learn-data.js', ['learn-data.js', 'text/javascript']],
  ['/learn.js', ['learn.js', 'text/javascript']],
  ['/grammar-data.js', ['grammar-data.js', 'text/javascript']],
  ['/grammar.js', ['grammar.js', 'text/javascript']],
  ['/ielts-data.js', ['ielts-data.js', 'text/javascript']],
  ['/ielts.js', ['ielts.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/index.html', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/analysis.js', ['analysis.js', 'text/javascript']]
]);

const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const path = new URL(req.url, 'http://localhost').pathname;
  const entry = pages.get(path);
  if (!entry || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404, {'Content-Type': 'application/json; charset=utf-8'});
    return res.end(JSON.stringify({error: 'Not found.'}));
  }
  const [file, type] = entry;
  res.writeHead(200, {'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache'});
  return res.end(req.method === 'HEAD' ? undefined : readFileSync(join(__dirname, file)));
});

server.listen(port, '127.0.0.1', () => {
  console.log('SpeakSpark Learn dashboard is running at http://127.0.0.1:' + server.address().port);
});
