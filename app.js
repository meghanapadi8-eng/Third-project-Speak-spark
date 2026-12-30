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
    empty: () => ({version: 1, sessions: [], recent: [], goals: {}, settings: {}, spun: false, learn: {items: {}, days: {}}}),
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
            window.dispatchEvent(new Event('speakspark:state-change'));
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

  const sampleResponses = {
    'Daily Life': [
      'I like to start my day slowly. I drink a glass of water and make a simple breakfast. While I eat, I pick one thing I want to finish that day. This routine helps me feel ready before I leave home.',
      'My favorite meal is vegetable soup. I remember eating it with my family on rainy evenings. We put carrots and potatoes in a big pot and eat the soup with warm bread. It is simple, but it always makes me feel at home.',
      'I like to relax in a small park. I sit under a tree and listen to the birds for a few minutes. Being outside helps me stop thinking about my phone or my work. I usually go home feeling calmer.',
      'I used to check my phone before bed. It was hard to stop because my phone was also my alarm. I bought a small alarm clock and began charging the phone outside my room. After a week, the new routine felt easier.',
      'I make time for my friends on weekends. When we are busy, we meet for a short walk instead of planning a long outing. We often choose the next day to meet before we go home. That small plan helps us stay in touch.',
      'A slower day can help me make better choices. When I pack my schedule, I rush through simple decisions. For example, I buy food I already have because I forget to check the kitchen. Leaving a little free time helps me notice these details.',
      'Convenient services can save time. Still, I want to know how to do some tasks myself. If I always order dinner, I may never learn to cook an easy meal. I can use delivery when I am busy and cook on quieter days.'
    ],
    Education: [
      'I enjoyed science at school. Our teacher let us do small experiments during class. Once, we grew beans in cups and compared how they grew in light and in shade. Seeing the results helped me remember the lesson.',
      'I remember my English teacher. She gave me time to finish my answers. If I got stuck, she asked a simpler question and let me try again. Her patience helped me speak more often in class.',
      'I want to learn to swim. I would start with a beginner class at my local pool. In my first lesson, I would practice breathing and floating with an instructor. Once I feel safe in the water, I can learn to swim farther.',
      'Online lessons help me learn at my own pace. I once watched a video to learn how to make a chart. I paused after each step and tried it on my own computer. For harder tasks, I would also like someone to answer my questions.',
      'Group work is easier when everyone has a clear job. In one class project, I found information and my friend made the slides. Before we presented, we read the whole project together. That helped us find gaps and share the work fairly.',
      'Schools can give feedback on creative work. A teacher could ask students to explain their choices and show how their ideas changed. Two students could then receive good marks for very different projects. Clear rules should still leave room for new ideas.',
      'People often need new skills after graduation. A company could pay for training that helps staff do their jobs better. Public courses could also help people who are looking for work. Both options make it easier to learn without taking on a large cost.'
    ],
    Technology: [
      'I use a map app every day. It shows me where the bus stops are and how long a walk will take. Last week, it helped me find a library in a new part of town. I like it because the directions are easy to follow.',
      'I was excited to get my first phone. I could finally call my parents when I got home from school. I also used it to send short messages to friends. The phone was simple, but it made it easier to stay in touch.',
      'I think the washing machine is a useful invention. Washing a large pile of clothes by hand takes time and effort. With a machine, I can do another task while the clothes are being washed. It makes a regular household chore easier.',
      'Without the internet, I would miss maps first. I often check a route before I leave home. I could still ask someone for directions or use a paper map. I would just need to plan a little earlier than usual.',
      'Group chats are useful for making plans. My friends can agree on a place without calling everyone. However, a short reply can sound rude when we cannot hear the person’s voice. If a message feels unclear, I would ask what they meant.',
      'People should have a say in how companies use their data. An app could explain what it collects before asking for permission. For example, a weather app may need a city name and can let the user type it. A clear choice makes it easier to protect privacy.',
      'Machines can handle simple repeated tasks. For example, a shop can use a system to count stock. When a customer has an unusual problem, a person should be able to review it. People can listen to details that the system may miss.'
    ],
    Travel: [
      'I would like to visit Kyoto. On my first day, I would walk around an old part of the city and visit a temple. I would also try a meal from a small local restaurant. I want time to look around without rushing between places.',
      'I remember a train trip through the hills. We expected to sleep, but we stayed awake to watch the view from the window. We saw farms, rivers, and small stations along the way. The journey became my favorite part of the trip.',
      'I would take a visitor to the main market in my city. We could walk past the food stalls and try a snack I grew up eating. I would tell them which stalls local people like. It is a lively place to begin a visit.',
      'I plan travel and a place to stay first. Then I set aside money for meals and one activity I really want to do. For example, I might take a bus so I can afford a museum ticket. A clear budget helps me enjoy the trip.',
      'I like traveling with friends on my first visit to a place. We can share the cost and help each other if something goes wrong. Traveling alone gives me more freedom to change plans. I would choose based on how familiar the place feels.',
      'Tourists can bring customers to shops and restaurants. But too many short stays can make housing harder to find for residents. A city could limit tourist rentals in crowded areas. It could also encourage visitors to explore places with more room.',
      'Public transport helps more people visit a place. A family without a car can visit a museum if there is a safe bus route nearby. The service also needs to be affordable and easy to use. A bus that runs only once a day offers little choice.'
    ],
    Society: [
      'I live in a friendly neighborhood. On Sundays, some neighbors meet near the shops and talk about their week. They also help each other carry bags or find lost pets. These small things help me feel that I belong.',
      'I once helped a neighbor carry groceries. She was holding several bags, so I asked if she wanted a hand. She gave me two bags and showed me where to put them. Asking first helped me offer the kind of help she needed.',
      'I like spending time at the public library. Students do their work there, and parents bring young children to read. I go there when I want a quiet place to think. It is useful because people can visit without buying anything.',
      'Volunteers can help a community in practical ways. For example, they can read with children at a library or deliver food to older people. I would ask a local group what work is needed before joining. That helps me use my time well.',
      'A big city gives people many chances to meet. But long trips to work can make it hard to see friends regularly. I would look for a class or activity near my home. Meeting the same people each week can make a large city feel smaller.',
      'A public space should be easy for many people to use. Stairs alone can stop someone with a wheelchair or a stroller from entering. The same place could have a ramp, clear signs, and seats for rest. Asking visitors about problems can guide the design.',
      'People who live in an area should help shape its rules. A city could offer short surveys and meetings at different times. A parent who cannot attend an evening meeting could still reply online. Officials should then explain how those views affected the decision.'
    ],
    Environment: [
      'I like the park near my home. I notice the shade first because there are many large trees. In the morning, I see people walking and hear birds above the path. It is a pleasant place to spend time outside.',
      'I try to make less waste at home. I bring the same bag to the shop and keep jars for storing food. I also check what I have before I buy more. These small habits are easy to repeat each week.',
      'Very hot weather changes my daily plans. I take my walk early in the morning when it is cooler. I also carry water if I have to go out later. On the hottest days, I do my exercise inside instead.',
      'I can walk to shops near my home. For a longer trip, I take the bus if it runs often. Some places are hard to reach because the footpaths are narrow or the buses stop early. Better routes would make it easier to leave the car at home.',
      'I would start by using less electricity for cooling. I close the curtains when the sun is strongest and open windows when it gets cooler. I would also check my monthly electricity use. That would show whether the changes are making a difference.',
      'New buildings can take space away from wild animals. Builders could keep trees and leave a green route between larger areas of land. Animals could then move without crossing a busy road. The plan should be checked before construction starts.',
      'People should share the cost of preparing for floods and heat. A town can use public money for drains and shaded bus stops that everyone needs. Businesses can also protect their own buildings. Families with fewer resources may need extra help.'
    ],
    Work: [
      'I would like to work as a teacher. I enjoy explaining things in a simple way and seeing people understand them. For example, I helped a younger student learn to read a map. I would like a job where I can do more of that.',
      'I worked in a team to plan a school event. My job was to make a list of items we needed. When someone forgot the signs, I helped them finish before the event began. We worked well because we checked in with each other.',
      'Checking small details is useful at work. A wrong date in an email can send people to a meeting on the wrong day. I read important messages once more before sending them. This simple step can prevent confusion.',
      'Helpful feedback gives me a clear step to try. Once, a coworker showed me how to put the main point at the top of an email. I used that idea in my next message and got a faster reply. A real example made the advice easier to follow.',
      'When I work from home, I plan a clear start time. I put my phone away and do my hardest task first. I also take a short break away from my desk. Those habits help me keep work and home time separate.',
      'Results can show whether some work is going well. A shop can count how many orders it sends on time. Other work, such as helping a new colleague, is harder to count. A fair review should include numbers and examples of work.',
      'A fair interview gives every candidate a similar chance. Employers can ask the same main questions and explain what a good answer shows. They can also give a short task related to the job. This gives them more evidence to compare candidates.'
    ],
    Culture: [
      'I enjoy celebrating Diwali with my family. We clean our home, light small lamps, and share sweets. My favorite part is visiting relatives I have not seen for a while. The celebration gives us time to be together.',
      'One song reminds me of a family road trip. We played it when the sun was going down and everyone sang along. Now I think of that evening when I hear the song. It brings back a happy memory of being together.',
      'My favorite local dish is masala dosa. It has a crisp outside and a warm potato filling. I like eating it with my family when we go out for breakfast. Each person can choose a different sauce to try with it.',
      'I would retell the story of the thirsty crow. The crow drops stones into a pot until the water rises high enough to drink. A child can remember the simple actions in the story. It shows how a small idea can solve a problem.',
      'I learned about another culture by sharing a meal. My host explained why their family served certain dishes at a celebration. I had seen photos before, but the story helped me understand how the meal brought people together. I went home with new questions to explore.',
      'Schools and families can both support local languages. A school could invite older speakers to tell stories in class. Families could use the language in everyday conversations at home. Children need chances to hear it and use it with real people.',
      'Selling tickets to a celebration can help pay for it. But organizers may feel pressure to change it so visitors enjoy it more. Local people should decide which parts they want to share. They should also have a say in how the money is used.'
    ],
    'Abstract Ideas': [
      'A good friend listens when I have a problem. They also tell me the truth in a kind way. For example, a friend might help me see why I was upset after an argument. I value someone who takes time to understand me.',
      'I am glad I joined an English class. I was nervous about speaking, but I wanted to practice with other people. I chose a small class where each person had time to talk. After a few weeks, answering questions felt easier.',
      'To me, success means getting better at something I care about. I feel successful when I can do a task that used to be hard. For example, I can now speak for a minute without stopping. That progress matters because I worked for it.',
      'Competition can give me a reason to practice. In a friendly race, I can try to beat my own time. If someone only hears that they came last, they may stop trying. A good competition gives each person a way to see improvement.',
      'I change my mind when I see a clear example. I once thought taking the bus would make me late. A friend showed me a route that avoided busy roads, so I tried it. After a few trips, I had enough information to make a better choice.',
      'People can disagree about what is fair. One person may want everyone to follow the same rule. Another may think some people need extra help to get the same chance. We can compare those choices openly, even when there is no simple answer.',
      'People should usually be free to make their own choices. In a shared space, those choices can affect others. For example, loud music late at night can stop neighbors from sleeping. A quiet-hours rule is one way to protect everyone’s use of their home.'
    ]
  };

  const sampleDetails = {
    'Daily Life': [
      'For example, yesterday I had an early class. I packed my bag after breakfast and checked that I had my keys. I felt less rushed because I knew what to do next.',
      'My favorite part is adding a little black pepper at the end. I also like that we can make enough for the next day. Sometimes I take a bowl to a neighbor.',
      'I usually go in the late afternoon when the path is quiet. If I have had a busy day, I walk once around the park before I sit down. I leave my phone in my bag.',
      'On the first night, I kept reaching for the phone without thinking. I put a book by my bed so I had something else to do. Now I read a few pages before turning off the light.',
      'Last month, one friend had only half an hour free. We bought tea and walked around the block. We still had time to talk about work and make a plan for the next weekend.',
      'On Sunday, I leave an hour with nothing planned. I use it to check what I need for the week. Sometimes I decide to cook with what I already have and move my shopping to another day.',
      'I learned this when I ran out of ready-made food one evening. I cooked rice and eggs with vegetables from the fridge. After that, I started keeping a few simple ingredients at home.'
    ],
    Education: [
      'My group put one cup near a window and another inside a cupboard. We drew a picture of the plants each day. When the plants looked different, we tried to explain why.',
      'I remember reading a story aloud one day. I stopped at a long word, but she let me try it in smaller parts. The next time we read aloud, I was happy to go first.',
      'I would take a friend with me for the first class. We could practice in the shallow end and repeat each step until it felt easy. My first goal would be to float for ten seconds.',
      'I had to make a chart for a class project. The first chart I made was hard to read, so I watched the part about labels again. After I fixed the labels, my classmates could understand it.',
      'When we checked the slides, we noticed that one important number had no source. I found the article again, and my friend added the source to the slide. It was easier to fix the problem together.',
      'For example, one student might make a poster while another records a short story. Both could explain how they used color or sound to express an idea. The teacher can ask the same questions about their choices.',
      'For example, a worker who wants to change jobs could take an evening course. A grant could help pay for the course and travel. Offering classes at different times would help people who already work.'
    ],
    Technology: [
      'Before I left home, I checked two routes. The first route was shorter, but it included a busy road. I chose the quieter route and found a bakery on the way. I also saved the library so I could find it again.',
      'At first, I used the phone mostly for calls. Then my friends showed me how to send a photo. I sent my family a picture from a school trip so they could see where I was.',
      'On weekends, I can wash a load while I prepare lunch. I still sort the clothes and read the labels before I start. The machine does the heavy work, and I can use that time for something else.',
      'I would write down the address before leaving home. If I got lost, I would look for a shop and ask someone nearby. These steps would take extra time, but I could still get to where I wanted to go.',
      'Once, a friend sent a one-word answer about dinner. I thought they were upset, but they were just on a bus. A quick call cleared things up, and we kept our original plan.',
      'People should also be able to change their minds later. A settings page could show which permissions are on and let people turn them off. I would like the app to explain which features still work after a change.',
      'Imagine a customer is charged twice for one order. A system could flag the payment, but a worker could check the receipt and explain what happens next. This would give the customer someone to ask for help.'
    ],
    Travel: [
      'I would take a map and pick only two places to see that day. If I found a quiet street or a garden, I would stop for a while. In the evening, I would write down my favorite moment.',
      'At a small station we bought tea and went back to our seats. A few minutes later, the train crossed a bridge over a river. I took a picture because I wanted to remember the view.',
      'I would start early because the market is less crowded then. After we tried some food, we could look for a small gift made nearby. I would also show them which bus goes back to the city center.',
      'I also keep a little money for a change of plans. If it rains, I may need a shorter route or an indoor place to visit. I try to check prices before I leave so I can make a better choice.',
      'On a group trip, we agree on one main activity each day. We leave the rest of the time free so everyone can do something they like. When I travel alone, I can change the whole plan if I find an interesting place.',
      'For example, visitors could stay near a less crowded station and visit local museums there. This could bring business to other streets and reduce pressure in the center. Residents should be able to report new problems if they appear.',
      'The return trip matters as much as the first one. I might skip an evening event if the last bus leaves too early. Clear schedules and safe places to wait would make the trip easier.'
    ],
    Society: [
      'Last winter, a new family moved nearby. One neighbor told them where to buy food, and another showed them the bus stop. Seeing people welcome the family made me want to be more helpful too.',
      'I walked with her to the entrance and put the bags where she pointed. She said one of the bags was too heavy to lift alone. The whole thing took only a minute, but it made her trip easier.',
      'Our library has a table near the window where I like to sit. On some days, a staff member reads books to children in another room. This lets families enjoy a story while other visitors work in peace.',
      'If I volunteered at a food program, I could start by packing bags once a week. Someone with more experience could show me what goes in each bag. After a few weeks, I could help a new person learn the same task.',
      'For example, I could join a weekend walking group in a nearby park. I would see the same people often enough to learn their names. Over time, I might begin to arrange short walks with them after work.',
      'Before opening a new park, I would ask a small group to try getting around it. One person might notice that a gate is too heavy, while another might need a quieter place to sit. Their comments would give the city clear changes to make.',
      'If a town is changing a bus route, it could ask riders where they get on and off. It could share two possible routes and show how each would affect travel time. People could then comment on the plan before it is final.'
    ],
    Environment: [
      'I usually take the path that runs past a pond. On the far side, there is a bench where I can take a short break. I like that the park gives people and birds room to be there together.',
      'Last week, I used a glass jar to keep the rice I had left over. I ate it the next day instead of making a new meal. I try to begin with one habit that fits my normal day.',
      'Last summer, I tried to walk at noon and felt tired almost at once. After that, I checked the weather the night before and moved my walk to an earlier time. A small change made it much more comfortable.',
      'For example, the bus to the evening market stops before some people finish work. A later bus would help workers and shoppers. A safer walking route would also make it easier to reach the bus stop.',
      'I could start by checking which rooms get the most sun. I would keep those rooms shaded in the afternoon and open the windows only when the air outside was cooler. Then I could compare one week with the next.',
      'For example, a building plan could keep a strip of plants next to a stream. That would give animals cover as they move. People who study local wildlife could help choose the width and location.',
      'For example, a town could provide help to move furniture before repeated floods. It could also spend money on protection for whole streets. I would start with places that face the most damage and have the fewest resources.'
    ],
    Work: [
      'We began by finding our school on a map. Then we drew a simple route to the library and checked it outside. I enjoyed breaking a hard task into small steps and watching the other student use them.',
      'Before the event, we had a short meeting to check what was ready. I found that we had spare paper and used it to make the missing signs. Next time, I would set an earlier time to check each task.',
      'I check the time, place, and names first. If I am sharing a file, I open it once to make sure it is the right one. I use a short list when there are many details to remember.',
      'In the past, I started emails with too much background. My coworker showed me how a short first line could tell the reader what I needed. The rest of the message then explained why I was asking.',
      'Before I start, I choose one task I can finish before lunch. If a message arrives, I check it at the next break. At the end of the day, I close the computer and put it away.',
      'For example, a worker might prevent a problem by training a new person. A monthly count of orders would miss that effort. A review could include a short example of how that training helped the team.',
      'For a support job, each person could answer the same sample question from a customer. The interviewer could check whether the answer is clear and helpful. Using the same task makes it easier to explain each decision.'
    ],
    Culture: [
      'In the evening, we put the lamps near the front door. My cousins and I share the sweets we helped to make. I like hearing the older people tell us how they celebrated when they were young.',
      'The car was quiet before the song began because everyone was tired. Then my brother turned it up and started singing. Soon the rest of us joined in, even though we did not know all the words.',
      'At home, we spread batter on a hot pan and wait for the edges to turn brown. We place the potato in the middle and fold the dosa. I like sharing the first one while it is still hot.',
      'At first the crow cannot reach the water with its beak. It notices small stones on the ground and tries them one at a time. I would ask children to guess what will happen before I tell them the ending.',
      'I asked whether the family cooked the same food on ordinary days. They explained that some dishes took too long to make often. Knowing how much work went into the meal helped me understand why it felt special.',
      'A school could record a story with the speaker’s permission and let children listen to it again. Children could also learn words they can use with relatives at home. Local speakers should choose what they want to share.',
      'For example, visitors could attend a public dance, while a family ceremony could stay private. Local organizers could explain the difference when they sell tickets. This gives visitors a clear way to take part respectfully.'
    ],
    'Abstract Ideas': [
      'I once called a friend after a difficult day. They asked me what happened and waited while I found the words. Later, they sent a short message to see how I was. Those small actions made me feel supported.',
      'Before I joined, I practiced alone and stopped whenever I made a mistake. In class, I heard other people make mistakes and keep talking. I learned that I could finish an answer even if one sentence was hard.',
      'At first, I needed notes for every sentence. I practiced a little each day and began to use fewer notes. When I told a story without looking down, I knew the practice was starting to help.',
      'A teacher could give runners a record of their own times. Even if they do not win, they can see whether they ran faster than last week. This keeps the focus on what each person can improve.',
      'I wrote down how long the bus took on three different mornings. It arrived on time twice, and even the slow trip was close to my usual travel time. That gave me a better reason to use it.',
      'For example, a school might give everyone the same amount of time on a test. It might also give extra time to a student who needs a screen reader. Discussing the reason for each choice helps people understand it.',
      'I would ask neighbors to agree on a time when everyone can rest. People could still play music during the day and use headphones later. The rule would work best if everyone could talk about what they need.'
    ]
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
        sample: sampleResponses[category][index],
        sampleDetail: sampleDetails[category][index]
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
    play() {
      if (state.settings.muted || this.context?.state !== 'running') return;
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      const now = this.context.currentTime;
      oscillator.frequency.value = 710;
      gain.gain.setValueAtTime(.13, now);
      gain.gain.exponentialRampToValueAtTime(.001, now + .24);
      oscillator.connect(gain).connect(this.context.destination);
      oscillator.start(now);
      oscillator.stop(now + .25);
    }
  };


  function duration() {
    return $('duration').value === 'custom' ? clamp(Math.round(Number($('custom').value) || 90), 5, 3600) : Number($('duration').value);
  }

  function sampleForTime(topic, seconds) {
    const budget = Math.round(seconds * 100 / 60);
    const sentences = topic.sample.match(/[^.!?]+[.!?]/g).map(sentence => sentence.trim());
    const conclusion = sentences.pop();
    const detail = topic.sampleDetail.match(/[^.!?]+[.!?]/g).map(sentence => sentence.trim());
    const body = [...sentences, ...detail];
    const selected = [body[0]];
    let words = wordsOf(body[0]).length;
    const closingWords = wordsOf(conclusion).length;
    const includeClosing = words + closingWords <= budget;
    const bodyBudget = includeClosing ? budget - closingWords : budget;
    for (const sentence of body.slice(1)) {
      const length = wordsOf(sentence).length;
      if (words + length > bodyBudget) break;
      selected.push(sentence);
      words += length;
    }
    if (includeClosing) selected.push(conclusion);
    return selected.join(' ');
  }

  function sampleRounds(seconds) {
    const count = Math.ceil(seconds / 60);
    const shorter = Math.floor(seconds / count);
    const longerCount = seconds % count;
    if (!longerCount) return [{seconds: shorter, count}];
    return [
      {seconds: shorter + 1, count: longerCount},
      {seconds: shorter, count: count - longerCount}
    ];
  }

  function speakingTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return [minutes && minutes + ' min', remainder && remainder + ' sec'].filter(Boolean).join(' ');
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
      if (this.active || this.pending) return;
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
      if (globalThis.SpeakSparkLearn?.computeStreaks) return globalThis.SpeakSparkLearn.computeStreaks().current;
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
        try { new Notification('Time to practice with SpeakSpark', {body: 'Pick a topic and practice a short response.'}); }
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
      for (const id of ['hero-start', 'pick-topic', 'level-filter', 'category-filter']) $(id).disabled = this.sessionBusy();
      for (const id of ['duration', 'prep', 'custom']) $(id).disabled = active || pending || this.analyzing || ['prep', 'speak'].includes(phase);
      for (const radio of all('[name="mode"]')) radio.disabled = active || pending || this.analyzing;
      $('record').disabled = active || pending || this.analyzing || phase === 'prep';
      $('stop').disabled = !active || pending;
      $('timer-start').disabled = active || pending || running || this.analyzing;
      $('timer-start').textContent = running ? 'Running' :
        ['prep', 'speak'].includes(phase) ? 'Resume' : Number($('prep').value) ? 'Start prep' : 'Start timer';
      $('timer-pause').disabled = active || !running || pending;
      $('timer-reset').disabled = active || pending || this.analyzing;
      $('analyze').disabled = active || pending || this.analyzing || phase === 'prep';
      $('analyze').textContent = this.analyzing ? 'Analyzing…' : 'Analyze response';
      $('redo').disabled = active || pending || this.analyzing;
      $('reset-data').disabled = active || pending || this.analyzing;
      $('transcript').readOnly = active || pending || this.analyzing;
    },
    pickTopic(jump) {
      if (this.sessionBusy()) return;
      const topic = TopicEngine.choose();
      if (!topic) { toast('No topics match those filters.'); return; }
      this.topic(topic);
      this.dashboard();
      if (jump) {
        if (location.hash !== '#practice') location.hash = '#practice';
        else syncNav();
        $('topic-panel').scrollIntoView({block: 'start'});
        $('topic-title').focus({preventScroll: true});
      }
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
        '<li>Conclusion — recap the main point in one sentence.</li></ol></details>' +
        '<details class="sample-response" open><summary>Read-aloud script</summary><div id="topic-sample"></div></details>';
      this.updateTopicSample();
      box.classList.remove('topic-in');
      requestAnimationFrame(() => box.classList.add('topic-in'));
      $('pick-topic').querySelector('span').textContent = 'Pick another topic';
      $('continue-session').hidden = false;
    },
    updateTopicSample() {
      const box = $('topic-sample');
      const topic = TopicEngine.current;
      if (!box || !topic) return;
      const seconds = duration();
      const intro = '<p><strong>' + speakingTime(seconds) + '</strong>' +
        ' · Read every sentence aloud. Take a short breath between sentences and keep a steady pace.</p>';
      if (seconds <= 60) {
        box.innerHTML = intro + '<blockquote>' + esc(sampleForTime(topic, seconds)) + '</blockquote>';
        return;
      }
      let round = 1;
      const scripts = sampleRounds(seconds).map(group => {
        const lastRound = round + group.count - 1;
        const heading = group.count === 1 ? 'Round ' + round : 'Rounds ' + round + '–' + lastRound;
        round = lastRound + 1;
        return '<h4>' + heading + ' · ' + speakingTime(group.seconds) + ' each</h4>' +
          '<blockquote>' + esc(sampleForTime(topic, group.seconds)) + '</blockquote>';
      });
      box.innerHTML = intro + '<p>Read the script once per round. When several rounds share a script, read the same words again for each round.</p>' +
        scripts.join('');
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
        if (this.sessionBusy()) { toast('Finish or reset your current session first.'); return; }
        $('level-filter').value = level.difficulty;
        $('duration').value = String(level.time);
        $('duration').dispatchEvent(new Event('change'));
        this.pickTopic(true);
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
      const scopes = ['daily'];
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
      const shared = globalThis.SpeakSparkLearn?.computeStreaks?.();
      const earnedDays = shared ? [...shared.earned].sort() : [...new Set(state.sessions.map(entry => dayKey(entry.date)))].sort();
      let longest = 0;
      let consecutive = 0;
      let previous;
      for (const date of earnedDays) {
        const utc = Date.parse(date);
        consecutive = utc - previous === 86400000 ? consecutive + 1 : 1;
        longest = Math.max(longest, consecutive);
        previous = utc;
      }
      const badges = [['First Topic', state.spun], ['7-Day Streak', Math.max(streak, longest) >= 7],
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
  on('hero-start', 'click', () => UIController.pickTopic(true));
  on('pick-topic', 'click', () => UIController.pickTopic(false));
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
    UIController.updateTopicSample();
  });
  on('custom', 'input', () => UIController.updateTopicSample());
  on('custom', 'change', () => {
    $('custom').value = duration();
    TimerController.reset();
    UIController.updateTopicSample();
  });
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
      $('topic').innerHTML = '<h3>Your topic</h3><p>Pick a topic to get a speaking prompt.</p>';
      $('pick-topic').querySelector('span').textContent = 'Pick a topic';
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
      window.dispatchEvent(new Event('speakspark:state-change'));
      toast('SpeakSpark data cleared.');
    } catch { toast('Browser storage could not complete the reset.'); }
    finally { RecorderController.pending = false; UIController.controls(); }
  });
  const VIEWS = {
    home: ['home', 'how'],
    learn: ['learn'],
    practice: ['practice'],
    progress: ['progress'],
    targets: ['targets'],
    history: ['history']
  };
  const sidebar = $('sidebar');
  const compact = matchMedia('(max-width: 959px)');
  function layoutMenu() {
    if (compact.matches) sidebar.setAttribute('popover', 'auto');
    else sidebar.removeAttribute('popover');
  }
  layoutMenu();
  compact.addEventListener('change', layoutMenu);
  sidebar.addEventListener('click', event => {
    if (event.target.closest('a') && sidebar.matches(':popover-open')) {
      sidebar.hidePopover();
      $('main').focus({preventScroll: true});
    }
  });
  let activeView = null;
  const viewFromHash = rawHash => {
    const hash = rawHash || '#home';
    if (hash === '#main' && activeView) return activeView;
    if (hash.startsWith('#learn')) return 'learn';
    const target = $(hash.slice(1));
    const section = target?.closest('main > section');
    if (section) {
      if (section.id === 'how' || section.id === 'home') return 'home';
      if (VIEWS[section.id]) return section.id;
    }
    const key = hash.slice(1);
    return VIEWS[key] ? key : 'home';
  };
  const syncNav = () => {
    const hash = location.hash || '#home';
    const view = viewFromHash(hash);
    const visible = new Set(VIEWS[view]);
    for (const section of all('main > section')) {
      section.hidden = !visible.has(section.id);
    }
    if (view === 'learn') $('learn-menu').open = true;
    $('learn-menu').classList.toggle('current', view === 'learn');
    for (const link of all('nav > a')) {
      const active = link.hash === '#' + view;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    if (view !== 'learn') document.title = 'SpeakSpark - ' + view[0].toUpperCase() + view.slice(1);
    if (view !== activeView || view === 'learn') {
      activeView = view;
      if (view === 'progress') UIController.dashboard();
      if (['#home', '#learn', '#practice', '#progress', '#targets', '#history'].includes(hash) || hash.startsWith('#learn-')) {
        window.scrollTo({top: 0, behavior: 'auto'});
      }
    }
  };
  window.SpeakSparkCore = {
    get state() { return state; },
    save: () => StorageService.save(),
    refresh: () => UIController.dashboard(),
    toast,
    esc,
    dayKey,
    dateAgo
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
