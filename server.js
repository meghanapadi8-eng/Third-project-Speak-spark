'use strict';

const {createServer} = require('node:http');
const {readFileSync, mkdirSync} = require('node:fs');
const {join, dirname, resolve} = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {analyzeSpeech} = require('./analysis.js');

const databasePath = process.env.SPEAKSPARK_DB || join(__dirname, 'data', 'speakspark.sqlite');
mkdirSync(dirname(resolve(databasePath)), {recursive: true});
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS progress (
    client TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    document TEXT NOT NULL CHECK(json_valid(document)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);
const load = db.prepare('SELECT revision, document FROM progress WHERE client = ?');
const write = db.prepare(`
  INSERT INTO progress(client, revision, document) VALUES (?, 1, ?)
  ON CONFLICT(client) DO UPDATE SET
    revision = progress.revision + 1, document = excluded.document, updated_at = CURRENT_TIMESTAMP
  WHERE progress.revision = ?
  RETURNING revision
`);
const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/analysis.js', ['analysis.js', 'text/javascript']],
  ['/learn.css', ['learn.css', 'text/css']],
  ['/learn-data.js', ['learn-data.js', 'text/javascript']],
  ['/learn.js', ['learn.js', 'text/javascript']],
  ['/grammar-data.js', ['grammar-data.js', 'text/javascript']],
  ['/grammar.js', ['grammar.js', 'text/javascript']],
  ['/ielts-data.js', ['ielts-data.js', 'text/javascript']],
  ['/ielts.js', ['ielts.js', 'text/javascript']]
]);
const pageRedirects = new Map([
  ['/home', '/#home'],
  ['/learn', '/#learn'],
  ['/learn.html', '/#learn'],
  ['/practice', '/#practice'],
  ['/progress', '/#progress'],
  ['/targets', '/#targets'],
  ['/history', '/#history']
]);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value));
}

async function body(req, max) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw Object.assign(new Error('Expected application/json.'), {status: 415});
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > max) {
      req.resume();
      throw Object.assign(new Error('Request is too large.'), {status: 413});
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON.'), {status: 400}); }
}

function validProgress(data) {
  return isObject(data) && data.version === 1 && typeof data.spun === 'boolean'
    && Array.isArray(data.recent) && data.recent.length <= 12
    && data.recent.every(id => typeof id === 'string' && id.length <= 30)
    && isObject(data.goals) && isObject(data.settings)
    && Array.isArray(data.sessions) && data.sessions.length <= 10000
    && data.sessions.every(session => isObject(session) && typeof session.id === 'string'
      && typeof session.topic === 'string' && Number.isFinite(Date.parse(session.date))
      && ['voice', 'video'].includes(session.mode) && isObject(session.feedback)
      && Number.isFinite(session.feedback.band) && session.feedback.band >= 0 && session.feedback.band <= 9
      && Number.isFinite(session.feedback.seconds) && Array.isArray(session.feedback.usedVocabulary)
      && Array.isArray(session.feedback.tips) && Array.isArray(session.feedback.scored));
}

function validAnalysis(data) {
  return isObject(data) && typeof data.text === 'string' && data.text.length <= 50000
    && (data.text.match(/[a-z]+(?:['’][a-z]+)?/gi) || []).length >= 5
    && Number.isFinite(data.seconds) && data.seconds > 0
    && Number.isFinite(data.allowed) && data.allowed > 0
    && Number.isInteger(data.pauses) && data.pauses >= 0
    && (data.confidence === null || (Number.isFinite(data.confidence) && data.confidence >= 0 && data.confidence <= 1))
    && (data.topic === null || (isObject(data.topic) && typeof data.topic.title === 'string'
      && typeof data.topic.focus === 'string' && Array.isArray(data.topic.vocabulary)
      && data.topic.vocabulary.length <= 12 && data.topic.vocabulary.every(pair =>
        Array.isArray(pair) && typeof pair[0] === 'string')));
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const redirect = pageRedirects.get(path);
    if (redirect && ['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(302, {Location: redirect, 'Cache-Control': 'no-cache'});
      return res.end();
    }
    const page = pages.get(path);
    if (page && ['GET', 'HEAD'].includes(req.method)) {
      const [file, type] = page;
      res.writeHead(200, {'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache'});
      return res.end(req.method === 'HEAD' ? undefined : readFileSync(join(__dirname, file)));
    }
    if (path === '/api/health' && req.method === 'GET') {
      db.prepare('SELECT 1').get();
      return json(res, 200, {ok: true, database: 'sqlite'});
    }
    if (path === '/api/analysis' && req.method === 'POST') {
      const data = await body(req, 300000);
      if (!validAnalysis(data)) return json(res, 422, {error: 'Invalid speaking response.'});
      return json(res, 200, await analyzeSpeech(data));
    }
    if (path === '/api/progress' && ['GET', 'PUT'].includes(req.method)) {
      const client = req.headers['x-speakspark-client'];
      if (typeof client !== 'string' || !/^[a-f0-9]{64}$/.test(client)) {
        return json(res, 401, {error: 'A browser progress key is required.'});
      }
      if (req.method === 'GET') {
        const row = load.get(client);
        return json(res, 200, {revision: row?.revision ?? 0, state: row ? JSON.parse(row.document) : null});
      }
      const data = await body(req, 8 * 1024 * 1024);
      if (!isObject(data) || !Number.isSafeInteger(data.revision) || data.revision < 0 || !validProgress(data.state)) {
        return json(res, 422, {error: 'Invalid progress data.'});
      }
      const row = load.get(client);
      if (data.revision !== (row?.revision ?? 0)) {
        return json(res, 409, {error: 'Progress changed in another tab.'});
      }
      const updated = write.get(client, JSON.stringify(data.state), data.revision);
      return updated ? json(res, 200, {revision: updated.revision}) : json(res, 409, {error: 'Progress changed.'});
    }
    return json(res, 404, {error: 'Not found.'});
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) json(res, error.status || 500, {error: error.status ? error.message : 'Server error.'});
    else res.end();
  }
});

server.listen(Number(process.env.PORT || 8000), '127.0.0.1', () => {
  console.log('SpeakSpark is running at http://127.0.0.1:' + server.address().port);
});

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  server.close(() => { db.close(); });
});
