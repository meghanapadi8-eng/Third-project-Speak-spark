/* SpeakSpark Learn Dashboard logic (offline, zero dependencies).
 * Works seamlessly in standalone mode (learn.html) without modifying existing files,
 * AND auto-connects to window.SpeakSparkCore if ever integrated into app.js.
 */
(() => {
  'use strict';

  const DATA = globalThis.SpeakSparkLearnData;
  if (!DATA) return;

  const LEGACY_STORAGE_KEY = 'speakgear-v1';
  const STANDALONE_STORAGE_KEY = 'speakspark-learn-v1';
  const DEFAULT_GOALS = {words: 3, sentences: 5, idioms: 2};
  const SRS_INTERVALS = [0, 1, 3, 7, 14];
  const TABS = [
    {id: 'today', label: 'Today', hash: '#learn-today'},
    {id: 'words', label: 'Words', hash: '#learn-words'},
    {id: 'sentences', label: 'Sentences', hash: '#learn-sentences'},
    {id: 'idioms', label: 'Idioms', hash: '#learn-idioms'},
    {id: 'grammar', label: 'Grammar', hash: '#learn-grammar'},
    {id: 'ielts', label: 'IELTS', hash: '#learn-ielts'}
  ];

  const core = globalThis.SpeakSparkCore || null;
  const isIntegrated = Boolean(core && typeof core.save === 'function');

  // --- Shared utility helpers (reuse SpeakSparkCore when available) ---
  const esc = isIntegrated && core.esc
    ? core.esc
    : value => String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);

  const dayKey = isIntegrated && core.dayKey
    ? core.dayKey
    : value => {
      const date = value instanceof Date ? value : new Date(value);
      return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
      ].join('-');
    };

  const dateAgo = isIntegrated && core.dateAgo
    ? core.dateAgo
    : count => {
      const date = new Date();
      date.setDate(date.getDate() - count);
      return date;
    };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const addDaysKey = (baseKey, offset) => {
    const [y, m, d] = baseKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d + offset);
    return dayKey(dt);
  };
  const utcFromDayKey = key => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const escapeRegExp = str => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const normalizeText = str => String(str ?? '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  const stripTrailingPunct = str => normalizeText(str).replace(/[.!?]+$/g, '').trim();

  function shuffle(list) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  let toastTimer = null;
  function toast(message) {
    if (isIntegrated && core.toast) {
      core.toast(message);
      return;
    }
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.textContent = ''; }, 4400);
  }

  // --- Storage adapter ---
  function emptyLearn() {
    return {items: {}, days: {}};
  }

  function emptySharedState() {
    return {version: 1, sessions: [], recent: [], goals: {learn: {...DEFAULT_GOALS}}, settings: {}, spun: false, learn: emptyLearn()};
  }

  function loadSharedFromStorage() {
    let base = emptySharedState();
    try {
      const saved = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
      if (saved && saved.version === 1) {
        base = {...base, ...saved};
      }
    } catch { /* Ignore corrupted storage. */ }
    base.learn = normalizeLearn(base.learn);
    base.goals = base.goals && typeof base.goals === 'object' ? base.goals : {};
    base.settings = base.settings && typeof base.settings === 'object' ? base.settings : {};

    // Migrate any earlier standalone learning data if shared learn is still empty
    const hasSharedLearn = Object.keys(base.learn.items).length > 0 || Object.keys(base.learn.days).length > 0;
    if (!hasSharedLearn) {
      try {
        const legacy = JSON.parse(localStorage.getItem(STANDALONE_STORAGE_KEY));
        if (legacy && typeof legacy === 'object' && legacy.learn) {
          base.learn = normalizeLearn(legacy.learn);
          if (legacy.goals?.learn) base.goals.learn = normalizeGoals(legacy.goals.learn);
          if (legacy.settings?.theme && !base.settings.theme) base.settings.theme = legacy.settings.theme;
        }
      } catch { /* Ignore migration failure. */ }
    }
    base.goals.learn = normalizeGoals(base.goals.learn);
    return base;
  }

  let standaloneState = isIntegrated ? null : loadSharedFromStorage();

  function normalizeGoals(raw) {
    const g = raw && typeof raw === 'object' ? raw : {};
    return {
      words: clamp(Math.floor(Number(g.words) || DEFAULT_GOALS.words), 1, 20),
      sentences: clamp(Math.floor(Number(g.sentences) || DEFAULT_GOALS.sentences), 1, 30),
      idioms: clamp(Math.floor(Number(g.idioms) || DEFAULT_GOALS.idioms), 1, 15)
    };
  }

  function normalizeLearn(raw) {
    const base = raw && typeof raw === 'object' ? raw : emptyLearn();
    return {
      ...base,
      items: base.items && typeof base.items === 'object' ? base.items : {},
      days: base.days && typeof base.days === 'object' ? base.days : {}
    };
  }

  function getRootState() {
    return isIntegrated ? core.state : standaloneState;
  }

  function ensureLearnState() {
    const st = getRootState();
    if (!st.learn || typeof st.learn !== 'object') st.learn = emptyLearn();
    if (!st.learn.items || typeof st.learn.items !== 'object') st.learn.items = {};
    if (!st.learn.days || typeof st.learn.days !== 'object') st.learn.days = {};
    if (!st.goals || typeof st.goals !== 'object') st.goals = {};
    st.goals.learn = normalizeGoals(st.goals.learn);
    return st;
  }

  function saveState() {
    ensureLearnState();
    if (isIntegrated) {
      core.save();
      if (typeof core.refresh === 'function') core.refresh();
      return;
    }
    try {
      // Preserve any speaking fields written by another tab in speakgear-v1
      let latest = emptySharedState();
      try {
        const saved = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
        if (saved && saved.version === 1) latest = {...latest, ...saved};
      } catch { /* ignore */ }
      latest.learn = standaloneState.learn;
      latest.goals = {...(latest.goals && typeof latest.goals === 'object' ? latest.goals : {}), learn: standaloneState.goals.learn};
      latest.settings = {...(latest.settings && typeof latest.settings === 'object' ? latest.settings : {}),
        ...(standaloneState.settings.theme ? {theme: standaloneState.settings.theme} : {})};
      standaloneState = latest;
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(latest));
    } catch {
      toast('Could not save learning progress. Check browser storage settings.');
    }
  }

  // Read-only lookup of existing SpeakSpark speaking sessions (never writes to speakgear-v1!)
  function getSpeakingSessionDates() {
    const dates = new Set();
    try {
      const sessions = isIntegrated
        ? (Array.isArray(core.state.sessions) ? core.state.sessions : [])
        : (() => {
          const saved = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
          return Array.isArray(saved?.sessions) ? saved.sessions : [];
        })();
      for (const session of sessions) {
        if (session?.date && Number.isFinite(Date.parse(session.date))) {
          dates.add(dayKey(session.date));
        }
      }
    } catch { /* Safe fallback if storage is inaccessible. */ }
    return dates;
  }

  // --- Spaced repetition & daily plans ---
  function getItem(id) {
    const st = ensureLearnState();
    if (!st.learn.items[id] || typeof st.learn.items[id] !== 'object') {
      st.learn.items[id] = {box: 0, due: '', right: 0, wrong: 0};
    }
    return st.learn.items[id];
  }

  function recordSrs(id, isCorrectFirstTry, attemptKey) {
    if (ui.srsAttempted.has(attemptKey)) return;
    ui.srsAttempted.add(attemptKey);
    const item = getItem(id);
    const today = dayKey(new Date());
    if (isCorrectFirstTry) {
      item.right = (item.right || 0) + 1;
      item.box = clamp((item.box || 0) + 1, 1, 4);
      item.due = addDaysKey(today, SRS_INTERVALS[item.box]);
    } else {
      item.wrong = (item.wrong || 0) + 1;
      item.box = 1;
      item.due = addDaysKey(today, 1);
    }
    saveState();
  }

  function getGoals() {
    return ensureLearnState().goals.learn;
  }

  function isDayGoalComplete(dayObj, goals) {
    if (!dayObj) return false;
    return (dayObj.words?.length || 0) >= goals.words
      && (dayObj.sentences?.length || 0) >= goals.sentences
      && (dayObj.idioms?.length || 0) >= goals.idioms;
  }

  function pickDailyWords(st, today, goalCount) {
    const unseen = DATA.WORDS.filter(w => !st.learn.items[w.id] || !st.learn.items[w.id].box);
    const due = DATA.WORDS.filter(w => {
      const it = st.learn.items[w.id];
      return it && it.box >= 1 && it.due && it.due <= today;
    });
    const newPick = shuffle(unseen).slice(0, goalCount).map(w => w.id);
    // If learner has seen all words, refill new slot from oldest reviewed items
    if (newPick.length < goalCount) {
      const fallback = DATA.WORDS
        .filter(w => !newPick.includes(w.id))
        .sort((a, b) => (st.learn.items[a.id]?.due || '').localeCompare(st.learn.items[b.id]?.due || ''))
        .slice(0, goalCount - newPick.length)
        .map(w => w.id);
      newPick.push(...fallback);
    }
    const reviewPick = shuffle(due.filter(w => !newPick.includes(w.id))).slice(0, 6).map(w => w.id);
    return {newIds: newPick, reviewIds: reviewPick};
  }

  function pickDailySentences(st, today, goalCount) {
    const byType = {
      order: DATA.SENTENCES.filter(s => s.type === 'order'),
      gap: DATA.SENTENCES.filter(s => s.type === 'gap'),
      fix: DATA.SENTENCES.filter(s => s.type === 'fix')
    };
    const sortFresh = list => shuffle(list).sort((a, b) => {
      const ai = st.learn.items[a.id];
      const bi = st.learn.items[b.id];
      const aDue = ai?.due && ai.due <= today ? 0 : ai?.box ? 2 : 1;
      const bDue = bi?.due && bi.due <= today ? 0 : bi?.box ? 2 : 1;
      return aDue - bDue;
    });
    const pools = {
      order: sortFresh(byType.order),
      gap: sortFresh(byType.gap),
      fix: sortFresh(byType.fix)
    };
    const types = ['order', 'gap', 'fix'];
    const picked = [];
    for (let i = 0; i < goalCount; i++) {
      const type = types[i % 3];
      const next = pools[type].find(s => !picked.includes(s.id))
        || DATA.SENTENCES.find(s => !picked.includes(s.id));
      if (next) picked.push(next.id);
    }
    return picked;
  }

  function pickDailyIdioms(st, today, goalCount) {
    const due = DATA.IDIOMS.filter(item => {
      const srs = st.learn.items[item.id];
      return srs && srs.box >= 1 && srs.due && srs.due <= today;
    }).map(item => item.id);
    const unseen = shuffle(DATA.IDIOMS.filter(item => !st.learn.items[item.id] || !st.learn.items[item.id].box))
      .map(item => item.id);
    const pool = [...new Set([...unseen, ...due, ...shuffle(DATA.IDIOMS).map(i => i.id)])];
    return pool.slice(0, goalCount);
  }

  function ensureDay(dateStr = dayKey(new Date())) {
    const st = ensureLearnState();
    const goals = st.goals.learn;
    let changed = window.SpeakSparkGrammar?.initialize(st.learn) ?? false;
    if (!st.learn.days[dateStr] || typeof st.learn.days[dateStr] !== 'object') {
      const wordsPlan = pickDailyWords(st, dateStr, goals.words);
      st.learn.days[dateStr] = {
        words: [],
        sentences: [],
        idioms: [],
        grammar: [],
        done: false,
        plan: {
          words: wordsPlan.newIds,
          reviewWords: wordsPlan.reviewIds,
          sentences: pickDailySentences(st, dateStr, goals.sentences),
          idioms: pickDailyIdioms(st, dateStr, goals.idioms)
        },
        progress: {words: {}, idioms: {}}
      };
      changed = true;
    }
    const dayObj = st.learn.days[dateStr];
    if (!Array.isArray(dayObj.words)) { dayObj.words = []; changed = true; }
    if (!Array.isArray(dayObj.sentences)) { dayObj.sentences = []; changed = true; }
    if (!Array.isArray(dayObj.idioms)) { dayObj.idioms = []; changed = true; }
    if (!Array.isArray(dayObj.grammar)) { dayObj.grammar = []; changed = true; }
    if (!dayObj.plan || typeof dayObj.plan !== 'object') {
      const wordsPlan = pickDailyWords(st, dateStr, goals.words);
      dayObj.plan = {
        words: wordsPlan.newIds,
        reviewWords: wordsPlan.reviewIds,
        sentences: pickDailySentences(st, dateStr, goals.sentences),
        idioms: pickDailyIdioms(st, dateStr, goals.idioms)
      };
      changed = true;
    }
    if (!dayObj.progress || typeof dayObj.progress !== 'object') {
      dayObj.progress = {words: {}, idioms: {}};
      changed = true;
    }
    if (!dayObj.progress.words) { dayObj.progress.words = {}; changed = true; }
    if (!dayObj.progress.idioms) { dayObj.progress.idioms = {}; changed = true; }

    // Top up daily plan if the user increases goals mid-day
    if ((dayObj.plan.words?.length || 0) < goals.words) {
      const extras = DATA.WORDS
        .filter(w => !dayObj.plan.words.includes(w.id))
        .map(w => w.id);
      dayObj.plan.words.push(...shuffle(extras).slice(0, goals.words - dayObj.plan.words.length));
      changed = true;
    }
    if ((dayObj.plan.sentences?.length || 0) < goals.sentences) {
      const extras = DATA.SENTENCES
        .filter(s => !dayObj.plan.sentences.includes(s.id))
        .map(s => s.id);
      dayObj.plan.sentences.push(...shuffle(extras).slice(0, goals.sentences - dayObj.plan.sentences.length));
      changed = true;
    }
    if ((dayObj.plan.idioms?.length || 0) < goals.idioms) {
      const extras = DATA.IDIOMS
        .filter(i => !dayObj.plan.idioms.includes(i.id))
        .map(i => i.id);
      dayObj.plan.idioms.push(...shuffle(extras).slice(0, goals.idioms - dayObj.plan.idioms.length));
      changed = true;
    }

    const doneNow = isDayGoalComplete(dayObj, goals);
    if (dayObj.done !== doneNow) {
      dayObj.done = doneNow;
      changed = true;
    }
    if (changed) saveState();
    return dayObj;
  }

  function addUniqueDaily(bucket, id) {
    const today = dayKey(new Date());
    const dayObj = ensureDay(today);
    if (!dayObj[bucket].includes(id)) {
      dayObj[bucket].push(id);
    }
    const wasDone = dayObj.done;
    dayObj.done = isDayGoalComplete(dayObj, getGoals());
    saveState();
    if (!wasDone && dayObj.done) {
      toast('All daily learning goals complete! Streak secured for today.');
    }
  }

  function getEarnedDates() {
    const st = ensureLearnState();
    const goals = st.goals.learn;
    const speakingDates = getSpeakingSessionDates();
    const earned = new Set(speakingDates);
    for (const [dateStr, dayObj] of Object.entries(st.learn.days)) {
      if (dayObj?.done || isDayGoalComplete(dayObj, goals)) {
        earned.add(dateStr);
      }
    }
    return {earned, speakingDates};
  }

  function computeStreaks() {
    const {earned, speakingDates} = getEarnedDates();
    const today = dayKey(new Date());
    const startOffset = earned.has(today) ? 0 : 1;
    let current = 0;
    while (earned.has(dayKey(dateAgo(startOffset + current)))) {
      current++;
    }
    const sorted = [...earned].sort();
    let longest = 0;
    let run = 0;
    let prevUtc = null;
    for (const key of sorted) {
      const utc = utcFromDayKey(key);
      run = prevUtc !== null && utc - prevUtc === 86400000 ? run + 1 : 1;
      longest = Math.max(longest, run);
      prevUtc = utc;
    }
    return {current, longest: Math.max(longest, current), earned, speakingDates};
  }

  // --- Speech synthesis & recognition helpers ---
  function speakText(text) {
    if (!('speechSynthesis' in window)) {
      toast('Speech playback is not supported in this browser.');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    } catch {
      toast('Could not play audio in this browser.');
    }
  }

  function listenSpeech(onResult, onStatus) {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Rec) {
      onStatus('Speech recognition is not supported in this browser. Read the sentence aloud to practice!');
      return null;
    }
    try {
      const rec = new Rec();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      onStatus('Listening… speak the sentence clearly.');
      rec.onresult = event => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        onResult(transcript);
      };
      rec.onerror = event => {
        onStatus(event.error === 'not-allowed'
          ? 'Microphone permission was blocked. Allow it in your browser settings.'
          : 'Could not capture speech. Try again.');
      };
      rec.onend = () => {
        if (ui.activeRec === rec) ui.activeRec = null;
      };
      ui.activeRec = rec;
      rec.start();
      return rec;
    } catch {
      onStatus('Could not start speech recognition.');
      return null;
    }
  }

  // --- Lookup maps ---
  const wordById = Object.fromEntries(DATA.WORDS.map(w => [w.id, w]));
  const sentenceById = Object.fromEntries(DATA.SENTENCES.map(s => [s.id, s]));
  const idiomById = Object.fromEntries(DATA.IDIOMS.map(i => [i.id, i]));

  // --- UI session state (ephemeral, never stored in speaking sessions) ---
  const ui = {
    tab: 'today',
    currentDay: dayKey(new Date()),
    srsAttempted: new Set(),
    activeRec: null,
    words: {
      stage: 'meet',
      meetIndex: 0,
      matchSelectedWord: null,
      matchSelectedMeaning: null,
      matchMatched: new Set(),
      matchWrong: '',
      matchMeanings: [],
      matchBatchKey: '',
      gapIndex: 0,
      gapOptions: {},
      gapResult: null,
      buildIndex: 0,
      buildTiles: {},
      buildPlaced: {},
      buildResult: null,
      useWordId: '',
      useDraft: '',
      useResult: null
    },
    sentences: {
      situation: '',
      level: '',
      queueKey: '',
      queue: [],
      index: 0,
      placedTiles: [],
      tilePool: [],
      selectedOption: '',
      fixInput: '',
      result: null,
      spokenStatus: '',
      spokenText: ''
    },
    idioms: {
      stage: 'meet',
      meetIndex: 0,
      matchCards: [],
      matchBatchKey: '',
      flipped: [],
      matchedIds: new Set(),
      lockFlip: false,
      storyIndex: 0,
      storyOptions: {},
      storyResult: null,
      masterIndex: 0,
      masterInput: '',
      masterHint: false,
      masterResult: null
    }
  };

  function ringSvg(ratio, label, complete = false) {
    const pct = clamp(ratio * 100, 0, 100);
    return '<svg class="goal-ring' + (complete ? ' complete' : '') + '" viewBox="0 0 54 54" aria-hidden="true">'
      + '<circle cx="27" cy="27" r="22"/>'
      + '<circle class="meter" cx="27" cy="27" r="22" pathLength="100" transform="rotate(-90 27 27)" stroke-dasharray="' + pct + ' 100"/>'
      + '<text x="27" y="27" text-anchor="middle" dominant-baseline="central">' + esc(label) + '</text>'
      + '</svg>';
  }

  function wordProgress(dayObj, id) {
    if (!dayObj.progress.words[id]) {
      dayObj.progress.words[id] = {meet: false, match: false, gap: false, build: false};
    }
    return dayObj.progress.words[id];
  }

  function idiomProgress(dayObj, id) {
    if (!dayObj.progress.idioms[id]) {
      dayObj.progress.idioms[id] = {meet: false, match: false, story: false, master: false};
    }
    return dayObj.progress.idioms[id];
  }

  function checkWordComplete(dayObj, id) {
    const p = wordProgress(dayObj, id);
    if (p.match && p.gap && p.build) {
      addUniqueDaily('words', id);
    }
  }

  function checkIdiomComplete(dayObj, id) {
    const p = idiomProgress(dayObj, id);
    if (p.meet && p.match && p.story) {
      addUniqueDaily('idioms', id);
    }
  }

  function getActiveWordObjects(dayObj) {
    const ids = [...new Set([...(dayObj.plan.words || []), ...(dayObj.plan.reviewWords || [])])];
    return ids.map(id => wordById[id]).filter(Boolean);
  }

  function getActiveIdiomObjects(dayObj) {
    return (dayObj.plan.idioms || []).map(id => idiomById[id]).filter(Boolean);
  }

  function getDueReviewIdioms() {
    const st = ensureLearnState();
    const today = dayKey(new Date());
    return DATA.IDIOMS.filter(item => {
      const srs = st.learn.items[item.id];
      return srs && srs.box >= 1 && srs.due && srs.due <= today;
    });
  }

  // --- Tab & hash management ---
  function tabFromHash() {
    const hash = location.hash;
    if (hash.startsWith('#learn-grammar-')) return 'grammar';
    const match = TABS.find(t => t.hash === hash);
    if (match) return match.id;
    if (hash.startsWith('#learn')) return 'today';
    return null;
  }

  function selectTab(tabId, updateHash = true) {
    if (!TABS.some(t => t.id === tabId)) tabId = 'today';
    ui.tab = tabId;
    if (updateHash) {
      const targetHash = TABS.find(t => t.id === tabId).hash;
      if (location.hash !== targetHash) location.hash = targetHash;
    }
    render();
  }

  // --- Renderers ---
  function renderHeaderStreak() {
    const streak = computeStreaks();
    const navStreak = document.getElementById('nav-streak');
    if (navStreak) navStreak.textContent = String(streak.current);
  }

  function renderTabs(dayObj, goals) {
    const tabBar = document.getElementById('learn-links');
    if (!tabBar) return;
    const counts = {
      today: (dayObj.done ? '✓' : '•'),
      words: dayObj.words.length + '/' + goals.words,
      sentences: dayObj.sentences.length + '/' + goals.sentences,
      idioms: dayObj.idioms.length + '/' + goals.idioms
    };
    if (!tabBar.children.length) {
      tabBar.innerHTML = TABS.map(tab =>
        '<a href="' + esc(tab.hash) + '">' + esc(tab.label) + '<span class="learn-tab-count"></span></a>'
      ).join('');
    }
    for (const [index, tab] of TABS.entries()) {
      const link = tabBar.children[index];
      const selected = tab.id === ui.tab;
      const count = link.querySelector('span');
      count.hidden = counts[tab.id] == null;
      count.textContent = counts[tab.id] ?? '';
      link.classList.toggle('active', selected && !!tabFromHash());
      if (selected && tabFromHash()) {
        link.setAttribute('aria-current', 'page');
        document.title = tab.label + ' - SpeakSpark Learn';
      } else link.removeAttribute('aria-current');
      if (selected) document.getElementById('learn-title').textContent = tab.label;
    }
  }

  function renderToday(dayObj, goals) {
    const streaks = computeStreaks();
    const items = [
      {id: 'words', title: 'New words', count: dayObj.words.length, target: goals.words,
        hint: (dayObj.plan.reviewWords?.length || 0) + ' review word' + ((dayObj.plan.reviewWords?.length || 0) === 1 ? '' : 's') + ' queued'},
      {id: 'sentences', title: 'Sentences', count: dayObj.sentences.length, target: goals.sentences,
        hint: 'Order, gap & fix drills'},
      {id: 'idioms', title: 'Idioms & phrases', count: dayObj.idioms.length, target: goals.idioms,
        hint: getDueReviewIdioms().length + ' due for Master review'}
    ];
    const nextUnfinished = items.find(item => item.count < item.target);
    const continueLabel = nextUnfinished ? 'Continue: ' + nextUnfinished.title : 'All done — practice more';
    const continueTab = nextUnfinished ? nextUnfinished.id : 'words';

    const weekDays = Array.from({length: 7}, (_, idx) => {
      const key = dayKey(dateAgo(6 - idx));
      const d = new Date(dateAgo(6 - idx));
      const label = d.toLocaleDateString(undefined, {weekday: 'short'});
      const isToday = key === ui.currentDay;
      const goalDone = isDayGoalComplete(ensureLearnState().learn.days[key], goals);
      const spoke = streaks.speakingDates.has(key);
      const cls = goalDone ? 'is-earned' : spoke ? 'is-speaking' : '';
      const mark = goalDone ? '✓' : spoke ? '●' : '○';
      const note = goalDone ? 'Goal done' : spoke ? 'Spoke' : 'Open';
      return '<div class="learn-day ' + cls + (isToday ? ' is-today' : '') + '" aria-label="' + esc(key + ' — ' + note) + '">'
        + '<strong>' + esc(isToday ? 'Today' : label) + '</strong>'
        + '<span class="learn-day-mark" aria-hidden="true">' + mark + '</span>'
        + '<span class="learn-day-note">' + esc(note) + '</span>'
        + '</div>';
    }).join('');

    const totalMastered = Object.values(ensureLearnState().learn.items).filter(it => it.box >= 4).length;
    const totalDue = Object.values(ensureLearnState().learn.items).filter(it => it.box >= 1 && it.due && it.due <= ui.currentDay).length;

    return '<div class="learn-stack">'
      + '<article class="panel">'
      + '<div class="learn-header-wrap">'
      + '<div><h3>Today’s learning dashboard</h3><p class="muted">Complete all three daily goals—or finish one speaking session—to keep your shared streak alive.</p></div>'
      + '<button type="button" class="button primary" data-go-tab="' + continueTab + '">' + esc(continueLabel) + ' <span aria-hidden="true">→</span></button>'
      + '</div>'
      + '<div class="learn-grid-3">'
      + items.map(item => {
        const done = item.count >= item.target;
        return '<div class="learn-goal-card">'
          + ringSvg(item.count / Math.max(1, item.target), item.count + '/' + item.target, done)
          + '<div class="learn-goal-title">' + esc(item.title) + '</div>'
          + '<div class="learn-goal-status' + (done ? ' done' : '') + '">' + (done ? '✓ Goal complete' : 'In progress') + '</div>'
          + '<p class="muted">' + esc(item.hint) + '</p>'
          + '<button type="button" class="button secondary" data-go-tab="' + item.id + '">' + (done ? 'Open' : 'Practice') + '</button>'
          + '</div>';
      }).join('')
      + '</div>'
      + '</article>'

      + '<div class="learn-grid-2">'
      + '<article class="panel">'
      + '<h3>Shared streak</h3>'
      + '<div class="learn-streak-row">'
      + '<div class="learn-stat"><strong>' + streaks.current + '</strong><span>Current streak (days)</span></div>'
      + '<div class="learn-stat"><strong>' + streaks.longest + '</strong><span>Longest streak (days)</span></div>'
      + '<div class="learn-stat"><strong>' + totalMastered + '</strong><span>Mastered items (Box 4)</span></div>'
      + '<div class="learn-stat"><strong>' + totalDue + '</strong><span>Due for review</span></div>'
      + '</div>'
      + '<div class="learn-week" aria-label="Last 7 days activity">' + weekDays + '</div>'
      + '<p class="muted">Legend: ✓ Learn goals completed · ● Speaking session logged · ○ Not completed yet.</p>'
      + '</article>'

      + '<article class="panel">'
      + '<h3>Daily goals</h3>'
      + '<p class="muted">Stored under <code>goals.learn</code>. Increasing a goal tops up today’s queue automatically.</p>'
      + '<form id="learn-goals-form" class="learn-goal-form">'
      + '<label>New words<input type="number" name="words" min="1" max="20" value="' + goals.words + '" required></label>'
      + '<label>Sentences<input type="number" name="sentences" min="1" max="30" value="' + goals.sentences + '" required></label>'
      + '<label>Idioms &amp; phrases<input type="number" name="idioms" min="1" max="15" value="' + goals.idioms + '" required></label>'
      + '<button type="submit" class="button primary">Save goals</button>'
      + '</form>'
      + '<div class="learn-standalone-bar">'
      + '<span class="muted">Learning data stays separate from speaking sessions.</span>'
      + '<button type="button" class="button danger" id="learn-reset-btn">Reset learning data</button>'
      + '</div>'
      + '</article>'
      + '</div>'

      + '</div>';
  }

  // --- Words game ---
  function renderWordStages(dayObj, activeWords) {
    const stages = [
      {id: 'meet', label: '1. Meet', done: activeWords.length > 0 && activeWords.every(w => wordProgress(dayObj, w.id).meet)},
      {id: 'match', label: '2. Match', done: activeWords.length > 0 && activeWords.every(w => wordProgress(dayObj, w.id).match)},
      {id: 'gap', label: '3. Fill gap', done: activeWords.length > 0 && activeWords.every(w => wordProgress(dayObj, w.id).gap)},
      {id: 'build', label: '4. Build', done: activeWords.length > 0 && activeWords.every(w => wordProgress(dayObj, w.id).build)},
      {id: 'use', label: '5. Use it (opt)', done: false}
    ];
    return '<div class="learn-stage-bar" role="group" aria-label="Word game rounds">'
      + stages.map(stage => '<button type="button" class="learn-stage-pill'
        + (ui.words.stage === stage.id ? ' active' : '')
        + (stage.done ? ' done' : '') + '"'
        + ' data-word-stage="' + stage.id + '">'
        + (stage.done ? '✓ ' : '') + esc(stage.label)
        + '</button>').join('')
      + '</div>';
  }

  function makeGapSentence(wordObj) {
    const sentence = wordObj.examples[0];
    const pattern = new RegExp('\\b' + escapeRegExp(wordObj.word) + '\\b', 'i');
    if (pattern.test(sentence)) return sentence.replace(pattern, '____');
    return sentence.replace(new RegExp(escapeRegExp(wordObj.word), 'i'), '____');
  }

  function renderWords(dayObj, goals) {
    const activeWords = getActiveWordObjects(dayObj);
    if (!activeWords.length) {
      return '<article class="panel"><p>No words queued today.</p></article>';
    }
    const ws = ui.words;
    const completedToday = dayObj.words.length;
    const header = '<div class="learn-header-wrap">'
      + '<div><h3>Words studio</h3><p class="muted">' + (dayObj.plan.words?.length || 0) + ' new + '
      + (dayObj.plan.reviewWords?.length || 0) + ' review · <strong>' + completedToday + '/' + goals.words
      + '</strong> counted today (complete rounds 2–4).</p></div>'
      + '<span class="pill">' + DATA.WORDS.length + ' words total</span>'
      + '</div>'
      + renderWordStages(dayObj, activeWords);

    let body = '';

    if (ws.stage === 'meet') {
      const idx = clamp(ws.meetIndex, 0, activeWords.length - 1);
      ws.meetIndex = idx;
      const w = activeWords[idx];
      const srs = getItem(w.id);
      const isReview = (dayObj.plan.reviewWords || []).includes(w.id);
      wordProgress(dayObj, w.id).meet = true;
      saveState();

      body = '<div class="learn-word-card">'
        + '<div class="learn-word-head">'
        + '<div class="learn-row-meta"><span class="pill">' + esc(w.category) + '</span>'
        + '<span class="pill">' + (isReview ? 'Review · Box ' + srs.box : 'New word') + '</span></div>'
        + '<span class="muted">Word ' + (idx + 1) + ' of ' + activeWords.length + '</span>'
        + '</div>'
        + '<h4 class="learn-word-title">' + esc(w.word) + '</h4>'
        + '<p><strong>Meaning:</strong> ' + esc(w.meaning) + '</p>'
        + '<ul class="learn-examples">'
        + w.examples.map(ex => '<li>' + esc(ex) + '</li>').join('')
        + '</ul>'
        + '<div class="actions">'
        + '<button type="button" class="button secondary" data-speak="' + esc(w.word + '. ' + w.meaning + '. ' + w.examples[0]) + '">🔊 Listen</button>'
        + '<button type="button" class="button secondary" data-word-meet-nav="-1"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>'
        + (idx < activeWords.length - 1
          ? '<button type="button" class="button primary" data-word-meet-nav="1">Next word →</button>'
          : '<button type="button" class="button primary" data-word-stage="match">Start Match round →</button>')
        + '</div>'
        + '</div>';
    } else if (ws.stage === 'match') {
      const batch = activeWords.slice(0, 6);
      const batchKey = ui.currentDay + ':' + batch.map(w => w.id).join(',');
      if (ws.matchBatchKey !== batchKey) {
        ws.matchBatchKey = batchKey;
        ws.matchMeanings = shuffle(batch.map(w => ({id: w.id, meaning: w.meaning})));
        ws.matchMatched = new Set(batch.filter(w => wordProgress(dayObj, w.id).match).map(w => w.id));
        ws.matchSelectedWord = null;
        ws.matchSelectedMeaning = null;
        ws.matchWrong = '';
      }
      const allMatched = batch.every(w => ws.matchMatched.has(w.id));
      if (allMatched && activeWords.length > batch.length) {
        activeWords.slice(batch.length).forEach(w => {
          wordProgress(dayObj, w.id).match = true;
          checkWordComplete(dayObj, w.id);
        });
      }
      body = '<p class="muted">Select a word, then select its matching meaning. Works with click, tap, or Tab + Enter.</p>'
        + (ws.matchWrong ? '<div class="learn-feedback warn" role="status"><div class="learn-feedback-title">✗ Not a match</div><p>' + esc(ws.matchWrong) + '</p></div>' : '')
        + (allMatched ? '<div class="learn-feedback ok" role="status"><div class="learn-feedback-title">✓ Round 2 complete!</div><p>Every word is paired with its meaning.</p></div>' : '')
        + '<div class="learn-match-board">'
        + '<div class="learn-match-col" role="group" aria-label="Words">'
        + batch.map(w => {
          const matched = ws.matchMatched.has(w.id);
          const selected = ws.matchSelectedWord === w.id;
          return '<button type="button" class="learn-choice-btn' + (matched ? ' is-correct' : '') + '"'
            + ' aria-pressed="' + selected + '"'
            + (matched ? ' disabled' : '')
            + ' data-match-word="' + esc(w.id) + '">'
            + '<span>' + (matched ? '✓ ' : '') + esc(w.word) + '</span>'
            + '<span class="muted">' + esc(w.category) + '</span>'
            + '</button>';
        }).join('')
        + '</div>'
        + '<div class="learn-match-col" role="group" aria-label="Meanings">'
        + ws.matchMeanings.map(entry => {
          const matched = ws.matchMatched.has(entry.id);
          const selected = ws.matchSelectedMeaning === entry.id;
          return '<button type="button" class="learn-choice-btn' + (matched ? ' is-correct' : '') + '"'
            + ' aria-pressed="' + selected + '"'
            + (matched ? ' disabled' : '')
            + ' data-match-meaning="' + esc(entry.id) + '">'
            + '<span>' + (matched ? '✓ ' : '') + esc(entry.meaning) + '</span>'
            + '</button>';
        }).join('')
        + '</div>'
        + '</div>'
        + '<div class="actions">'
        + '<button type="button" class="button primary" data-word-stage="gap">' + (allMatched ? 'Continue to Fill gap →' : 'Go to Fill gap') + '</button>'
        + '</div>';
    } else if (ws.stage === 'gap') {
      const idx = clamp(ws.gapIndex, 0, activeWords.length - 1);
      ws.gapIndex = idx;
      const w = activeWords[idx];
      if (!ws.gapOptions[w.id]) {
        const distractors = shuffle(DATA.WORDS.filter(x => x.id !== w.id && x.word.toLowerCase() !== w.word.toLowerCase()))
          .slice(0, 3)
          .map(x => x.word);
        ws.gapOptions[w.id] = shuffle([w.word, ...distractors]);
      }
      const gapSentence = makeGapSentence(w);
      const alreadyDone = wordProgress(dayObj, w.id).gap;
      body = '<div class="learn-row-meta"><span class="pill">' + esc(w.category) + '</span>'
        + '<span class="muted">Question ' + (idx + 1) + ' of ' + activeWords.length + '</span>'
        + (alreadyDone ? '<span class="pill">✓ Completed</span>' : '') + '</div>'
        + '<div class="learn-prompt-box">' + esc(gapSentence) + '</div>'
        + '<p class="muted">Hint: ' + esc(w.meaning) + '</p>'
        + '<div class="learn-options">'
        + ws.gapOptions[w.id].map(opt => {
          const isPicked = ws.gapResult?.picked === opt;
          const isRight = ws.gapResult?.correct && opt === w.word;
          const isWrong = isPicked && !ws.gapResult?.correct;
          return '<button type="button" class="learn-choice-btn'
            + (isRight ? ' is-correct' : isWrong ? ' is-wrong' : '') + '"'
            + ' data-word-gap-opt="' + esc(opt) + '">'
            + '<span>' + (isRight ? '✓ ' : isWrong ? '✗ ' : '') + esc(opt) + '</span>'
            + '</button>';
        }).join('')
        + '</div>'
        + (ws.gapResult ? '<div class="learn-feedback ' + (ws.gapResult.correct ? 'ok' : 'warn') + '" role="status">'
          + '<div class="learn-feedback-title">' + (ws.gapResult.correct ? '✓ Correct!' : '✗ Try again') + '</div>'
          + '<p>' + esc(ws.gapResult.message) + '</p></div>' : '')
        + '<div class="actions">'
        + '<button type="button" class="button secondary" data-word-gap-nav="-1"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>'
        + (idx < activeWords.length - 1
          ? '<button type="button" class="button primary" data-word-gap-nav="1">Next word →</button>'
          : '<button type="button" class="button primary" data-word-stage="build">Continue to Build →</button>')
        + '</div>';
    } else if (ws.stage === 'build') {
      const idx = clamp(ws.buildIndex, 0, activeWords.length - 1);
      ws.buildIndex = idx;
      const w = activeWords[idx];
      const targetSentence = w.examples[1] || w.examples[0];
      if (!ws.buildTiles[w.id]) {
        const tokens = targetSentence.trim().split(/\s+/).map((text, pos) => ({id: pos, text}));
        ws.buildTiles[w.id] = shuffle(tokens);
        ws.buildPlaced[w.id] = [];
      }
      const pool = ws.buildTiles[w.id];
      const placed = ws.buildPlaced[w.id];
      const placedIds = new Set(placed.map(t => t.id));
      const alreadyDone = wordProgress(dayObj, w.id).build;

      body = '<div class="learn-row-meta"><span class="pill">' + esc(w.word) + '</span>'
        + '<span class="muted">Build ' + (idx + 1) + ' of ' + activeWords.length + '</span>'
        + (alreadyDone ? '<span class="pill">✓ Completed</span>' : '') + '</div>'
        + '<p class="muted">Tap word tiles to rebuild the sentence using <strong>' + esc(w.word) + '</strong> (' + esc(w.meaning) + '). Tap a placed tile to remove it.</p>'
        + '<div class="learn-tile-zone" aria-label="Your built sentence">'
        + (placed.length
          ? placed.map((tile, i) => '<button type="button" class="learn-tile is-placed" data-word-tile-remove="' + i + '">' + esc(tile.text) + '</button>').join('')
          : '<span class="muted">Tap tiles below to place them here…</span>')
        + '</div>'
        + '<div class="learn-tile-bank" aria-label="Available word tiles">'
        + pool.map(tile => '<button type="button" class="learn-tile"'
          + (placedIds.has(tile.id) ? ' disabled' : '')
          + ' data-word-tile-add="' + tile.id + '">' + esc(tile.text) + '</button>').join('')
        + '</div>'
        + (ws.buildResult ? '<div class="learn-feedback ' + (ws.buildResult.correct ? 'ok' : 'warn') + '" role="status">'
          + '<div class="learn-feedback-title">' + (ws.buildResult.correct ? '✓ Sentence matched!' : '✗ Not quite right') + '</div>'
          + '<p>' + esc(ws.buildResult.message) + '</p></div>' : '')
        + '<div class="actions">'
        + '<button type="button" class="button primary" data-word-build-check="1"' + (placed.length === 0 ? ' disabled' : '') + '>Check sentence</button>'
        + '<button type="button" class="button secondary" data-word-build-clear="1"' + (placed.length === 0 ? ' disabled' : '') + '>Clear</button>'
        + '<button type="button" class="button secondary" data-speak="' + esc(targetSentence) + '">🔊 Listen</button>'
        + '<button type="button" class="button secondary" data-word-build-nav="-1"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>'
        + (idx < activeWords.length - 1
          ? '<button type="button" class="button secondary" data-word-build-nav="1">Next word →</button>'
          : '<button type="button" class="button secondary" data-word-stage="use">Optional: Use it →</button>')
        + '</div>';
    } else {
      if (!ws.useWordId || !activeWords.some(w => w.id === ws.useWordId)) {
        ws.useWordId = activeWords[0].id;
      }
      const w = wordById[ws.useWordId];
      body = '<p class="muted"><strong>Optional practice:</strong> write your own sentence using the chosen word. This check verifies only that it contains the word, has at least 5 words, and ends with punctuation (<code>.</code>, <code>!</code>, or <code>?</code>). <strong>Grammar is not checked automatically.</strong></p>'
        + '<label>Choose word<select id="learn-use-word">'
        + activeWords.map(item => '<option value="' + esc(item.id) + '"' + (item.id === w.id ? ' selected' : '') + '>' + esc(item.word) + ' — ' + esc(item.meaning) + '</option>').join('')
        + '</select></label>'
        + '<label>Your sentence<textarea id="learn-use-input" rows="3" placeholder="Write a natural sentence using ' + esc(w.word) + '…">' + esc(ws.useDraft) + '</textarea></label>'
        + (ws.useResult ? '<div class="learn-feedback ' + (ws.useResult.ok ? 'ok' : 'warn') + '" role="status">'
          + '<div class="learn-feedback-title">' + (ws.useResult.ok ? '✓ Looks ready!' : '✗ Check these items') + '</div>'
          + '<p>' + esc(ws.useResult.message) + '</p>'
          + '<p class="muted">Grammar is not checked automatically.</p></div>' : '')
        + '<div class="actions">'
        + '<button type="button" class="button primary" id="learn-use-check">Check sentence</button>'
        + '<button type="button" class="button secondary" data-go-tab="sentences">Go to Sentence Builder →</button>'
        + '</div>';
    }

    return '<article class="panel learn-stack">' + header + body + '</article>';
  }

  // --- Sentence Builder ---
  function getSentenceQueue(dayObj) {
    const ss = ui.sentences;
    const key = ui.currentDay + '|' + ss.situation + '|' + ss.level;
    if (ss.queueKey === key && ss.queue.length) return ss.queue;
    ss.queueKey = key;
    if (!ss.situation && !ss.level) {
      const dailyIds = dayObj.plan.sentences || [];
      const dailyObjs = dailyIds.map(id => sentenceById[id]).filter(Boolean);
      const extras = shuffle(DATA.SENTENCES.filter(s => !dailyIds.includes(s.id)));
      ss.queue = [...dailyObjs, ...extras];
    } else {
      ss.queue = shuffle(DATA.SENTENCES.filter(s =>
        (!ss.situation || s.situation === ss.situation)
        && (!ss.level || s.level === ss.level)
      ));
    }
    ss.index = 0;
    resetSentenceAttempt();
    return ss.queue;
  }

  function resetSentenceAttempt() {
    const ss = ui.sentences;
    ss.placedTiles = [];
    ss.tilePool = [];
    ss.selectedOption = '';
    ss.fixInput = '';
    ss.result = null;
    ss.spokenStatus = '';
    ss.spokenText = '';
    const s = ss.queue[ss.index];
    if (s && s.type === 'order') {
      ss.tilePool = shuffle(s.answer.trim().split(/\s+/).map((text, id) => ({id, text})));
    }
  }

  function sentenceDisplayAnswer(s) {
    return s.type === 'gap' ? (s.full || s.prompt.replace('___', s.answer)) : s.answer;
  }

  function isAcceptedSentence(s, userInput) {
    const candidate = stripTrailingPunct(userInput);
    const valid = [s.answer, ...(s.accept || [])];
    if (s.type === 'gap' && s.full) valid.push(s.full);
    return valid.some(item => stripTrailingPunct(item) === candidate);
  }

  function renderSentences(dayObj, goals) {
    const ss = ui.sentences;
    const queue = getSentenceQueue(dayObj);
    const header = '<div class="learn-header-wrap">'
      + '<div><h3>Sentence Builder</h3><p class="muted">Communication drills across 6 situations and 3 levels · <strong>'
      + dayObj.sentences.length + '/' + goals.sentences + '</strong> completed today.</p></div>'
      + '<span class="pill">' + DATA.SENTENCES.length + ' sentences</span>'
      + '</div>'
      + '<div class="filters">'
      + '<label>Situation<select id="learn-sent-sit"><option value="">Daily mix (all situations)</option>'
      + DATA.SITUATIONS.map(sit => '<option value="' + esc(sit) + '"' + (ss.situation === sit ? ' selected' : '') + '>' + esc(sit) + '</option>').join('')
      + '</select></label>'
      + '<label>Level<select id="learn-sent-level"><option value="">All levels</option>'
      + DATA.LEVELS.map(lv => '<option value="' + esc(lv) + '"' + (ss.level === lv ? ' selected' : '') + '>' + esc(lv) + '</option>').join('')
      + '</select></label>'
      + '</div>';

    if (!queue.length) {
      return '<article class="panel learn-stack">' + header + '<p class="muted">No sentences match those filters.</p></article>';
    }

    const idx = clamp(ss.index, 0, queue.length - 1);
    ss.index = idx;
    const s = queue[idx];
    const doneToday = dayObj.sentences.includes(s.id);
    const typeLabel = s.type === 'order' ? 'Order the words' : s.type === 'gap' ? 'Choose the missing word' : 'Fix the mistake';

    let promptHtml = '';
    if (s.type === 'order') {
      const placedIds = new Set(ss.placedTiles.map(t => t.id));
      promptHtml = '<p class="muted">Tap the word tiles in order to build a natural sentence.</p>'
        + '<div class="learn-tile-zone" aria-label="Sentence order">'
        + (ss.placedTiles.length
          ? ss.placedTiles.map((t, i) => '<button type="button" class="learn-tile is-placed" data-sent-tile-remove="' + i + '">' + esc(t.text) + '</button>').join('')
          : '<span class="muted">Your sentence will appear here…</span>')
        + '</div>'
        + '<div class="learn-tile-bank" aria-label="Word bank">'
        + ss.tilePool.map(t => '<button type="button" class="learn-tile"'
          + (placedIds.has(t.id) ? ' disabled' : '')
          + ' data-sent-tile-add="' + t.id + '">' + esc(t.text) + '</button>').join('')
        + '</div>'
        + '<div class="actions">'
        + '<button type="button" class="button primary" id="learn-sent-check"' + (ss.placedTiles.length === 0 ? ' disabled' : '') + '>Check answer</button>'
        + '<button type="button" class="button secondary" id="learn-sent-clear"' + (ss.placedTiles.length === 0 ? ' disabled' : '') + '>Clear</button>'
        + '</div>';
    } else if (s.type === 'gap') {
      promptHtml = '<div class="learn-prompt-box">' + esc(s.prompt) + '</div>'
        + '<div class="learn-options">'
        + s.options.map(opt => {
          const isPicked = ss.result?.picked === opt;
          const isRight = ss.result?.correct && opt === s.answer;
          const isWrong = isPicked && !ss.result?.correct;
          return '<button type="button" class="learn-choice-btn'
            + (isRight ? ' is-correct' : isWrong ? ' is-wrong' : '') + '"'
            + ' data-sent-gap-opt="' + esc(opt) + '">'
            + '<span>' + (isRight ? '✓ ' : isWrong ? '✗ ' : '') + esc(opt) + '</span>'
            + '</button>';
        }).join('')
        + '</div>';
    } else {
      promptHtml = '<div class="learn-prompt-box"><span class="muted">Spot and fix the mistake:</span><br><strong>' + esc(s.mistake) + '</strong></div>'
        + '<label>Corrected sentence<input id="learn-sent-fix-input" type="text" placeholder="Type the corrected sentence…" value="' + esc(ss.fixInput) + '"></label>'
        + '<div class="actions"><button type="button" class="button primary" id="learn-sent-check">Check correction</button></div>';
    }

    const answerSentence = sentenceDisplayAnswer(s);
    const feedbackHtml = ss.result ? (
      '<div class="learn-feedback ' + (ss.result.correct ? 'ok' : 'warn') + '" role="status">'
      + '<div class="learn-feedback-title">' + (ss.result.correct ? '✓ Correct!' : '✗ Not quite — review the answer') + '</div>'
      + '<p><strong>Best sentence:</strong> ' + esc(answerSentence) + '</p>'
      + '<p><strong>Why:</strong> ' + esc(s.reason) + '</p>'
      + (ss.spokenStatus ? '<p class="muted">' + esc(ss.spokenStatus) + (ss.spokenText ? ' You said: “' + esc(ss.spokenText) + '”' : '') + '</p>' : '')
      + '<div class="actions">'
      + '<button type="button" class="button secondary" data-speak="' + esc(answerSentence) + '">🔊 Listen</button>'
      + '<button type="button" class="button secondary" id="learn-sent-say">🎤 Say it aloud</button>'
      + '</div>'
      + '</div>'
    ) : '';

    return '<article class="panel learn-stack">' + header
      + '<div class="learn-row-meta">'
      + '<span class="pill">' + esc(typeLabel) + '</span>'
      + '<span class="pill">' + esc(s.situation) + '</span>'
      + '<span class="pill">' + esc(s.level) + '</span>'
      + (doneToday ? '<span class="pill">✓ Counted today</span>' : '')
      + '<span class="learn-spacer"></span>'
      + '<span class="muted">Item ' + (idx + 1) + ' of ' + queue.length + '</span>'
      + '</div>'
      + promptHtml
      + feedbackHtml
      + '<div class="actions">'
      + '<button type="button" class="button secondary" data-sent-nav="-1"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>'
      + '<button type="button" class="button primary" data-sent-nav="1"' + (idx >= queue.length - 1 ? ' disabled' : '') + '>Next sentence →</button>'
      + '</div>'
      + '</article>';
  }

  // --- Idiom Arcade ---
  function renderIdiomStages(dayObj, activeIdioms) {
    const dueMaster = getDueReviewIdioms();
    const stages = [
      {id: 'meet', label: '1. Meet', done: activeIdioms.length > 0 && activeIdioms.every(i => idiomProgress(dayObj, i.id).meet)},
      {id: 'match', label: '2. Match', done: activeIdioms.length > 0 && activeIdioms.every(i => idiomProgress(dayObj, i.id).match)},
      {id: 'story', label: '3. Story', done: activeIdioms.length > 0 && activeIdioms.every(i => idiomProgress(dayObj, i.id).story)},
      {id: 'master', label: '4. Master (' + dueMaster.length + ' due)', done: false}
    ];
    return '<div class="learn-stage-bar" role="group" aria-label="Idiom Arcade stages">'
      + stages.map(st => '<button type="button" class="learn-stage-pill'
        + (ui.idioms.stage === st.id ? ' active' : '')
        + (st.done ? ' done' : '') + '"'
        + ' data-idiom-stage="' + st.id + '">'
        + (st.done ? '✓ ' : '') + esc(st.label)
        + '</button>').join('')
      + '</div>';
  }

  function makeIdiomBlank(idiomObj) {
    const pattern = new RegExp(escapeRegExp(idiomObj.idiom), 'i');
    if (pattern.test(idiomObj.example)) {
      return idiomObj.example.replace(pattern, '__________');
    }
    const words = idiomObj.idiom.split(/\s+/);
    return words.map((word, idx) => idx === 0 ? word : '____').join(' ');
  }

  function renderIdioms(dayObj, goals) {
    const activeIdioms = getActiveIdiomObjects(dayObj);
    const is_ = ui.idioms;
    const header = '<div class="learn-header-wrap">'
      + '<div><h3>Idiom Arcade</h3><p class="muted"><strong>' + dayObj.idioms.length + '/' + goals.idioms
      + '</strong> counted today (complete Meet, Match &amp; Story).</p></div>'
      + '<span class="pill">' + DATA.IDIOMS.length + ' idioms</span>'
      + '</div>'
      + renderIdiomStages(dayObj, activeIdioms);

    let body = '';

    if (is_.stage === 'meet') {
      if (!activeIdioms.length) {
        body = '<p class="muted">No idioms queued today.</p>';
      } else {
        const idx = clamp(is_.meetIndex, 0, activeIdioms.length - 1);
        is_.meetIndex = idx;
        const item = activeIdioms[idx];
        idiomProgress(dayObj, item.id).meet = true;
        saveState();
        checkIdiomComplete(dayObj, item.id);

        body = '<div class="learn-word-card">'
          + '<div class="learn-word-head">'
          + '<span class="pill">Idiom ' + (idx + 1) + ' of ' + activeIdioms.length + '</span>'
          + '<span class="muted">Box ' + getItem(item.id).box + '</span>'
          + '</div>'
          + '<h4 class="learn-word-title">“' + esc(item.idiom) + '”</h4>'
          + '<p><strong>Meaning:</strong> ' + esc(item.meaning) + '</p>'
          + '<p class="muted"><strong>Example:</strong> ' + esc(item.example) + '</p>'
          + '<div class="actions">'
          + '<button type="button" class="button secondary" data-speak="' + esc(item.idiom + '. ' + item.meaning + '. ' + item.example) + '">🔊 Listen</button>'
          + '<button type="button" class="button secondary" data-idiom-meet-nav="-1"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>'
          + (idx < activeIdioms.length - 1
            ? '<button type="button" class="button primary" data-idiom-meet-nav="1">Next idiom →</button>'
            : '<button type="button" class="button primary" data-idiom-stage="match">Start Match flip-cards →</button>')
          + '</div>'
          + '</div>';
      }
    } else if (is_.stage === 'match') {
      const batch = activeIdioms.slice(0, 4);
      const batchKey = ui.currentDay + ':' + batch.map(i => i.id).join(',');
      if (is_.matchBatchKey !== batchKey) {
        is_.matchBatchKey = batchKey;
        const cards = [];
        for (const item of batch) {
          cards.push({uid: item.id + ':idiom', id: item.id, kind: 'Idiom', text: item.idiom});
          cards.push({uid: item.id + ':meaning', id: item.id, kind: 'Meaning', text: item.meaning});
        }
        is_.matchCards = shuffle(cards);
        is_.flipped = [];
        is_.matchedIds = new Set(batch.filter(i => idiomProgress(dayObj, i.id).match).map(i => i.id));
        is_.lockFlip = false;
      }
      const allMatched = batch.length > 0 && batch.every(i => is_.matchedIds.has(i.id));
      body = '<p class="muted">Flip two cards to pair each idiom with its meaning. Works by click, tap, or keyboard.</p>'
        + (allMatched ? '<div class="learn-feedback ok" role="status"><div class="learn-feedback-title">✓ All pairs matched!</div><p>Move on to the Story round.</p></div>' : '')
        + '<div class="learn-flip-grid" role="group" aria-label="Idiom flip cards">'
        + is_.matchCards.map(card => {
          const matched = is_.matchedIds.has(card.id);
          const revealed = matched || is_.flipped.includes(card.uid);
          return '<button type="button" class="learn-flip-card'
            + (matched ? ' is-matched' : revealed ? ' is-selected' : ' is-hidden-face') + '"'
            + ' aria-pressed="' + revealed + '"'
            + ' aria-label="' + esc(revealed ? card.kind + ': ' + card.text + (matched ? ' (matched)' : '') : 'Hidden ' + card.kind + ' card') + '"'
            + (matched ? ' disabled' : '')
            + ' data-flip-uid="' + esc(card.uid) + '">'
            + (revealed
              ? '<span class="learn-flip-kind">' + (matched ? '✓ ' : '') + esc(card.kind) + '</span><span>' + esc(card.text) + '</span>'
              : '<span class="learn-flip-kind">' + esc(card.kind) + '</span><span>? Tap to flip</span>')
            + '</button>';
        }).join('')
        + '</div>'
        + '<div class="actions">'
        + '<button type="button" class="button primary" data-idiom-stage="story">' + (allMatched ? 'Continue to Story →' : 'Go to Story') + '</button>'
        + '</div>';
    } else if (is_.stage === 'story') {
      if (!activeIdioms.length) {
        body = '<p class="muted">No idioms queued today.</p>';
      } else {
        const idx = clamp(is_.storyIndex, 0, activeIdioms.length - 1);
        is_.storyIndex = idx;
        const item = activeIdioms[idx];
        if (!is_.storyOptions[item.id]) {
          is_.storyOptions[item.id] = shuffle([item.idiom, ...item.wrong]);
        }
        const alreadyDone = idiomProgress(dayObj, item.id).story;
        body = '<div class="learn-row-meta"><span class="pill">Story ' + (idx + 1) + ' of ' + activeIdioms.length + '</span>'
          + (alreadyDone ? '<span class="pill">✓ Completed</span>' : '') + '</div>'
          + '<div class="learn-prompt-box">' + esc(item.story) + '</div>'
          + '<div class="learn-options">'
          + is_.storyOptions[item.id].map(opt => {
            const isPicked = is_.storyResult?.picked === opt;
            const isRight = is_.storyResult?.correct && opt === item.idiom;
            const isWrong = isPicked && !is_.storyResult?.correct;
            return '<button type="button" class="learn-choice-btn'
              + (isRight ? ' is-correct' : isWrong ? ' is-wrong' : '') + '"'
              + ' data-idiom-story-opt="' + esc(opt) + '">'
              + '<span>' + (isRight ? '✓ ' : isWrong ? '✗ ' : '') + esc(opt) + '</span>'
              + '</button>';
          }).join('')
          + '</div>'
          + (is_.storyResult ? '<div class="learn-feedback ' + (is_.storyResult.correct ? 'ok' : 'warn') + '" role="status">'
            + '<div class="learn-feedback-title">' + (is_.storyResult.correct ? '✓ Spot on!' : '✗ Try another choice') + '</div>'
            + '<p>' + esc(is_.storyResult.message) + '</p></div>' : '')
          + '<div class="actions">'
          + '<button type="button" class="button secondary" data-idiom-story-nav="-1"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>'
          + (idx < activeIdioms.length - 1
            ? '<button type="button" class="button primary" data-idiom-story-nav="1">Next story →</button>'
            : '<button type="button" class="button primary" data-idiom-stage="master">Check Master reviews →</button>')
          + '</div>';
      }
    } else {
      const due = getDueReviewIdioms();
      if (!due.length) {
        body = '<div class="learn-feedback" role="status">'
          + '<div class="learn-feedback-title">No Master reviews due today</div>'
          + '<p>The Master stage unlocks on a later review day (after 1, 3, 7, or 14 days) once you finish an idiom’s earlier stages. Keep practicing today’s idioms to queue future reviews!</p>'
          + '</div>';
      } else {
        const idx = clamp(is_.masterIndex, 0, due.length - 1);
        is_.masterIndex = idx;
        const item = due[idx];
        const words = item.idiom.split(/\s+/);
        const hintText = words.map(w => w[0] + '_'.repeat(Math.max(1, w.length - 1))).join(' ');
        body = '<div class="learn-row-meta"><span class="pill">Review ' + (idx + 1) + ' of ' + due.length + '</span>'
          + '<span class="pill">Box ' + getItem(item.id).box + '</span></div>'
          + '<p class="muted">Type the complete missing idiom from memory.</p>'
          + '<div class="learn-prompt-box">' + esc(makeIdiomBlank(item)) + '<br><span class="muted">Meaning: ' + esc(item.meaning) + '</span></div>'
          + (is_.masterHint ? '<p class="muted">Hint: <code>' + esc(hintText) + '</code></p>' : '')
          + '<label>Missing idiom<input id="learn-idiom-master-input" type="text" placeholder="Type the idiom…" value="' + esc(is_.masterInput) + '"></label>'
          + (is_.masterResult ? '<div class="learn-feedback ' + (is_.masterResult.correct ? 'ok' : 'warn') + '" role="status">'
            + '<div class="learn-feedback-title">' + (is_.masterResult.correct ? '✓ Mastered!' : '✗ Not quite') + '</div>'
            + '<p>' + esc(is_.masterResult.message) + '</p></div>' : '')
          + '<div class="actions">'
          + '<button type="button" class="button primary" id="learn-idiom-master-check">Check answer</button>'
          + '<button type="button" class="button secondary" id="learn-idiom-master-hint">' + (is_.masterHint ? 'Hide hint' : 'Show hint') + '</button>'
          + '<button type="button" class="button secondary" data-idiom-master-nav="1"' + (idx >= due.length - 1 ? ' disabled' : '') + '>Next due →</button>'
          + '</div>';
      }
    }

    return '<article class="panel learn-stack">' + header + body + '</article>';
  }

  // --- Main render ---
  function render() {
    const today = dayKey(new Date());
    if (today !== ui.currentDay) {
      ui.currentDay = today;
      ui.srsAttempted.clear();
      ui.sentences.queueKey = '';
      ui.words.matchBatchKey = '';
      ui.idioms.matchBatchKey = '';
    }
    const dayObj = ensureDay(today);
    const goals = getGoals();
    renderHeaderStreak();
    renderTabs(dayObj, goals);

    const panels = {
      today: renderToday(dayObj, goals),
      words: renderWords(dayObj, goals),
      sentences: renderSentences(dayObj, goals),
      idioms: renderIdioms(dayObj, goals)
    };
    for (const tab of TABS) {
      const panel = document.getElementById('learn-panel-' + tab.id);
      if (!panel) continue;
      panel.hidden = ui.tab !== tab.id;
      if (!panel.hidden && panels[tab.id] != null) panel.innerHTML = panels[tab.id];
    }
    if (ui.tab === 'grammar') window.SpeakSparkGrammar?.render();
  }

  // --- Event delegation ---
  function bindEvents() {
    const section = document.getElementById('learn');
    if (!section) return;

    section.addEventListener('submit', event => {
      if (event.target.id === 'learn-goals-form') {
        event.preventDefault();
        const form = event.target;
        const st = ensureLearnState();
        st.goals.learn = normalizeGoals({
          words: form.words.value,
          sentences: form.sentences.value,
          idioms: form.idioms.value
        });
        ensureDay(ui.currentDay);
        saveState();
        toast('Daily learning goals updated.');
        render();
      }
    });

    section.addEventListener('input', event => {
      if (event.target.id === 'learn-use-input') ui.words.useDraft = event.target.value;
      if (event.target.id === 'learn-sent-fix-input') ui.sentences.fixInput = event.target.value;
      if (event.target.id === 'learn-idiom-master-input') ui.idioms.masterInput = event.target.value;
    });

    section.addEventListener('change', event => {
      if (event.target.id === 'learn-use-word') {
        ui.words.useWordId = event.target.value;
        ui.words.useResult = null;
        render();
      }
      if (event.target.id === 'learn-sent-sit') {
        ui.sentences.situation = event.target.value;
        render();
      }
      if (event.target.id === 'learn-sent-level') {
        ui.sentences.level = event.target.value;
        render();
      }
    });

    section.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (!btn) return;
      const dayObj = ensureDay(ui.currentDay);

      if (btn.dataset.goTab) {
        selectTab(btn.dataset.goTab);
        document.getElementById('main').focus({preventScroll: true});
        return;
      }
      if (btn.dataset.speak) {
        speakText(btn.dataset.speak);
        return;
      }
      if (btn.id === 'learn-reset-btn') {
        if (!confirm('Reset all learning progress, streaks from games, and daily Learn plans? Your speaking sessions will not be touched.')) return;
        const st = ensureLearnState();
        st.learn = emptyLearn();
        ui.srsAttempted.clear();
        ui.words.matchBatchKey = '';
        ui.words.gapOptions = {};
        ui.words.buildTiles = {};
        ui.words.buildPlaced = {};
        ui.words.gapResult = ui.words.buildResult = ui.words.useResult = null;
        ui.sentences.queueKey = '';
        ui.idioms.matchBatchKey = '';
        ui.idioms.storyOptions = {};
        ui.idioms.storyResult = ui.idioms.masterResult = null;
        ensureDay(ui.currentDay);
        saveState();
        toast('Learning data cleared.');
        render();
        return;
      }

      // Words handlers
      if (btn.dataset.wordStage) {
        ui.words.stage = btn.dataset.wordStage;
        ui.words.gapResult = ui.words.buildResult = null;
        render();
        return;
      }
      if (btn.dataset.wordMeetNav) {
        ui.words.meetIndex += Number(btn.dataset.wordMeetNav);
        render();
        return;
      }
      if (btn.dataset.matchWord) {
        ui.words.matchSelectedWord = btn.dataset.matchWord;
        ui.words.matchWrong = '';
        resolveWordMatch(dayObj);
        render();
        return;
      }
      if (btn.dataset.matchMeaning) {
        ui.words.matchSelectedMeaning = btn.dataset.matchMeaning;
        ui.words.matchWrong = '';
        resolveWordMatch(dayObj);
        render();
        return;
      }
      if (btn.dataset.wordGapOpt) {
        const w = getActiveWordObjects(dayObj)[ui.words.gapIndex];
        if (!w) return;
        const ok = btn.dataset.wordGapOpt === w.word;
        recordSrs(w.id, ok, ui.currentDay + ':wgap:' + w.id);
        if (ok) {
          wordProgress(dayObj, w.id).gap = true;
          saveState();
          checkWordComplete(dayObj, w.id);
          ui.words.gapResult = {correct: true, picked: btn.dataset.wordGapOpt, message: '“' + w.word + '” fits: ' + w.examples[0]};
        } else {
          ui.words.gapResult = {correct: false, picked: btn.dataset.wordGapOpt, message: 'Look at the meaning hint: ' + w.meaning + '.'};
        }
        render();
        return;
      }
      if (btn.dataset.wordGapNav) {
        ui.words.gapIndex += Number(btn.dataset.wordGapNav);
        ui.words.gapResult = null;
        render();
        return;
      }
      if (btn.dataset.wordTileAdd !== undefined) {
        const w = getActiveWordObjects(dayObj)[ui.words.buildIndex];
        if (!w) return;
        const tile = ui.words.buildTiles[w.id].find(t => t.id === Number(btn.dataset.wordTileAdd));
        if (tile) ui.words.buildPlaced[w.id].push(tile);
        ui.words.buildResult = null;
        render();
        return;
      }
      if (btn.dataset.wordTileRemove !== undefined) {
        const w = getActiveWordObjects(dayObj)[ui.words.buildIndex];
        if (!w) return;
        ui.words.buildPlaced[w.id].splice(Number(btn.dataset.wordTileRemove), 1);
        ui.words.buildResult = null;
        render();
        return;
      }
      if (btn.dataset.wordBuildClear) {
        const w = getActiveWordObjects(dayObj)[ui.words.buildIndex];
        if (!w) return;
        ui.words.buildPlaced[w.id] = [];
        ui.words.buildResult = null;
        render();
        return;
      }
      if (btn.dataset.wordBuildCheck) {
        const w = getActiveWordObjects(dayObj)[ui.words.buildIndex];
        if (!w) return;
        const target = w.examples[1] || w.examples[0];
        const built = ui.words.buildPlaced[w.id].map(t => t.text).join(' ');
        const ok = normalizeText(built) === normalizeText(target);
        recordSrs(w.id, ok, ui.currentDay + ':wbuild:' + w.id);
        if (ok) {
          wordProgress(dayObj, w.id).build = true;
          saveState();
          checkWordComplete(dayObj, w.id);
          ui.words.buildResult = {correct: true, message: target};
        } else {
          ui.words.buildResult = {correct: false, message: 'Target order: ' + target};
        }
        render();
        return;
      }
      if (btn.dataset.wordBuildNav) {
        ui.words.buildIndex += Number(btn.dataset.wordBuildNav);
        ui.words.buildResult = null;
        render();
        return;
      }
      if (btn.id === 'learn-use-check') {
        const w = wordById[ui.words.useWordId];
        if (!w) return;
        const raw = ui.words.useDraft.trim();
        const wordCount = (raw.match(/[a-z]+(?:['’-][a-z]+)*/gi) || []).length;
        const hasWord = new RegExp('\\b' + escapeRegExp(w.word) + '\\b', 'i').test(raw);
        const endsPunct = /[.!?]$/.test(raw);
        const issues = [];
        if (!hasWord) issues.push('include “' + w.word + '”');
        if (wordCount < 5) issues.push('write at least 5 words (currently ' + wordCount + ')');
        if (!endsPunct) issues.push('end with ., !, or ?');
        ui.words.useResult = issues.length
          ? {ok: false, message: 'Please ' + issues.join(', ') + '.'}
          : {ok: true, message: 'Contains “' + w.word + '”, has ' + wordCount + ' words, and ends with punctuation.'};
        render();
        return;
      }

      // Sentences handlers
      if (btn.dataset.sentTileAdd !== undefined) {
        const tile = ui.sentences.tilePool.find(t => t.id === Number(btn.dataset.sentTileAdd));
        if (tile) ui.sentences.placedTiles.push(tile);
        ui.sentences.result = null;
        render();
        return;
      }
      if (btn.dataset.sentTileRemove !== undefined) {
        ui.sentences.placedTiles.splice(Number(btn.dataset.sentTileRemove), 1);
        ui.sentences.result = null;
        render();
        return;
      }
      if (btn.id === 'learn-sent-clear') {
        ui.sentences.placedTiles = [];
        ui.sentences.result = null;
        render();
        return;
      }
      if (btn.dataset.sentGapOpt) {
        const s = ui.sentences.queue[ui.sentences.index];
        if (!s) return;
        const ok = btn.dataset.sentGapOpt === s.answer || (s.accept || []).map(normalizeText).includes(normalizeText(btn.dataset.sentGapOpt));
        recordSrs(s.id, ok, ui.currentDay + ':sent:' + s.id);
        if (ok) addUniqueDaily('sentences', s.id);
        ui.sentences.result = {correct: ok, picked: btn.dataset.sentGapOpt};
        ui.sentences.spokenStatus = '';
        ui.sentences.spokenText = '';
        render();
        return;
      }
      if (btn.id === 'learn-sent-check') {
        const s = ui.sentences.queue[ui.sentences.index];
        if (!s) return;
        const raw = s.type === 'order' ? ui.sentences.placedTiles.map(t => t.text).join(' ') : ui.sentences.fixInput;
        const ok = isAcceptedSentence(s, raw);
        recordSrs(s.id, ok, ui.currentDay + ':sent:' + s.id);
        if (ok) addUniqueDaily('sentences', s.id);
        ui.sentences.result = {correct: ok, picked: raw};
        ui.sentences.spokenStatus = '';
        ui.sentences.spokenText = '';
        render();
        return;
      }
      if (btn.id === 'learn-sent-say') {
        const s = ui.sentences.queue[ui.sentences.index];
        if (!s) return;
        listenSpeech(
          transcript => {
            const match = isAcceptedSentence(s, transcript);
            ui.sentences.spokenText = transcript;
            ui.sentences.spokenStatus = match ? '✓ Great pronunciation match!' : 'Heard your speech—compare it with the best sentence above.';
            render();
          },
          status => {
            ui.sentences.spokenStatus = status;
            render();
          }
        );
        return;
      }
      if (btn.dataset.sentNav) {
        ui.sentences.index += Number(btn.dataset.sentNav);
        resetSentenceAttempt();
        render();
        return;
      }

      // Idioms handlers
      if (btn.dataset.idiomStage) {
        ui.idioms.stage = btn.dataset.idiomStage;
        ui.idioms.storyResult = ui.idioms.masterResult = null;
        render();
        return;
      }
      if (btn.dataset.idiomMeetNav) {
        ui.idioms.meetIndex += Number(btn.dataset.idiomMeetNav);
        render();
        return;
      }
      if (btn.dataset.flipUid) {
        handleIdiomFlip(dayObj, btn.dataset.flipUid);
        return;
      }
      if (btn.dataset.idiomStoryOpt) {
        const item = getActiveIdiomObjects(dayObj)[ui.idioms.storyIndex];
        if (!item) return;
        const ok = btn.dataset.idiomStoryOpt === item.idiom;
        recordSrs(item.id, ok, ui.currentDay + ':istory:' + item.id);
        if (ok) {
          idiomProgress(dayObj, item.id).story = true;
          saveState();
          checkIdiomComplete(dayObj, item.id);
          ui.idioms.storyResult = {correct: true, picked: btn.dataset.idiomStoryOpt, message: item.example};
        } else {
          ui.idioms.storyResult = {correct: false, picked: btn.dataset.idiomStoryOpt, message: 'Re-read the story clue and match the meaning.'};
        }
        render();
        return;
      }
      if (btn.dataset.idiomStoryNav) {
        ui.idioms.storyIndex += Number(btn.dataset.idiomStoryNav);
        ui.idioms.storyResult = null;
        render();
        return;
      }
      if (btn.id === 'learn-idiom-master-hint') {
        ui.idioms.masterHint = !ui.idioms.masterHint;
        render();
        return;
      }
      if (btn.id === 'learn-idiom-master-check') {
        const due = getDueReviewIdioms();
        const item = due[ui.idioms.masterIndex];
        if (!item) return;
        const ok = stripTrailingPunct(ui.idioms.masterInput) === stripTrailingPunct(item.idiom);
        recordSrs(item.id, ok, ui.currentDay + ':imaster:' + item.id);
        if (ok) {
          idiomProgress(dayObj, item.id).master = true;
          saveState();
          ui.idioms.masterResult = {correct: true, message: '“' + item.idiom + '” — ' + item.example};
        } else {
          ui.idioms.masterResult = {correct: false, message: 'Expected: “' + item.idiom + '”. Review sent back to Box 1.'};
        }
        render();
        return;
      }
      if (btn.dataset.idiomMasterNav) {
        ui.idioms.masterIndex += Number(btn.dataset.idiomMasterNav);
        ui.idioms.masterInput = '';
        ui.idioms.masterHint = false;
        ui.idioms.masterResult = null;
        render();
      }
    });
  }

  function resolveWordMatch(dayObj) {
    const ws = ui.words;
    if (!ws.matchSelectedWord || !ws.matchSelectedMeaning) return;
    if (ws.matchSelectedWord === ws.matchSelectedMeaning) {
      const id = ws.matchSelectedWord;
      ws.matchMatched.add(id);
      recordSrs(id, true, ui.currentDay + ':wmatch:' + id);
      wordProgress(dayObj, id).match = true;
      saveState();
      checkWordComplete(dayObj, id);
      ws.matchSelectedWord = ws.matchSelectedMeaning = null;
      ws.matchWrong = '';
    } else {
      const badId = ws.matchSelectedWord;
      recordSrs(badId, false, ui.currentDay + ':wmatch:' + badId);
      ws.matchWrong = '“' + (wordById[badId]?.word || 'That word') + '” does not match that meaning. Try again.';
      ws.matchSelectedWord = ws.matchSelectedMeaning = null;
    }
  }

  function handleIdiomFlip(dayObj, uid) {
    const is_ = ui.idioms;
    if (is_.lockFlip || is_.flipped.includes(uid)) return;
    const card = is_.matchCards.find(c => c.uid === uid);
    if (!card || is_.matchedIds.has(card.id)) return;
    is_.flipped.push(uid);
    if (is_.flipped.length === 2) {
      const [first, second] = is_.flipped.map(id => is_.matchCards.find(c => c.uid === id));
      if (first.id === second.id) {
        is_.matchedIds.add(first.id);
        recordSrs(first.id, true, ui.currentDay + ':imatch:' + first.id);
        idiomProgress(dayObj, first.id).match = true;
        saveState();
        checkIdiomComplete(dayObj, first.id);
        is_.flipped = [];
      } else {
        recordSrs(first.id, false, ui.currentDay + ':imatch:' + first.id);
        is_.lockFlip = true;
        render();
        setTimeout(() => {
          is_.flipped = [];
          is_.lockFlip = false;
          render();
        }, 700);
        return;
      }
    }
    render();
  }

  // --- Standalone theme toggle support ---
  function initStandaloneTheme() {
    if (isIntegrated) return;
    const root = document.documentElement;
    let savedTheme = null;
    try {
      const legacy = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
      savedTheme = legacy?.settings?.theme || standaloneState.settings.theme || null;
    } catch { /* ignore */ }
    const apply = theme => {
      root.dataset.theme = theme;
      const btn = document.getElementById('theme');
      if (btn) btn.setAttribute('aria-label', 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme');
    };
    apply(savedTheme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
    document.getElementById('theme')?.addEventListener('click', () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      standaloneState.settings.theme = next;
      saveState();
      apply(next);
    });
  }

  // --- Boot ---
  function boot() {
    ensureLearnState();
    ensureDay(ui.currentDay);
    const initialTab = tabFromHash();
    if (initialTab) ui.tab = initialTab;
    initStandaloneTheme();
    bindEvents();
    render();

    window.addEventListener('hashchange', () => {
      const nextTab = tabFromHash();
      if (nextTab) {
        ui.tab = nextTab;
        render();
      } else {
        const current = document.querySelector('#learn-links [aria-current]');
        current?.removeAttribute('aria-current');
        current?.classList.remove('active');
      }
    });

    // Integrated mode: redraw whenever app.js reloads or resets state
    window.addEventListener('speakspark:state-change', () => {
      ui.srsAttempted.clear();
      ui.words.matchBatchKey = '';
      ui.words.gapOptions = {};
      ui.words.buildTiles = {};
      ui.words.buildPlaced = {};
      ui.words.gapResult = ui.words.buildResult = ui.words.useResult = null;
      ui.sentences.queueKey = '';
      ui.idioms.matchBatchKey = '';
      ui.idioms.storyOptions = {};
      ui.idioms.storyResult = ui.idioms.masterResult = null;
      render();
    });

    if (isIntegrated) {
      if (typeof core.refresh === 'function') core.refresh();
    } else {
      window.addEventListener('storage', event => {
        if (event.key === LEGACY_STORAGE_KEY) {
          standaloneState = loadSharedFromStorage();
          if (standaloneState.settings.theme) {
            document.documentElement.dataset.theme = standaloneState.settings.theme;
          }
          render();
        }
      });
    }

    // Midnight rollover watcher
    setInterval(() => {
      if (dayKey(new Date()) !== ui.currentDay) render();
    }, 30000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && dayKey(new Date()) !== ui.currentDay) render();
    });
  }

  globalThis.SpeakSparkLearn = {render, selectTab, computeStreaks, ensureDay};
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
