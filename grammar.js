(() => {
  'use strict';
  const {levels, topics} = window.SpeakSparkGrammarData;
  const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
  let initializedLearn;

  // Learn replaces its state on reset and when server progress arrives.
  function initialize(learn) {
    if (learn === initializedLearn) return false;
    let changed = false;
    function setDefault(record, key, value, valid) {
      if (valid(record[key])) return;
      record[key] = value;
      changed = true;
    }
    setDefault(learn, 'grammar', {}, isRecord);
    const grammar = learn.grammar;
    setDefault(grammar, 'placement', null, value => value === null || levels.includes(value));
    setDefault(grammar, 'levelsPassed', [], Array.isArray);
    setDefault(grammar, 'topics', {}, isRecord);
    for (const topic of topics) {
      setDefault(grammar.topics, topic.id, {}, isRecord);
      const progress = grammar.topics[topic.id];
      const status = topic === topics[0] ? 'open' : 'locked';
      setDefault(progress, 'status', status, value => ['locked', 'open', 'mastered'].includes(value));
      for (const key of ['best', 'attempts', 'mistakes', 'box']) {
        setDefault(progress, key, 0, value => Number.isInteger(value) && value >= 0);
      }
      for (const key of ['lastMistake', 'due']) {
        setDefault(progress, key, null, value => value !== undefined);
      }
    }
    for (const day of Object.values(learn.days)) {
      if (isRecord(day)) setDefault(day, 'grammar', [], Array.isArray);
    }
    initializedLearn = learn;
    return changed;
  }

  const {esc, dayKey} = window.SpeakSparkCore;
  const panel = document.getElementById('learn-panel-grammar');
  const roadmap = '#learn-grammar-roadmap';
  const lessonLink = t => '#learn-grammar-lesson-' + t.id;
  const steps = ['Learn', 'Choose', 'Fix', 'Build', 'Check'];
  let run;
  function shuffle(values) {
    const copy = [...values];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function start(topic, progress) {
    const offset = progress.attempts % 2 * 10;
    const bank = topic.questions.slice(offset, offset + 10);
    const questions = [...bank.slice(0, 3), ...shuffle(bank.slice(3)).slice(0, 5)];
    const tiles = questions[2].q.replace('___', questions[2].answer).slice(0, -1).split(' ');
    const mixed = shuffle(tiles);
    if (mixed.join(' ') === tiles.join(' ')) mixed.reverse();
    run = {topic, progress, questions, tiles: mixed, placed: [], demo: 0, step: 0,
      choices: questions.map(q => shuffle(q.options)), score: 0, feedback: '', hint: ''};
  }

  function button(action, label, value = 0, primary = false) {
    return `<button type="button" class="button ${primary ? 'primary' : 'secondary'}"
      data-grammar="${action}" data-index="${value}">${esc(label)}</button>`;
  }

  function play(focus = false) {
    const {topic: t, step, score, feedback, demo, placed, tiles, hint} = run;
    const stage = Math.min(step, 4);
    const q = run.questions[step - 1];
    const [subject, form, ending] = t.demos[demo];
    const answers = () => run.choices[step - 1].map((word, i) => button('answer', word, i)).join('');
    const sentence = placed.map(i => tiles[i]).join(' ');
    let body;
    if (!step) {
      body = `<p>${esc(t.rule)}</p>
        <div class="g-demo"><p class="eyebrow">Try a different phrase</p>
          <div class="g-options">${t.demos.map(([name], i) => button('demo', name, i, demo === i)).join('')}</div>
          <p class="g-line" aria-live="polite">${esc(subject)} <mark>${esc(form)}</mark> ${esc(ending)}.</p>
        </div>
        <p>${t.examples.map(esc).join(' &nbsp;·&nbsp; ')}</p>
        <p><span class="muted">Common mistake</span> <s>${esc(t.mistake.wrong)}</s> → <b>${esc(t.mistake.right)}</b></p>
        <div>${button('next', 'Try it →', 0, true)}</div>`;
    } else if (step === 9) {
      const next = topics.find(item => item.questions && item.order === t.order + 1 && item.level === t.level);
      body = `<h3>${score} / 5 · ${score >= 4 ? 'You did it!' : 'Let’s try again'}</h3>
        <p>${score >= 4 ? 'You mastered ' + esc(t.title) + '.' : 'Aim for four correct answers. Your next round has different questions.'}</p>
        <div class="g-options">
        ${score >= 4 && next ? '<a class="button primary" href="' + lessonLink(next) + '">Next lesson · ' + esc(next.title) + '</a>' : ''}
        ${button('retry', 'Play again')}<a class="button secondary" href="#learn-grammar">Dashboard</a></div>`;
    } else if (feedback) {
      body = `<div class="g-demo" role="status"><b>${esc(feedback)}</b>
        <p class="g-line">${esc(q.q.replace('___', q.answer))}</p><p>${esc(q.why)}</p></div>
        <div>${button('next', step === 8 ? 'See results' : 'Continue →', 0, true)}</div>`;
    } else if (step === 2) {
      const words = q.q.replace('___', q.options[1]).split(' ');
      body = `<p>Tap the wrong word, then choose its replacement.</p>
        <div class="g-options">${words.map((word, i) => button('spot', word, i, run.spot === i)).join('')}</div>
        <p role="status">${esc(hint)}</p>
        ${run.spot != null ? '<div class="g-options">' + answers() + '</div>' : ''}`;
    } else if (step === 3) {
      body = `<p>Build a sentence. Tap a word in your sentence to put it back.</p>
        <div class="g-demo g-options" aria-label="Your sentence">${placed.map((id, i) => button('remove', tiles[id], i)).join('') || 'Your sentence starts here'}</div>
        <div class="g-options">${tiles.map((word, i) => placed.includes(i) ? '' : button('tile', word, i)).join('')}</div>
        <span class="muted" aria-live="polite">${esc(sentence)}</span>
        ${placed.length === tiles.length ? '<div>' + button('build', 'Check sentence', 0, true) + '</div>' : ''}`;
    } else {
      body = `<p>${step === 1 ? 'Choose the missing word.' : 'Question ' + (step - 3) + ' of 5 · Get 4 right to master this topic.'}</p>
        <p class="g-line">${esc(q.q)}</p><div class="g-options">${answers()}</div>`;
    }
    document.title = t.title + ' · ' + steps[stage] + ' - SpeakSpark';
    document.getElementById('learn-title').textContent = t.title;
    panel.innerHTML = `<div class="learn-stack g-player">
      <div class="grammar-row"><a href="#learn-grammar">← Grammar</a><span>${esc(t.level)} · Topic ${t.order}</span></div>
      <ol class="g-steps">${steps.map((label, i) => '<li' + (stage === i ? ' aria-current="step"' : '') + '>' + (i < stage ? '✓ ' : '') + label + '</li>').join('')}</ol>
      <article class="panel grammar-feature">
        <div class="g-story"><span aria-hidden="true">${t.scene}</span><div><h3 tabindex="-1">${esc(t.titleLine)}</h3><p>${esc(t.mission)}</p></div></div>
        ${body}
      </article></div>`;
    if (focus) panel.querySelector('h3').focus({preventScroll: true});
  }

  function finish() {
    const {topic, progress, score} = run;
    progress.attempts++;
    progress.best = Math.max(progress.best, score);
    if (score >= 4) {
      progress.status = 'mastered';
      const next = topics[topics.indexOf(topic) + 1];
      const records = window.SpeakSparkCore.state.learn.grammar.topics;
      if (next?.questions && next.level === topic.level && records[next.id].status === 'locked') {
        records[next.id].status = 'open';
      }
      const day = window.SpeakSparkLearn.ensureDay();
      if (!day.grammar.includes(topic.id)) day.grammar.push(topic.id);
    }
    window.SpeakSparkCore.save();
  }

  panel.addEventListener('click', event => {
    const btn = event.target.closest('[data-grammar]');
    if (!btn || !run) return;
    const action = btn.dataset.grammar;
    const i = Number(btn.dataset.index);
    const q = run.questions[run.step - 1];
    if (action === 'demo') run.demo = i;
    if (action === 'retry') start(run.topic, run.progress);
    if (action === 'next') {
      run.feedback = '';
      if (++run.step === 9) finish();
    }
    if (action === 'spot') {
      if (i === q.q.split(' ').findIndex(w => w.startsWith('___'))) {
        run.spot = i;
        run.hint = 'You found it! Which word fits?';
      } else run.hint = 'That word works. Look for the word that needs to change.';
    }
    if (action === 'tile') run.placed.push(i);
    if (action === 'remove') run.placed.splice(i, 1);
    if (action === 'answer' || action === 'build') {
      const correct = action === 'answer' ? run.choices[run.step - 1][i] === q.answer
        : run.placed.map(id => run.tiles[id]).join(' ') + '.' === q.q.replace('___', q.answer);
      run.feedback = correct ? 'Exactly right!' : 'Here’s the correction';
      if (correct && run.step >= 4) run.score++;
      if (!correct) {
        run.progress.mistakes++;
        run.progress.lastMistake = Date.now();
        window.SpeakSparkCore.save();
      }
    }
    play(true);
    const target = action === 'demo' ? '[data-grammar="demo"][data-index="' + i + '"]'
      : action === 'tile' ? '[data-grammar="tile"],[data-grammar="build"]'
      : action === 'spot' && run.spot != null ? '[data-grammar="answer"]' : null;
    if (target) panel.querySelector(target)?.focus();
  });
  const marks = {locked: ['🔒', 'Locked'], open: ['○', 'Open'], mastered: ['✓', 'Mastered']};

  function render() {
    const {topics: records} = window.SpeakSparkCore.state.learn.grammar;
    const record = topic => records[topic.id];
    const lesson = topics.find(t => t.questions && location.hash === lessonLink(t) && record(t).status !== 'locked');
    if (lesson) {
      if (run?.progress !== record(lesson)) start(lesson, record(lesson));
      return play();
    }
    const mastered = topic => record(topic).status === 'mastered';
    const total = topics.filter(mastered).length;
    const today = dayKey(new Date());
    const due = topics.filter(t => mastered(t) && record(t).due && record(t).due <= today)
      .sort((a, b) => record(a).due.localeCompare(record(b).due));
    const weak = topics.filter(t => record(t).mistakes > 0)
      .sort((a, b) => new Date(record(b).lastMistake) - new Date(record(a).lastMistake)).slice(0, 3);
    const next = topics.find(t => t.questions && record(t).status === 'open') || due.find(t => t.questions);
    const map = location.hash === roadmap;
    const streak = window.SpeakSparkLearn.computeStreaks().current;
    const heading = map ? 'Grammar roadmap' : 'Grammar';
    document.getElementById('learn-title').textContent = heading;
    document.title = heading + ' - SpeakSpark Learn';

    function row(topic) {
      const status = record(topic).status;
      const [icon, label] = marks[status];
      return `<li class="grammar-row ${status}">
        ${topic.questions && status !== 'locked' ? '<a href="' + lessonLink(topic) + '">' + topic.order + '. ' + esc(topic.title) + ' →</a>' : '<span>' + topic.order + '. ' + esc(topic.title) + '</span>'}
        <strong><span aria-hidden="true">${icon}</span> ${label}</strong></li>`;
    }
    function levelCard(level, index) {
      const group = topics.filter(t => t.level === level);
      const count = group.filter(mastered).length;
      return `<article class="panel">
        <p class="eyebrow">Level 0${index + 1}</p>
        <h3>${esc(level)}</h3>
        <progress aria-label="${esc(level)} mastery" max="${group.length}" value="${count}"></progress>
        <p class="muted">${count} of ${group.length} topics mastered</p>
        ${map ? '<ol class="grammar-list">' + group.map(row).join('') + '</ol>' : ''}
      </article>`;
    }
    function summary(title, list, empty) {
      return `<article class="panel"><h3>${title} · ${list.length}</h3>
        ${list.length ? '<ul class="grammar-list">' + list.map(t =>
          '<li class="grammar-row">' + esc(t.title) + '</li>').join('') + '</ul>'
          : '<p class="muted">' + empty + '</p>'}</article>`;
    }
    const cards = '<div class="grammar-levels">' + levels.map(levelCard).join('') + '</div>';
    panel.innerHTML = '<div class="learn-stack">' + (map ? `
      <div class="grammar-row">
        <a class="button secondary" href="#learn-grammar">← Dashboard</a>
        <strong>${total} of ${topics.length} mastered</strong>
      </div>
      <p class="muted">Master each topic to open the next. Pass a level test to advance.</p>
      ${cards}` : `
      <article class="panel grammar-feature">
        <div class="grammar-row"><p class="eyebrow">Today’s lesson</p>
          <span class="streak"><svg aria-hidden="true"><use href="#i-flame"/></svg>${streak} day streak</span>
        </div>
        <h3>${next ? esc(next.title) : 'Practice your completed lessons'}</h3>
        ${next ? '<p>' + esc(next.level) + ' · Topic ' + next.order + '</p>' : ''}
        ${next ? '<p>' + next.scene + ' ' + esc(next.mission) + '</p>' : ''}
        <div class="grammar-actions g-options">
          ${next ? '<a class="button primary" href="' + lessonLink(next) + '">Continue →</a>' : ''}
          <a class="button secondary" href="${roadmap}">View roadmap</a>
        </div>
      </article>
      <div class="grammar-row"><h3>Level progress</h3><span class="muted">${total} of ${topics.length} mastered</span></div>
      ${cards}
      <div class="learn-grid-2">
        ${summary('Reviews due', due, 'Your first review is due one day after you master a topic.')}
        ${summary('Weak topics', weak, 'Topics with recent mistakes will appear here.')}
      </div>`) + '</div>';
  }

  window.SpeakSparkGrammar = {initialize, render};
  window.SpeakSparkLearn.ensureDay();
  if (location.hash.startsWith('#learn-grammar')) render();
})();
