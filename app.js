/*
 * SpeakSpark
 * Run on localhost or HTTPS to enable media permissions.
 * Add a row to topicGroups with title, focus, and example phrase. The row's
 * index selects its difficulty. Category vocabulary is shared and each topic
 * contributes its own focus phrase. Keep titles unique within each category.
 * The analysis endpoint is implemented in server.js. An optional model
 * integration belongs there with response validation and server-side credentials.
 */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = query => [...document.querySelectorAll(query)];
  const on = (id, event, action) => $(id).addEventListener(event, action);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const esc = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const wordsOf = value => value.toLowerCase().match(/[a-z]+(?:['’][a-z]+)?/g) || [];
  const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const half = value => Math.round(clamp(value, 0, 9) * 2) / 2;
  const dayKey = value => {
    const date = new Date(value);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  };
  const dateAgo = count => {
    const date = new Date();
    date.setDate(date.getDate() - count);
    return date;
  };
  const days = count => Array.from({length: count}, (_, index) => dayKey(dateAgo(count - index - 1)));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let toastTimeout;
  function toast(message) {
    $('toast').textContent = message;
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => { $('toast').textContent = ''; }, 4400);
  }

  const StorageService = {
    key: 'speakgear-v1',
    empty: () => ({version: 1, sessions: [], recent: [], goals: {}, settings: {}, spun: false}),
    load() {
      try {
        const saved = JSON.parse(localStorage.getItem(this.key));
        return saved?.version === 1 ? {...this.empty(), ...saved} : this.empty();
      } catch { return this.empty(); }
    },
    save() {
      try { localStorage.setItem(this.key, JSON.stringify(state)); }
      catch { toast('Progress could not be saved. Check your browser storage settings.'); }
      ProgressSync.schedule();
    },
    open() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open('speakgear-media', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('recordings');
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Recording database is in use.'));
        request.onsuccess = () => resolve(request.result);
      });
    },
    async media(action, ...args) {
      const database = await this.open();
      try {
        return await new Promise((resolve, reject) => {
          const transaction = database.transaction('recordings', action === 'get' ? 'readonly' : 'readwrite');
          const request = transaction.objectStore('recordings')[action](...args);
          transaction.oncomplete = () => resolve(request.result);
          transaction.onerror = transaction.onabort = () => reject(transaction.error);
        });
      } finally { database.close(); }
    }
  };
  let state = StorageService.load();

  const ProgressSync = {
    timer: null, active: false, queued: false, client: null, available: false,
    async request(method = 'GET', payload) {
      const response = await fetch('/api/progress', {
        method, headers: {'X-SpeakSpark-Client': this.client, 'Content-Type': 'application/json'},
        body: payload && JSON.stringify(payload), signal: AbortSignal.timeout(4000)
      });
      if (response.status === 409) return null;
      if (!response.ok) throw new Error('Progress sync failed.');
      return response.json();
    },
    async init() {
      if (!['http:', 'https:'].includes(location.protocol)) return;
      try {
        const response = await fetch('/api/health', {signal: AbortSignal.timeout(2500)});
        if (!response.ok || (await response.json()).database !== 'sqlite') return;
        const key = 'speakspark-client';
        this.client = localStorage.getItem(key);
        if (!/^[a-f0-9]{64}$/.test(this.client || '')) {
          this.client = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
          localStorage.setItem(key, this.client);
        }
        this.available = true;
        if (!localStorage.getItem(StorageService.key)) {
          const remote = await this.request();
          if (remote?.state && !localStorage.getItem(StorageService.key)) {
            state = remote.state;
            localStorage.setItem(StorageService.key, JSON.stringify(state));
            applyTheme();
            reminderText();
            $('sound').setAttribute('aria-pressed', String(Boolean(state.settings.muted)));
            UIController.dashboard();
          }
        }
        if (localStorage.getItem(StorageService.key)) this.schedule();
      } catch { /* Progress remains available in browser storage. */ }
    },
    schedule() {
      if (!this.available) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { void this.flush(); }, 150);
    },
    async flush() {
      if (!this.available) return;
      if (this.active) { this.queued = true; return; }
      this.active = true;
      const publish = async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          const current = await this.request();
          const snapshot = localStorage.getItem(StorageService.key);
          if (!snapshot) return;
          if (current.state && JSON.stringify(current.state) === snapshot) return;
          const result = await this.request('PUT', {revision: current.revision, state: JSON.parse(snapshot)});
          if (result) return;
        }
        throw new Error('Concurrent progress update.');
      };
      try {
        if (navigator.locks) await navigator.locks.request('speakspark-progress', publish);
        else await publish();
      } catch {
        toast('Server sync is unavailable. Progress is saved in this browser.');
      } finally {
        this.active = false;
        if (this.queued) { this.queued = false; this.schedule(); }
      }
    }
  };

  const topicGroups = {
    'Daily Life': {
      vocabulary: 'routine|a regular pattern;errand|a short trip to do a task;convenient|easy to use or reach;unwind|relax after effort;prioritize|decide what matters most;household|people sharing a home;budget|a plan for spending;work-life balance|time for work and personal life',
      rows: [
        ['My morning routine','the first hour of your day','set the tone'],
        ['A meal I enjoy','the flavors and memories behind it','comfort food'],
        ['A place I go to relax','what makes that place calming','switch off'],
        ['A habit I changed','what made the old habit difficult to break','build momentum'],
        ['Making time for friends','how you handle busy schedules','make time for'],
        ['The value of doing less','whether a slower routine improves decisions','decision fatigue'],
        ['Convenience and independence','which everyday skills people may lose','rely on']
      ]
    },
    Education: {
      vocabulary: 'curriculum|the subjects taught in a course;feedback|advice on how to improve;assessment|a way to evaluate learning;literacy|the ability to read and write;hands-on|involving practical activity;mentor|an experienced guide;assignment|a task set by a teacher;lifelong learning|continued learning throughout life',
      rows: [
        ['A subject I enjoyed','what made the lessons enjoyable','spark curiosity'],
        ['A teacher I remember','one thing the teacher did well','lead by example'],
        ['A skill I want to learn','how you would get started','learning curve'],
        ['Learning online','a time online learning worked for you','self-paced study'],
        ['Group work in class','how a team should share tasks','divide responsibilities'],
        ['Should schools grade creativity?','whether a grading rubric can reward originality','room for experimentation'],
        ['Education after graduation','who should pay for adult retraining','transferable skills']
      ]
    },
    Technology: {
      vocabulary: 'device|a piece of electronic equipment;privacy|control over personal information;automation|using systems to perform tasks;interface|the controls people use;update|a newer version;digital divide|unequal access to technology;reliable|dependable over time;screen time|time spent using a screen',
      rows: [
        ['An app I use every day','what you use it for','user-friendly'],
        ['My first phone','how you felt when you got it','stay in touch'],
        ['A useful invention','the task it made easier','save time'],
        ['A day without the internet','what you would miss first','go offline'],
        ['Group chats and communication','how chats can help or cause confusion','tone of voice'],
        ['Who owns our digital data?','how much control people should have over their information','informed consent'],
        ['Automation in everyday life','which decisions should still require people','human oversight']
      ]
    },
    Travel: {
      vocabulary: 'destination|the place you travel to;itinerary|a plan for a trip;accommodation|a place to stay;landmark|a recognizable place or building;commute|travel between home and work;peak season|the busiest travel period;heritage|traditions or places inherited from the past;detour|a route that avoids the usual way',
      rows: [
        ['A place I want to visit','what you would do on your first day','off the beaten path'],
        ['A memorable journey','what happened along the way','take the scenic route'],
        ['Showing someone my city','the first place you would take them','local favorite'],
        ['Traveling on a budget','which expenses you would plan first','good value'],
        ['Solo or group travel?','what changes when you travel alone','set your own pace'],
        ['When tourism changes a city','how visitors affect residents and housing','overtourism'],
        ['Transport and access','how transport shapes who can visit a place','public transit network']
      ]
    },
    Society: {
      vocabulary: 'community|a group with shared interests or location;volunteer|contribute time without pay;inclusion|ensuring people can participate;public service|a service provided for the community;accessibility|ease of use for people with different needs;civic|relating to a community or city;initiative|a plan that addresses an issue;solidarity|support among people with shared aims',
      rows: [
        ['My neighborhood','what people do together nearby','sense of belonging'],
        ['Helping someone','how you decided what help to offer','lend a hand'],
        ['A public space I enjoy','what different people use it for','meet up'],
        ['Volunteering in a community','which local needs volunteers could address','give back'],
        ['Living in a big city','how city life affects relationships','cost of living'],
        ['Making public spaces inclusive','where design can exclude people','universal design'],
        ['Who should shape local policy?','how residents could influence decisions','public consultation']
      ]
    },
    Environment: {
      vocabulary: 'conservation|protection of natural resources;habitat|the natural home of a living thing;renewable|replenished naturally;emissions|gases released into the air;compost|decayed organic matter used in soil;ecosystem|living things and their surroundings;pollution|harmful substances in the environment;resource|something people can use',
      rows: [
        ['A park I like','what you notice when you visit','green space'],
        ['Reducing waste at home','what you can reuse regularly','cut down on'],
        ['A change in the weather','how changing weather affects your habits','heat wave'],
        ['Getting around without a car','whether walking or transit is practical where you live','active travel'],
        ['Saving energy where I live','which change would have the biggest effect','energy efficiency'],
        ['Balancing development and wildlife','how construction could protect habitats','wildlife corridor'],
        ['Who should pay for climate adaptation?','how costs should be shared between groups','public investment']
      ]
    },
    Work: {
      vocabulary: 'deadline|the latest time a task is due;collaboration|working with others;workload|the amount of work to do;delegate|assign a task to someone else;initiative|acting without being told;flexibility|ability to adapt to change;promotion|a move to a higher position;professional development|training that builds career skills',
      rows: [
        ['A job I would like','which parts of the work appeal to you','career path'],
        ['A time I worked in a team','the role you played','pitch in'],
        ['A useful workplace skill','when someone would need it','attention to detail'],
        ['Getting helpful feedback','what makes advice easy to act on','constructive feedback'],
        ['Working from home','what helps you stay focused','set boundaries'],
        ['Should workplaces measure outcomes?','which kinds of work are hard to measure','performance metrics'],
        ['Fairness in hiring','how employers can assess candidates consistently','structured interview']
      ]
    },
    Culture: {
      vocabulary: 'tradition|a belief or practice passed down;custom|an established way of behaving;artform|a type of creative expression;craftsmanship|skill in making things;identity|what shapes who someone is;preserve|keep something from being lost;interpretation|a way to understand something;exchange|a sharing of ideas or practices',
      rows: [
        ['A festival I enjoy','what happens during the celebration','family gathering'],
        ['A song that reminds me of something','the memory it brings back','bring back memories'],
        ['A favorite local dish','how it is prepared or shared','signature dish'],
        ['A story worth retelling','what a new audience might take from it','oral tradition'],
        ['Learning about another culture','how direct experience can change a first impression','cultural exchange'],
        ['Who should preserve local languages?','what schools and communities can contribute','language revitalization'],
        ['Tradition and commercialization','what happens when a practice is marketed to visitors','cultural ownership']
      ]
    },
    'Abstract Ideas': {
      vocabulary: 'perspective|a particular way to view something;assumption|an idea accepted without proof;trade-off|a choice involving gains and losses;principle|a belief that guides behavior;incentive|something that encourages action;ambiguity|the possibility of more than one meaning;consequence|the result of an action;consistency|the quality of staying the same',
      rows: [
        ['What makes a good friend?','which qualities you value most','earn trust'],
        ['A choice I am glad I made','what helped you make the choice','weigh your options'],
        ['What success means to me','which signs tell you that you have done well','personal fulfillment'],
        ['Does competition help us improve?','when competition motivates or discourages people','healthy competition'],
        ['Changing your mind','what kind of evidence can shift your view','keep an open mind'],
        ['Can fairness ever be objective?','how different definitions of fairness can conflict','equality of opportunity'],
        ['The limits of personal freedom','where individual choices affect others','collective responsibility']
      ]
    }
  };

  const difficulties = ['Basic', 'Intermediate', 'Advanced'];
  const levels = ['Foundation', 'Developing', 'Competent', 'Advanced', 'Expert'];
  const levelMinimums = [0, 4.5, 6, 7, 8];
  const topics = Object.entries(topicGroups).flatMap(([category, group], groupIndex) =>
    group.rows.map(([title, focus, phrase], index) => {
      const level = difficulties[index < 3 ? 0 : index < 5 ? 1 : 2];
      const phraseMeanings = [
        ['shape how something begins','food associated with comfort','relax mentally','gain steady progress','reserve time for','tiredness caused by repeated choices','depend on'],
        ['make someone want to learn more','show others through your actions','the process of getting better at something','learning at your preferred speed','share the work','freedom to try new ideas','abilities useful in different jobs'],
        ['easy to understand and use','continue communicating','complete something more quickly','disconnect from the internet','the feeling conveyed by the way someone speaks','agreement based on understanding the facts','review and control by people'],
        ['away from popular routes','take a route with attractive views','a place residents especially like','worth the price','go at a speed that suits you','tourism that overwhelms a place','the connected system of public transport'],
        ['feeling accepted by a group','offer help','meet someone informally','contribute to a community that supported you','the money needed for everyday expenses','design usable by as many people as possible','seeking views before a public decision'],
        ['an area with grass, trees, or plants','reduce the amount of something','a period of unusually hot weather','travel by walking or cycling','using less energy for the same result','a route that lets animals move between habitats','government spending for long-term needs'],
        ['a sequence of jobs and opportunities','help with a shared task','care for small details','specific advice that helps someone improve','create clear limits','measures used to assess results','an interview using the same planned questions'],
        ['an occasion when relatives meet','make you remember something from the past','a dish a place is known for','stories or knowledge passed on by speaking','sharing ideas between cultures','work to restore use of a language','control over how cultural material is used'],
        ['become someone others can rely on','consider the choices available','satisfaction with your life or achievements','competition that encourages growth','be willing to consider other ideas','the same chance to pursue an opportunity','a duty shared by a group']
      ];
      return {
        id: groupIndex + '-' + index, title, category, level, focus,
        questions: [
          'How would you explain ' + focus + ' to someone hearing about it for the first time?',
          'What concrete example can you give, and what does it illustrate?',
          level === 'Advanced' ? 'What is the strongest counterargument, and how would you respond?' :
            level === 'Intermediate' ? 'How might someone in a different situation see this?' : 'Why does this matter to you?'
        ],
        vocabulary: [...group.vocabulary.split(';').map(item => item.split('|')), [phrase, phraseMeanings[groupIndex][index]]],
        opening: 'I would like to talk about ' + focus + ', and I will start with an example.'
      };
    })
  );

  const TopicEngine = {
    current: null,
    choose() {
      const filtered = topics.filter(topic => (!$('level-filter').value || topic.level === $('level-filter').value)
        && (!$('category-filter').value || topic.category === $('category-filter').value));
      if (!filtered.length) return null;
      const fresh = filtered.filter(topic => !state.recent.includes(topic.id));
      const fallback = filtered.filter(topic => topic.id !== this.current?.id)
        .sort((a, b) => state.recent.indexOf(a.id) - state.recent.indexOf(b.id));
      const pool = fresh.length ? fresh : fallback.length ? fallback.slice(0, 1) : filtered;
      this.current = pool[Math.floor(Math.random() * pool.length)];
      state.recent = [...state.recent.filter(id => id !== this.current.id), this.current.id].slice(-12);
      state.spun = true;
      StorageService.save();
      return this.current;
    }
  };

  const Sound = {
    context: null,
    prepare() {
      if (state.settings.muted) return;
      try {
        const Context = window.AudioContext || window.webkitAudioContext;
        this.context ||= new Context();
        this.context.resume().catch(() => {});
      } catch { /* Sound is optional. */ }
    },
    play(tick = false) {
      if (state.settings.muted || this.context?.state !== 'running') return;
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      const now = this.context.currentTime;
      oscillator.frequency.value = tick ? 410 : 710;
      gain.gain.setValueAtTime(tick ? .035 : .13, now);
      gain.gain.exponentialRampToValueAtTime(.001, now + (tick ? .035 : .24));
      oscillator.connect(gain).connect(this.context.destination);
      oscillator.start(now);
      oscillator.stop(now + (tick ? .04 : .25));
    }
  };

  const GearController = {
    angle: 0, pointer: null, spinning: false, lastTooth: 0,
    init() {
      const points = Array.from({length: 48}, (_, index) => {
        const angle = (index / 48 * 360 - 90) * Math.PI / 180;
        const radius = index % 4 < 2 ? 137 : 116;
        return [150 + Math.cos(angle) * radius, 150 + Math.sin(angle) * radius].map(n => n.toFixed(2)).join(' ');
      });
      for (const id of ['gear-teeth', 'gear-shadow']) $(id).setAttribute('d', 'M' + points.join('L') + 'Z');
      on('hero-spin', 'click', () => this.spin(11, true));
      on('spin', 'click', () => this.spin(11, true));
      on('spin-again', 'click', () => this.spin(11, false));
      on('gear', 'click', event => { if (event.detail === 0) this.spin(11, true); });
      on('gear', 'pointerdown', event => {
        if (reduced.matches) return;
        if (this.spinning || this.pointer || event.button !== 0 || UIController.sessionBusy()) return;
        Sound.prepare();
        const rect = $('gear').getBoundingClientRect();
        this.pointer = {id: event.pointerId, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
          time: performance.now(), velocity: 0, distance: 0};
        this.pointer.angle = this.pointerAngle(event);
        $('gear').setPointerCapture(event.pointerId);
        $('gear').classList.add('engaged');
      });
      on('gear', 'pointermove', event => {
        const drag = this.pointer;
        if (!drag || drag.id !== event.pointerId) return;
        const angle = this.pointerAngle(event);
        const delta = (angle - drag.angle + 540) % 360 - 180;
        const now = performance.now();
        drag.velocity = clamp(delta * 16 / Math.max(10, now - drag.time), -28, 28);
        drag.distance += Math.abs(delta);
        drag.angle = angle;
        drag.time = now;
        this.rotate(delta);
      });
      const release = event => {
        const drag = this.pointer;
        if (!drag || drag.id !== event.pointerId) return;
        this.pointer = null;
        if (event.type === 'pointerup') {
          const velocity = performance.now() - drag.time < 110 ? drag.velocity : 0;
          this.spin(drag.distance < 4 ? 11 : (Math.sign(velocity) || 1) * Math.max(3, Math.abs(velocity)), true);
        } else $('gear').classList.remove('engaged');
      };
      on('gear', 'pointerup', release);
      on('gear', 'pointercancel', release);
      on('gear', 'lostpointercapture', release);
      on('gear', 'click', event => { if (reduced.matches && event.detail > 0) this.spin(0, true); });
    },
    pointerAngle(event) {
      return Math.atan2(event.clientY - this.pointer.y, event.clientX - this.pointer.x) * 180 / Math.PI;
    },
    rotate(delta) {
      this.angle += delta;
      $('gear-svg').style.transform = 'rotate(' + (this.angle % 360) + 'deg)';
      const tooth = Math.floor(this.angle / 30);
      if (tooth !== this.lastTooth) Sound.play(true);
      this.lastTooth = tooth;
    },
    spin(speed, jump) {
      if (this.spinning || this.pointer || UIController.sessionBusy()) return;
      Sound.prepare();
      this.spinning = true;
      UIController.controls();
      $('gear').classList.add('engaged');
      $('gear-hint').textContent = 'Picking a topic…';
      const finish = () => {
        this.spinning = false;
        $('gear').classList.remove('engaged');
        $('gear-hint').textContent = reduced.matches ? 'Press Spin to get your topic' : 'Drag the gear to get your topic';
        const topic = TopicEngine.choose();
        UIController.controls();
        if (!topic) { toast('No topics match those filters.'); return; }
        if (navigator.vibrate && !reduced.matches) navigator.vibrate(18);
        UIController.topic(topic);
        UIController.dashboard();
        if (jump) {
          $('topic-panel').scrollIntoView({block: 'start'});
          $('topic-title').focus({preventScroll: true});
        }
      };
      if (reduced.matches) { finish(); return; }
      let previous = performance.now();
      const frame = now => {
        const step = clamp((now - previous) / 16.67, .25, 3);
        previous = now;
        this.rotate(speed * step);
        speed *= Math.pow(.94, step);
        if (Math.abs(speed) > .25) requestAnimationFrame(frame);
        else finish();
      };
      requestAnimationFrame(frame);
    }
  };

  function duration() {
    return $('duration').value === 'custom' ? clamp(Math.round(Number($('custom').value) || 90), 5, 3600) : Number($('duration').value);
  }

  const TimerController = {
    phase: 'idle', running: false, remaining: 0, total: 0, interval: null, displayed: null,
    start() {
      Sound.prepare();
      if (this.phase === 'idle' || this.phase === 'done') {
        if (this.phase === 'done' && RecorderController.active) return;
        const prep = Number($('prep').value);
        this.begin(prep ? 'prep' : 'speak', prep || duration());
      } else if (!this.running) this.begin(this.phase, this.total, this.remaining);
    },
    begin(phase, total, remaining = total * 1000) {
      clearInterval(this.interval);
      this.phase = phase;
      this.running = true;
      this.total = total;
      this.remaining = remaining;
      this.deadline = performance.now() + remaining;
      this.displayed = null;
      this.interval = setInterval(() => this.update(), 80);
      this.render();
      UIController.controls();
    },
    update() {
      if (!this.running) return;
      this.remaining = Math.max(0, this.deadline - performance.now());
      this.render();
      if (this.remaining > 0) return;
      Sound.play();
      if (this.phase === 'prep') {
        this.begin('speak', duration());
        toast('Preparation complete. Speaking time has started.');
      } else {
        clearInterval(this.interval);
        this.running = false;
        this.phase = 'done';
        this.render();
        if (RecorderController.active) RecorderController.stop();
        UIController.controls();
      }
    },
    pause() {
      if (!this.running) return;
      this.update();
      if (!this.running) return;
      clearInterval(this.interval);
      this.running = false;
      this.render();
      UIController.controls();
    },
    reset() {
      clearInterval(this.interval);
      this.running = false;
      this.phase = 'idle';
      this.remaining = 0;
      this.displayed = null;
      this.render();
      UIController.controls();
    },
    render() {
      const idle = this.phase === 'idle';
      const seconds = idle ? (Number($('prep').value) || duration()) : Math.ceil(this.remaining / 1000);
      const warning = this.phase === 'speak' && seconds > 0 && seconds <= 10;
      $('clock').textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
      $('phase').textContent = this.phase === 'done' ? 'Time is up' :
        this.phase === 'prep' || (idle && Number($('prep').value)) ? 'Preparation' : 'Speaking time';
      $('timer-ring').style.strokeDashoffset = idle ? 0 : 100 * (1 - this.remaining / (this.total * 1000));
      $('clock').closest('.timer').classList.toggle('warning', warning);
      if (warning && this.running && this.displayed !== seconds && seconds === 10) {
        Sound.play();
        toast('10 seconds remaining.');
      }
      this.displayed = seconds;
    },
    used() {
      if (!['speak', 'done'].includes(this.phase)) return null;
      return Math.max(1, Math.round(this.total - this.remaining / 1000));
    }
  };
  const RecorderController = {
    active: false, pending: false, stream: null, recorder: null, blob: null, url: null,
    confidence: null, pauses: 0,
    mode: () => document.querySelector('input[name="mode"]:checked').value,
    async start() {
      if (this.active || this.pending || GearController.spinning) return;
      if (TimerController.phase === 'prep') { toast('Finish preparation or reset the timer before recording.'); return; }
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        $('media-status').textContent = 'Recording requires a supported browser on HTTPS or localhost. You can still type a transcript.';
        return;
      }
      this.pending = true;
      if (TimerController.running) TimerController.pause();
      Sound.prepare();
      UIController.controls();
      const mode = this.mode();
      $('media-status').textContent = mode === 'video' ? 'Waiting for camera and microphone access…' : 'Waiting for microphone access…';
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({audio: true, video: mode === 'video'});
        const recorder = new MediaRecorder(this.stream);
        const chunks = [];
        this.recorder = recorder;
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => this.finish(chunks, recorder.mimeType, mode, Boolean(this.failed));
        recorder.onerror = () => { this.failed = true; this.stop(); };
        recorder.start(250);
        void this.discardUnsaved();
        this.id = null;
        this.clearPlayback();
        this.failed = false;
        this.pauses = 0;
        this.confidence = null;
        $('transcript').value = '';
        this.active = true;
        this.startTime = performance.now();
        this.allowed = duration();
        this.topic = TopicEngine.current;
        if (TimerController.phase === 'speak') TimerController.start();
        else TimerController.begin('speak', this.allowed);
        $('media-status').textContent = 'Recording ' + mode + '…';
        if (mode === 'video') {
          $('preview').srcObject = this.stream;
          $('preview').hidden = false;
        }
        this.waveform();
        this.recognize();
      } catch (error) {
        this.cleanup();
        $('media-status').textContent = ({
          NotAllowedError: 'Access was denied. Allow access in your browser settings and try again.',
          NotFoundError: 'No matching microphone or camera was found.',
          NotReadableError: 'Your microphone or camera may be in use by another app.'
        })[error.name] || 'The browser could not start recording. You can still type a transcript.';
      } finally {
        this.pending = false;
        UIController.controls();
      }
    },
    recognize() {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Recognition) {
        $('media-status').textContent += ' Live transcription is unavailable. Add your transcript after recording.';
        return;
      }
      try {
        const recognition = new Recognition();
        this.recognition = recognition;
        recognition.lang = 'en-US';
        recognition.continuous = true;
        recognition.interimResults = true;
        const segments = [];
        let restart = true;
        recognition.onresult = event => {
          const current = Array.from(event.results, result => ({
            text: result[0].transcript.trim(), confidence: result[0].confidence, final: result.isFinal
          }));
          const results = [...segments, ...current];
          const confidences = results.filter(item => item.final && item.confidence > 0).map(item => item.confidence);
          this.confidence = confidences.length ? mean(confidences) : null;
          for (const item of current.slice(event.resultIndex)) {
            if (!item.final || this.mode() !== 'video') continue;
            const timestamp = (performance.now() - this.startTime) / 1000;
            this.cues.push({start: this.cues.at(-1)?.end ?? 0, end: timestamp, text: item.text});
          }
          $('transcript').value = results.map(item => item.text).join(' ');
          $('captions').textContent = current.at(-1)?.text || '';
        };
        recognition.onerror = event => {
          if (event.error === 'no-speech') return;
          restart = false;
          if (this.active && !this.pending) $('media-status').textContent = 'Recording continues. Live transcription is unavailable. You can enter the transcript manually.';
        };
        recognition.onend = () => {
          if (!this.active || this.pending || !restart || this.recognition !== recognition) return;
          if ($('transcript').value.trim()) {
            segments.splice(0, segments.length, {text: $('transcript').value, confidence: this.confidence, final: true});
          }
          try { recognition.start(); } catch { /* Manual transcription remains available. */ }
        };
        this.cues = [];
        recognition.start();
        $('captions').hidden = !$('caption-toggle').checked;
      } catch {
        $('media-status').textContent += ' Live transcription could not start. You can type the transcript.';
      }
    },
    waveform() {
      const canvas = $('wave');
      const ctx = canvas.getContext('2d');
      try {
        const Context = window.AudioContext || window.webkitAudioContext;
        this.visualContext = new Context();
        this.visualContext.resume().catch(() => {});
        const input = this.visualContext.createMediaStreamSource(this.stream);
        const analyzer = this.visualContext.createAnalyser();
        analyzer.fftSize = 1024;
        input.connect(analyzer);
        const buffer = new Float32Array(analyzer.fftSize);
        canvas.hidden = this.mode() !== 'voice';
        const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent');
        let silenceStart = null;
        let hasSpeech = false;
        const draw = now => {
          if (!this.active || this.pending) return;
          analyzer.getFloatTimeDomainData(buffer);
          const amplitude = Math.sqrt(buffer.reduce((sum, value) => sum + value * value, 0) / buffer.length);
          if (amplitude < .013) silenceStart ??= now;
          else {
            if (hasSpeech && silenceStart !== null && now - silenceStart > 850) this.pauses++;
            hasSpeech = true;
            silenceStart = null;
          }
          if (!canvas.hidden && ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.beginPath();
            ctx.strokeStyle = accent;
            ctx.lineWidth = 2;
            for (let index = 0; index < buffer.length; index++) {
              ctx[index ? 'lineTo' : 'moveTo'](index * canvas.width / (buffer.length - 1), canvas.height * (.5 - buffer[index] * .45));
            }
            ctx.stroke();
          }
          this.waveFrame = requestAnimationFrame(draw);
        };
        this.waveFrame = requestAnimationFrame(draw);
      } catch { /* A recording can complete without the visualizer. */ }
    },
    stop() {
      if (!this.active) return;
      this.pending = true;
      this.elapsed = Math.max(1, Math.round((performance.now() - this.startTime) / 1000));
      if (TimerController.running) {
        clearInterval(TimerController.interval);
        TimerController.running = false;
        TimerController.phase = 'done';
        TimerController.render();
      }
      UIController.controls();
      try { this.recognition?.stop(); } catch { /* Recognition can end early. */ }
      if (this.recorder?.state !== 'inactive') {
        try { this.recorder.stop(); } catch { this.finish([], '', this.mode(), true); }
      }
    },
    async finish(chunks, mime, mode, failed) {
      this.cleanup();
      this.pending = true;
      this.finishedMode = mode;
      this.transcriptSource = $('transcript').value.trim();
      this.blob = chunks.length && !failed ? new Blob(chunks, {type: mime || chunks[0].type}) : null;
      UIController.controls();
      try {
        if (this.blob) {
          this.id = globalThis.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random();
          await StorageService.media('put', this.blob, this.id);
          $('media-status').textContent = 'Recording ready and stored in this browser.';
        } else $('media-status').textContent = 'No recording was captured. Try again or submit a written transcript.';
      } catch {
        this.id = null;
        $('media-status').textContent = 'Recording is ready. Browser storage could not save it, so download it to keep a copy.';
      } finally {
        this.pending = false;
        if (this.blob) this.show(this.blob, mode, this.cues);
        UIController.controls();
      }
    },
    cleanup() {
      this.active = false;
      cancelAnimationFrame(this.waveFrame);
      this.visualContext?.close().catch(() => {});
      this.visualContext = null;
      this.stream?.getTracks().forEach(track => track.stop());
      this.stream = null;
      try { this.recognition?.abort(); } catch { /* Recognition can end early. */ }
      this.recognition = null;
      $('preview').srcObject = null;
      $('preview').hidden = $('wave').hidden = $('captions').hidden = true;
    },
    async discardUnsaved() {
      const id = this.id;
      if (!id || state.sessions.some(session => session.mediaId === id)) return;
      try { await StorageService.media('delete', id); }
      catch { toast('The browser could not remove the previous recording.'); }
    },
    clearPlayback() {
      if (this.url) URL.revokeObjectURL(this.url);
      if (this.captionURL) URL.revokeObjectURL(this.captionURL);
      this.url = this.captionURL = null;
      $('media-player').replaceChildren();
      $('playback').hidden = true;
    },
    show(blob, mode, cues = []) {
      this.clearPlayback();
      this.url = URL.createObjectURL(blob);
      const player = document.createElement(mode === 'video' ? 'video' : 'audio');
      player.controls = true;
      player.playsInline = true;
      player.src = this.url;
      if (mode === 'video' && cues.length) {
        const stamp = seconds => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23);
        const text = cues.map(({start, end, text}) =>
          stamp(start) + ' --> ' + stamp(Math.max(start + .01, end)) + '\n' + text.replace(/-->/g, '—')
        ).join('\n\n');
        this.captionURL = URL.createObjectURL(new Blob(['WEBVTT\n\n' + text], {type: 'text/vtt'}));
        const track = document.createElement('track');
        track.kind = 'captions';
        track.label = 'English';
        track.srclang = 'en';
        track.src = this.captionURL;
        track.default = $('caption-toggle').checked;
        player.append(track);
      }
      $('media-player').append(player);
      $('download').href = this.url;
      const container = blob.type.split(';')[0].split('/')[1];
      $('download').download = 'speakspark-recording.' + (container === 'mp4' && mode === 'voice' ? 'm4a' : container || 'webm');
      $('playback').hidden = false;
    },
    async redo() {
      await this.discardUnsaved();
      this.clearPlayback();
      this.blob = this.id = this.elapsed = this.allowed = this.finishedMode = this.confidence = this.transcriptSource = null;
      this.pauses = 0;
      this.cues = [];
      $('transcript').value = '';
      $('media-status').textContent = 'Ready for a new recording. Your saved sessions are in History.';
      TimerController.reset();
    }
  };

  const SpeechAnalyzer = {
    async analyzeSpeech(input) {
      if (location.protocol === 'http:' || location.protocol === 'https:') {
        try {
          const response = await fetch('/api/analysis', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(4000)
          });
          if (response.ok) return await response.json();
        } catch { /* Browser scoring remains available offline. */ }
      }
      return globalThis.SpeakSparkAnalysis.analyzeSpeech(input);
    }
  };

  const LevelManager = {
    current() {
      const band = mean(state.sessions.slice(-5).map(session => session.feedback.band));
      const index = levelMinimums.findLastIndex(minimum => band >= minimum);
      return {band, index, name: levels[index], difficulty: difficulties[index < 2 ? 0 : index === 2 ? 1 : 2],
        time: [60, 120, 120, 300, 300][index]};
    }
  };

  const TargetManager = {
    scopeSessions(scope) {
      const now = new Date();
      if (scope === 'daily') return state.sessions.filter(session => dayKey(session.date) === dayKey(now));
      if (scope === 'weekly') {
        const start = dateAgo((now.getDay() + 6) % 7);
        return state.sessions.filter(session => dayKey(session.date) >= dayKey(start));
      }
      return state.sessions.filter(session => dayKey(session.date).slice(0, 7) === dayKey(now).slice(0, 7));
    },
    streak() {
      const dates = new Set(state.sessions.map(session => dayKey(session.date)));
      const start = dates.has(dayKey(new Date())) ? 0 : 1;
      let index = start;
      while (dates.has(dayKey(dateAgo(index)))) index++;
      return index - start;
    },
    metrics(scope, level) {
      const sessions = this.scopeSessions(scope);
      const minutes = sessions.reduce((sum, session) => sum + session.feedback.seconds, 0) / 60;
      const bands = sessions.map(session => session.feedback.band);
      const vocab = new Set(sessions.flatMap(session => session.feedback.usedVocabulary));
      const distinct = new Set(sessions.map(session => session.topicId).filter(Boolean));
      const practiceDays = new Set(sessions.map(session => dayKey(session.date)));
      let longest = 0;
      let run = 0;
      for (const day of days(31).filter(day => day.startsWith(dayKey(new Date()).slice(0, 7)))) {
        run = practiceDays.has(day) ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      if (scope === 'daily') return [['Sessions', sessions.length, 1 + (level.index > 2 ? 1 : 0)], ['Speaking minutes', minutes, 3 + level.index * 2]];
      if (scope === 'weekly') return [['Sessions', sessions.length, 5 + level.index], ['Average band improvement', bands.length > 1 ? Math.max(0, mean(bands.slice(1)) - bands[0]) : 0, .5], ['Vocabulary used', vocab.size, 8 + level.index * 2]];
      return [['Target band', mean(bands), clamp(half(level.band + .5), 4, 9)], ['Speaking minutes', minutes, 45 + level.index * 20],
        ['Streak days', longest, 7 + level.index], ['Topics covered', distinct.size, 12 + level.index]];
    },
    reminder() {
      const settings = state.settings;
      if (!settings.reminder || !('Notification' in window) || Notification.permission !== 'granted') return;
      const now = new Date();
      const date = dayKey(now);
      const time = [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');
      if (time === settings.reminder && settings.reminded !== date) {
        settings.reminded = date;
        StorageService.save();
        try { new Notification('Time to practice with SpeakSpark', {body: 'Spin for a topic and practice a short response.'}); }
        catch { toast('Time for your daily speaking practice.'); }
      }
    }
  };

  function palette() {
    const style = getComputedStyle(document.documentElement);
    return Object.fromEntries(['accent', 'text', 'line', 'muted', 'button'].map(name => [name, style.getPropertyValue('--' + name).trim()]));
  }
  const Charts = {
    trend(id, values, max, title, bars = false) {
      const canvas = $(id);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const c = palette();
      const {width, height} = canvas;
      const x = index => 40 + index * (width - 63) / Math.max(1, values.length - 1);
      const y = value => height - 31 - value / max * (height - 69);
      ctx.clearRect(0, 0, width, height);
      ctx.font = 'bold 15px system-ui';
      ctx.fillStyle = c.text;
      ctx.fillText(title, 9, 21);
      ctx.font = '12px system-ui';
      ctx.strokeStyle = c.line;
      for (const fraction of [0, .5, 1]) {
        const mark = max * fraction;
        ctx.beginPath();
        ctx.moveTo(30, y(mark));
        ctx.lineTo(width - 14, y(mark));
        ctx.stroke();
        ctx.fillStyle = c.muted;
        ctx.fillText(String(mark), 8, y(mark) + 4);
      }
      ctx.fillStyle = c.button;
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 2;
      const entries = values.flatMap((value, index) => value === null ? [] : [[x(index), y(value)]]);
      if (bars) entries.forEach(([px, py]) => ctx.fillRect(px - 10, py, 20, y(0) - py));
      else if (entries.length) {
        ctx.beginPath();
        entries.forEach(([px, py], index) => ctx[index ? 'lineTo' : 'moveTo'](px, py));
        ctx.stroke();
        entries.forEach(([px, py]) => { ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill(); });
      }
      ctx.fillStyle = c.muted;
      ctx.fillText(bars ? '6 days ago' : '29 days ago', 30, height - 8);
      ctx.textAlign = 'right';
      ctx.fillText('Today', width - 14, height - 8);
      ctx.textAlign = 'left';
      if (!entries.some(([, py]) => py < y(0))) ctx.fillText('Your sessions will appear here.', 49, 86);
      ctx.lineWidth = 1;
    },
    radar(scores) {
      const canvas = $('radar');
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const c = palette();
      const center = [220, 136];
      const point = (index, ratio) => [center[0] + Math.sin(index * Math.PI / 2) * 89 * ratio,
        center[1] - Math.cos(index * Math.PI / 2) * 89 * ratio];
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const shape = ratios => {
        ctx.beginPath();
        ratios.forEach((ratio, index) => ctx[index ? 'lineTo' : 'moveTo'](...point(index, ratio)));
        ctx.closePath();
      };
      ctx.lineWidth = 1;
      ctx.strokeStyle = c.line;
      for (const ratio of [1 / 3, 2 / 3, 1]) { shape(Array(4).fill(ratio)); ctx.stroke(); }
      if (scores.every(score => score !== null)) {
        shape(scores.map(score => score / 9));
        ctx.fillStyle = c.accent;
        ctx.globalAlpha = .23;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2;
        ctx.strokeStyle = c.accent;
        ctx.stroke();
      } else {
        ctx.fillStyle = c.accent;
        scores.forEach((score, index) => {
          if (score === null) return;
          ctx.beginPath();
          ctx.arc(...point(index, score / 9), 5, 0, 2 * Math.PI);
          ctx.fill();
        });
      }
      ctx.fillStyle = c.text;
      ctx.textAlign = 'center';
      ctx.font = '14px system-ui';
      ['Fluency', 'Vocabulary', 'Grammar', 'Pronunciation'].forEach((label, index) => {
        const [x, y] = point(index, index % 2 ? 1.57 : 1.25);
        ctx.fillText(label + (scores[index] === null ? ' (N/A)' : ''), x, y + 5);
      });
    }
  };

  const UIController = {
    analyzing: false, latest: null, selected: new Set(),
    sessionBusy() {
      return RecorderController.active || RecorderController.pending || this.analyzing || ['prep', 'speak'].includes(TimerController.phase);
    },
    controls() {
      const {active, pending} = RecorderController;
      const {phase, running} = TimerController;
      const spinning = GearController.spinning;
      for (const id of ['gear', 'hero-spin', 'spin', 'spin-again', 'level-filter', 'category-filter']) $(id).disabled = this.sessionBusy() || spinning;
      for (const id of ['duration', 'prep', 'custom']) $(id).disabled = active || pending || this.analyzing || ['prep', 'speak'].includes(phase);
      for (const radio of all('[name="mode"]')) radio.disabled = active || pending || this.analyzing;
      $('record').disabled = active || pending || this.analyzing || spinning || phase === 'prep';
      $('stop').disabled = !active || pending;
      $('timer-start').disabled = active || pending || running || spinning || this.analyzing;
      $('timer-start').textContent = running ? 'Running' :
        ['prep', 'speak'].includes(phase) ? 'Resume' : Number($('prep').value) ? 'Start prep' : 'Start timer';
      $('timer-pause').disabled = active || !running || pending;
      $('timer-reset').disabled = active || pending || this.analyzing;
      $('analyze').disabled = active || pending || this.analyzing || spinning || phase === 'prep';
      $('analyze').textContent = this.analyzing ? 'Analyzing…' : 'Analyze response';
      $('redo').disabled = active || pending || this.analyzing;
      $('reset-data').disabled = active || pending || this.analyzing || spinning;
      $('transcript').readOnly = active || pending || this.analyzing;
    },
    topic(topic) {
      const box = $('topic');
      box.innerHTML = '<div class="pills"><span class="pill">' + esc(topic.category) + '</span><span class="pill">' + esc(topic.level) +
        '</span></div><h3 id="topic-title" tabindex="-1">' + esc(topic.title) + '</h3><div><h4>Guiding questions</h4><ol>' +
        topic.questions.map(question => '<li>' + esc(question) + '</li>').join('') + '</ol></div>' +
        '<details><summary>Vocabulary bank · ' + topic.vocabulary.length + ' phrases</summary><dl class="vocab">' +
        topic.vocabulary.map(([term, meaning]) => '<div><dt>' + esc(term) + '</dt><dd>' + esc(meaning) + '</dd></div>').join('') +
        '</dl></details><details open><summary>Suggested structure</summary><ol><li>Opening — introduce the topic and your position.</li>' +
        '<li>Main points — explain your two most important ideas.</li><li>Example — name a specific person, place, or situation.</li>' +
        '<li>Conclusion — recap the main point in one sentence.</li></ol></details><div><h4>Sample opening</h4><p>“' +
        esc(topic.opening) + '”</p></div>';
      box.classList.remove('topic-in');
      requestAnimationFrame(() => box.classList.add('topic-in'));
      $('spin-again').querySelector('span').textContent = 'Spin again';
      $('continue-session').hidden = false;
    },
    async analyze() {
      if (this.analyzing || RecorderController.active || RecorderController.pending) return;
      const text = $('transcript').value.trim();
      if (wordsOf(text).length < 5) {
        $('transcript-panel').open = true;
        toast('Enter at least five words to analyze your response.');
        $('transcript').focus();
        return;
      }
      const recorded = Boolean(RecorderController.elapsed);
      const allowed = recorded ? RecorderController.allowed : duration();
      const measured = recorded ? RecorderController.elapsed : TimerController.used();
      const seconds = measured || Math.max(1, Math.round(wordsOf(text).length / 2));
      const topic = recorded ? RecorderController.topic : TopicEngine.current;
      this.analyzing = true;
      this.controls();
      try {
        const feedback = await SpeechAnalyzer.analyzeSpeech({text, seconds, allowed, confidence:
          recorded && text === RecorderController.transcriptSource ? RecorderController.confidence : null,
          pauses: recorded ? RecorderController.pauses : 0, topic});
        const entry = {
          id: globalThis.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random(), date: new Date().toISOString(),
          topic: topic?.title || 'Free practice', topicId: topic?.id || null,
          mode: recorded ? RecorderController.finishedMode : RecorderController.mode(), feedback,
          mediaId: recorded ? RecorderController.id : null, timing: measured ? 'measured' : 'estimated',
          cues: recorded ? RecorderController.cues || [] : []
        };
        state.sessions.push(entry);
        StorageService.save();
        TimerController.reset();
        this.showResult(entry);
        this.dashboard();
        toast('Session saved to your history.');
      } catch { toast('Analysis could not finish. Your transcript is still available.'); }
      finally { this.analyzing = false; this.controls(); }
    },
    showResult(entry) {
      const feedback = entry.feedback;
      this.latest = entry;
      $('result-recording')?.remove();
      if (this.historyURL) URL.revokeObjectURL(this.historyURL);
      this.historyURL = null;
      $('results').hidden = false;
      const names = ['Fluency & coherence', 'Lexical resource', 'Grammar', 'Pronunciation estimate'];
      $('result-body').innerHTML = '<h4>Estimated band ' + feedback.band.toFixed(1) + ' · CEFR ' + esc(feedback.cefr) +
        '</h4><p class="muted">' + feedback.seconds + 's used' + (entry.timing === 'estimated' ? ' (estimated)' : '') + ' / ' +
        feedback.allowed + 's allowed · ' + feedback.fillers + ' fillers · ' +
        (feedback.relevance === null ? 'Free practice' : feedback.relevance + '% topic relevance estimate') + '</p>' +
        '<div class="score-grid">' + names.map((name, index) => {
          const score = feedback.scored[index];
          return '<div class="score">' + this.ring(score === null ? 0 : score / 9, score ?? '—') + '<strong>' + esc(name) +
            '</strong><p>' + esc(feedback.explanations[index]) + '</p></div>';
        }).join('') + '</div><p><strong>Strength</strong> · ' + esc(feedback.strongest) + '</p><p><strong>Work on</strong> · ' +
        esc(feedback.weakest) + '</p><h4>Three things to try</h4><ol>' + feedback.tips.map(tip => '<li>' + esc(tip) + '</li>').join('') +
        '</ol><h4>Sentence revision</h4><p class="muted">' + esc(feedback.weak) + '</p><p>' + esc(feedback.rewrite) + '</p>';
      Charts.radar(feedback.scored);
      $('result-body').focus({preventScroll: true});
      $('results').scrollIntoView({block: 'start'});
    },
    ring(ratio, label) {
      return '<svg class="goal-ring" viewBox="0 0 54 54" aria-hidden="true"><circle cx="27" cy="27" r="22"/>' +
        '<circle class="meter" cx="27" cy="27" r="22" pathLength="100" transform="rotate(-90 27 27)" stroke-dasharray="' +
        clamp(ratio * 100, 0, 100) + ' 100"/><text x="27" y="27" text-anchor="middle" dominant-baseline="central">' + esc(label) + '</text></svg>';
    },
    dashboard() {
      const level = LevelManager.current();
      const streak = TargetManager.streak();
      $('nav-streak').textContent = streak;
      const latest = state.sessions.at(-1);
      const focus = latest?.feedback.tips[0] || 'Start with a clear opening and one concrete example.';
      $('level-path').innerHTML = '<h4>' + level.name + '</h4><p class="muted">' + (latest ? 'Rolling band ' + level.band.toFixed(1) +
        ' over ' + Math.min(5, state.sessions.length) + ' sessions.' : 'Complete a session to get your starting band.') +
        '</p><div class="roadmap">' + levels.map((name, index) => '<div><span>' + name + '</span><span>' +
          (index <= level.index ? 'Unlocked' : 'Band ' + levelMinimums[index]) + '</span><progress aria-label="' + name + ' progress" max="100" value="' +
          (index <= level.index ? 100 : clamp(level.band / levelMinimums[index] * 100, 0, 100)) + '"></progress></div>').join('') +
        '</div><p><strong>Next practice</strong> · ' + level.difficulty + ', ' + level.time / 60 + ' min</p><p class="muted">' + esc(focus) +
        '</p><button type="button" class="button secondary" id="use-level">Use this practice plan</button>';
      on('use-level', 'click', () => {
        if (this.sessionBusy() || GearController.spinning) { toast('Finish or reset your current session first.'); return; }
        $('level-filter').value = level.difficulty;
        $('duration').value = String(level.time);
        $('duration').dispatchEvent(new Event('change'));
        GearController.spin(11, true);
      });
      const byDay = new Map();
      for (const entry of state.sessions) {
        const key = dayKey(entry.date);
        if (!byDay.has(key)) byDay.set(key, []);
        byDay.get(key).push(entry.feedback.band);
      }
      $('heatmap').innerHTML = days(35).map(day => {
        const count = byDay.get(day)?.length || 0;
        return '<span class="heat" data-activity="' + Math.min(count, 3) + '" role="img" aria-label="' +
          day + ' · ' + count + ' sessions" title="' + day + ' · ' + count + ' sessions"></span>';
      }).join('');
      const weekly = days(7).map(day => byDay.get(day)?.length || 0);
      const monthly = days(30).map(day => byDay.has(day) ? mean(byDay.get(day)) : null);
      $('weekly-chart').setAttribute('aria-label', 'Sessions in the last seven days, oldest first: ' + weekly.join(', '));
      $('monthly-chart').setAttribute('aria-label', 'Daily average bands over the last 30 days, oldest first: ' + monthly.map(value => value?.toFixed(1) ?? 'no session').join(', '));
      Charts.trend('weekly-chart', weekly, Math.max(4, Math.ceil(Math.max(...weekly) / 2) * 2), 'Last 7 days · sessions', true);
      Charts.trend('monthly-chart', monthly, 9, 'Last 30 days · estimated band');
      this.targets(level, streak);
      this.history();
    },
    targets(level, streak) {
      const scopes = ['daily', 'weekly', 'monthly'];
      $('target-grid').innerHTML = scopes.map(scope => {
        const label = scope[0].toUpperCase() + scope.slice(1);
        const metrics = TargetManager.metrics(scope, level);
        const progress = mean(metrics.map(([name, value, fallback]) =>
          clamp(value / (state.goals[scope]?.[name] || fallback), 0, 1)));
        return '<article class="panel"><h3>' + label + '</h3><div class="score"><span class="muted">Goal progress</span>' +
          this.ring(progress, Math.round(progress * 100) + '%') + '</div>' + metrics.map(([name, actual, fallback]) => {
            const target = state.goals[scope]?.[name] || fallback;
            const band = /band/i.test(name);
            return '<label class="goal">' + esc(name) + '<input type="number" min="' + (band ? '.5' : '1') + '" max="' +
              (band ? '9' : '10000') + '" step="' + (band ? '.5' : '1') + '" data-scope="' + scope + '" data-goal="' + esc(name) +
              '" value="' + target + '"><progress aria-label="' + label + ' ' + esc(name) + '" value="' + Math.min(actual, target) +
              '" max="' + target + '"></progress><small>' + Number(actual.toFixed(1)) + ' / ' + target + '</small></label>';
          }).join('') + (scope === 'daily' ? '<label>Skill focus<input id="skill-focus" type="text" maxlength="100" value="' +
            esc(state.goals.focus ?? (level.index < 2 ? 'Give one concrete example' : level.index < 4 ? 'Use linking phrases' : 'Develop a counterargument')) + '"></label>' : '') + '</article>';
      }).join('');
      const first = state.sessions[0]?.feedback.band;
      const total = state.sessions.reduce((sum, entry) => sum + entry.feedback.seconds, 0);
      const earnedDays = [...new Set(state.sessions.map(entry => dayKey(entry.date)))].sort();
      let longest = 0;
      let consecutive = 0;
      let previous;
      for (const date of earnedDays) {
        const utc = Date.parse(date);
        consecutive = utc - previous === 86400000 ? consecutive + 1 : 1;
        longest = Math.max(longest, consecutive);
        previous = utc;
      }
      const badges = [['First Spin', state.spun], ['7-Day Streak', Math.max(streak, longest) >= 7],
        ['Band Up', state.sessions.some(entry => entry.feedback.band >= first + .5)], ['10 Hours Spoken', total >= 36000]];
      $('badges').innerHTML = badges.map(([name, earned]) => '<span class="badge' + (earned ? '' : ' locked') + '">' +
        (earned ? '✓ ' : '○ ') + name + '<span class="muted"> · ' + (earned ? 'Earned' : 'Locked') + '</span></span>').join('');
    },
    history() {
      const query = $('search').value.trim().toLowerCase();
      const mode = $('history-mode').value;
      const items = [...state.sessions].reverse().filter(entry => entry.topic.toLowerCase().includes(query) && (!mode || entry.mode === mode));
      $('history-list').innerHTML = items.length ? items.map(entry => '<div class="history-row"><label><input type="checkbox" data-select="' +
        esc(entry.id) + '"' + (this.selected.has(entry.id) ? ' checked' : '') + '> ' + esc(entry.topic) + '</label><span class="muted">' +
        esc(new Date(entry.date).toLocaleDateString()) + ' · ' + esc(entry.mode) + ' · Band ' + entry.feedback.band.toFixed(1) +
        '</span><button class="button secondary" data-entry="' + esc(entry.id) + '">View feedback' + (entry.mediaId ? ' &amp; recording' : '') + '</button></div>'
      ).join('') : '<p class="muted">' + (state.sessions.length ? 'No sessions match your filters.' : 'Complete a practice session to see it here.') + '</p>';
    },
    download(format) {
      const csv = value => {
        const string = String(value ?? '');
        return '"' + (/^[=+\-@\t\r]/.test(string) ? "'" : '') + string.replace(/"/g, '""') + '"';
      };
      const data = format === 'json' ? JSON.stringify({...state, sessions: state.sessions.map(({mediaId, cues, ...entry}) => entry)}, null, 2) :
        [['Topic', 'Date', 'Mode', 'Band', 'CEFR', 'Seconds', 'Fillers'],
          ...state.sessions.map(({topic, date, mode, feedback}) =>
            [topic, date, mode, feedback.band, feedback.cefr, feedback.seconds, feedback.fillers])].map(row => row.map(csv).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([data], {type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'speakspark-progress.' + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
  };
  function applyTheme() {
    document.documentElement.dataset.theme = state.settings.theme ||
      (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    $('theme').setAttribute('aria-label', 'Switch to ' + (document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') + ' theme');
  }
  const option = value => new Option(value, value);
  $('level-filter').append(...difficulties.map(option));
  $('category-filter').append(...Object.keys(topicGroups).map(option));
  applyTheme();
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (!state.settings.theme) { applyTheme(); UIController.dashboard(); if (UIController.latest) Charts.radar(UIController.latest.feedback.scored); }
  });
  if (reduced.matches) $('gear-hint').textContent = 'Press Spin to get your topic';
  reduced.addEventListener('change', () => {
    if (!GearController.spinning) $('gear-hint').textContent = reduced.matches ? 'Press Spin to get your topic' : 'Drag the gear to get your topic';
  });
  GearController.init();
  $('sound').setAttribute('aria-pressed', String(Boolean(state.settings.muted)));
  on('sound', 'click', () => {
    state.settings.muted = !state.settings.muted;
    $('sound').setAttribute('aria-pressed', String(state.settings.muted));
    StorageService.save();
    if (!state.settings.muted) Sound.prepare();
  });
  on('theme', 'click', () => {
    state.settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    StorageService.save();
    applyTheme();
    UIController.dashboard();
    if (UIController.latest) Charts.radar(UIController.latest.feedback.scored);
  });
  on('duration', 'change', () => {
    $('custom-wrap').hidden = $('duration').value !== 'custom';
    TimerController.reset();
  });
  on('custom', 'change', () => { $('custom').value = duration(); TimerController.reset(); });
  on('prep', 'change', () => TimerController.reset());
  on('timer-start', 'click', () => TimerController.start());
  on('timer-pause', 'click', () => TimerController.pause());
  on('timer-reset', 'click', () => TimerController.reset());
  on('record', 'click', () => RecorderController.start());
  on('stop', 'click', () => RecorderController.stop());
  on('redo', 'click', () => RecorderController.redo());
  on('analyze', 'click', () => UIController.analyze());
  for (const radio of all('[name="mode"]')) radio.addEventListener('change', () => {
    $('mirror-wrap').hidden = RecorderController.mode() !== 'video';
  });
  $('preview').classList.toggle('mirrored', $('mirror').checked);
  on('mirror', 'change', () => $('preview').classList.toggle('mirrored', $('mirror').checked));
  on('caption-toggle', 'change', () => {
    $('captions').hidden = !$('caption-toggle').checked || !RecorderController.active || !RecorderController.recognition;
    const player = $('media-player').querySelector('video');
    if (player?.textTracks.length) player.textTracks[0].mode = $('caption-toggle').checked ? 'showing' : 'hidden';
  });
  on('target-grid', 'change', event => {
    const input = event.target;
    if (input.id === 'skill-focus') state.goals.focus = input.value.trim();
    else if (input.dataset.goal && input.checkValidity() && input.value) {
      const {scope, goal} = input.dataset;
      (state.goals[scope] ||= {})[goal] = Number(input.value);
    } else { toast('Enter a target within the displayed range.'); return; }
    const {scope, goal} = input.dataset;
    StorageService.save();
    UIController.targets(LevelManager.current(), TargetManager.streak());
    if (scope && goal) all('[data-goal]').find(field => field.dataset.scope === scope && field.dataset.goal === goal)?.focus();
  });

  function reminderText() {
    $('reminder-time').value = state.settings.reminder || '18:00';
    $('reminder').textContent = state.settings.reminder ? 'Disable daily reminder' : 'Enable daily reminder';
  }
  reminderText();
  on('reminder-time', 'change', () => {
    if (!state.settings.reminder || !$('reminder-time').value) return;
    state.settings.reminder = $('reminder-time').value;
    StorageService.save();
  });
  on('reminder', 'click', async () => {
    if (state.settings.reminder) {
      delete state.settings.reminder;
      StorageService.save();
      reminderText();
      return;
    }
    if (!('Notification' in window)) { toast('This browser does not support page notifications.'); return; }
    try {
      if (await Notification.requestPermission() !== 'granted') { toast('Allow notifications in your browser settings to enable reminders.'); return; }
      state.settings.reminder = $('reminder-time').value || '18:00';
      StorageService.save();
      reminderText();
      toast('Daily reminder enabled while SpeakSpark is open.');
    } catch { toast('This browser could not enable notifications.'); }
  });
  setInterval(() => TargetManager.reminder(), 15000);
  on('search', 'input', () => UIController.history());
  on('history-mode', 'change', () => UIController.history());
  on('history-list', 'change', event => {
    const id = event.target.dataset.select;
    if (!id) return;
    if (!event.target.checked) UIController.selected.delete(id);
    else if (UIController.selected.size < 2) UIController.selected.add(id);
    else { event.target.checked = false; toast('Select up to two sessions.'); }
  });
  on('history-list', 'click', async event => {
    const id = event.target.closest('[data-entry]')?.dataset.entry;
    if (!id) return;
    const entry = state.sessions.find(session => session.id === id);
    if (!entry) return;
    UIController.showResult(entry);
    if (!entry.mediaId) return;
    try {
      const blob = await StorageService.media('get', entry.mediaId);
      if (!blob || UIController.latest !== entry) return;
      UIController.historyURL = URL.createObjectURL(blob);
      const player = document.createElement(entry.mode === 'video' ? 'video' : 'audio');
      player.id = 'result-recording';
      player.controls = true;
      player.playsInline = true;
      player.src = UIController.historyURL;
      $('results').append(player);
    } catch { toast('The browser could not open this saved recording.'); }
  });
  on('compare', 'click', () => {
    const entries = state.sessions.filter(entry => UIController.selected.has(entry.id));
    if (entries.length !== 2) { $('comparison').textContent = 'Select two sessions to compare.'; return; }
    const [first, second] = entries;
    const delta = second.feedback.band - first.feedback.band;
    const dimensions = ['Fluency', 'Vocabulary', 'Grammar', 'Pronunciation'].map((name, index) =>
      name + ' ' + (first.feedback.scored[index] ?? '—') + ' → ' + (second.feedback.scored[index] ?? '—'));
    $('comparison').textContent = first.topic + ' → ' + second.topic + ' · Band ' + (delta >= 0 ? '+' : '') +
      delta.toFixed(1) + ' · ' + dimensions.join(' · ');
  });
  on('export-json', 'click', () => UIController.download('json'));
  on('export-csv', 'click', () => UIController.download('csv'));
  on('reset-data', 'click', async () => {
    if (!confirm('Delete all SpeakSpark sessions, recordings, goals, and settings from this browser?')) return;
    RecorderController.pending = true;
    UIController.controls();
    try {
      if (window.indexedDB) await StorageService.media('clear');
      state = StorageService.empty();
      StorageService.save();
      await ProgressSync.flush();
      RecorderController.id = null;
      await RecorderController.redo();
      UIController.latest = null;
      UIController.selected.clear();
      TopicEngine.current = null;
      $('topic').innerHTML = '<h3>Your topic</h3><p>Spin the gear to get a speaking prompt.</p>';
      $('spin-again').querySelector('span').textContent = 'Pick a topic';
      $('continue-session').hidden = true;
      $('level-filter').value = $('category-filter').value = $('search').value = $('history-mode').value = '';
      $('notes').value = $('comparison').textContent = '';
      $('results').hidden = true;
      $('result-recording')?.remove();
      if (UIController.historyURL) URL.revokeObjectURL(UIController.historyURL);
      $('sound').setAttribute('aria-pressed', 'false');
      reminderText();
      applyTheme();
      UIController.dashboard();
      toast('SpeakSpark data cleared.');
    } catch { toast('Browser storage could not complete the reset.'); }
    finally { RecorderController.pending = false; UIController.controls(); }
  });
  const syncNav = () => {
    const hash = location.hash || '#home';
    const section = $(hash.slice(1))?.closest('main > section');
    const id = section ? '#' + section.id : hash;
    for (const link of all('nav a')) {
      const active = link.hash === id;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  };
  window.addEventListener('hashchange', syncNav);
  syncNav();
  if ('IntersectionObserver' in window && !reduced.matches) {
    const observer = new IntersectionObserver(entries => {
      for (const {isIntersecting, target} of entries) {
        if (!isIntersecting) continue;
        target.classList.add('reveal');
        observer.unobserve(target);
      }
    }, {threshold: .12});
    all('.section-head').forEach(section => observer.observe(section));
  }
  TimerController.render();
  UIController.controls();
  UIController.dashboard();
  void ProgressSync.init();
  window.addEventListener('online', () => ProgressSync.available ? ProgressSync.schedule() : void ProgressSync.init());
})();
