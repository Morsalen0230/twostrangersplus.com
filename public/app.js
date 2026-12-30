(() => {
  // Register ultra-light PWA Service Worker
  if ('serviceWorker' in navigator) {
    let swHadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!swHadController) { swHadController = true; return; }
      scheduleSafeAutoReload('sw');
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        if (reg && typeof reg.update === 'function') reg.update().catch(() => {});
      }).catch(() => {});
    });
  }

  const CLIENT_APP_VERSION = '62';
  function fnv1aHex(str, seed = 0x811c9dc5) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }
  const CLIENT_HW_FP = (() => {
    try {
      const parts = [
        navigator.platform || '',
        String(navigator.hardwareConcurrency || 0),
        String(navigator.deviceMemory || 0),
        String(navigator.maxTouchPoints || 0),
        `${screen.width}x${screen.height}x${screen.colorDepth}@${Math.round((window.devicePixelRatio || 1) * 100)}`,
        (Intl.DateTimeFormat && Intl.DateTimeFormat().resolvedOptions().timeZone) || '',
        (navigator.languages && navigator.languages.join(',')) || navigator.language || ''
      ];
      try {
        const cv = document.createElement('canvas');
        cv.width = 180; cv.height = 36;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.textBaseline = 'alphabetic';
          ctx.fillStyle = '#f60';
          ctx.fillRect(10, 2, 62, 20);
          ctx.fillStyle = '#069';
          ctx.font = '15px Arial';
          ctx.fillText('TS+BD#2026!', 4, 22);
          ctx.fillStyle = 'rgba(102,204,0,0.7)';
          ctx.fillText('মনেরকথা', 84, 24);
          parts.push(fnv1aHex(cv.toDataURL()));
        }
      } catch {}
      try {
        const glCv = document.createElement('canvas');
        const gl = glCv.getContext('webgl') || glCv.getContext('experimental-webgl');
        if (gl) {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          if (dbg) {
            parts.push(String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || ''));
            parts.push(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || ''));
          }
        }
      } catch {}
      const raw = parts.join('|');
      const fp = `${fnv1aHex(raw, 0x811c9dc5)}${fnv1aHex(raw, 0x9e3779b9)}`;
      try { document.cookie = `mk_hw_fp=${fp}; Path=/; Max-Age=315360000; SameSite=Lax`; } catch {}
      return fp;
    } catch {
      return '0000000000000000';
    }
  })();

  let CLIENT_DEV_ID = (() => {
    const KEY = 'mk_dev_id';
    let id = '';
    try { id = localStorage.getItem(KEY) || ''; } catch {}
    if (!id) {
      try { id = sessionStorage.getItem(KEY) || ''; } catch {}
    }
    if (!id) {
      const m = document.cookie.match(/(?:^|;\s*)mk_dev_id=([a-zA-Z0-9_-]{8,48})/);
      if (m) id = m[1];
    }
    if (!id) id = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    try { localStorage.setItem(KEY, id); } catch {}
    try { sessionStorage.setItem(KEY, id); } catch {}
    try { document.cookie = `mk_dev_id=${id}; Path=/; Max-Age=315360000; SameSite=Lax`; } catch {}
    return id;
  })();

  function clearClientBanLock() {
    try { localStorage.removeItem('mk_ban_lock'); } catch {}
    try { sessionStorage.removeItem('mk_ban_lock'); } catch {}
    try { document.cookie = 'mk_ban_lock=; Path=/; Max-Age=0; SameSite=Lax'; } catch {}
    try {
      if ('caches' in window) {
        caches.open('mk_sec_v1').then((c) => c.put('/__mk_sec', new Response(JSON.stringify({ devId: CLIENT_DEV_ID, ban: '' })))).catch(() => {});
      }
    } catch {}
    try {
      if ('indexedDB' in window) {
        const req = indexedDB.open('mk_sec_db', 1);
        req.onsuccess = () => {
          try {
            const tx = req.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put({ devId: CLIENT_DEV_ID, ban: '' }, 'sec');
          } catch {}
        };
      }
    } catch {}
  }

  function lockDeviceScreen(untilVal, groupId = '') {
    const until = Number(untilVal) || 0;
    const isPerm = until === 0;
    const remMin = isPerm ? 0 : Math.max(1, Math.ceil((until - Date.now()) / 60000));
    const durLbl = isPerm
      ? 'স্থায়ীভাবে (Permanent Device Ban)'
      : (remMin >= 60 ? `আরও প্রায় ${Math.ceil(remMin / 60)} ঘণ্টা` : `আরও ${remMin} মিনিট`);
    const gid = String(groupId || 'bg');
    const lockRaw = `${gid}|${isPerm ? 'perm' : until}`;
    try { localStorage.setItem('mk_ban_lock', lockRaw); } catch {}
    try { sessionStorage.setItem('mk_ban_lock', lockRaw); } catch {}
    try {
      const maxAge = isPerm ? 315360000 : Math.max(60, Math.ceil((until - Date.now()) / 1000));
      document.cookie = `mk_ban_lock=${lockRaw}; Path=/; Max-Age=${maxAge}; SameSite=Lax`;
    } catch {}
    try {
      if ('caches' in window) {
        caches.open('mk_sec_v1').then((c) => c.put('/__mk_sec', new Response(JSON.stringify({ devId: CLIENT_DEV_ID, ban: lockRaw })))).catch(() => {});
      }
    } catch {}
    try {
      if ('indexedDB' in window) {
        const req = indexedDB.open('mk_sec_db', 1);
        req.onupgradeneeded = () => { try { req.result.createObjectStore('kv'); } catch {} };
        req.onsuccess = () => {
          try {
            const tx = req.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put({ devId: CLIENT_DEV_ID, ban: lockRaw }, 'sec');
          } catch {}
        };
      }
    } catch {}
    try { if (typeof socket !== 'undefined' && socket) socket.disconnect(); } catch {}
    document.body.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#09090b;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px;text-align:center;"><div style="max-width:430px;background:#18181b;border:1px solid #3f3f46;border-radius:18px;padding:30px 24px;box-shadow:0 20px 50px rgba(0,0,0,.6);"><div style="font-size:2.4rem;margin-bottom:10px;">🚫</div><h1 style="margin:0 0 10px;font-size:1.28rem;color:#f87171;">এই ডিভাইস থেকে ওয়েবসাইটে প্রবেশ নিষিদ্ধ</h1><p style="margin:0 0 12px;color:#d4d4d8;font-size:0.94rem;line-height:1.6;">কমিউনিটি গাইডলাইন ভঙ্গের কারণে আপনার ডিভাইসটি ব্লক করা হয়েছে। এই সময়ে আপনি ওয়েবসাইটে প্রবেশ বা নতুন একাউন্ট খুলতে পারবেন না।</p><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:rgba(239,68,68,.16);color:#fca5a5;font-size:0.82rem;font-weight:700;">মেয়াদ: ${durLbl}</span></div></div>`;
  }

  // Resurrect deviceId & active ban lock from localStorage / cookie / CacheStorage / IndexedDB
  (function syncPersistentDeviceSecurity() {
    const checkBanRaw = (raw) => {
      if (!raw) return false;
      let gid = '';
      let val = raw;
      if (raw.includes('|')) {
        const parts = raw.split('|');
        gid = parts[0] || '';
        val = parts[1] || '';
      }
      if (val === 'perm' || val === '0') { lockDeviceScreen(0, gid); return true; }
      const ts = Number(val);
      if (Number.isFinite(ts) && ts > Date.now()) { lockDeviceScreen(ts, gid); return true; }
      return false;
    };
    let lsBan = '';
    try { lsBan = localStorage.getItem('mk_ban_lock') || ''; } catch {}
    if (!lsBan) {
      const cm = document.cookie.match(/(?:^|;\s*)mk_ban_lock=([^;]+)/);
      if (cm) lsBan = cm[1];
    }
    if (checkBanRaw(lsBan)) return;

    const adoptSec = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      if (obj.devId && /^[a-zA-Z0-9_-]{8,48}$/.test(obj.devId) && obj.devId !== CLIENT_DEV_ID) {
        CLIENT_DEV_ID = obj.devId;
        try { localStorage.setItem('mk_dev_id', CLIENT_DEV_ID); } catch {}
        try { document.cookie = `mk_dev_id=${CLIENT_DEV_ID}; Path=/; Max-Age=315360000; SameSite=Lax`; } catch {}
      }
      if (obj.ban) checkBanRaw(obj.ban);
    };

    try {
      if ('caches' in window) {
        caches.open('mk_sec_v1').then((c) => c.match('/__mk_sec').then((r) => {
          if (r) return r.json().then(adoptSec);
          return c.put('/__mk_sec', new Response(JSON.stringify({ devId: CLIENT_DEV_ID, ban: '' })));
        })).catch(() => {});
      }
    } catch {}
    try {
      if ('indexedDB' in window) {
        const req = indexedDB.open('mk_sec_db', 1);
        req.onupgradeneeded = () => { try { req.result.createObjectStore('kv'); } catch {} };
        req.onsuccess = () => {
          try {
            const db = req.result;
            const g = db.transaction('kv', 'readonly').objectStore('kv').get('sec');
            g.onsuccess = () => {
              if (g.result) adoptSec(g.result);
              else {
                const w = db.transaction('kv', 'readwrite');
                w.objectStore('kv').put({ devId: CLIENT_DEV_ID, ban: '' }, 'sec');
              }
            };
          } catch {}
        };
      }
    } catch {}
  })();

  // Automatically attach X-Device-Id & X-Hw-Fp to every same-origin API call and enforce instant ban screen
  const origFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(input, init) {
    let urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    const isLocalApi = urlStr.startsWith('/api/') || urlStr.startsWith(`${location.origin}/api/`);
    let nextInit = init;
    if (isLocalApi) {
      nextInit = Object.assign({}, init);
      const hdrs = new Headers((init && init.headers) || {});
      hdrs.set('X-Device-Id', CLIENT_DEV_ID);
      hdrs.set('X-Hw-Fp', CLIENT_HW_FP);
      nextInit.headers = hdrs;
    }
    const resp = await origFetch(input, nextInit);
    if (isLocalApi && resp.status === 403) {
      try {
        const cloned = resp.clone();
        const d = await cloned.json();
        if (d && d.code === 'DEVICE_BANNED') lockDeviceScreen(d.until, d.groupId || '');
      } catch {}
    }
    return resp;
  };
  // Immediate front-door hardware/device verification (catches Incognito+VPN within ~40ms, and auto-releases if Admin clicked Unban)
  window.fetch('/api/sec/check', { cache: 'no-store' }).then((r) => {
    if (r && r.ok) {
      let hadLock = false;
      try { hadLock = Boolean(localStorage.getItem('mk_ban_lock')); } catch {}
      clearClientBanLock();
      if (hadLock) location.reload();
    }
  }).catch(() => {});
  let pendingVersionReload = false;
  function canReloadSafelyNow() {
    try {
      if (typeof chatState !== 'undefined' && (chatState === 'connected' || chatState === 'dm')) return false;
      if (typeof el !== 'undefined' && el && el.writeModal && !el.writeModal.classList.contains('hidden')) return false;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && ae.type !== 'button' && ae.type !== 'submit'))) return false;
    } catch {}
    return true;
  }
  function scheduleSafeAutoReload(tag) {
    const key = `mk_reloaded_${tag}_${CLIENT_APP_VERSION}`;
    if (sessionStorage.getItem(key) === '1') return;
    if (canReloadSafelyNow()) {
      sessionStorage.setItem(key, '1');
      location.reload();
    } else {
      pendingVersionReload = true;
    }
  }
  setInterval(() => {
    if (pendingVersionReload && canReloadSafelyNow()) {
      pendingVersionReload = false;
      location.reload();
    }
  }, 4000);
  // Also check for SW update whenever user returns to the app tab on mobile/desktop
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg && typeof reg.update === 'function') reg.update().catch(() => {});
      }).catch(() => {});
    }
  });

  const I18N = {
    bn: {
      brandTitle: 'Two Strangers+',
      brandSub: 'ওয়াল · র‍্যান্ডম চ্যাট',
      navWall: 'ওয়াল',
      navWrite: 'লিখুন',
      navChat: 'চ্যাট',
      navFriends: 'বন্ধু',
      installApp: 'Install App',
      installNow: 'ইনস্টল',
      pwaBannerTitle: 'Two Strangers+ অ্যাপ ইনস্টল করুন',
      pwaBannerSub: 'সাইজ মাত্র ৬০ কেবি · ফোনে জায়গা নেয় না',
      loginBtn: 'লগইন',
      logoutBtn: 'লগআউট',
      loginOrSignup: 'লগইন / একাউন্ট খুলুন',
      writeBtn: 'মনের কথা লিখুন',
      composePrompt: 'আপনার মনের না বলা কথা লিখুন...',
      writeShort: 'লিখুন',
      railDesc: 'লগইন ছাড়াই নিজের নামে বা নাম গোপন রেখে মনের কথা লিখুন ও পরামর্শ নিন।',
      heroBadge: 'পোস্ট করতে লগইন লাগে না · চ্যাট ও বন্ধুর জন্য লগইন',
      heroTitle: 'না বলা কথাগুলো হালকা করুন, পরামর্শ নিন নিরাপদে।',
      heroDesc: 'ভালোবাসা, ক্যাম্পাস, পরিবার কিংবা মনের যেকোনো গোপন কথা লিখুন নাম ছাড়াই—আর প্রতিটি গল্প ১ ক্লিকে ৩টি স্টাইলে সুন্দর স্টোরি কার্ড হিসেবে শেয়ার করুন।',
      tabTrending: 'ট্রেন্ডিং',
      tabLatest: 'নতুন',
      tabAdvice: 'পরামর্শ চাই',
      catAll: 'সব',
      catNone: 'ক্যাটাগরি ছাড়া',
      catLove: 'ভালোবাসা',
      catCampus: 'ক্যাম্পাস',
      catFamily: 'পরিবার',
      catSecret: 'গোপন কথা',
      catAdvice: 'পরামর্শ',
      emptyText: 'এই ক্যাটাগরিতে এখনো কোনো পোস্ট পাওয়া যায়নি। প্রথম গল্পটি আপনিই লিখুন!',
      loadMore: 'আরও গল্প দেখুন',
      writeModalTitle: 'আপনার মনের কথা লিখুন',
      lblCategory: 'ক্যাটাগরি (ঐচ্ছিক)',
      lblTheme: 'পোস্ট ব্যাকগ্রাউন্ড রঙ (ঐচ্ছিক)',
      lblTitle: 'শিরোনাম (ঐচ্ছিক, সর্বোচ্চ ৬৫ অক্ষর)',
      lblBody: 'আপনার কথা',
      lblAlias: 'আপনার নাম (খালি রাখলে "নামহীন" দেখাবে)',
      safetyNote: 'পোস্টটি অ্যাডমিন অ্যাপ্রুভালের পর ওয়ালে দেখাবে',
      publishBtn: 'পোস্ট করুন',
      shareStory: 'Story কার্ড',
      adviceHeading: 'পরামর্শ ও সহানুভূতি',
      sendAdviceBtn: 'পরামর্শ দিন',
      storyModalTitle: 'Story & Post কার্ড স্টুডিও',
      downloadPng: 'ছবি ডাউনলোড (PNG)',
      nativeShare: 'সরাসরি শেয়ার',
      reactHeart: 'পাশে আছি',
      reactHug: 'রাগ',
      reactInsight: 'হাহা',
      reactWow: 'অবাক',
      commentsLabel: 'পরামর্শ',
      pinned: 'পিন করা',
      chatGateTitle: '১-অন-১ চ্যাট ও বন্ধু বানাতে লগইন করুন',
      chatGateDesc: 'আপনি লগইন ছাড়াই ওয়ালে পোস্ট ও কমেন্ট করতে পারবেন। তবে রিয়েল-টাইম ১-অন-১ চ্যাট করতে ও বন্ধু বানাতে একাউন্টে লগইন করতে হবে।',
      onlineNow: 'অনলাইন',
      randomChatTitle: 'র‍্যান্ডম ১-অন-১ চ্যাট',
      randomChatSub: 'নতুন কারও সাথে কথা বলুন—কথা ভালো লাগলে বন্ধু বানিয়ে পরেও চ্যাট করুন।',
      lblRegion: 'রিজিয়ন',
      regAll: 'সবাই',
      regBd: 'বাংলাদেশ',
      regGlobal: 'গ্লোবাল',
      lblInterests: 'পছন্দের টপিক (ঐচ্ছিক)',
      findNewStranger: 'নতুন পার্টনার খুঁজুন',
      backToLobby: 'লবি',
      friendsGateTitle: 'বন্ধু লিস্ট দেখতে লগইন করুন',
      friendsGateDesc: 'লগইন করা মেম্বাররা চ্যাট থেকে বন্ধু বানাতে ও যেকোনো সময় সরাসরি ইনভাইট দিয়ে কথা বলতে পারবেন।',
      myFriendsTitle: 'আমার বন্ধুরা',
      editProfileBtn: 'এডিট',
      statPosts: 'পোস্ট',
      statFriends: 'বন্ধু',
      statSupport: 'রিঅ্যাকশন',
      ptabInbox: 'ইনবক্স',
      ptabFriends: 'বন্ধু',
      ptabMembers: 'বন্ধুরা',
      ptabPosts: 'পোস্ট',
      ptabSettings: 'সেটিংস',
      noInboxYet: 'এখনো কোনো বন্ধুর সাথে ইনবক্স চ্যাট নেই—আপনার বন্ধুদের মেসেজ দিন অথবা ১-অন-১ চ্যাট থেকে বন্ধু বানালেই এখানে চলে আসবে!',
      noMyPosts: 'আপনি এখনো লগইন অবস্থায় কোনো পোস্ট করেননি।',
      editProfileTitle: 'প্রোফাইল তথ্য',
      saveProfileBtn: 'প্রোফাইল সেভ করুন',
      changePassTitle: 'পাসওয়ার্ড পরিবর্তন',
      changePassBtn: 'পাসওয়ার্ড আপডেট করুন',
      noFriendsYet: 'এখনো কোনো বন্ধু নেই—১-অন-১ চ্যাটে কথা বলে "বন্ধু করুন" বাটনে ক্লিক করুন!',
      addFriend: 'বন্ধু করুন',
      startChatMatch: 'চ্যাট শুরু করুন',
      nextMatch: 'পরের জন',
      endChat: 'শেষ',
      chatWelcome: 'উপরে "চ্যাট শুরু করুন" বাটনে ক্লিক করে অন্য কোনো লগইন করা মেম্বারের সাথে কথা বলুন।',
      copied: 'পোস্টের লিংক কপি হয়েছে!',
      reported: 'রিপোর্ট গৃহীত হয়েছে। ধন্যবাদ!',
      posted: 'আপনার মনের কথা প্রকাশ হয়েছে!',
      commented: 'আপনার পরামর্শ যোগ হয়েছে!',
      noComments: 'এখনো কোনো পরামর্শ নেই—প্রথম সহানুভূতির কথাটি আপনিই লিখুন।'
    },
    en: {
      brandTitle: 'Two Strangers+',
      brandSub: 'Wall · Random Chat',
      navWall: 'Wall',
      navWrite: 'Write',
      navChat: 'Chat',
      navFriends: 'Friends',
      installApp: 'Install App',
      installNow: 'Install',
      pwaBannerTitle: 'Install Two Strangers+ App',
      pwaBannerSub: 'Only 60 KB · Takes almost no phone storage',
      loginBtn: 'Sign in',
      logoutBtn: 'Sign out',
      loginOrSignup: 'Sign in / Sign up',
      writeBtn: 'Share Secret',
      composePrompt: 'Write what is on your mind...',
      writeShort: 'Post',
      railDesc: 'Share anonymously or under your own name with zero login required.',
      heroBadge: 'Post without login · Sign in for 1-on-1 Chat & Friends',
      heroTitle: 'Share what you cannot say out loud, and get kind advice.',
      heroDesc: 'Post about love, campus, family, or secrets anonymously—and export any story in 3 card styles with custom colors.',
      tabTrending: 'Trending',
      tabLatest: 'Latest',
      tabAdvice: 'Need Advice',
      catAll: 'All',
      catNone: 'No category',
      catLove: 'Love',
      catCampus: 'Campus',
      catFamily: 'Family',
      catSecret: 'Secret',
      catAdvice: 'Advice',
      emptyText: 'No posts in this category yet. Be the first to share!',
      loadMore: 'Load more stories',
      writeModalTitle: 'Share your thoughts anonymously',
      lblCategory: 'Category (optional)',
      lblTheme: 'Post background color (optional)',
      lblTitle: 'Short title (optional, max 65 chars)',
      lblBody: 'Your story',
      lblAlias: 'Your name (leave blank for Anonymous)',
      safetyNote: 'Posts appear on the wall after Admin approval',
      publishBtn: 'Publish',
      shareStory: 'Story Card',
      adviceHeading: 'Anonymous Advice & Replies',
      sendAdviceBtn: 'Post Advice',
      storyModalTitle: 'Story & Post Card Studio',
      downloadPng: 'Download (PNG)',
      nativeShare: 'Share Directly',
      reactHeart: 'Support',
      reactHug: 'Angry',
      reactInsight: 'Haha',
      reactWow: 'Whoa',
      commentsLabel: 'Advice',
      pinned: 'Pinned',
      chatGateTitle: 'Sign in for 1-on-1 Chat & Friends',
      chatGateDesc: 'Guests can post and comment anonymously anytime. Sign in with an account to chat 1-on-1 and add friends.',
      onlineNow: 'online',
      randomChatTitle: 'Random 1-on-1 Chat',
      randomChatSub: 'Meet someone new right now—add them as a friend anytime to keep chatting later.',
      lblRegion: 'Region',
      regAll: 'Everyone',
      regBd: 'Bangladesh',
      regGlobal: 'Global',
      lblInterests: 'Interests (optional)',
      findNewStranger: 'Find New Stranger',
      backToLobby: 'Lobby',
      friendsGateTitle: 'Sign in to view your Friends',
      friendsGateDesc: 'Logged-in members can add friends from chat and send direct 1-click chat invites anytime.',
      myFriendsTitle: 'My Friends',
      editProfileBtn: 'Edit',
      statPosts: 'Posts',
      statFriends: 'Friends',
      statSupport: 'Reactions',
      ptabInbox: 'Inbox',
      ptabFriends: 'Friends',
      ptabMembers: 'Members',
      ptabPosts: 'My Posts',
      ptabSettings: 'Settings',
      noInboxYet: 'No conversations yet — tap "Message" on any member profile to start chatting!',
      noMyPosts: 'You have not posted while signed in yet.',
      editProfileTitle: 'Profile Info',
      saveProfileBtn: 'Save Profile',
      changePassTitle: 'Change Password',
      changePassBtn: 'Update Password',
      noFriendsYet: 'No friends yet — meet someone in 1-on-1 Chat and tap Add Friend!',
      addFriend: 'Add Friend',
      startChatMatch: 'Start Chat',
      nextMatch: 'Next',
      endChat: 'End',
      chatWelcome: 'Tap "Start Chat" above to match 1-on-1 with another logged-in member.',
      copied: 'Post link copied!',
      reported: 'Report submitted. Thank you!',
      posted: 'Your confession is live!',
      commented: 'Your advice was posted!',
      noComments: 'No replies yet — be the first to offer kind advice.'
    }
  };

  const CAT_LABELS = {
    bn: { love: 'ভালোবাসা', campus: 'ক্যাম্পাস', family: 'পরিবার', secret: 'গোপন কথা', advice: 'পরামর্শ' },
    en: { love: 'Love', campus: 'Campus', family: 'Family', secret: 'Secret', advice: 'Advice' }
  };

  let lang = localStorage.getItem('mk_lang') || 'bn';
  let themeMode = localStorage.getItem('mk_theme') || 'light';
  let activeView = 'wall';
  let activeTab = 'trending';
  let activeCat = 'all';
  let searchQuery = '';
  let currentPage = 1;
  let loadedPosts = [];
  let activeDetailPost = null;
  let activeReplyParentId = null;
  let activeReplyToName = '';
  let resetTargetEmail = '';
  let activeStoryPost = null;
  let storyStyle = 'story916'; // 'story916' | 'square11' | 'poster45'
  let storyTheme = 'paper';
  let selectedWriteCat = 'none';
  let selectedWriteTheme = 'none';

  let authToken = localStorage.getItem('mk_token') || '';
  let currentUser = null;
  let authMode = 'login';
  let regAvatar = 'boy';
  let editProfileAvatar = 'boy';
  let activeProfileTab = 'inbox';
  let dmInboxThreads = [];
  let dmInboxUnreadTotal = 0;
  let myPostsCache = [];
  let myPostsTotalSupport = 0;
  let pendingUnfriendUser = null;
  let onlineFriends = new Set();
  let chatState = 'idle'; // idle | searching | connected | ended | dm
  let activeRoomId = null;
  let currentPartner = null;
  let activeDmFriend = null;
  let chatRegion = 'all';
  let chatInterests = [];
  let nextConfirmTimer = null;
  let nextConfirmArmed = false;
  let pendingInviteFrom = null;
  let pendingDmOpenUser = null;
  let deferredInstallPrompt = window.__pwaPrompt || null;
  let soundEnabled = localStorage.getItem('mk_sound') !== '0';

  // Crisp Zero-Dependency Web Audio Tactile Sounds (React / Reply / Message)
  let audioCtx = null;
  function playUiSound(type) {
    if (!soundEnabled) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (type === 'react') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(780, now + 0.065);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.09, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        osc.start(now);
        osc.stop(now + 0.085);
      } else if (type === 'reply') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.065);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.085, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.start(now);
        osc.stop(now + 0.17);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.07);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.075, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.start(now);
        osc.stop(now + 0.16);
      }
    } catch {}
  }

  const MY_POST_IDS_KEY = 'mk_my_post_ids_v1';
  let myPostIdsSet = new Set();
  try {
    const savedIds = JSON.parse(localStorage.getItem(MY_POST_IDS_KEY) || '[]');
    if (Array.isArray(savedIds)) myPostIdsSet = new Set(savedIds);
  } catch {}
  function rememberMyPostId(id) {
    if (!id) return;
    myPostIdsSet.add(id);
    const arr = Array.from(myPostIdsSet).slice(-200);
    myPostIdsSet = new Set(arr);
    try { localStorage.setItem(MY_POST_IDS_KEY, JSON.stringify(arr)); } catch {}
    try { if (typeof socket !== 'undefined' && socket && socket.connected) socket.emit('watch_my_posts', { ids: [id] }); } catch {}
  }
  function isOwnPost(post) {
    if (!post || !post.id || !currentUser || !currentUser.username) return false;
    return Boolean(
      post.isVerifiedAuthor &&
      post.authorUsername &&
      post.authorUsername.toLowerCase() === currentUser.username.toLowerCase()
    );
  }
  function formatViewCount(n) {
    const v = Math.max(1, Number(n) || 0);
    if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(v);
  }

  // Lightweight batched impression tracker (counts each post once per browser session)
  const VIEWED_SESSION_KEY = 'mk_viewed_posts_v1';
  let viewedInSession = new Set();
  try {
    const sv = JSON.parse(sessionStorage.getItem(VIEWED_SESSION_KEY) || '[]');
    if (Array.isArray(sv)) viewedInSession = new Set(sv);
  } catch {}
  const pendingViewIds = new Set();
  let viewFlushTimer = null;
  function flushPostViews() {
    viewFlushTimer = null;
    if (!pendingViewIds.size) return;
    const batch = Array.from(pendingViewIds).slice(0, 30);
    batch.forEach((id) => pendingViewIds.delete(id));
    fetch('/api/posts/views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: batch }),
      keepalive: true
    }).catch(() => {});
  }
  function queuePostView(postId) {
    if (!postId || viewedInSession.has(postId)) return;
    viewedInSession.add(postId);
    try { sessionStorage.setItem(VIEWED_SESSION_KEY, JSON.stringify(Array.from(viewedInSession).slice(-400))); } catch {}
    pendingViewIds.add(postId);
    if (!viewFlushTimer) viewFlushTimer = setTimeout(flushPostViews, 2200);
  }
  const postViewObserver = ('IntersectionObserver' in window)
    ? new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const pid = entry.target && entry.target.dataset ? entry.target.dataset.postId : '';
          if (pid) {
            queuePostView(pid);
            if (typeof markPostSeen === 'function') markPostSeen(pid);
          }
          postViewObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.35 })
    : null;

  let myReactions = {};
  try { myReactions = JSON.parse(localStorage.getItem('mk_reacts') || '{}') || {}; } catch { myReactions = {}; }

  const $ = (id) => document.getElementById(id);
  const el = {
    brandHomeLink: $('brandHomeLink'),
    metaThemeColor: $('metaThemeColor'),
    searchInput: $('searchInput'),
    langToggleBtn: $('langToggleBtn'),
    themeToggleBtn: $('themeToggleBtn'),
    moonIcon: $('moonIcon'),
    sunIcon: $('sunIcon'),
    installAppBtn: $('installAppBtn'),
    pwaBanner: $('pwaBanner'),
    pwaBannerInstallBtn: $('pwaBannerInstallBtn'),
    pwaBannerCloseBtn: $('pwaBannerCloseBtn'),
    iosInstallModal: $('iosInstallModal'),
    closeIosModalBtn: $('closeIosModalBtn'),
    okIosModalBtn: $('okIosModalBtn'),

    openAuthBtn: $('openAuthBtn'),
    notifBtn: $('notifBtn'),
    notifBadge: $('notifBadge'),
    notifModal: $('notifModal'),
    closeNotifModalBtn: $('closeNotifModalBtn'),
    markAllReadBtn: $('markAllReadBtn'),
    notifListBody: $('notifListBody'),
    userChipBtn: $('userChipBtn'),
    userChipAvatar: $('userChipAvatar'),
    userChipName: $('userChipName'),
    navFriendsCount: $('navFriendsCount'),

    wallView: $('wallView'),
    siteNoticeBanner: $('siteNoticeBanner'),
    siteNoticeText: $('siteNoticeText'),
    closeSiteNoticeBtn: $('closeSiteNoticeBtn'),
    chatView: $('chatView'),
    friendsView: $('friendsView'),
    heroWriteBtn: $('heroWriteBtn'),
    emptyWriteBtn: $('emptyWriteBtn'),
    mnavWriteBtn: $('mnavWriteBtn'),
    feedGrid: $('feedGrid'),
    searchPeopleBox: $('searchPeopleBox'),
    emptyState: $('emptyState'),
    loadMoreBtn: $('loadMoreBtn'),

    chatAuthGate: $('chatAuthGate'),
    chatGateLoginBtn: $('chatGateLoginBtn'),
    chatMemberBox: $('chatMemberBox'),
    chatLobbyPane: $('chatLobbyPane'),
    chatRoomPane: $('chatRoomPane'),
    chatLobbyOnline: $('chatLobbyOnline'),
    chatRegionPicker: $('chatRegionPicker'),
    chatSelectedInterests: $('chatSelectedInterests'),
    chatInterestInput: $('chatInterestInput'),
    chatInterestPresets: $('chatInterestPresets'),
    chatPeerAvatar: $('chatPeerAvatar'),
    chatPeerName: $('chatPeerName'),
    chatPeerSub: $('chatPeerSub'),
    chatOnlineMembers: $('chatOnlineMembers'),
    chatSoundBtn: $('chatSoundBtn'),
    chatReportBtn: $('chatReportBtn'),
    chatReplyBar: $('chatReplyBar'),
    chatReplyLbl: $('chatReplyLbl'),
    chatReplySnippet: $('chatReplySnippet'),
    cancelChatReplyBtn: $('cancelChatReplyBtn'),
    chatAddFriendBtn: $('chatAddFriendBtn'),
    chatFindBtn: $('chatFindBtn'),
    chatLeaveBtn: $('chatLeaveBtn'),
    chatMessages: $('chatMessages'),
    chatTypingBar: $('chatTypingBar'),
    chatEndedBar: $('chatEndedBar'),
    chatFindNewBtn: $('chatFindNewBtn'),
    chatBackLobbyBtn: $('chatBackLobbyBtn'),
    chatNextBtn: $('chatNextBtn'),
    chatDiceBtn: $('chatDiceBtn'),
    chatSendForm: $('chatSendForm'),
    chatMsgInput: $('chatMsgInput'),
    chatSendBtn: $('chatSendBtn'),

    friendsAuthGate: $('friendsAuthGate'),
    friendsGateLoginBtn: $('friendsGateLoginBtn'),
    friendsMemberBox: $('friendsMemberBox'),
    profileAvatar: $('profileAvatar'),
    profileHeadCover: $('profileHeadCover'),
    profileDisplayName: $('profileDisplayName'),
    friendsProfileSub: $('friendsProfileSub'),
    profileMeta: $('profileMeta'),
    profileBioText: $('profileBioText'),
    profileStatPosts: $('profileStatPosts'),
    profileStatFriends: $('profileStatFriends'),
    profileStatSupport: $('profileStatSupport'),
    quickEditProfileBtn: $('quickEditProfileBtn'),
    ptabInboxPane: $('ptabInboxPane'),
    ptabInboxBadge: $('ptabInboxBadge'),
    inboxSearchInput: $('inboxSearchInput'),
    inboxListBox: $('inboxListBox'),
    inboxEmptyBox: $('inboxEmptyBox'),
    ptabFriendsPane: $('ptabFriendsPane'),
    ptabMembersPane: $('ptabMembersPane'),
    membersSearchInput: $('membersSearchInput'),
    membersQuotaPill: $('membersQuotaPill'),
    membersListBox: $('membersListBox'),
    membersEmptyBox: $('membersEmptyBox'),
    membersLoadMoreWrap: $('membersLoadMoreWrap'),
    membersLoadMoreBtn: $('membersLoadMoreBtn'),
    ptabPostsPane: $('ptabPostsPane'),
    ptabSettingsPane: $('ptabSettingsPane'),
    myPostsList: $('myPostsList'),
    myPostsEmpty: $('myPostsEmpty'),
    editProfileForm: $('editProfileForm'),
    profileAvatarPicker: $('profileAvatarPicker'),
    uploadAvatarBtn: $('uploadAvatarBtn'),
    uploadAvatarThumb: $('uploadAvatarThumb'),
    uploadAvatarLbl: $('uploadAvatarLbl'),
    profileAvatarFile: $('profileAvatarFile'),
    avatarUploadMeta: $('avatarUploadMeta'),
    settingsCoverPreview: $('settingsCoverPreview'),
    uploadCoverBtn: $('uploadCoverBtn'),
    clearCoverBtn: $('clearCoverBtn'),
    profileCoverFile: $('profileCoverFile'),
    coverUploadMeta: $('coverUploadMeta'),
    editDisplayName: $('editDisplayName'),
    editCity: $('editCity'),
    editBirthYear: $('editBirthYear'),
    editEmail: $('editEmail'),
    editBio: $('editBio'),
    soundToggleBtn: $('soundToggleBtn'),
    editProfileErr: $('editProfileErr'),
    changePassForm: $('changePassForm'),
    curPassInput: $('curPassInput'),
    newPassInput: $('newPassInput'),
    changePassErr: $('changePassErr'),
    unfriendModal: $('unfriendModal'),
    closeUnfriendModalBtn: $('closeUnfriendModalBtn'),
    unfriendConfirmText: $('unfriendConfirmText'),
    cancelUnfriendBtn: $('cancelUnfriendBtn'),
    confirmUnfriendBtn: $('confirmUnfriendBtn'),
    logoutBtn: $('logoutBtn'),
    friendsListBox: $('friendsListBox'),
    incomingRequestsBox: $('incomingRequestsBox'),
    friendsEmptyBox: $('friendsEmptyBox'),
    publicProfileModal: $('publicProfileModal'),
    closePubProfBtn: $('closePubProfBtn'),
    pubProfBanner: $('pubProfBanner'),
    pubProfAvatar: $('pubProfAvatar'),
    pubProfName: $('pubProfName'),
    pubProfHandle: $('pubProfHandle'),
    pubProfMeta: $('pubProfMeta'),
    pubProfBio: $('pubProfBio'),
    pubProfPosts: $('pubProfPosts'),
    pubProfFriends: $('pubProfFriends'),
    pubProfMsgBtn: $('pubProfMsgBtn'),
    pubProfActionBtn: $('pubProfActionBtn'),
    pubProfBlockBtn: $('pubProfBlockBtn'),
    pubProfBlockMenu: $('pubProfBlockMenu'),
    pubProfBlkMsgBtn: $('pubProfBlkMsgBtn'),
    pubProfBlkFullBtn: $('pubProfBlkFullBtn'),
    blockedUsersCard: $('blockedUsersCard'),
    blockedUsersList: $('blockedUsersList'),
    pubProfPostsWrap: $('pubProfPostsWrap'),
    pubProfPostsHead: $('pubProfPostsHead'),
    pubProfPostsList: $('pubProfPostsList'),
    friendInviteBar: $('friendInviteBar'),
    friendInviteText: $('friendInviteText'),
    declineInviteBtn: $('declineInviteBtn'),
    acceptInviteBtn: $('acceptInviteBtn'),

    writeModal: $('writeModal'),
    closeWriteModalBtn: $('closeWriteModalBtn'),
    writeForm: $('writeForm'),
    writeCatPicker: $('writeCatPicker'),
    writeThemePicker: $('writeThemePicker'),
    postTitleInput: $('postTitleInput'),
    titleCountText: $('titleCountText'),
    postBodyInput: $('postBodyInput'),
    postAuthorInput: $('postAuthorInput'),
    postAuthorHint: $('postAuthorHint'),
    charCountText: $('charCountText'),
    writeErrorMsg: $('writeErrorMsg'),
    submitPostBtn: $('submitPostBtn'),

    detailModal: $('detailModal'),
    closeDetailModalBtn: $('closeDetailModalBtn'),
    detailCatBadge: $('detailCatBadge'),
    detailStoryBtn: $('detailStoryBtn'),
    detailStoryCard: $('detailStoryCard'),
    detailTitle: $('detailTitle'),
    detailBody: $('detailBody'),
    detailAuthor: $('detailAuthor'),
    detailTime: $('detailTime'),
    detailReactions: $('detailReactions'),
    detailCommentCount: $('detailCommentCount'),
    commentSortSelect: $('commentSortSelect'),
    commentForm: $('commentForm'),
    replyIndicatorBar: $('replyIndicatorBar'),
    replyIndicatorText: $('replyIndicatorText'),
    cancelReplyBtn: $('cancelReplyBtn'),
    commentBodyInput: $('commentBodyInput'),
    commentAuthorInput: $('commentAuthorInput'),
    commentErrorMsg: $('commentErrorMsg'),
    submitCommentBtn: $('submitCommentBtn'),
    commentsList: $('commentsList'),

    storyModal: $('storyModal'),
    closeStoryModalBtn: $('closeStoryModalBtn'),
    storyStylePicker: $('storyStylePicker'),
    storyThemePicker: $('storyThemePicker'),
    storyAuthorInput: $('storyAuthorInput'),
    storyCanvas: $('storyCanvas'),
    downloadStoryPngBtn: $('downloadStoryPngBtn'),
    nativeShareStoryBtn: $('nativeShareStoryBtn'),

    authModal: $('authModal'),
    authModalTitle: $('authModalTitle'),
    closeAuthModalBtn: $('closeAuthModalBtn'),
    authMainPane: $('authMainPane'),
    authTabLogin: $('authTabLogin'),
    authTabRegister: $('authTabRegister'),
    authForm: $('authForm'),
    authEmailGroup: $('authEmailGroup'),
    authEmail: $('authEmail'),
    authUsername: $('authUsername'),
    authUserStatus: $('authUserStatus'),
    authDisplayGroup: $('authDisplayGroup'),
    authDisplayName: $('authDisplayName'),
    authAvatarGroup: $('authAvatarGroup'),
    authAvatarPicker: $('authAvatarPicker'),
    authPassword: $('authPassword'),
    authErr: $('authErr'),
    authNoAccountCta: $('authNoAccountCta'),
    authSwitchToRegBtn: $('authSwitchToRegBtn'),
    authSubmitBtn: $('authSubmitBtn'),
    openResetPaneBtn: $('openResetPaneBtn'),
    authResetPane: $('authResetPane'),
    forgotForm: $('forgotForm'),
    forgotEmail: $('forgotEmail'),
    forgotErr: $('forgotErr'),
    sendOtpBtn: $('sendOtpBtn'),
    resetForm: $('resetForm'),
    resetInfoMsg: $('resetInfoMsg'),
    resetOtp: $('resetOtp'),
    resetNewPass: $('resetNewPass'),
    resetErr: $('resetErr'),
    backToLoginBtn: $('backToLoginBtn'),
    authRecoveryPane: $('authRecoveryPane'),
    recoveryCodeBox: $('recoveryCodeBox'),
    doneRecoveryBtn: $('doneRecoveryBtn'),
    storyCustomColor: $('storyCustomColor'),
    storyCustomSwatch: $('storyCustomSwatch'),
    writeCustomColor: $('writeCustomColor'),
    writeCustomSwatch: $('writeCustomSwatch'),
    toast: $('toast')
  };

  function t(key) { return (I18N[lang] && I18N[lang][key]) || I18N.bn[key] || key; }
  function escHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const COVER_GRADIENTS = [
    'radial-gradient(circle at 82% 20%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #064e3b 0%, #059669 52%, #14b8a6 100%)',
    'radial-gradient(circle at 80% 22%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #1e1b4b 0%, #4338ca 52%, #8b5cf6 100%)',
    'radial-gradient(circle at 78% 24%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #881337 0%, #e11d48 52%, #fb7185 100%)',
    'radial-gradient(circle at 82% 20%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #0c4a6e 0%, #0284c7 52%, #38bdf8 100%)',
    'radial-gradient(circle at 80% 25%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #78350f 0%, #d97706 52%, #f59e0b 100%)',
    'radial-gradient(circle at 82% 22%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #4a044e 0%, #a21caf 52%, #e879f9 100%)',
    'radial-gradient(circle at 78% 20%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #134e4a 0%, #0d9488 52%, #2dd4bf 100%)',
    'radial-gradient(circle at 82% 22%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #1e3a8a 0%, #2563eb 52%, #60a5fa 100%)',
    'radial-gradient(circle at 80% 24%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #7c2d12 0%, #ea580c 52%, #fb923c 100%)',
    'radial-gradient(circle at 82% 20%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #3b0764 0%, #7e22ce 52%, #c084fc 100%)',
    'radial-gradient(circle at 78% 22%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #14532d 0%, #16a34a 52%, #4ade80 100%)',
    'radial-gradient(circle at 80% 20%, rgba(255,255,255,0.22), transparent 46%), linear-gradient(135deg, #0f172a 0%, #334155 52%, #64748b 100%)'
  ];
  function getUserCoverBg(coverUrl, username) {
    if (coverUrl && String(coverUrl).startsWith('/avatars/')) return `url("${coverUrl}")`;
    const key = String(username || 'user').toLowerCase();
    let h = 2166136261;
    for (let i = 0; i < key.length; i += 1) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return COVER_GRADIENTS[h % COVER_GRADIENTS.length];
  }

  function avatarSvg(kind) {
    if (typeof kind === 'string' && (kind.startsWith('/avatars/') || kind.startsWith('data:image/'))) {
      return `<img src="${escHtml(kind)}" alt="Avatar" class="avatar-photo" loading="lazy" decoding="async" />`;
    }
    return `<svg viewBox="0 0 40 40" aria-hidden="true"><use href="#${kind === 'girl' ? 'ico-avatar-girl' : 'ico-avatar-boy'}"></use></svg>`;
  }

  let toastTimer = null;
  function showToast(msg) {
    if (!el.toast) return;
    clearTimeout(toastTimer);
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 2400);
  }

  // ============================================================
  // PWA INSTALL LOGIC (Ultra-Light, Native 1-Click + iOS Fallback)
  // ============================================================
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isStandalone || localStorage.getItem('mk_pwa_dismissed') === '1') {
    if (el.pwaBanner) el.pwaBanner.classList.add('hidden');
  }
  if (isStandalone && el.installAppBtn) el.installAppBtn.classList.add('hidden');

  function activateInstallPrompt(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    deferredInstallPrompt = e;
    window.__pwaPrompt = e;
    if (el.installAppBtn) el.installAppBtn.classList.remove('hidden');
    if (el.pwaBanner && localStorage.getItem('mk_pwa_dismissed') !== '1') el.pwaBanner.classList.remove('hidden');
  }
  if (deferredInstallPrompt && !isStandalone) activateInstallPrompt(deferredInstallPrompt);
  window.addEventListener('beforeinstallprompt', activateInstallPrompt);

  function reportAppInstallOnce() {
    if (localStorage.getItem('mk_pwa_installed_logged') === '1') return;
    localStorage.setItem('mk_pwa_installed_logged', '1');
    fetch('/api/track/app-install', { method: 'POST' }).catch(() => {});
  }

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    window.__pwaPrompt = null;
    if (el.installAppBtn) el.installAppBtn.classList.add('hidden');
    if (el.pwaBanner) el.pwaBanner.classList.add('hidden');
    reportAppInstallOnce();
    showToast(lang === 'bn' ? 'Two Strangers+ অ্যাপ ইনস্টল হয়েছে!' : 'Two Strangers+ installed!');
  });
  if (isStandalone) reportAppInstallOnce();

  function syncModalScrollLock() {
    const anyOpen = [el.writeModal, el.detailModal, el.storyModal, el.authModal, el.iosInstallModal, el.unfriendModal, el.publicProfileModal, el.notifModal]
      .some((m) => m && !m.classList.contains('hidden'));
    document.body.classList.toggle('modal-open', anyOpen);
  }
  let modalStackZ = 78;
  function showModal(m) {
    if (m) {
      modalStackZ += 1;
      m.style.zIndex = String(modalStackZ);
      m.classList.remove('hidden');
      const b = m.querySelector('.modal-body');
      if (b) b.scrollTop = 0;
      syncModalScrollLock();
    }
  }
  function hideModal(m) { if (m) { m.classList.add('hidden'); syncModalScrollLock(); } }

  async function triggerInstallApp() {
    const promptEvt = deferredInstallPrompt || window.__pwaPrompt;
    if (promptEvt) {
      promptEvt.prompt();
      try { await promptEvt.userChoice; } catch {}
      deferredInstallPrompt = null;
      window.__pwaPrompt = null;
      return;
    }
    showModal(el.iosInstallModal);
  }

  if (el.installAppBtn) el.installAppBtn.addEventListener('click', triggerInstallApp);
  if (el.pwaBannerInstallBtn) el.pwaBannerInstallBtn.addEventListener('click', triggerInstallApp);
  if (el.pwaBannerCloseBtn) {
    el.pwaBannerCloseBtn.addEventListener('click', () => {
      localStorage.setItem('mk_pwa_dismissed', '1');
      if (el.pwaBanner) el.pwaBanner.classList.add('hidden');
    });
  }
  if (el.closeIosModalBtn) el.closeIosModalBtn.addEventListener('click', () => hideModal(el.iosInstallModal));
  if (el.okIosModalBtn) el.okIosModalBtn.addEventListener('click', () => hideModal(el.iosInstallModal));
  if (el.iosInstallModal) el.iosInstallModal.addEventListener('click', (e) => { if (e.target === el.iosInstallModal) hideModal(el.iosInstallModal); });

  // ============================================================
  // VIEW SWITCHER (Wall / Chat / Friends)
  // ============================================================
  function switchView(view) {
    activeView = view;
    document.body.classList.toggle('in-chat-view', view === 'chat');
    if (el.wallView) el.wallView.classList.toggle('hidden', view !== 'wall');
    if (el.chatView) el.chatView.classList.toggle('hidden', view !== 'chat');
    if (el.friendsView) el.friendsView.classList.toggle('hidden', view !== 'friends');
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-view') === view);
    });
    if (view === 'friends' && currentUser) {
      if (socket.connected) socket.emit('check_friends_online', { usernames: (currentUser.friends || []).map((f) => f.username) });
      loadDmInbox();
      loadMyPosts();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  document.querySelectorAll('[data-view]').forEach((b) => {
    b.addEventListener('click', () => switchView(b.getAttribute('data-view')));
  });
  if (el.brandHomeLink) {
    el.brandHomeLink.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('wall');
    });
  }

  function applyTheme(mode) {
    themeMode = mode === 'dark' ? 'dark' : 'light';
    localStorage.setItem('mk_theme', themeMode);
    document.documentElement.setAttribute('data-theme', themeMode);
    if (el.metaThemeColor) el.metaThemeColor.setAttribute('content', themeMode === 'dark' ? '#0a0a0a' : '#ffffff');
    if (el.moonIcon) el.moonIcon.classList.toggle('hidden', themeMode === 'dark');
    if (el.sunIcon) el.sunIcon.classList.toggle('hidden', themeMode === 'light');
  }

  function applyLanguage() {
    document.documentElement.lang = lang;
    localStorage.setItem('mk_lang', lang);
    if (el.langToggleBtn) el.langToggleBtn.textContent = lang === 'bn' ? 'EN' : 'বাংলা';
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const k = node.getAttribute('data-i18n');
      if (k) node.textContent = t(k);
    });
    if (el.searchInput) el.searchInput.placeholder = lang === 'bn' ? 'গল্প, টপিক বা মানুষের নাম খুঁজুন...' : 'Search stories or people...';
    if (el.chatMsgInput) el.chatMsgInput.placeholder = lang === 'bn' ? 'মেসেজ লিখুন...' : 'Type a message...';
    if (el.chatInterestInput) el.chatInterestInput.placeholder = lang === 'bn' ? 'টপিক লিখে Enter চাপুন (যেমন: music)...' : 'Type a topic + Enter (e.g. music)...';
    renderFeed();
    if (activeDetailPost) renderDetailModal(activeDetailPost);
  }

  function formatRelativeTime(ts) {
    const sec = Math.max(1, Math.floor((Date.now() - (ts || Date.now())) / 1000));
    if (lang === 'bn') {
      if (sec < 60) return 'এইমাত্র';
      const min = Math.floor(sec / 60);
      if (min < 60) return `${min} মি. আগে`;
      const hr = Math.floor(min / 60);
      if (hr < 24) return `${hr} ঘণ্টা আগে`;
      return `${Math.floor(hr / 24)} দিন আগে`;
    }
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
  }

  // ============================================================
  // CONFESSION WALL FEED, REACTIONS & COMMENTS
  // ============================================================
  const REACT_ICON_MAP = { heart: 'ico-heart', hug: 'ico-hug', insight: 'ico-spark', wow: 'ico-wow' };

  function syncPostReactionButtons(postId, reactions, popType = null) {
    if (!postId || !reactions) return;
    const rows = document.querySelectorAll(`.react-row[data-post-id="${CSS.escape(postId)}"]`);
    rows.forEach((row) => {
      Object.keys(REACT_ICON_MAP).forEach((k) => {
        const btn = row.querySelector(`.react-btn[data-react-type="${k}"]`);
        if (!btn) return;
        const isAct = Boolean(myReactions[`${postId}:${k}`]);
        btn.classList.toggle('reacted', isAct);
        const useEl = btn.querySelector('svg use');
        if (useEl) useEl.setAttribute('href', `#${isAct ? `${REACT_ICON_MAP[k]}-fill` : REACT_ICON_MAP[k]}`);
        const strong = btn.querySelector('strong');
        if (strong) strong.textContent = String(reactions[k] || 0);
        if (popType && k === popType && isAct) {
          btn.classList.remove('react-pop');
          void btn.offsetWidth;
          btn.classList.add('react-pop');
          setTimeout(() => btn.classList.remove('react-pop'), 340);
        }
      });
    });
  }

  function buildReactionsBar(post) {
    const row = document.createElement('div');
    row.className = 'react-row';
    row.dataset.postId = post.id;
    const defs = [
      { key: 'heart', icon: 'ico-heart', label: t('reactHeart') },
      { key: 'hug', icon: 'ico-hug', label: t('reactHug') },
      { key: 'insight', icon: 'ico-spark', label: t('reactInsight') },
      { key: 'wow', icon: 'ico-wow', label: t('reactWow') }
    ];
    defs.forEach((d) => {
      const rKey = `${post.id}:${d.key}`;
      const isActive = Boolean(myReactions[rKey]);
      const btn = document.createElement('button');
      const count = (post.reactions && post.reactions[d.key]) || 0;
      btn.type = 'button';
      btn.className = `react-btn react-${d.key}${isActive ? ' reacted' : ''}`;
      btn.dataset.reactType = d.key;
      btn.title = d.label;
      btn.innerHTML = `<svg class="btn-ico" aria-hidden="true"><use href="#${isActive ? `${d.icon}-fill` : d.icon}"></use></svg><span class="react-lbl">${d.label}</span><strong>${count}</strong>`;
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const wasActive = Boolean(myReactions[rKey]);
        const delta = wasActive ? -1 : 1;
        if (wasActive) delete myReactions[rKey];
        else { myReactions[rKey] = true; playUiSound('react'); }
        localStorage.setItem('mk_reacts', JSON.stringify(myReactions));
        if (!post.reactions) post.reactions = { heart: 0, hug: 0, insight: 0, wow: 0 };
        post.reactions[d.key] = Math.max(0, (post.reactions[d.key] || 0) + delta);
        const inFeed = loadedPosts.find((x) => x.id === post.id);
        if (inFeed) inFeed.reactions = { ...post.reactions };
        const inMine = myPostsCache.find((x) => x.id === post.id);
        if (inMine) inMine.reactions = { ...post.reactions };
        if (activeDetailPost && activeDetailPost.id === post.id) activeDetailPost.reactions = { ...post.reactions };
        // Update ONLY reaction buttons in-place & bounce ONLY the clicked reaction!
        syncPostReactionButtons(post.id, post.reactions, delta > 0 ? d.key : null);
        try {
          const res = await fetch(`/api/posts/${encodeURIComponent(post.id)}/react`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: d.key, delta })
          });
          const data = await res.json();
          if (data && data.ok && data.reactions) {
            post.reactions = data.reactions;
            if (inFeed) inFeed.reactions = { ...data.reactions };
            if (inMine) inMine.reactions = { ...data.reactions };
            if (activeDetailPost && activeDetailPost.id === post.id) activeDetailPost.reactions = { ...data.reactions };
            syncPostReactionButtons(post.id, data.reactions, null);
          }
        } catch {}
      });
      row.appendChild(btn);
    });
    return row;
  }

  const FB_COLOR_THEMES = new Set(['emerald', 'ocean', 'indigo', 'crimson', 'amber', 'slate']);

  function isLightHex(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
  }

  function createPostCard(post) {
    const card = document.createElement('article');
    const rawTheme = String(post.theme || 'none').toLowerCase();
    const isHex = /^#[0-9a-f]{6}$/i.test(rawTheme);
    const isFbColor = FB_COLOR_THEMES.has(rawTheme) || isHex;
    card.className = `post-card${post.isAdminPost ? ' is-admin-post' : ''}`;
    card.dataset.postId = post.id;
    const top = document.createElement('div');
    top.className = 'card-top';

    const authorLine = document.createElement('div');
    const isAdminPost = Boolean(post.isAdminPost);
    const isMemberPost = !isAdminPost && Boolean(post.isVerifiedAuthor && post.authorUsername);
    authorLine.className = `card-author-line${isMemberPost ? ' is-clickable' : ''}`;
    const rawAuthorName = post.authorTag || 'নামহীন';
    const initBadge = document.createElement('span');
    if (isAdminPost) {
      initBadge.className = 'author-init is-admin-av';
      initBadge.innerHTML = '<img src="/favicon.svg" alt="Admin" style="width:22px;height:22px;display:block;" />';
    } else if (isMemberPost) {
      initBadge.className = 'author-init is-member-av';
      initBadge.innerHTML = avatarSvg(post.authorAvatar || 'boy');
    } else {
      initBadge.className = `author-init av-tone-${post.category || 'secret'}`;
      initBadge.textContent = Array.from(rawAuthorName.trim())[0] || 'ন';
    }
    const authorStack = document.createElement('div');
    authorStack.className = 'card-author-stack';
    const author = document.createElement('span');
    author.className = 'card-author';
    if (isAdminPost) {
      const admPill = document.createElement('span');
      admPill.className = 'admin-official-pill';
      admPill.style.marginLeft = '0';
      admPill.textContent = '★ ADMIN';
      author.appendChild(admPill);
    } else {
      author.textContent = rawAuthorName;
      if (isMemberPost) {
        const vdot = document.createElement('span');
        vdot.className = 'member-vdot';
        vdot.title = lang === 'bn' ? 'প্রোফাইল দেখুন ও বন্ধু করুন' : 'View profile & add friend';
        vdot.textContent = '✓';
        author.appendChild(vdot);
        authorLine.title = lang === 'bn' ? 'প্রোফাইল দেখুন' : 'View profile';
        authorLine.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openPublicProfile(post.authorUsername);
        });
      }
    }
    const time = document.createElement('span');
    time.className = 'card-time';
    time.dataset.ts = String(post.createdAt || Date.now());
    time.textContent = formatRelativeTime(post.createdAt);
    authorStack.appendChild(author);
    authorStack.appendChild(time);
    authorLine.appendChild(initBadge);
    authorLine.appendChild(authorStack);

    const badges = document.createElement('div');
    badges.className = 'card-badges';
    if (post.pinned) {
      const pin = document.createElement('span');
      pin.className = 'pin-badge';
      pin.innerHTML = `<svg width="12" height="12" aria-hidden="true"><use href="#ico-pin"></use></svg><span>${t('pinned')}</span>`;
      badges.appendChild(pin);
    }
    if (post.category && CAT_LABELS[lang] && CAT_LABELS[lang][post.category]) {
      const cat = document.createElement('button');
      cat.type = 'button';
      cat.className = `cat-badge cat-${post.category}`;
      cat.textContent = CAT_LABELS[lang][post.category];
      cat.title = lang === 'bn' ? 'এই ক্যাটাগরি দেখুন' : 'Filter by category';
      cat.addEventListener('click', (ev) => {
        ev.stopPropagation();
        activeCat = post.category;
        document.querySelectorAll('.cat-pill').forEach((b) => b.classList.toggle('active', b.getAttribute('data-cat') === activeCat));
        fetchPosts(true);
      });
      badges.appendChild(cat);
    }

    top.appendChild(authorLine);
    top.appendChild(badges);
    card.appendChild(top);

    const clickArea = document.createElement('div');
    clickArea.className = isFbColor
      ? `colored-post-box ${isHex ? '' : `bg-${rawTheme}`}`
      : 'card-click-area';
    if (isHex) {
      clickArea.style.background = rawTheme;
      clickArea.style.color = isLightHex(rawTheme) ? '#09090b' : '#ffffff';
    }
    if (post.title) {
      const h = document.createElement('h2');
      h.className = 'card-title';
      h.textContent = post.title;
      h.addEventListener('click', () => openPostDetail(post.id));
      clickArea.appendChild(h);
    }
    const p = document.createElement('p');
    p.className = 'card-body clamped';
    p.textContent = post.body;
    p.addEventListener('click', () => openPostDetail(post.id));
    clickArea.appendChild(p);

    // Only show "আরও পড়ুন / Read more" when the paragraph ACTUALLY overflows the 4-line clamp!
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'read-more-btn hidden';
    moreBtn.textContent = lang === 'bn' ? 'আরও পড়ুন' : 'Read more';
    moreBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nowClamped = p.classList.toggle('clamped');
      card.classList.toggle('is-expanded', !nowClamped);
      moreBtn.textContent = nowClamped
        ? (lang === 'bn' ? 'আরও পড়ুন' : 'Read more')
        : (lang === 'bn' ? 'সংক্ষিপ্ত করুন' : 'Show less');
    });
    clickArea.appendChild(moreBtn);
    requestAnimationFrame(() => {
      if (p.scrollHeight > p.clientHeight + 2) {
        moreBtn.classList.remove('hidden');
      }
    });
    card.appendChild(clickArea);

    card.appendChild(buildReactionsBar(post));

    const actions = document.createElement('div');
    actions.className = 'card-foot';
    const left = document.createElement('div');
    left.className = 'card-foot-left';
    const cmtBtn = document.createElement('button');
    cmtBtn.type = 'button'; cmtBtn.className = 'card-act-btn'; cmtBtn.dataset.cmtCount = '1';
    cmtBtn.innerHTML = `<svg class="btn-ico" aria-hidden="true"><use href="#ico-comment"></use></svg><span class="cmt-lbl">${t('commentsLabel')} (${post.commentCount || 0})</span>`;
    cmtBtn.addEventListener('click', () => openPostDetail(post.id));
    left.appendChild(cmtBtn);

    if (isOwnPost(post)) {
      const viewPill = document.createElement('span');
      viewPill.className = 'post-views-pill';
      viewPill.title = lang === 'bn' ? 'শুধু আপনি দেখতে পাবেন — কতজন আপনার পোস্টটি দেখেছে' : 'Only visible to you — total views';
      viewPill.innerHTML = `<svg class="btn-ico" aria-hidden="true"><use href="#ico-eye"></use></svg><span>${formatViewCount(post.views)}</span>`;
      left.appendChild(viewPill);
    }

    const right = document.createElement('div');
    right.className = 'card-foot-right';
    const storyBtn = document.createElement('button');
    storyBtn.type = 'button'; storyBtn.className = 'card-act-btn story-cta';
    storyBtn.innerHTML = `<svg class="btn-ico" aria-hidden="true"><use href="#ico-story"></use></svg><span>${t('shareStory')}</span>`;
    storyBtn.addEventListener('click', () => openStoryCardModal(post));

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button'; copyBtn.className = 'card-act-btn icon-round'; copyBtn.title = 'Copy link';
    copyBtn.innerHTML = `<svg class="btn-ico" aria-hidden="true"><use href="#ico-link"></use></svg>`;
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(`${location.origin}/post/${encodeURIComponent(post.id)}`).catch(() => {});
      showToast(t('copied'));
    });

    const repBtn = document.createElement('button');
    repBtn.type = 'button'; repBtn.className = 'card-act-btn icon-round'; repBtn.title = lang === 'bn' ? 'রিপোর্ট করুন' : 'Report';
    repBtn.innerHTML = `<svg class="btn-ico" aria-hidden="true"><use href="#ico-flag"></use></svg>`;
    repBtn.addEventListener('click', async () => {
      try { await fetch(`/api/posts/${encodeURIComponent(post.id)}/report`, { method: 'POST' }); showToast(t('reported')); } catch {}
    });

    const hideBtn = document.createElement('button');
    hideBtn.type = 'button'; hideBtn.className = 'card-act-btn icon-round'; hideBtn.title = lang === 'bn' ? 'এই পোস্ট লুকান' : 'Hide this post';
    hideBtn.textContent = '✕';
    hideBtn.style.fontSize = '0.78rem';
    hideBtn.style.fontWeight = '700';
    hideBtn.addEventListener('click', () => {
      hidePostLocally(post.id);
      card.remove();
      loadedPosts = loadedPosts.filter((p) => p && p.id !== post.id);
      showToast(lang === 'bn' ? 'পোস্টটি আপনার ফিড থেকে লুকানো হয়েছে।' : 'Post hidden from your feed.');
    });

    right.appendChild(storyBtn); right.appendChild(copyBtn); right.appendChild(repBtn); right.appendChild(hideBtn);
    actions.appendChild(left); actions.appendChild(right); card.appendChild(actions);
    return card;
  }

  const HIDDEN_POSTS_KEY = 'mk_hidden_posts_v1';
  let hiddenPostsSet = new Set();
  try {
    const rawH = JSON.parse(localStorage.getItem(HIDDEN_POSTS_KEY) || '[]');
    if (Array.isArray(rawH)) hiddenPostsSet = new Set(rawH.slice(-300));
  } catch {}
  function hidePostLocally(id) {
    if (!id) return;
    hiddenPostsSet.add(id);
    try { localStorage.setItem(HIDDEN_POSTS_KEY, JSON.stringify(Array.from(hiddenPostsSet).slice(-300))); } catch {}
  }

  let feedFetchedOnce = false;
  function renderFeed() {
    if (!el.feedGrid) return;
    el.feedGrid.innerHTML = '';
    if (!loadedPosts.length) {
      if (!feedFetchedOnce) {
        // Still loading: show smooth skeleton cards instead of "no posts" message
        if (el.emptyState) el.emptyState.classList.add('hidden');
        for (let i = 0; i < 3; i += 1) {
          const sk = document.createElement('div');
          sk.className = 'post-card feed-skeleton';
          sk.innerHTML = '<div class="sk-row"><span class="sk-av"></span><span class="sk-line sk-w40"></span></div><span class="sk-line sk-w90"></span><span class="sk-line sk-w75"></span><span class="sk-line sk-w55"></span>';
          el.feedGrid.appendChild(sk);
        }
        return;
      }
      if (el.emptyState) el.emptyState.classList.toggle('hidden', matchedPeople.length > 0);
      return;
    }
    if (el.emptyState) el.emptyState.classList.add('hidden');
    loadedPosts.forEach((p) => {
      if (hiddenPostsSet.has(p.id)) return;
      if (isAuthorBlocked(p.authorUsername || p.ownerUsername)) return;
      const card = createPostCard(p);
      el.feedGrid.appendChild(card);
      if (postViewObserver) postViewObserver.observe(card);
    });
  }

  const FEED_CACHE_KEY = 'mk_feed_cache_v5';
  const SEEN_POSTS_KEY = 'mk_seen_posts_v2';
  let sessionFeedSeed = Math.floor(Math.random() * 900000) + 100000;
  let seenPostsHistory = [];
  try {
    const rawSeen = JSON.parse(localStorage.getItem(SEEN_POSTS_KEY) || '[]');
    if (Array.isArray(rawSeen)) seenPostsHistory = rawSeen.filter(Boolean).slice(0, 200);
  } catch {}
  let seenSaveTimer = null;
  function markPostSeen(pid) {
    if (!pid) return;
    const idx = seenPostsHistory.indexOf(pid);
    if (idx === 0) return;
    if (idx > 0) seenPostsHistory.splice(idx, 1);
    seenPostsHistory.unshift(pid);
    if (seenPostsHistory.length > 200) seenPostsHistory.length = 200;
    if (!seenSaveTimer) {
      seenSaveTimer = setTimeout(() => {
        seenSaveTimer = null;
        try { localStorage.setItem(SEEN_POSTS_KEY, JSON.stringify(seenPostsHistory)); } catch {}
      }, 600);
    }
  }
  let feedSnapshotSeen = [];
  let isFetchingPosts = false;
  let hasMorePosts = false;

  async function fetchPosts(reset = true) {
    if (isFetchingPosts && !reset) return;
    isFetchingPosts = true;
    if (reset) {
      currentPage = 1;
      sessionFeedSeed = Math.floor(Math.random() * 900000) + 100000;
      feedSnapshotSeen = seenPostsHistory.slice(0, 180);
    }
    const isDefaultFeed = reset && activeTab === 'trending' && activeCat === 'all' && !searchQuery;
    const params = new URLSearchParams({
      tab: activeTab,
      category: activeCat,
      q: searchQuery,
      page: String(currentPage),
      limit: '12'
    });
    const fetchHeaders = {};
    if (authToken) fetchHeaders.Authorization = `Bearer ${authToken}`;
    if (activeTab === 'trending' || activeTab === 'advice') {
      params.set('seed', String(sessionFeedSeed));
      if (feedSnapshotSeen.length) fetchHeaders['X-Seen-Posts'] = feedSnapshotSeen.join(',');
    }
    try {
      const res = await fetch(`/api/posts?${params.toString()}`, { cache: 'no-store', headers: fetchHeaders });
      const data = await res.json();
      if (!data || !data.ok) return;
      feedFetchedOnce = true;
      if (reset) {
        loadedPosts = data.posts;
      } else {
        const seen = new Set(loadedPosts.map((x) => x.id));
        loadedPosts = [...loadedPosts, ...data.posts.filter((x) => !seen.has(x.id))];
      }
      hasMorePosts = Boolean(data.hasMore);
      if (isDefaultFeed && Array.isArray(data.posts) && data.posts.length) {
        try {
          localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(data.posts));
        } catch {}
      }
      renderFeed();
      if (el.loadMoreBtn) el.loadMoreBtn.classList.toggle('hidden', !hasMorePosts);
    } catch {} finally {
      isFetchingPosts = false;
    }
  }

  function renderDetailReactions(post) {
    if (!el.detailReactions) return;
    el.detailReactions.innerHTML = '';
    el.detailReactions.appendChild(buildReactionsBar(post));
  }

  function setReplyTarget(comment) {
    activeReplyParentId = comment.id;
    activeReplyToName = comment.authorTag || 'নামহীন';
    if (el.replyIndicatorText) {
      el.replyIndicatorText.textContent = lang === 'bn'
        ? `রিপ্লাই দিচ্ছেন: ${activeReplyToName}`
        : `Replying to ${activeReplyToName}`;
    }
    if (el.replyIndicatorBar) el.replyIndicatorBar.classList.remove('hidden');
    if (el.commentBodyInput) el.commentBodyInput.focus();
  }

  function clearReplyTarget() {
    activeReplyParentId = null;
    activeReplyToName = '';
    if (el.replyIndicatorBar) el.replyIndicatorBar.classList.add('hidden');
  }
  if (el.cancelReplyBtn) el.cancelReplyBtn.addEventListener('click', clearReplyTarget);

  const CMT_VOTES_KEY = 'mk_cmt_votes_v1';
  let myCommentVotes = {};
  try {
    myCommentVotes = JSON.parse(localStorage.getItem(CMT_VOTES_KEY) || '{}') || {};
  } catch { myCommentVotes = {}; }
  function saveMyCommentVotes() {
    try { localStorage.setItem(CMT_VOTES_KEY, JSON.stringify(myCommentVotes)); } catch {}
  }

  function buildCommentNode(c) {
    const box = document.createElement('div');
    box.className = 'comment-item';
    box.dataset.commentId = c.id;

    const head = document.createElement('div');
    head.className = 'comment-head';
    const isAdminCmt = Boolean(c.isAdminComment);
    const isMemberCmt = !isAdminCmt && Boolean(c.isVerifiedAuthor && c.authorUsername);
    const authorWrap = document.createElement('div');
    authorWrap.className = `comment-author-wrap${isMemberCmt ? ' is-clickable' : ''}`;
    if (isAdminCmt) {
      const av = document.createElement('span');
      av.className = 'comment-av-sm';
      av.innerHTML = '<img src="/favicon.svg" alt="Admin" style="width:18px;height:18px;display:block;" />';
      authorWrap.appendChild(av);
    } else if (isMemberCmt) {
      const av = document.createElement('span');
      av.className = 'comment-av-sm';
      av.innerHTML = avatarSvg(c.authorAvatar || 'boy');
      authorWrap.appendChild(av);
    }
    const nameEl = document.createElement('span');
    nameEl.className = 'comment-author-name';
    if (isAdminCmt) {
      const admPill = document.createElement('span');
      admPill.className = 'admin-official-pill';
      admPill.style.marginLeft = '0';
      admPill.textContent = '★ ADMIN';
      nameEl.appendChild(admPill);
    } else {
      nameEl.textContent = c.authorTag || 'নামহীন';
    }
    if (isMemberCmt) {
      const vdot = document.createElement('span');
      vdot.className = 'member-vdot';
      vdot.textContent = '✓';
      nameEl.appendChild(vdot);
      authorWrap.title = lang === 'bn' ? 'প্রোফাইল দেখুন ও মেসেজ করুন' : 'View profile & message';
      authorWrap.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openPublicProfile(c.authorUsername);
      });
    }
    authorWrap.appendChild(nameEl);

    const timeEl = document.createElement('span');
    timeEl.className = 'comment-time';
    timeEl.dataset.ts = String(c.createdAt || Date.now());
    timeEl.textContent = formatRelativeTime(c.createdAt);
    head.appendChild(authorWrap);
    head.appendChild(timeEl);

    const txt = document.createElement('div');
    txt.className = 'comment-body';
    if (c.replyTo) {
      const mention = document.createElement('span');
      mention.className = 'reply-mention';
      mention.textContent = `@${c.replyTo}`;
      txt.appendChild(mention);
    }
    txt.appendChild(document.createTextNode(c.body));

    const foot = document.createElement('div');
    foot.className = 'comment-foot';

    const reactGroup = document.createElement('div');
    reactGroup.className = 'comment-react-group';
    const curVote = myCommentVotes[c.id] || '';

    const likeBtn = document.createElement('button');
    likeBtn.type = 'button';
    likeBtn.className = `comment-react-btn${curVote === 'like' ? ' is-liked' : ''}`;
    likeBtn.setAttribute('data-cmt-react', 'like');
    likeBtn.setAttribute('aria-label', 'Like');
    likeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg><span class="cmt-like-cnt">${Number(c.likes) || 0}</span>`;

    const dislikeBtn = document.createElement('button');
    dislikeBtn.type = 'button';
    dislikeBtn.className = `comment-react-btn${curVote === 'dislike' ? ' is-disliked' : ''}`;
    dislikeBtn.setAttribute('data-cmt-react', 'dislike');
    dislikeBtn.setAttribute('aria-label', 'Dislike');
    dislikeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg><span class="cmt-dislike-cnt">${Number(c.dislikes) || 0}</span>`;

    async function handleCommentReact(kind) {
      if (!activeDetailPost) return;
      const prev = myCommentVotes[c.id] || '';
      const next = prev === kind ? 'none' : kind;
      if (next === 'none') delete myCommentVotes[c.id];
      else myCommentVotes[c.id] = next;
      saveMyCommentVotes();

      c.likes = Math.max(0, (Number(c.likes) || 0) + (prev === 'like' ? -1 : 0) + (next === 'like' ? 1 : 0));
      c.dislikes = Math.max(0, (Number(c.dislikes) || 0) + (prev === 'dislike' ? -1 : 0) + (next === 'dislike' ? 1 : 0));
      likeBtn.classList.toggle('is-liked', next === 'like');
      dislikeBtn.classList.toggle('is-disliked', next === 'dislike');
      const lSpan = likeBtn.querySelector('.cmt-like-cnt');
      const dSpan = dislikeBtn.querySelector('.cmt-dislike-cnt');
      if (lSpan) lSpan.textContent = String(c.likes);
      if (dSpan) dSpan.textContent = String(c.dislikes);

      try {
        const res = await fetch(`/api/posts/${encodeURIComponent(activeDetailPost.id)}/comments/${encodeURIComponent(c.id)}/react`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: next, prev })
        });
        const data = await res.json();
        if (res.ok && data && data.ok) {
          c.likes = Number(data.likes) || 0;
          c.dislikes = Number(data.dislikes) || 0;
          if (lSpan) lSpan.textContent = String(c.likes);
          if (dSpan) dSpan.textContent = String(c.dislikes);
        }
      } catch {}
    }

    likeBtn.addEventListener('click', () => handleCommentReact('like'));
    dislikeBtn.addEventListener('click', () => handleCommentReact('dislike'));
    reactGroup.appendChild(likeBtn);
    reactGroup.appendChild(dislikeBtn);

    const repBtn = document.createElement('button');
    repBtn.type = 'button';
    repBtn.className = 'comment-reply-btn';
    repBtn.textContent = lang === 'bn' ? 'রিপ্লাই' : 'Reply';
    repBtn.addEventListener('click', () => {
      if (!activeDetailPost || !el.commentsList) return;
      const existing = box.querySelector('.inline-reply-box');
      if (existing) { existing.remove(); return; }
      el.commentsList.querySelectorAll('.inline-reply-box').forEach((n) => n.remove());
      const wrap = document.createElement('form');
      wrap.className = 'inline-reply-box';
      wrap.autocomplete = 'off';
      const targetName = c.authorTag || 'নামহীন';
      wrap.innerHTML = `
        <div class="inline-reply-head">
          <span>${lang === 'bn' ? `রিপ্লাই দিচ্ছেন: ${escHtml(targetName)}` : `Replying to ${escHtml(targetName)}`}</span>
          <button type="button" class="reply-cancel-btn" aria-label="Cancel">&times;</button>
        </div>
        <div class="inline-reply-row">
          <input type="text" class="inline-reply-input" minlength="2" required placeholder="${lang === 'bn' ? 'এখানেই রিপ্লাই লিখুন...' : 'Write a reply...'}" />
          <button type="submit" class="btn-primary sm">${lang === 'bn' ? 'পাঠান' : 'Send'}</button>
        </div>`;
      const cancelBtn = wrap.querySelector('.reply-cancel-btn');
      const inp = wrap.querySelector('.inline-reply-input');
      const sendBtn = wrap.querySelector('button[type="submit"]');
      cancelBtn.addEventListener('click', () => wrap.remove());
      wrap.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const text = inp.value.trim();
        if (text.length < 2 || sendBtn.disabled) return;
        sendBtn.disabled = true;
        try {
          const headers = { 'Content-Type': 'application/json' };
          if (authToken) headers.Authorization = `Bearer ${authToken}`;
          try { const ap = localStorage.getItem('mk_admin_pin'); if (ap) headers['x-admin-pin'] = ap; } catch {}
          const res = await fetch(`/api/posts/${encodeURIComponent(activeDetailPost.id)}/comments`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ body: text, parentId: c.id })
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            showToast((data && data.error) || 'Failed');
            return;
          }
          wrap.remove();
          playUiSound('reply');
          if (data.pending) {
            showToast(lang === 'bn' ? 'আপনার মন্তব্যটি রিভিউয়ের জন্য জমা হয়েছে।' : 'Your reply has been submitted for review.');
            return;
          }
          rememberMyCommentId(data.comment && data.comment.id);
          if (!Array.isArray(activeDetailPost.comments)) activeDetailPost.comments = [];
          if (data.comment && !activeDetailPost.comments.some((x) => x.id === data.comment.id)) {
            activeDetailPost.comments.push(data.comment);
          }
          activeDetailPost.commentCount = data.commentCount;
          const inFeed = loadedPosts.find((p) => p.id === activeDetailPost.id);
          if (inFeed) {
            inFeed.commentCount = data.commentCount;
            if (Array.isArray(inFeed.comments) && data.comment && !inFeed.comments.some((x) => x.id === data.comment.id)) {
              inFeed.comments.push(data.comment);
            }
          }
          const bodyEl = el.detailModal ? el.detailModal.querySelector('.modal-body') : null;
          const prevScroll = bodyEl ? bodyEl.scrollTop : 0;
          renderDetailModal(activeDetailPost, false);
          if (bodyEl) bodyEl.scrollTop = prevScroll;
          const cardLbl = el.feedGrid && el.feedGrid.querySelector(`.post-card[data-post-id="${CSS.escape(activeDetailPost.id)}"] [data-cmt-count="1"] .cmt-lbl`);
          if (cardLbl) cardLbl.textContent = `${t('commentsLabel')} (${data.commentCount || 0})`;
          showToast(t('commented'));
        } catch {} finally {
          sendBtn.disabled = false;
        }
      });
      box.appendChild(wrap);
      inp.focus();
    });
    const footRight = document.createElement('div');
    footRight.className = 'comment-foot-right';
    const cmtRepBtn = document.createElement('button');
    cmtRepBtn.type = 'button';
    cmtRepBtn.className = 'comment-report-btn';
    cmtRepBtn.title = lang === 'bn' ? 'কমেন্ট রিপোর্ট করুন' : 'Report comment';
    cmtRepBtn.innerHTML = '<svg aria-hidden="true"><use href="#ico-flag"></use></svg>';
    cmtRepBtn.addEventListener('click', async () => {
      if (!activeDetailPost) return;
      try {
        await fetch(`/api/posts/${encodeURIComponent(activeDetailPost.id)}/comments/${encodeURIComponent(c.id)}/report`, { method: 'POST' });
        showToast(lang === 'bn' ? '🚩 কমেন্টটি রিপোর্ট করা হয়েছে—ধন্যবাদ!' : '🚩 Comment reported—thank you!');
      } catch {}
    });
    footRight.appendChild(cmtRepBtn);
    footRight.appendChild(repBtn);
    foot.appendChild(reactGroup);
    foot.appendChild(footRight);

    box.appendChild(head);
    box.appendChild(txt);
    box.appendChild(foot);
    return box;
  }

  function renderDetailModal(post, loadingComments = false) {
    activeDetailPost = post;
    const rawTheme = String(post.theme || 'none').toLowerCase();
    const isHex = /^#[0-9a-f]{6}$/i.test(rawTheme);
    const isFbColor = FB_COLOR_THEMES.has(rawTheme) || isHex;
    if (el.detailCatBadge) {
      const hasCat = Boolean(post.category && CAT_LABELS[lang] && CAT_LABELS[lang][post.category]);
      el.detailCatBadge.classList.toggle('hidden', !hasCat);
      if (hasCat) {
        el.detailCatBadge.className = `cat-badge cat-${post.category}`;
        el.detailCatBadge.textContent = CAT_LABELS[lang][post.category];
      }
    }
    if (el.detailStoryCard) {
      el.detailStoryCard.className = isFbColor
        ? `detail-story-surface colored-detail ${isHex ? '' : `bg-${rawTheme}`}`
        : 'detail-story-surface';
      el.detailStoryCard.style.borderLeft = '';
      if (isHex) {
        el.detailStoryCard.style.background = rawTheme;
        el.detailStoryCard.style.color = isLightHex(rawTheme) ? '#09090b' : '#ffffff';
      } else {
        el.detailStoryCard.style.background = '';
        el.detailStoryCard.style.color = '';
      }
    }
    if (el.detailTitle) { el.detailTitle.textContent = post.title || ''; el.detailTitle.classList.toggle('hidden', !post.title); }
    if (el.detailBody) el.detailBody.textContent = post.body;
    if (el.detailAuthor) el.detailAuthor.textContent = `— ${post.authorTag || 'নামহীন'}`;
    if (el.detailTime) {
      el.detailTime.dataset.ts = String(post.createdAt || Date.now());
      el.detailTime.textContent = formatRelativeTime(post.createdAt);
    }
    renderDetailReactions(post);
    const cmts = Array.isArray(post.comments) ? post.comments : [];
    const displayCount = Array.isArray(post.comments) ? cmts.length : (post.commentCount || 0);
    if (el.detailCommentCount) el.detailCommentCount.textContent = String(displayCount);
    if (el.commentsList) {
      el.commentsList.innerHTML = '';
      if (loadingComments) {
        const loading = document.createElement('p');
        loading.style.fontSize = '0.84rem';
        loading.style.color = 'var(--muted)';
        loading.textContent = lang === 'bn' ? 'পরামর্শ লোড হচ্ছে...' : 'Loading advice...';
        el.commentsList.appendChild(loading);
      } else if (!cmts.length) {
        const empty = document.createElement('p');
        empty.style.fontSize = '0.85rem'; empty.style.color = 'var(--muted)'; empty.textContent = t('noComments');
        el.commentsList.appendChild(empty);
      } else {
        const topLevel = [];
        const repliesByParent = new Map();
        cmts.forEach((c) => {
          if (c.parentId) {
            if (!repliesByParent.has(c.parentId)) repliesByParent.set(c.parentId, []);
            repliesByParent.get(c.parentId).push(c);
          } else {
            topLevel.push(c);
          }
        });
        const sortMode = (el.commentSortSelect && el.commentSortSelect.value) || 'newest';
        if (sortMode === 'newest') {
          topLevel.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        } else if (sortMode === 'relevant') {
          const scoreCmt = (c) => {
            const reps = (repliesByParent.get(c.id) || []).length;
            return ((Number(c.likes) || 0) * 2) + (reps * 3) - (Number(c.dislikes) || 0);
          };
          topLevel.sort((a, b) => (scoreCmt(b) - scoreCmt(a)) || ((b.createdAt || 0) - (a.createdAt || 0)));
        } else {
          topLevel.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        }
        topLevel.forEach((c) => {
          const thread = document.createElement('div');
          thread.className = 'comment-thread';
          thread.dataset.threadId = c.id;
          thread.appendChild(buildCommentNode(c));
          const reps = repliesByParent.get(c.id) || [];
          if (reps.length) {
            const repWrap = document.createElement('div');
            repWrap.className = 'comment-replies';
            reps.forEach((r) => repWrap.appendChild(buildCommentNode(r)));
            thread.appendChild(repWrap);
          }
          el.commentsList.appendChild(thread);
        });
      }
    }
  }

  if (el.commentSortSelect) {
    el.commentSortSelect.addEventListener('change', () => {
      if (activeDetailPost) renderDetailModal(activeDetailPost, false);
    });
  }

  // Surgically append a single new comment node WITHOUT clearing el.commentsList (preserves open inline reply inputs & typing!)
  function appendLiveCommentToDetailModal(comment, nextCount) {
    if (!comment || !el.commentsList) return;
    if (el.detailCommentCount && typeof nextCount === 'number') {
      el.detailCommentCount.textContent = String(nextCount);
    }
    if (el.commentsList.querySelector(`.comment-item[data-comment-id="${CSS.escape(comment.id)}"]`)) return;
    // Remove placeholder "no comments yet" paragraph if present
    Array.from(el.commentsList.children).forEach((ch) => {
      if (ch.tagName === 'P') ch.remove();
    });
    if (comment.parentId) {
      const parentThread = el.commentsList.querySelector(`.comment-thread[data-thread-id="${CSS.escape(comment.parentId)}"]`);
      if (parentThread) {
        let repWrap = parentThread.querySelector('.comment-replies');
        if (!repWrap) {
          repWrap = document.createElement('div');
          repWrap.className = 'comment-replies';
          parentThread.appendChild(repWrap);
        }
        repWrap.appendChild(buildCommentNode(comment));
        return;
      }
    }
    const thread = document.createElement('div');
    thread.className = 'comment-thread';
    thread.dataset.threadId = comment.id;
    thread.appendChild(buildCommentNode(comment));
    const sortMode = (el.commentSortSelect && el.commentSortSelect.value) || 'newest';
    if (sortMode === 'newest' && el.commentsList.firstChild) {
      el.commentsList.insertBefore(thread, el.commentsList.firstChild);
    } else {
      el.commentsList.appendChild(thread);
    }
  }

  async function openPostDetail(id) {
    clearReplyTarget();
    if (el.commentErrorMsg) el.commentErrorMsg.classList.add('hidden');
    const preview = loadedPosts.find((p) => p.id === id);
    if (preview) {
      const needsCmts = !Array.isArray(preview.comments) && (preview.commentCount || 0) > 0;
      renderDetailModal(preview, needsCmts);
      showModal(el.detailModal);
      try { history.replaceState(null, '', `/post/${encodeURIComponent(id)}`); } catch {}
    }
    try {
      const res = await fetch(`/api/posts/${encodeURIComponent(id)}`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        cache: 'no-store'
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return;
      if (preview) {
        preview.comments = data.post.comments;
        preview.commentCount = Array.isArray(data.post.comments) ? data.post.comments.length : preview.commentCount;
      }
      if (!preview) {
        renderDetailModal(data.post, false);
        showModal(el.detailModal);
        try { history.replaceState(null, '', `/post/${encodeURIComponent(id)}`); } catch {}
      } else if (activeDetailPost && activeDetailPost.id === id) {
        const bodyEl = el.detailModal ? el.detailModal.querySelector('.modal-body') : null;
        const prevScroll = bodyEl ? bodyEl.scrollTop : 0;
        renderDetailModal(data.post, false);
        if (bodyEl) bodyEl.scrollTop = prevScroll;
      }
    } catch {}
  }
  function closeDetailModal() {
    clearReplyTarget();
    hideModal(el.detailModal);
    activeDetailPost = null;
    try { if (location.pathname.startsWith('/post/')) history.replaceState(null, '', '/'); } catch {}
  }

  // ============================================================
  // STORY CARD STUDIO — 3 STYLES (9:16, 1:1, 4:5 Poster) + 6 THEMES
  // ============================================================
  const STORY_PALETTES = {
    none:    { bg1: '#f8f7f3', bg2: '#eae6dc', card: '#ffffff', ink: '#18181b', muted: '#64748b', accent: '#059669', pillBg: '#d1fae5' },
    paper:   { bg1: '#f8f7f3', bg2: '#eae6dc', card: '#ffffff', ink: '#18181b', muted: '#64748b', accent: '#059669', pillBg: '#d1fae5' },
    emerald: { bg1: '#065f46', bg2: '#059669', card: '#ffffff', ink: '#111827', muted: '#4b5563', accent: '#059669', pillBg: '#d1fae5', footerInk: '#ffffff', footerMuted: 'rgba(255,255,255,0.85)', isDarkBg: true },
    ocean:   { bg1: '#0f766e', bg2: '#0284c7', card: '#ffffff', ink: '#111827', muted: '#4b5563', accent: '#0284c7', pillBg: '#e0f2fe', footerInk: '#ffffff', footerMuted: 'rgba(255,255,255,0.85)', isDarkBg: true },
    indigo:  { bg1: '#312e81', bg2: '#4f46e5', card: '#ffffff', ink: '#111827', muted: '#4b5563', accent: '#4f46e5', pillBg: '#e0e7ff', footerInk: '#ffffff', footerMuted: 'rgba(255,255,255,0.85)', isDarkBg: true },
    crimson: { bg1: '#9f1239', bg2: '#e11d48', card: '#ffffff', ink: '#111827', muted: '#4b5563', accent: '#e11d48', pillBg: '#ffe4e6', footerInk: '#ffffff', footerMuted: 'rgba(255,255,255,0.85)', isDarkBg: true },
    amber:   { bg1: '#b45309', bg2: '#f59e0b', card: '#ffffff', ink: '#111827', muted: '#4b5563', accent: '#b45309', pillBg: '#fef3c7', footerInk: '#ffffff', footerMuted: 'rgba(255,255,255,0.88)', isDarkBg: true },
    slate:   { bg1: '#18181b', bg2: '#27272a', card: '#141418', ink: '#f8fafc', muted: '#a1a1aa', accent: '#10b981', pillBg: 'rgba(16,185,129,0.16)', footerInk: '#ffffff', footerMuted: 'rgba(255,255,255,0.75)', isDarkBg: true },
    warm:    { bg1: '#fdf4e3', bg2: '#f5dfc0', card: '#fffdf9', ink: '#2b2118', muted: '#7c5d43', accent: '#b45309', pillBg: '#fef3c7' },
    mint:    { bg1: '#e6f6f1', bg2: '#c5e8de', card: '#ffffff', ink: '#132c27', muted: '#3b6e64', accent: '#0f766e', pillBg: '#d8f3ec' },
    rose:    { bg1: '#fcebef', bg2: '#f6d2dc', card: '#ffffff', ink: '#361922', muted: '#8a4c60', accent: '#be185d', pillBg: '#fce7f3' },
    sky:   { bg1: '#e8f1ff', bg2: '#c8ddfe', card: '#ffffff', ink: '#172554', muted: '#475f96', accent: '#1d4ed8', pillBg: '#dbeafe' },
    night: { bg1: '#0f141e', bg2: '#1d2738', card: '#161e2c', ink: '#f8fafc', muted: '#94a3b8', accent: '#2dd4bf', pillBg: 'rgba(45,212,191,0.16)' }
  };

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const paragraphs = String(text || '').split(/\n+/);
    const lines = [];
    let truncated = false;
    for (let pi = 0; pi < paragraphs.length; pi++) {
      const words = paragraphs[pi].split(/\s+/).filter(Boolean);
      let cur = '';
      for (let wi = 0; wi < words.length; wi++) {
        const word = words[wi];
        const test = cur ? `${cur} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && cur) {
          lines.push(cur);
          cur = word;
          if (lines.length >= maxLines) { truncated = true; break; }
        } else {
          cur = test;
        }
      }
      if (truncated) break;
      if (cur) {
        if (lines.length < maxLines) lines.push(cur);
        else { truncated = true; break; }
      }
    }
    if (truncated && lines.length > 0) {
      lines[lines.length - 1] = lines[lines.length - 1].replace(/\s+\S*$/, '') + '…';
    }
    return lines;
  }

  function getStoryPalette(themeKey) {
    if (STORY_PALETTES[themeKey]) return STORY_PALETTES[themeKey];
    if (typeof themeKey === 'string' && /^#[0-9a-f]{6}$/i.test(themeKey)) {
      const r = parseInt(themeKey.slice(1, 3), 16);
      const g = parseInt(themeKey.slice(3, 5), 16);
      const b = parseInt(themeKey.slice(5, 7), 16);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const shade = (f) => `rgb(${Math.max(0, Math.min(255, Math.round(r * f)))},${Math.max(0, Math.min(255, Math.round(g * f)))},${Math.max(0, Math.min(255, Math.round(b * f)))})`;
      const isDark = lum < 0.55;
      return {
        bg1: themeKey,
        bg2: isDark ? shade(0.72) : shade(0.9),
        card: isDark ? '#141923' : '#ffffff',
        ink: isDark ? '#f8fafc' : '#111827',
        muted: isDark ? '#cbd5e1' : '#4b5563',
        accent: isDark ? '#2dd4bf' : shade(0.45),
        pillBg: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)',
        footerInk: isDark ? '#ffffff' : '#111827',
        footerMuted: isDark ? 'rgba(255,255,255,0.82)' : 'rgba(17,24,39,0.72)',
        isDarkBg: isDark
      };
    }
    return STORY_PALETTES.paper;
  }

  function drawBrandLogo(ctx, x, y, size) {
    ctx.save();
    const r = size * 0.24;
    drawRoundedRect(ctx, x, y, size, size, r);
    ctx.fillStyle = '#0f766e';
    ctx.fill();
    // White chat bubble inside
    const bx = x + size * 0.2;
    const by = y + size * 0.23;
    const bw = size * 0.6;
    const bh = size * 0.44;
    drawRoundedRect(ctx, bx, by, bw, bh, size * 0.12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + size * 0.34, by + bh - 1);
    ctx.lineTo(x + size * 0.27, y + size * 0.79);
    ctx.lineTo(x + size * 0.47, by + bh - 1);
    ctx.closePath();
    ctx.fill();
    // Teal heart inside bubble
    const cx = x + size * 0.5;
    const cy = by + bh * 0.52;
    const hs = size * 0.11;
    ctx.fillStyle = '#0f766e';
    ctx.beginPath();
    ctx.moveTo(cx, cy + hs * 1.05);
    ctx.bezierCurveTo(cx - hs * 1.6, cy + hs * 0.1, cx - hs * 1.4, cy - hs * 1.1, cx, cy - hs * 0.35);
    ctx.bezierCurveTo(cx + hs * 1.4, cy - hs * 1.1, cx + hs * 1.6, cy + hs * 0.1, cx, cy + hs * 1.05);
    ctx.fill();
    ctx.restore();
  }

  function renderStoryCanvas(post) {
    const canvas = el.storyCanvas;
    if (!canvas || !post) return;
    const dims = storyStyle === 'square11' ? { W: 1080, H: 1080 } : storyStyle === 'poster45' ? { W: 1080, H: 1350 } : { W: 1080, H: 1920 };
    canvas.width = dims.W;
    canvas.height = dims.H;
    const ctx = canvas.getContext('2d');
    const { W, H } = dims;
    const pal = getStoryPalette(storyTheme);
    const catText = (post.category && CAT_LABELS[lang] && CAT_LABELS[lang][post.category]) || '';
    const sigName = post.isVerifiedAuthor ? (post.authorTag || 'নামহীন') : storyCustomAuthor;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, pal.bg1);
    grad.addColorStop(1, pal.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (storyStyle === 'poster45') {
      // Style 3: Bold Editorial Magazine Poster (1080x1350)
      ctx.fillStyle = pal.accent;
      ctx.fillRect(0, 0, W, 22);
      ctx.fillRect(0, H - 144, W, 144);

      // Top category tag (only if post has a category)
      if (catText) {
        ctx.font = '700 32px "BnDigits", "Hind Siliguri", "Inter", sans-serif';
        const pw = ctx.measureText(catText).width + 56;
        drawRoundedRect(ctx, 84, 84, pw, 58, 29);
        ctx.fillStyle = pal.pillBg; ctx.fill();
        ctx.fillStyle = pal.accent;
        ctx.textBaseline = 'middle';
        ctx.fillText(catText, 112, 113);
        ctx.textBaseline = 'alphabetic';
      }

      // Left vertical accent bar
      ctx.fillStyle = pal.accent;
      drawRoundedRect(ctx, 84, 194, 10, H - 414, 5); ctx.fill();

      let cy = 236;
      const maxW = W - 210;
      if (post.title) {
        ctx.fillStyle = pal.ink;
        ctx.font = '700 52px "BnDigits", "Hind Siliguri", "Inter", sans-serif';
        for (const l of wrapLines(ctx, post.title, maxW, 2)) { ctx.fillText(l, 126, cy); cy += 68; }
        cy += 18;
      }
      ctx.fillStyle = pal.ink;
      const fs = post.body.length > 320 ? 38 : 44;
      const lh = Math.round(fs * 1.56);
      ctx.font = `500 ${fs}px "BnDigits", "Hind Siliguri", "Inter", sans-serif`;
      const maxL = Math.max(4, Math.floor((H - 270 - cy) / lh));
      for (const l of wrapLines(ctx, post.body, maxW, maxL)) { ctx.fillText(l, 126, cy); cy += lh; }

      if (sigName) {
        ctx.fillStyle = pal.muted;
        ctx.font = '700 32px "BnDigits", "Hind Siliguri", "Inter", sans-serif';
        ctx.fillText(`— ${sigName}`, 126, H - 190);
      }

      // Brand logo + wordmark in footer bar (optically centered to 64px icon)
      const fLogoSz = 60;
      const fLogoTop = Math.round(H - 72 - fLogoSz / 2);
      drawBrandLogo(ctx, 84, fLogoTop, fLogoSz);
      ctx.fillStyle = storyTheme === 'night' || pal.isDarkBg ? '#0f141e' : '#ffffff';
      ctx.textBaseline = 'alphabetic';
      ctx.font = '700 36px "Inter", system-ui, sans-serif';
      ctx.fillText('Two Strangers+', 84 + fLogoSz + 18, Math.round(H - 72 + 36 * 0.35));
      ctx.textAlign = 'right';
      ctx.font = '600 27px "Inter", system-ui, sans-serif';
      ctx.fillText('twostrangersplus.com', W - 84, Math.round(H - 72 + 27 * 0.35));
      ctx.textAlign = 'left';
      return;
    }

    // Style 1 (Story 9:16) & Style 2 (Square 1:1)
    const isSq = storyStyle === 'square11';
    const cardX = isSq ? 64 : 84;
    const cardY = isSq ? 64 : 260;
    const cardW = W - cardX * 2;
    const cardH = isSq ? H - 234 : 1260;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.14)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 14;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 38);
    ctx.fillStyle = pal.card;
    ctx.fill();
    ctx.restore();

    // Category pill (if any) + Two Strangers+ brand logo top-right of card
    if (catText) {
      ctx.font = '700 32px "BnDigits", "Hind Siliguri", "Inter", sans-serif';
      const pillW = ctx.measureText(catText).width + 58;
      drawRoundedRect(ctx, cardX + 56, cardY + 52, pillW, 56, 28);
      ctx.fillStyle = pal.pillBg; ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.textBaseline = 'middle';
      ctx.fillText(catText, cardX + 85, cardY + 80);
      ctx.textBaseline = 'alphabetic';
    }

    drawBrandLogo(ctx, cardX + cardW - 56 - 62, cardY + 48, 62);

    let cursorY = cardY + (isSq ? 182 : 220);
    const textMaxW = cardW - 112;
    if (post.title) {
      ctx.fillStyle = pal.ink;
      ctx.font = `700 ${isSq ? 42 : 48}px "BnDigits", "Hind Siliguri", "Inter", sans-serif`;
      for (const line of wrapLines(ctx, post.title, textMaxW, 2)) {
        ctx.fillText(line, cardX + 56, cursorY);
        cursorY += isSq ? 56 : 66;
      }
      cursorY += 16;
    }

    ctx.fillStyle = pal.ink;
    const bodyFs = isSq ? (post.body.length > 260 ? 32 : 36) : (post.body.length > 360 ? 38 : 44);
    const lineH = Math.round(bodyFs * 1.56);
    ctx.font = `500 ${bodyFs}px "BnDigits", "Hind Siliguri", "Inter", sans-serif`;
    const maxBodyLines = Math.max(4, Math.floor((cardY + cardH - 130 - cursorY) / lineH));
    for (const line of wrapLines(ctx, post.body, textMaxW, maxBodyLines)) {
      ctx.fillText(line, cardX + 56, cursorY);
      cursorY += lineH;
    }

    if (sigName) {
      ctx.fillStyle = pal.muted;
      ctx.font = '600 30px "BnDigits", "Hind Siliguri", "Inter", sans-serif';
      ctx.fillText(`— ${sigName}`, cardX + 56, cardY + cardH - 58);
    }

    // Brand footer with logo + text side-by-side & optically centered on the exact same horizontal axis
    const brandText = 'Two Strangers+';
    const brandFs = isSq ? 34 : 40;
    ctx.font = `700 ${brandFs}px "Inter", system-ui, sans-serif`;
    const logoSz = isSq ? 46 : 54;
    const gap = 16;
    const totalW = logoSz + gap + ctx.measureText(brandText).width;
    const startX = Math.round((W - totalW) / 2);
    const brandCenterY = isSq ? H - 108 : H - 238;
    drawBrandLogo(ctx, startX, Math.round(brandCenterY - logoSz / 2), logoSz);
    ctx.fillStyle = pal.footerInk || pal.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(brandText, startX + logoSz + gap, Math.round(brandCenterY + brandFs * 0.35));

    ctx.textAlign = 'center';
    ctx.fillStyle = pal.footerMuted || pal.muted;
    ctx.font = `500 ${isSq ? 24 : 29}px "BnDigits", "Hind Siliguri", "Inter", sans-serif`;
    ctx.fillText('twostrangersplus.com — নাম গোপন রেখে মনের কথা ও র‍্যান্ডম চ্যাট', W / 2, isSq ? H - 46 : H - 162);
    ctx.textAlign = 'left';
  }

  function syncStoryControls() {
    if (el.storyStylePicker) {
      el.storyStylePicker.querySelectorAll('.style-pill').forEach((b) => b.classList.toggle('active', b.getAttribute('data-style') === storyStyle));
    }
    if (el.storyThemePicker) {
      const isHex = typeof storyTheme === 'string' && storyTheme.startsWith('#');
      el.storyThemePicker.querySelectorAll('.swatch[data-theme-val]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-theme-val') === storyTheme));
      if (el.storyCustomSwatch) el.storyCustomSwatch.classList.toggle('active', isHex);
    }
  }

  let storyCustomAuthor = '';

  function openStoryCardModal(post) {
    activeStoryPost = post;
    storyTheme = (post.theme && STORY_PALETTES[post.theme] && post.theme !== 'none') ? post.theme : 'paper';
    storyCustomAuthor = post.authorTag || 'নামহীন';
    if (el.storyAuthorInput) {
      el.storyAuthorInput.value = storyCustomAuthor;
      el.storyAuthorInput.readOnly = Boolean(post.isVerifiedAuthor);
      el.storyAuthorInput.placeholder = post.isVerifiedAuthor
        ? ''
        : (lang === 'bn' ? 'কার্ডের নিচে নিজের নাম লিখুন (খালি রাখলে নাম থাকবে না)...' : 'Type your name for the card (leave blank to hide)...');
    }
    syncStoryControls();
    renderStoryCanvas(post);
    if (el.nativeShareStoryBtn) el.nativeShareStoryBtn.classList.toggle('hidden', typeof navigator.share !== 'function');
    showModal(el.storyModal);
  }

  if (el.storyAuthorInput) {
    el.storyAuthorInput.addEventListener('input', () => {
      if (!activeStoryPost || activeStoryPost.isVerifiedAuthor) return;
      storyCustomAuthor = el.storyAuthorInput.value.trim();
      renderStoryCanvas(activeStoryPost);
    });
  }

  if (el.storyStylePicker) {
    el.storyStylePicker.querySelectorAll('.style-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        storyStyle = btn.getAttribute('data-style') || 'story916';
        syncStoryControls();
        renderStoryCanvas(activeStoryPost);
      });
    });
  }
  if (el.storyThemePicker) {
    el.storyThemePicker.querySelectorAll('.swatch[data-theme-val]').forEach((btn) => {
      btn.addEventListener('click', () => {
        storyTheme = btn.getAttribute('data-theme-val') || 'paper';
        syncStoryControls();
        renderStoryCanvas(activeStoryPost);
      });
    });
  }
  if (el.storyCustomColor) {
    el.storyCustomColor.addEventListener('input', () => {
      storyTheme = el.storyCustomColor.value;
      syncStoryControls();
      renderStoryCanvas(activeStoryPost);
    });
  }

  // ============================================================
  // AUTHENTICATION + LOGGED-IN-ONLY 1-ON-1 CHAT & FRIENDS
  // ============================================================
  const socket = io({
    autoConnect: false,
    auth: { deviceId: CLIENT_DEV_ID, hwFp: CLIENT_HW_FP },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 800,
    reconnectionDelayMax: 4000,
    timeout: 15000
  });

  // Restore last online count immediately so page reload never flashes 0 or 1
  const cachedOnline = Number(sessionStorage.getItem('mk_online') || 0);
  if (cachedOnline >= 3000) {
    const fmt = cachedOnline.toLocaleString();
    if (el.chatLobbyOnline) el.chatLobbyOnline.textContent = fmt;
    if (el.chatOnlineMembers) el.chatOnlineMembers.textContent = fmt;
  }

  // Wake socket immediately when returning from phone background or regaining internet
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
  });
  window.addEventListener('online', () => {
    if (!socket.connected) socket.connect();
  });

  function updateInboxBadges(totalUnread) {
    dmInboxUnreadTotal = Math.max(0, Number(totalUnread) || 0);
    if (el.ptabInboxBadge) {
      el.ptabInboxBadge.textContent = dmInboxUnreadTotal > 99 ? '99+' : String(dmInboxUnreadTotal);
      el.ptabInboxBadge.classList.toggle('hidden', dmInboxUnreadTotal === 0);
    }
    if (el.navFriendsCount && currentUser) {
      const reqCount = (currentUser.incomingRequests || []).length;
      const fCount = (currentUser.friends || []).length;
      const urgent = dmInboxUnreadTotal + reqCount;
      const badgeTotal = urgent > 0 ? urgent : fCount;
      el.navFriendsCount.textContent = String(badgeTotal);
      el.navFriendsCount.classList.toggle('hidden', badgeTotal === 0);
    }
  }

  function renderDmInbox() {
    if (!el.inboxListBox) return;
    el.inboxListBox.innerHTML = '';
    const q = el.inboxSearchInput ? el.inboxSearchInput.value.trim().toLowerCase().replace(/^@+/, '') : '';
    const filtered = q
      ? dmInboxThreads.filter((th) => `${th.displayName} ${th.username} ${th.lastText}`.toLowerCase().includes(q))
      : dmInboxThreads;
    if (!filtered.length) {
      if (el.inboxEmptyBox) el.inboxEmptyBox.classList.remove('hidden');
      return;
    }
    if (el.inboxEmptyBox) el.inboxEmptyBox.classList.add('hidden');
    filtered.forEach((th) => {
      const unread = Number(th.unreadCount) || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `inbox-row${unread > 0 ? ' is-unread' : ''}`;
      const prefix = th.lastFromMe ? (lang === 'bn' ? 'আপনি: ' : 'You: ') : '';
      const snip = `${prefix}${th.lastText || ''}`;
      btn.innerHTML = `
        <div class="inbox-av">
          <div class="inbox-av-clip">${avatarSvg(th.avatar || 'boy')}</div>
          ${th.online ? '<span class="friend-av-dot" aria-hidden="true"></span>' : ''}
        </div>
        <div class="inbox-body">
          <div class="inbox-top">
            <span class="inbox-name">${escHtml(th.displayName || th.username)} <span style="font-weight:400;font-size:0.78rem;color:var(--muted);">@${escHtml(th.username)}</span></span>
            <span class="inbox-time">${escHtml(formatRelativeTime(th.lastTs))}</span>
          </div>
          <div class="inbox-bottom">
            <span class="inbox-preview">${escHtml(snip)}</span>
            ${unread > 0 ? `<span class="inbox-unread-pill">${unread > 99 ? '99+' : unread}</span>` : ''}
          </div>
        </div>`;
      btn.addEventListener('click', () => {
        th.unreadCount = 0;
        updateInboxBadges(dmInboxThreads.reduce((acc, x) => acc + (Number(x.unreadCount) || 0), 0));
        renderDmInbox();
        openFriendDm({
          username: th.username,
          displayName: th.displayName || th.username,
          avatar: th.avatar || 'boy'
        });
      });
      el.inboxListBox.appendChild(btn);
    });
  }

  async function loadDmInbox() {
    if (!authToken || !currentUser) return;
    try {
      const res = await fetch('/api/dm-inbox', {
        headers: { Authorization: `Bearer ${authToken}` },
        cache: 'no-store'
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return;
      dmInboxThreads = Array.isArray(data.threads) ? data.threads : [];
      updateInboxBadges(data.totalUnread || 0);
      renderDmInbox();
    } catch {}
  }

  if (el.inboxSearchInput) {
    el.inboxSearchInput.addEventListener('input', renderDmInbox);
  }

  function switchProfileTab(tabName) {
    activeProfileTab = tabName || 'inbox';
    document.querySelectorAll('.ptab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-ptab') === activeProfileTab);
    });
    if (el.ptabInboxPane) el.ptabInboxPane.classList.toggle('hidden', activeProfileTab !== 'inbox');
    if (el.ptabFriendsPane) el.ptabFriendsPane.classList.toggle('hidden', activeProfileTab !== 'friends');
    if (el.ptabMembersPane) el.ptabMembersPane.classList.toggle('hidden', activeProfileTab !== 'members');
    if (el.ptabPostsPane) el.ptabPostsPane.classList.toggle('hidden', activeProfileTab !== 'posts');
    if (el.ptabSettingsPane) el.ptabSettingsPane.classList.toggle('hidden', activeProfileTab !== 'settings');
    if (activeProfileTab === 'inbox' && currentUser) loadDmInbox();
    if (activeProfileTab === 'posts' && currentUser) loadMyPosts();
    if (activeProfileTab === 'members' && currentUser) loadMembersDirectory(true);
  }

  let membersListCache = [];
  let membersPage = 1;
  let membersHasMore = false;
  let membersDailyRemaining = 6;
  let membersDailyLimit = 6;

  function updateMembersQuotaPill() {
    if (!el.membersQuotaPill) return;
    const exhausted = membersDailyRemaining <= 0;
    el.membersQuotaPill.classList.toggle('hidden', !exhausted);
    el.membersQuotaPill.classList.toggle('exhausted', exhausted);
    if (exhausted) {
      el.membersQuotaPill.textContent = lang === 'bn'
        ? `আজকের লিমিট শেষ (${membersDailyLimit}/${membersDailyLimit})`
        : `Daily limit reached (${membersDailyLimit}/${membersDailyLimit})`;
    }
  }

  function renderMembersDirectory() {
    if (!el.membersListBox) return;
    el.membersListBox.innerHTML = '';
    updateMembersQuotaPill();
    if (!membersListCache.length) {
      if (el.membersEmptyBox) el.membersEmptyBox.classList.remove('hidden');
      if (el.membersLoadMoreWrap) el.membersLoadMoreWrap.classList.add('hidden');
      return;
    }
    if (el.membersEmptyBox) el.membersEmptyBox.classList.add('hidden');
    membersListCache.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'friend-row';
      const subParts = [`@${m.username}`, m.online ? (lang === 'bn' ? 'অনলাইন' : 'Online') : (lang === 'bn' ? 'অফলাইন' : 'Offline')];
      if (m.city) subParts.push(m.city);
      let btnLabel = lang === 'bn' ? 'বন্ধু করুন' : 'Add';
      let btnCls = 'btn-primary sm';
      let btnDisabled = false;
      if (m.relation === 'friend') {
        btnLabel = lang === 'bn' ? 'বন্ধু ✓' : 'Friend ✓';
        btnCls = 'btn-outline sm';
        btnDisabled = true;
      } else if (m.relation === 'outgoing') {
        btnLabel = lang === 'bn' ? 'পাঠানো ✓' : 'Sent ✓';
        btnCls = 'btn-outline sm';
        btnDisabled = true;
      } else if (m.relation === 'incoming') {
        btnLabel = lang === 'bn' ? 'অ্যাকসেপ্ট' : 'Accept';
      }
      const onlineLbl = m.online
        ? `<em class="m-on-txt" style="font-style:normal;">${lang === 'bn' ? 'অনলাইন' : 'Online'}</em>`
        : escHtml(lang === 'bn' ? 'অফলাইন' : 'Offline');
      const citySuffix = m.city ? ` · ${escHtml(m.city)}` : '';
      row.innerHTML = `
        <div class="friend-info" style="cursor:pointer;">
          <div class="friend-av">
            <div class="friend-av-clip">${avatarSvg(m.avatar || 'boy')}</div>
            ${m.online ? '<span class="friend-av-dot" aria-hidden="true"></span>' : ''}
          </div>
          <div class="friend-meta">
            <strong>${escHtml(m.displayName)}</strong>
            <span>@${escHtml(m.username)} · ${onlineLbl}${citySuffix}</span>
          </div>
        </div>
        <div class="friend-acts">
          <button type="button" class="${btnCls}" data-act="add" ${btnDisabled ? 'disabled' : ''}>${btnLabel}</button>
        </div>`;
      row.querySelector('.friend-info').onclick = () => openPublicProfile(m.username);
      const addBtn = row.querySelector('[data-act="add"]');
      if (addBtn && !btnDisabled) {
        addBtn.onclick = async () => {
          addBtn.disabled = true;
          try {
            const res = await fetch('/api/friends/request', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
              body: JSON.stringify({ username: m.username })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              if (typeof data.dailyRemaining === 'number') {
                membersDailyRemaining = data.dailyRemaining;
                updateMembersQuotaPill();
              }
              showToast((data && data.error) || 'Failed');
              addBtn.disabled = false;
              return;
            }
            if (typeof data.dailyRemaining === 'number') {
              membersDailyRemaining = data.dailyRemaining;
              updateMembersQuotaPill();
            }
            if (data.relation === 'friend') {
              m.relation = 'friend';
              if (data.user) { currentUser = data.user; renderAuthState(); }
              showToast(lang === 'bn' ? 'বন্ধু হিসেবে যুক্ত হয়েছেন!' : 'You are now friends!');
            } else {
              m.relation = 'outgoing';
              showToast(lang === 'bn' ? 'ফ্রেন্ড রিকোয়েস্ট পাঠানো হয়েছে!' : 'Friend request sent!');
            }
            renderMembersDirectory();
          } catch {
            addBtn.disabled = false;
          }
        };
      }
      el.membersListBox.appendChild(row);
    });
    if (el.membersLoadMoreWrap) el.membersLoadMoreWrap.classList.toggle('hidden', !membersHasMore);
  }

  async function loadMembersDirectory(reset = true) {
    if (!authToken || !currentUser) return;
    if (reset) membersPage = 1;
    const q = el.membersSearchInput ? el.membersSearchInput.value.trim() : '';
    try {
      const res = await fetch(`/api/users/directory?q=${encodeURIComponent(q)}&page=${membersPage}&limit=30`, {
        headers: { Authorization: `Bearer ${authToken}` },
        cache: 'no-store'
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return;
      const rows = Array.isArray(data.users) ? data.users : [];
      membersListCache = reset ? rows : [...membersListCache, ...rows.filter((x) => !membersListCache.some((y) => y.username === x.username))];
      membersHasMore = Boolean(data.hasMore);
      if (typeof data.dailyRemaining === 'number') membersDailyRemaining = data.dailyRemaining;
      if (typeof data.dailyLimit === 'number') membersDailyLimit = data.dailyLimit;
      renderMembersDirectory();
    } catch {}
  }

  let membersSearchTimer = null;
  if (el.membersSearchInput) {
    el.membersSearchInput.addEventListener('input', () => {
      clearTimeout(membersSearchTimer);
      membersSearchTimer = setTimeout(() => loadMembersDirectory(true), 240);
    });
  }
  if (el.membersLoadMoreBtn) {
    el.membersLoadMoreBtn.addEventListener('click', () => {
      if (!membersHasMore) return;
      membersPage += 1;
      loadMembersDirectory(false);
    });
  }

  document.querySelectorAll('.ptab-btn').forEach((b) => {
    b.addEventListener('click', () => switchProfileTab(b.getAttribute('data-ptab')));
  });
  if (el.quickEditProfileBtn) {
    el.quickEditProfileBtn.addEventListener('click', () => switchProfileTab('settings'));
  }

  async function loadMyPosts() {
    if (!authToken || !currentUser) return;
    try {
      const res = await fetch('/api/auth/my-posts', { headers: { Authorization: `Bearer ${authToken}` }, cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) return;
      myPostsCache = Array.isArray(data.posts) ? data.posts : [];
      myPostsTotalSupport = Number(data.totalSupport) || 0;
      if (el.profileStatPosts) el.profileStatPosts.textContent = String(myPostsCache.length);
      if (el.profileStatSupport) el.profileStatSupport.textContent = String(myPostsTotalSupport);
      renderMyPosts();
    } catch {}
  }

  function renderMyPosts() {
    if (!el.myPostsList) return;
    el.myPostsList.innerHTML = '';
    if (el.myPostsEmpty) el.myPostsEmpty.classList.toggle('hidden', myPostsCache.length > 0);
    myPostsCache.forEach((p) => {
      const isPending = p.status === 'pending';
      const item = document.createElement('div');
      item.className = 'mypost-item';
      const statusLabel = isPending ? (lang === 'bn' ? 'অ্যাপ্রুভাল পেন্ডিং' : 'Pending Approval') : (lang === 'bn' ? 'প্রকাশিত' : 'Live');
      item.innerHTML = `
        <div class="mypost-top">
          <span><span class="status-pill ${isPending ? 'pending' : 'approved'}">${statusLabel}</span> · ${escHtml(p.authorTag || 'নামহীন')}</span>
          <span style="display:inline-flex;align-items:center;gap:8px;"><span class="post-views-pill" style="height:22px;padding:0 7px;font-size:0.72rem;" title="মোট ভিউ"><svg class="btn-ico" style="width:13px;height:13px;" aria-hidden="true"><use href="#ico-eye"></use></svg><span>${formatViewCount(p.views)}</span></span>${formatRelativeTime(p.createdAt)}</span>
        </div>
        ${p.title ? `<div class="mypost-title">${escHtml(p.title)}</div>` : ''}
        <div class="mypost-body">${escHtml(p.body.length > 180 ? p.body.slice(0, 180) + '…' : p.body)}</div>
        <div class="mypost-react-mount"></div>
        <div class="mypost-actions">
          ${!isPending ? `<button type="button" class="btn-outline sm" data-act="open">${t('commentsLabel')} (${p.commentCount || 0})</button>` : ''}
          <button type="button" class="btn-outline sm" data-act="story">${t('shareStory')}</button>
          <button type="button" class="btn-ghost" data-act="del" style="color:var(--danger);margin-left:auto;">${lang === 'bn' ? 'ডিলিট' : 'Delete'}</button>
        </div>`;
      const reactMount = item.querySelector('.mypost-react-mount');
      if (reactMount && !isPending) reactMount.appendChild(buildReactionsBar(p));
      const openBtn = item.querySelector('[data-act="open"]');
      if (openBtn) openBtn.onclick = () => openPostDetail(p.id);
      item.querySelector('[data-act="story"]').onclick = () => openStoryCardModal(p);
      item.querySelector('[data-act="del"]').onclick = async () => {
        try {
          const r = await fetch(`/api/posts/${encodeURIComponent(p.id)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${authToken}` }
          });
          if (r.ok) {
            myPostsCache = myPostsCache.filter((x) => x.id !== p.id);
            loadedPosts = loadedPosts.filter((x) => x.id !== p.id);
            try { localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(loadedPosts.slice(0, 12))); } catch {}
            renderMyPosts();
            renderFeed();
            if (el.profileStatPosts) el.profileStatPosts.textContent = String(myPostsCache.length);
            showToast(lang === 'bn' ? 'পোস্ট ডিলিট করা হয়েছে।' : 'Post deleted.');
          }
        } catch {}
      };
      el.myPostsList.appendChild(item);
    });
  }

  const GUEST_CMTS_KEY = 'mk_my_comment_ids';
  const GUEST_NOTIFS_KEY = 'mk_guest_notifs';
  function getMyCommentIds() {
    try { const a = JSON.parse(localStorage.getItem(GUEST_CMTS_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
  }
  function rememberMyCommentId(cid) {
    if (!cid) return;
    const arr = getMyCommentIds();
    if (!arr.includes(cid)) {
      arr.unshift(cid);
      if (arr.length > 120) arr.length = 120;
      try { localStorage.setItem(GUEST_CMTS_KEY, JSON.stringify(arr)); } catch {}
    }
  }
  function getGuestNotifs() {
    try { const a = JSON.parse(localStorage.getItem(GUEST_NOTIFS_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
  }
  function saveGuestNotifs(arr) {
    try { localStorage.setItem(GUEST_NOTIFS_KEY, JSON.stringify(arr.slice(0, 40))); } catch {}
  }

  function updateNotifBadge(count) {
    const n = Math.max(0, Number(count) || 0);
    if (el.notifBadge) {
      el.notifBadge.textContent = n > 99 ? '99+' : String(n);
      el.notifBadge.classList.toggle('hidden', n === 0);
    }
  }

  function renderAuthState() {
    const loggedIn = Boolean(currentUser && authToken);
    const gNotifs = getGuestNotifs();
    const gUnread = gNotifs.filter((n) => n && !n.read).length;
    if (el.openAuthBtn) el.openAuthBtn.classList.toggle('hidden', loggedIn);
    if (el.notifBtn) el.notifBtn.classList.toggle('hidden', !loggedIn && gNotifs.length === 0);
    if (el.userChipBtn) el.userChipBtn.classList.toggle('hidden', !loggedIn);
    if (!loggedIn) updateNotifBadge(gUnread);
    else updateNotifBadge(currentUser.unreadNotifs || 0);
    if (el.chatAuthGate) el.chatAuthGate.classList.add('hidden');
    if (el.chatMemberBox) el.chatMemberBox.classList.remove('hidden');
    if (el.friendsAuthGate) el.friendsAuthGate.classList.toggle('hidden', loggedIn);
    if (el.friendsMemberBox) el.friendsMemberBox.classList.toggle('hidden', !loggedIn);

    if (loggedIn) {
      if (el.userChipAvatar) el.userChipAvatar.innerHTML = avatarSvg(currentUser.avatar);
      if (el.userChipName) el.userChipName.textContent = currentUser.displayName || currentUser.username;
      if (el.profileAvatar) el.profileAvatar.innerHTML = avatarSvg(currentUser.avatar);
      const hasCustomCov = Boolean(currentUser.cover && String(currentUser.cover).startsWith('/avatars/'));
      const myCovBg = getUserCoverBg(currentUser.cover, currentUser.username);
      if (el.profileHeadCover) el.profileHeadCover.style.backgroundImage = myCovBg;
      if (el.settingsCoverPreview) el.settingsCoverPreview.style.backgroundImage = myCovBg;
      if (el.clearCoverBtn) el.clearCoverBtn.classList.toggle('hidden', !hasCustomCov);
      if (el.profileDisplayName) el.profileDisplayName.textContent = currentUser.displayName || currentUser.username;
      if (el.friendsProfileSub) {
        el.friendsProfileSub.textContent = currentUser.email
          ? `@${currentUser.username} · ${currentUser.email}`
          : `@${currentUser.username}`;
      }
      if (el.profileMeta) {
        const joined = currentUser.createdAt ? new Date(currentUser.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '';
        const parts = [];
        if (currentUser.city) parts.push(currentUser.city);
        if (currentUser.birthYear) {
          const age = Math.max(18, new Date().getFullYear() - Number(currentUser.birthYear));
          parts.push(lang === 'bn' ? `বয়স ${age} (${currentUser.birthYear})` : `Age ${age} (${currentUser.birthYear})`);
        }
        if (joined) parts.push(`Joined ${joined}`);
        el.profileMeta.textContent = parts.join(' · ');
      }
      if (el.profileBioText) {
        el.profileBioText.textContent = currentUser.bio || '';
        el.profileBioText.classList.toggle('hidden', !currentUser.bio);
      }
      const fCount = (currentUser.friends || []).length;
      const reqCount = (currentUser.incomingRequests || []).length;
      if (el.profileStatFriends) el.profileStatFriends.textContent = String(fCount);
      if (el.profileStatPosts) el.profileStatPosts.textContent = String(myPostsCache.length);
      if (el.profileStatSupport) el.profileStatSupport.textContent = String(myPostsTotalSupport);
      if (el.navFriendsCount) {
        const badgeTotal = reqCount > 0 ? reqCount : fCount;
        el.navFriendsCount.textContent = String(badgeTotal);
        el.navFriendsCount.classList.toggle('hidden', badgeTotal === 0);
      }
      // Sync edit profile form inputs
      editProfileAvatar = currentUser.avatar || 'boy';
      if (el.editDisplayName) el.editDisplayName.value = currentUser.displayName || currentUser.username;
      if (el.editCity) el.editCity.value = currentUser.city || '';
      if (el.editBirthYear) el.editBirthYear.value = currentUser.birthYear ? String(currentUser.birthYear) : '';
      if (el.editEmail) el.editEmail.value = currentUser.email || '';
      if (el.editBio) el.editBio.value = currentUser.bio || '';
      if (el.profileAvatarPicker) {
        el.profileAvatarPicker.querySelectorAll('.av-pick').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-av') === editProfileAvatar);
        });
      }
      renderFriendsList();
      renderBlockedUsersList();
      loadDmInbox();
    } else if (el.navFriendsCount) {
      el.navFriendsCount.classList.add('hidden');
    }
  }

  function openUnfriendConfirm(friend) {
    pendingUnfriendUser = friend;
    if (el.unfriendConfirmText) {
      el.unfriendConfirmText.textContent = lang === 'bn'
        ? `আপনি কি নিশ্চিত ${friend.displayName || friend.username} (@${friend.username})-কে বন্ধু লিস্ট থেকে বাদ দিতে চান?`
        : `Remove ${friend.displayName || friend.username} (@${friend.username}) from your friends list?`;
    }
    showModal(el.unfriendModal);
  }
  function closeUnfriendModal() { pendingUnfriendUser = null; hideModal(el.unfriendModal); }
  if (el.closeUnfriendModalBtn) el.closeUnfriendModalBtn.addEventListener('click', closeUnfriendModal);
  if (el.cancelUnfriendBtn) el.cancelUnfriendBtn.addEventListener('click', closeUnfriendModal);
  if (el.unfriendModal) el.unfriendModal.addEventListener('click', (e) => { if (e.target === el.unfriendModal) closeUnfriendModal(); });
  if (el.confirmUnfriendBtn) {
    el.confirmUnfriendBtn.addEventListener('click', async () => {
      if (!pendingUnfriendUser || !authToken) return;
      const uname = pendingUnfriendUser.username;
      try {
        const res = await fetch('/api/auth/unfriend', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ username: uname })
        });
        const data = await res.json();
        if (res.ok && data.ok && currentUser) {
          currentUser.friends = data.friends || [];
          renderAuthState();
          showToast(lang === 'bn' ? 'বন্ধু লিস্ট থেকে বাদ দেওয়া হয়েছে।' : 'Removed from friends.');
        }
      } catch {}
      closeUnfriendModal();
    });
  }

  function renderNotifItems(list, isGuestMode = false) {
    if (!el.notifListBody) return;
    el.notifListBody.innerHTML = '';
    if (!list.length) {
      el.notifListBody.innerHTML = `<p class="safety-note" style="text-align:center;padding:24px 0;">${lang === 'bn' ? 'এখনো কোনো নোটিফিকেশন নেই।' : 'No notifications yet.'}</p>`;
      return;
    }
    list.forEach((n) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `notif-item${n.read ? '' : ' unread'}`;
      item.innerHTML = `<span class="notif-item-text">${escHtml(n.text)}</span><span class="notif-item-time">${escHtml(formatRelativeTime(n.createdAt))}</span>`;
      item.addEventListener('click', async () => {
        if (!n.read) {
          n.read = true;
          item.classList.remove('unread');
          if (isGuestMode) {
            saveGuestNotifs(list);
            updateNotifBadge(list.filter((x) => x && !x.read).length);
          } else if (authToken) {
            try {
              const r = await fetch('/api/notifications/read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
                body: JSON.stringify({ id: n.id })
              });
              const d = await r.json();
              if (d && d.ok) {
                if (currentUser) currentUser.unreadNotifs = d.unreadCount || 0;
                updateNotifBadge(d.unreadCount || 0);
              }
            } catch {}
          }
        }
        hideModal(el.notifModal);
        if (n.type === 'dm' && n.fromUsername) {
          openFriendDm({
            username: n.fromUsername,
            displayName: n.fromDisplayName || n.fromUsername,
            avatar: n.fromAvatar || 'boy'
          });
        } else if (n.type === 'friend_request') {
          switchView('friends');
          switchProfileTab('friends');
        } else if (n.postId) {
          switchView('wall');
          openPostDetail(n.postId);
        }
      });
      el.notifListBody.appendChild(item);
    });
  }

  async function openNotifModal() {
    showModal(el.notifModal);
    if (!authToken || !currentUser) {
      const gList = getGuestNotifs();
      renderNotifItems(gList, true);
      return;
    }
    if (el.notifListBody) {
      el.notifListBody.innerHTML = `<p class="safety-note" style="text-align:center;padding:20px 0;">${lang === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'}</p>`;
    }
    try {
      const res = await fetch('/api/notifications', {
        headers: { Authorization: `Bearer ${authToken}` },
        cache: 'no-store'
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return;
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      if (currentUser) currentUser.unreadNotifs = data.unreadCount || 0;
      updateNotifBadge(data.unreadCount || 0);
      renderNotifItems(list, false);
    } catch {}
  }

  if (el.notifBtn) el.notifBtn.addEventListener('click', openNotifModal);
  if (el.closeNotifModalBtn) el.closeNotifModalBtn.addEventListener('click', () => hideModal(el.notifModal));
  if (el.notifModal) el.notifModal.addEventListener('click', (e) => { if (e.target === el.notifModal) hideModal(el.notifModal); });
  if (el.markAllReadBtn) {
    el.markAllReadBtn.addEventListener('click', async () => {
      if (!authToken || !currentUser) {
        const gList = getGuestNotifs().map((x) => ({ ...x, read: true }));
        saveGuestNotifs(gList);
        updateNotifBadge(0);
        if (el.notifListBody) el.notifListBody.querySelectorAll('.notif-item.unread').forEach((x) => x.classList.remove('unread'));
        return;
      }
      try {
        await fetch('/api/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({})
        });
        if (currentUser) currentUser.unreadNotifs = 0;
        updateNotifBadge(0);
        if (el.notifListBody) el.notifListBody.querySelectorAll('.notif-item.unread').forEach((x) => x.classList.remove('unread'));
      } catch {}
    });
  }

  let activePubProfile = null;
  let activePubRelation = 'none';
  let activePubBlockMode = '';

  function isAuthorBlocked(uname) {
    if (!uname || !currentUser || !Array.isArray(currentUser.blockedUsers)) return false;
    return currentUser.blockedUsers.includes(String(uname).toLowerCase());
  }

  function isMsgSenderBlocked(uname) {
    if (!uname || !currentUser) return false;
    const low = String(uname).toLowerCase();
    return (Array.isArray(currentUser.blockedUsers) && currentUser.blockedUsers.includes(low))
      || (Array.isArray(currentUser.blockedMsgUsers) && currentUser.blockedMsgUsers.includes(low));
  }

  function renderBlockedUsersList() {
    if (!el.blockedUsersCard || !el.blockedUsersList) return;
    const fullList = (currentUser && Array.isArray(currentUser.blockedUsers)) ? currentUser.blockedUsers.map((u) => ({ u, mode: 'full' })) : [];
    const msgList = (currentUser && Array.isArray(currentUser.blockedMsgUsers)) ? currentUser.blockedMsgUsers.map((u) => ({ u, mode: 'msg' })) : [];
    const combined = [...fullList, ...msgList];
    el.blockedUsersCard.classList.toggle('hidden', combined.length === 0);
    el.blockedUsersList.innerHTML = '';
    combined.forEach(({ u: uLow, mode }) => {
      const row = document.createElement('div');
      row.className = 'friend-row';
      const lbl = mode === 'msg' ? '🔕 শুধু মেসেজ ব্লক' : '🚫 ফুল ব্লক (পোস্ট + মেসেজ)';
      row.innerHTML = `
        <div class="friend-left">
          <div><div class="friend-name">@${escHtml(uLow)}</div><div class="friend-status">${lbl}</div></div>
        </div>
        <button type="button" class="btn-outline sm" data-act="unblk">আনব্লক</button>`;
      row.querySelector('[data-act="unblk"]').onclick = async () => {
        try {
          const r = await fetch(`/api/users/${encodeURIComponent(uLow)}/unblock`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${authToken}` }
          });
          const d = await r.json();
          if (r.ok && d && d.ok && d.user) {
            currentUser = d.user;
            renderAuthState();
            fetchPosts(true);
            showToast(`@${uLow}-কে আনব্লক করা হয়েছে।`);
          }
        } catch {}
      };
      el.blockedUsersList.appendChild(row);
    });
  }

  function closePublicProfile() {
    hideModal(el.publicProfileModal);
    if (el.pubProfBlockMenu) el.pubProfBlockMenu.classList.add('hidden');
    activePubProfile = null;
  }
  if (el.closePubProfBtn) el.closePubProfBtn.addEventListener('click', closePublicProfile);
  if (el.publicProfileModal) {
    el.publicProfileModal.addEventListener('click', (e) => { if (e.target === el.publicProfileModal) closePublicProfile(); });
  }

  function updatePubProfActionBtn() {
    if (!el.pubProfActionBtn || !activePubProfile) return;
    el.pubProfActionBtn.disabled = false;
    if (el.pubProfBlockMenu) el.pubProfBlockMenu.classList.add('hidden');
    if (el.pubProfBlockBtn) {
      const showBlk = Boolean(authToken && currentUser && activePubRelation !== 'self');
      el.pubProfBlockBtn.classList.toggle('hidden', !showBlk);
      if (activePubBlockMode === 'full') {
        el.pubProfBlockBtn.textContent = lang === 'bn' ? '✓ আনব্লক' : '✓ Unblock';
      } else if (activePubBlockMode === 'msg') {
        el.pubProfBlockBtn.textContent = lang === 'bn' ? '🔔 আনব্লক' : '🔔 Unblock';
      } else {
        el.pubProfBlockBtn.textContent = lang === 'bn' ? '🚫 ব্লক' : '🚫 Block';
      }
    }
    if (el.pubProfMsgBtn) {
      el.pubProfMsgBtn.classList.toggle('hidden', activePubRelation === 'self' || Boolean(activePubBlockMode));
      el.pubProfMsgBtn.textContent = lang === 'bn' ? '💬 মেসেজ' : '💬 Message';
    }
    if (activePubBlockMode === 'full') {
      el.pubProfActionBtn.textContent = lang === 'bn' ? 'ফুল ব্লকড' : 'Blocked';
      el.pubProfActionBtn.disabled = true;
      return;
    }
    if (activePubRelation === 'self') {
      el.pubProfActionBtn.textContent = lang === 'bn' ? 'আমার প্রোফাইল দেখুন' : 'View My Profile';
    } else if (activePubRelation === 'friend') {
      el.pubProfActionBtn.textContent = lang === 'bn' ? 'বন্ধু ✓' : 'Friends ✓';
      el.pubProfActionBtn.disabled = true;
    } else if (activePubRelation === 'outgoing') {
      el.pubProfActionBtn.textContent = lang === 'bn' ? 'রিকোয়েস্ট পাঠানো ✓' : 'Requested ✓';
      el.pubProfActionBtn.disabled = true;
    } else if (activePubRelation === 'incoming') {
      el.pubProfActionBtn.textContent = lang === 'bn' ? 'অ্যাকসেপ্ট করুন' : 'Accept Request';
    } else {
      el.pubProfActionBtn.textContent = lang === 'bn' ? 'বন্ধু করুন' : 'Add Friend';
    }
  }

  async function openPublicProfile(username) {
    if (!username) return;
    try {
      const headers = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(username)}`, { headers, cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.profile) {
        showToast(lang === 'bn' ? 'এই প্রোফাইলটি পাওয়া যায়নি।' : 'Profile not found.');
        return;
      }
      const p = data.profile;
      activePubProfile = p;
      activePubRelation = data.relation || 'none';
      activePubBlockMode = data.blockMode || '';
      if (el.pubProfBanner) {
        el.pubProfBanner.style.backgroundImage = getUserCoverBg(p.cover, p.username);
      }
      if (el.pubProfAvatar) el.pubProfAvatar.innerHTML = avatarSvg(p.avatar);
      if (el.pubProfName) el.pubProfName.textContent = p.displayName || p.username;
      if (el.pubProfHandle) el.pubProfHandle.textContent = `@${p.username}`;
      if (el.pubProfMeta) {
        const parts = [`<span class="${p.online ? 'dot-on' : 'dot-off'}"></span>${p.online ? (lang === 'bn' ? 'এখন অনলাইন' : 'Online now') : (lang === 'bn' ? 'অফলাইন' : 'Offline')}`];
        if (p.city) parts.push(escHtml(p.city));
        el.pubProfMeta.innerHTML = parts.join(' · ');
      }
      if (el.pubProfBio) {
        el.pubProfBio.textContent = p.bio || '';
        el.pubProfBio.classList.toggle('hidden', !p.bio);
      }
      if (el.pubProfPosts) el.pubProfPosts.textContent = String(p.postsCount || 0);
      if (el.pubProfFriends) el.pubProfFriends.textContent = String(p.friendsCount || 0);
      if (el.pubProfPostsWrap && el.pubProfPostsList) {
        const mPosts = Array.isArray(data.posts) ? data.posts : [];
        el.pubProfPostsList.innerHTML = '';
        el.pubProfPostsWrap.classList.toggle('hidden', mPosts.length === 0);
        if (el.pubProfPostsHead) {
          el.pubProfPostsHead.textContent = lang === 'bn' ? `পোস্টসমূহ (${mPosts.length})` : `Posts (${mPosts.length})`;
        }
        mPosts.forEach((mp) => {
          const item = document.createElement('div');
          item.className = 'pub-prof-post-card';
          item.innerHTML = `
            ${mp.title ? `<div class="pub-prof-post-title" style="cursor:pointer;">${escHtml(mp.title)}</div>` : ''}
            <div class="pub-prof-post-body" style="cursor:pointer;">${escHtml(mp.body)}</div>
            <div class="pub-prof-post-meta">${escHtml(formatRelativeTime(mp.createdAt))}</div>
            <div class="pub-prof-post-foot">
              <div class="pub-prof-react-mount"></div>
              <button type="button" class="btn-outline sm" data-act="open-cmt" style="height:28px;padding:0 10px;font-size:0.74rem;">💬 কমেন্ট (${mp.commentCount || 0})</button>
            </div>`;
          const reactMount = item.querySelector('.pub-prof-react-mount');
          if (reactMount) reactMount.appendChild(buildReactionsBar(mp));
          const openPost = () => {
            openPostDetail(mp.id);
          };
          const tEl = item.querySelector('.pub-prof-post-title');
          const bEl = item.querySelector('.pub-prof-post-body');
          const cBtn = item.querySelector('[data-act="open-cmt"]');
          if (tEl) tEl.addEventListener('click', openPost);
          if (bEl) bEl.addEventListener('click', openPost);
          if (cBtn) cBtn.addEventListener('click', openPost);
          el.pubProfPostsList.appendChild(item);
        });
      }
      updatePubProfActionBtn();
      showModal(el.publicProfileModal);
    } catch {}
  }

  if (el.pubProfMsgBtn) {
    el.pubProfMsgBtn.addEventListener('click', () => {
      if (!activePubProfile) return;
      if (!authToken || !currentUser) {
        closePublicProfile();
        openAuthModal('register');
        showToast(lang === 'bn' ? 'মেসেজ পাঠাতে আগে একাউন্ট খুলুন বা লগইন করুন!' : 'Create an account or sign in to send a message!');
        return;
      }
      const target = activePubProfile;
      closePublicProfile();
      openFriendDm(target);
    });
  }

  async function executeProfileBlock(mode) {
    if (!activePubProfile || !authToken || !currentUser) return;
    const targetU = activePubProfile.username;
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(targetU)}/block`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ mode })
      });
      const data = await res.json();
      if (res.ok && data && data.ok) {
        activePubBlockMode = data.blockMode || mode;
        if (data.user) { currentUser = data.user; renderAuthState(); }
        if (activePubBlockMode === 'full') {
          loadedPosts = loadedPosts.filter((p) => String(p.authorUsername || p.ownerUsername || '').toLowerCase() !== targetU.toLowerCase());
          renderFeed();
          showToast(`🚫 @${targetU}-কে ফুল ব্লক করা হয়েছে।`);
          closePublicProfile();
        } else {
          updatePubProfActionBtn();
          showToast(`🔕 @${targetU}-এর শুধু মেসেজ ব্লক করা হয়েছে।`);
        }
      }
    } catch {}
  }

  if (el.pubProfBlkMsgBtn) el.pubProfBlkMsgBtn.addEventListener('click', () => executeProfileBlock('msg'));
  if (el.pubProfBlkFullBtn) el.pubProfBlkFullBtn.addEventListener('click', () => executeProfileBlock('full'));

  if (el.pubProfBlockBtn) {
    el.pubProfBlockBtn.addEventListener('click', async () => {
      if (!activePubProfile || !authToken || !currentUser) return;
      if (!activePubBlockMode) {
        if (el.pubProfBlockMenu) el.pubProfBlockMenu.classList.toggle('hidden');
        return;
      }
      const targetU = activePubProfile.username;
      el.pubProfBlockBtn.disabled = true;
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(targetU)}/unblock`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` }
        });
        const data = await res.json();
        if (res.ok && data && data.ok) {
          activePubBlockMode = '';
          if (data.user) { currentUser = data.user; renderAuthState(); }
          updatePubProfActionBtn();
          fetchPosts(true);
          showToast(`@${targetU}-কে আনব্লক করা হয়েছে।`);
        }
      } catch {} finally {
        el.pubProfBlockBtn.disabled = false;
      }
    });
  }

  if (el.pubProfActionBtn) {
    el.pubProfActionBtn.addEventListener('click', async () => {
      if (!activePubProfile) return;
      // Guest trying to send friend request -> prompt Account Creation!
      if (!authToken || !currentUser) {
        closePublicProfile();
        openAuthModal('register');
        showToast(lang === 'bn' ? 'বন্ধু রিকোয়েস্ট পাঠাতে আগে একাউন্ট খুলুন বা লগইন করুন!' : 'Create an account or sign in to send a friend request!');
        return;
      }
      if (activePubRelation === 'self') {
        closePublicProfile();
        switchView('friends');
        return;
      }
      if (activePubRelation === 'friend') {
        const target = activePubProfile;
        closePublicProfile();
        openFriendDm(target);
        return;
      }
      el.pubProfActionBtn.disabled = true;
      try {
        const res = await fetch('/api/friends/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ username: activePubProfile.username })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          activePubRelation = data.relation || 'outgoing';
          if (data.user) { currentUser = data.user; renderAuthState(); }
          playUiSound('react');
          updatePubProfActionBtn();
          showToast(activePubRelation === 'friend'
            ? (lang === 'bn' ? 'আপনারা এখন বন্ধু!' : 'You are now friends!')
            : (lang === 'bn' ? 'ফ্রেন্ড রিকোয়েস্ট পাঠানো হয়েছে!' : 'Friend request sent!'));
        } else {
          el.pubProfActionBtn.disabled = false;
          showToast((data && data.error) || 'Failed');
        }
      } catch {
        el.pubProfActionBtn.disabled = false;
      }
    });
  }

  function renderFriendsList() {
    if (!el.friendsListBox || !currentUser) return;
    // Render incoming friend requests at top of Friends pane
    const reqs = Array.isArray(currentUser.incomingRequests) ? currentUser.incomingRequests : [];
    if (el.incomingRequestsBox) {
      el.incomingRequestsBox.innerHTML = '';
      el.incomingRequestsBox.classList.toggle('hidden', reqs.length === 0);
      if (reqs.length > 0) {
        const hdr = document.createElement('div');
        hdr.className = 'incoming-reqs-title';
        hdr.textContent = lang === 'bn' ? `ফ্রেন্ড রিকোয়েস্ট (${reqs.length})` : `Friend Requests (${reqs.length})`;
        el.incomingRequestsBox.appendChild(hdr);
        reqs.forEach((rq) => {
          const rRow = document.createElement('div');
          rRow.className = 'friend-row';
          rRow.innerHTML = `
            <div class="friend-left">
              <div class="friend-av">${avatarSvg(rq.avatar)}</div>
              <div>
                <div class="friend-name">${escHtml(rq.displayName || rq.username)}</div>
                <div class="friend-status">@${escHtml(rq.username)} · ${lang === 'bn' ? 'বন্ধু হতে চায়' : 'wants to be friends'}</div>
              </div>
            </div>
            <div class="friend-btns">
              <button type="button" class="btn-primary sm" data-act="acc">${lang === 'bn' ? 'অ্যাকসেপ্ট' : 'Accept'}</button>
              <button type="button" class="btn-ghost" data-act="dec">&times;</button>
            </div>`;
          const respondReq = async (accept) => {
            try {
              const res = await fetch('/api/friends/respond', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
                body: JSON.stringify({ username: rq.username, accept })
              });
              const data = await res.json();
              if (res.ok && data.ok && data.user) {
                currentUser = data.user;
                playUiSound('react');
                renderAuthState();
                showToast(accept
                  ? (lang === 'bn' ? `${rq.displayName || rq.username} এখন আপনার বন্ধু!` : `${rq.displayName || rq.username} is now your friend!`)
                  : (lang === 'bn' ? 'রিকোয়েস্ট বাতিল করা হয়েছে।' : 'Request declined.'));
              }
            } catch {}
          };
          rRow.querySelector('[data-act="acc"]').onclick = () => respondReq(true);
          rRow.querySelector('[data-act="dec"]').onclick = () => respondReq(false);
          el.incomingRequestsBox.appendChild(rRow);
        });
      }
    }

    const list = Array.isArray(currentUser.friends) ? currentUser.friends : [];
    el.friendsListBox.innerHTML = '';
    if (el.friendsEmptyBox) el.friendsEmptyBox.classList.toggle('hidden', list.length > 0 || reqs.length > 0);
    list.forEach((f) => {
      const isOn = onlineFriends.has(f.username.toLowerCase());
      const row = document.createElement('div');
      row.className = 'friend-row';
      row.innerHTML = `
        <div class="friend-left">
          <div class="friend-av">${avatarSvg(f.avatar)}</div>
          <div>
            <div class="friend-name">${escHtml(f.displayName || f.username)}</div>
            <div class="friend-status"><span class="${isOn ? 'dot-on' : 'dot-off'}"></span>@${escHtml(f.username)} · ${isOn ? 'অনলাইন' : 'অফলাইন'}</div>
          </div>
        </div>
        <div class="friend-btns">
          <button type="button" class="btn-primary sm" data-act="chat">চ্যাট</button>
          <button type="button" class="btn-ghost" data-act="unfriend" title="Unfriend">&times;</button>
        </div>`;
      row.querySelector('[data-act="chat"]').addEventListener('click', () => {
        openFriendDm(f);
      });
      row.querySelector('[data-act="unfriend"]').addEventListener('click', () => openUnfriendConfirm(f));
      el.friendsListBox.appendChild(row);
    });
  }

  if (el.profileAvatarPicker) {
    el.profileAvatarPicker.querySelectorAll('.av-pick').forEach((b) => {
      b.addEventListener('click', () => {
        editProfileAvatar = b.getAttribute('data-av') || 'boy';
        el.profileAvatarPicker.querySelectorAll('.av-pick').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
  }
  // Populate Birth Year selector (2015 down to 1945 — Only Me private)
  if (el.editBirthYear) {
    for (let y = 2015; y >= 1945; y--) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      el.editBirthYear.appendChild(opt);
    }
  }
  function updateSoundBtn() {
    if (el.soundToggleBtn) {
      el.soundToggleBtn.textContent = soundEnabled
        ? (lang === 'bn' ? 'সাউন্ড: চালু' : 'Sound: ON')
        : (lang === 'bn' ? 'সাউন্ড: বন্ধ' : 'Sound: OFF');
    }
    if (el.chatSoundBtn) {
      const useEl = el.chatSoundBtn.querySelector('svg use');
      if (useEl) useEl.setAttribute('href', soundEnabled ? '#ico-vol-on' : '#ico-vol-off');
      el.chatSoundBtn.title = soundEnabled
        ? (lang === 'bn' ? 'সাউন্ড বন্ধ করুন' : 'Mute sound')
        : (lang === 'bn' ? 'সাউন্ড চালু করুন' : 'Unmute sound');
      el.chatSoundBtn.style.color = soundEnabled ? '' : 'var(--muted)';
      el.chatSoundBtn.style.opacity = soundEnabled ? '1' : '0.65';
    }
  }
  function toggleUiSound(showFeedback = false) {
    soundEnabled = !soundEnabled;
    localStorage.setItem('mk_sound', soundEnabled ? '1' : '0');
    updateSoundBtn();
    if (soundEnabled) playUiSound('react');
    if (showFeedback) {
      showToast(soundEnabled
        ? (lang === 'bn' ? 'সাউন্ড চালু করা হয়েছে' : 'Sound enabled')
        : (lang === 'bn' ? 'সাউন্ড বন্ধ করা হয়েছে' : 'Sound muted'));
    }
  }
  updateSoundBtn();
  if (el.soundToggleBtn) el.soundToggleBtn.addEventListener('click', () => toggleUiSound(false));
  if (el.chatSoundBtn) el.chatSoundBtn.addEventListener('click', () => toggleUiSound(true));

  let pendingAvatarData = '';

  async function compressAvatarUnder100KB(file) {
    const TARGET_BYTES = 96 * 1024;
    let bitmap = null;
    let objUrl = '';
    try {
      let source = null;
      let sw = 1;
      let sh = 1;
      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(file);
          source = bitmap;
          sw = bitmap.width || 1;
          sh = bitmap.height || 1;
        } catch {}
      }
      if (!source) {
        objUrl = URL.createObjectURL(file);
        const img = await new Promise((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = objUrl;
        });
        source = img;
        sw = img.naturalWidth || img.width || 1;
        sh = img.naturalHeight || img.height || 1;
      }

      const calcBytes = (d) => Math.floor(((d.split(',')[1] || '').length * 3) / 4);
      const side = Math.min(sw, sh);
      const sx = Math.floor((sw - side) / 2);
      const sy = sh > sw ? Math.floor((sh - side) * 0.22) : Math.floor((sh - side) / 2);

      const testC = document.createElement('canvas');
      testC.width = 2; testC.height = 2;
      const supportsWebp = testC.toDataURL('image/webp').startsWith('data:image/webp');
      // Try WebP first (if supported), then always fallback to universal JPEG so Android WebViews that ignore WebP quality never fail!
      const mimesToTry = supportsWebp
        ? [{ mime: 'image/webp', fmt: 'WebP' }, { mime: 'image/jpeg', fmt: 'JPEG' }]
        : [{ mime: 'image/jpeg', fmt: 'JPEG' }];

      const sizes = [320, 256, 200, 160, 128];
      const qualities = [0.82, 0.7, 0.58, 0.46, 0.35];
      let best = { dataUrl: '', bytes: Infinity, fmt: 'JPEG' };

      for (const { mime, fmt } of mimesToTry) {
        for (const sz of sizes) {
          const canvas = document.createElement('canvas');
          canvas.width = sz; canvas.height = sz;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, sz, sz);
          ctx.drawImage(source, sx, sy, side, side, 0, 0, sz, sz);
          for (const q of qualities) {
            const dataUrl = canvas.toDataURL(mime, q);
            if (!dataUrl || !dataUrl.startsWith(`data:${mime}`)) continue;
            const bytes = calcBytes(dataUrl);
            if (bytes > 80 && bytes < best.bytes) best = { dataUrl, bytes, fmt };
            if (bytes > 80 && bytes <= TARGET_BYTES) return { dataUrl, bytes, fmt };
          }
        }
      }
      return best;
    } finally {
      if (bitmap && typeof bitmap.close === 'function') { try { bitmap.close(); } catch {} }
      if (objUrl) URL.revokeObjectURL(objUrl);
    }
  }

  if (el.uploadAvatarBtn && el.profileAvatarFile) {
    el.uploadAvatarBtn.addEventListener('click', () => el.profileAvatarFile.click());
    el.profileAvatarFile.addEventListener('change', async () => {
      const file = el.profileAvatarFile.files && el.profileAvatarFile.files[0];
      if (!file) return;
      const looksLikeImg = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|jfif)$/i.test(file.name || '');
      if (!looksLikeImg) {
        if (el.editProfileErr) { el.editProfileErr.textContent = 'সঠিক একটি ছবি সিলেক্ট করুন।'; el.editProfileErr.classList.remove('hidden'); }
        return;
      }
      if (el.editProfileErr) el.editProfileErr.classList.add('hidden');
      if (el.uploadAvatarLbl) el.uploadAvatarLbl.textContent = 'আপলোড হচ্ছে...';
      try {
        const origKB = Math.max(1, Math.round(file.size / 1024));
        const res = await compressAvatarUnder100KB(file);
        if (!res || !res.dataUrl || res.bytes > 100 * 1024) {
          pendingAvatarData = '';
          if (el.editProfileErr) { el.editProfileErr.textContent = 'ছবিটি ১০০ KB-এর নিচে কম্প্রেস করা যায়নি—অন্য একটি ছবি দিন।'; el.editProfileErr.classList.remove('hidden'); }
          if (el.uploadAvatarLbl) el.uploadAvatarLbl.textContent = 'ছবি দিন';
          return;
        }
        pendingAvatarData = res.dataUrl;
        const newKB = Math.max(1, Math.round(res.bytes / 1024));
        if (el.uploadAvatarThumb) el.uploadAvatarThumb.innerHTML = `<img src="${res.dataUrl}" alt="Preview" />`;
        if (el.uploadAvatarLbl) el.uploadAvatarLbl.textContent = 'ছবি বদলান';
        if (el.profileAvatarPicker) {
          el.profileAvatarPicker.querySelectorAll('.av-pick').forEach((b) => b.classList.toggle('active', b === el.uploadAvatarBtn));
        }
        // Auto-save profile picture immediately so mobile users don't forget to press Save!
        if (authToken) {
          const syncRes = await fetch('/api/auth/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
            body: JSON.stringify({ avatarData: pendingAvatarData })
          });
          const syncData = await syncRes.json();
          if (syncRes.ok && syncData && syncData.ok && syncData.user) {
            pendingAvatarData = '';
            if (el.profileAvatarFile) el.profileAvatarFile.value = '';
            currentUser = syncData.user;
            renderAuthState();
            renderFeed();
            if (el.avatarUploadMeta) {
              el.avatarUploadMeta.textContent = `✓ প্রোফাইল ছবি সেভ হয়েছে! (${origKB} KB → ${newKB} KB)`;
              el.avatarUploadMeta.classList.remove('hidden');
            }
            showToast(lang === 'bn' ? '✓ প্রোফাইল ছবি সেভ হয়েছে!' : '✓ Profile photo saved!');
            return;
          }
        }
        if (el.avatarUploadMeta) {
          el.avatarUploadMeta.textContent = `✓ ${origKB} KB → ${newKB} KB (${res.fmt}) — নিচে "প্রোফাইল সেভ করুন" চাপুন`;
          el.avatarUploadMeta.classList.remove('hidden');
        }
      } catch {
        pendingAvatarData = '';
        if (el.editProfileErr) { el.editProfileErr.textContent = 'ছবিটি লোড করা যায়নি—স্ক্রিনশট বা JPG ছবি দিয়ে চেষ্টা করুন।'; el.editProfileErr.classList.remove('hidden'); }
        if (el.uploadAvatarLbl) el.uploadAvatarLbl.textContent = 'ছবি দিন';
      }
    });
  }

  if (el.profileAvatarPicker) {
    el.profileAvatarPicker.querySelectorAll('.av-pick[data-av]').forEach((b) => {
      b.addEventListener('click', () => {
        pendingAvatarData = '';
        if (el.avatarUploadMeta) el.avatarUploadMeta.classList.add('hidden');
        if (el.uploadAvatarBtn) el.uploadAvatarBtn.classList.remove('active');
      });
    });
  }

  async function compressCoverUnder100KB(file) {
    const TARGET_BYTES = 94 * 1024;
    let bitmap = null;
    let objUrl = '';
    try {
      let source = null;
      let sw = 1;
      let sh = 1;
      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(file);
          source = bitmap;
          sw = bitmap.width || 1;
          sh = bitmap.height || 1;
        } catch {}
      }
      if (!source) {
        objUrl = URL.createObjectURL(file);
        const img = await new Promise((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = objUrl;
        });
        source = img;
        sw = img.naturalWidth || img.width || 1;
        sh = img.naturalHeight || img.height || 1;
      }
      const calcBytes = (d) => Math.floor(((d.split(',')[1] || '').length * 3) / 4);
      const targetAspect = 800 / 300;
      let cropW = sw;
      let cropH = sh;
      if (sw / sh > targetAspect) {
        cropW = Math.floor(sh * targetAspect);
      } else {
        cropH = Math.floor(sw / targetAspect);
      }
      const sx = Math.floor((sw - cropW) / 2);
      const sy = Math.floor((sh - cropH) / 2);

      const testC = document.createElement('canvas');
      testC.width = 2; testC.height = 2;
      const supportsWebp = testC.toDataURL('image/webp').startsWith('data:image/webp');
      const mimesToTry = supportsWebp
        ? [{ mime: 'image/webp', fmt: 'WebP' }, { mime: 'image/jpeg', fmt: 'JPEG' }]
        : [{ mime: 'image/jpeg', fmt: 'JPEG' }];

      const dims = [[800, 300], [640, 240], [520, 195], [400, 150]];
      const qualities = [0.82, 0.7, 0.58, 0.46, 0.34, 0.25];
      let best = { dataUrl: '', bytes: Infinity, fmt: 'JPEG' };
      for (const { mime, fmt } of mimesToTry) {
        for (const [dw, dh] of dims) {
          const canvas = document.createElement('canvas');
          canvas.width = dw; canvas.height = dh;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#064e3b';
          ctx.fillRect(0, 0, dw, dh);
          ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, dw, dh);
          for (const q of qualities) {
            const dataUrl = canvas.toDataURL(mime, q);
            if (!dataUrl || !dataUrl.startsWith(`data:${mime}`)) continue;
            const bytes = calcBytes(dataUrl);
            if (bytes > 80 && bytes < best.bytes) best = { dataUrl, bytes, fmt };
            if (bytes > 80 && bytes <= TARGET_BYTES) return { dataUrl, bytes, fmt };
          }
        }
      }
      return best;
    } finally {
      if (bitmap && typeof bitmap.close === 'function') { try { bitmap.close(); } catch {} }
      if (objUrl) URL.revokeObjectURL(objUrl);
    }
  }

  if (el.uploadCoverBtn && el.profileCoverFile) {
    el.uploadCoverBtn.addEventListener('click', () => el.profileCoverFile.click());
    el.profileCoverFile.addEventListener('change', async () => {
      const file = el.profileCoverFile.files && el.profileCoverFile.files[0];
      if (!file || !authToken) return;
      const looksLikeImg = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|jfif)$/i.test(file.name || '');
      if (!looksLikeImg) {
        if (el.editProfileErr) { el.editProfileErr.textContent = 'সঠিক একটি কভার ছবি সিলেক্ট করুন।'; el.editProfileErr.classList.remove('hidden'); }
        return;
      }
      if (el.editProfileErr) el.editProfileErr.classList.add('hidden');
      el.uploadCoverBtn.disabled = true;
      el.uploadCoverBtn.textContent = 'কম্প্রেস হচ্ছে...';
      try {
        const origKB = Math.max(1, Math.round(file.size / 1024));
        const res = await compressCoverUnder100KB(file);
        if (!res || !res.dataUrl || res.bytes > 100 * 1024) {
          if (el.editProfileErr) { el.editProfileErr.textContent = 'কভার ছবিটি ১০০ KB-এর নিচে কম্প্রেস করা যায়নি।'; el.editProfileErr.classList.remove('hidden'); }
          return;
        }
        const syncRes = await fetch('/api/auth/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ coverData: res.dataUrl })
        });
        const syncData = await syncRes.json();
        if (!syncRes.ok || !syncData || !syncData.ok) {
          if (el.editProfileErr) { el.editProfileErr.textContent = (syncData && syncData.error) || 'Failed'; el.editProfileErr.classList.remove('hidden'); }
          return;
        }
        currentUser = syncData.user;
        renderAuthState();
        const newKB = Math.max(1, Math.round(res.bytes / 1024));
        if (el.coverUploadMeta) {
          el.coverUploadMeta.textContent = `✓ কভার ফটো সেভ হয়েছে! (${origKB} KB → ${newKB} KB · ${res.fmt})`;
          el.coverUploadMeta.classList.remove('hidden');
        }
        showToast(lang === 'bn' ? `✓ কভার ফটো সেভ হয়েছে (${newKB} KB)!` : `✓ Cover saved (${newKB} KB)!`);
      } catch {
        if (el.editProfileErr) { el.editProfileErr.textContent = 'কভার ছবি লোড করা যায়নি।'; el.editProfileErr.classList.remove('hidden'); }
      } finally {
        el.profileCoverFile.value = '';
        el.uploadCoverBtn.disabled = false;
        el.uploadCoverBtn.textContent = '🖼️ কভার ফটো দিন';
      }
    });
  }

  if (el.clearCoverBtn) {
    el.clearCoverBtn.addEventListener('click', async () => {
      if (!authToken) return;
      try {
        const res = await fetch('/api/auth/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ cover: '' })
        });
        const data = await res.json();
        if (res.ok && data && data.ok && data.user) {
          currentUser = data.user;
          renderAuthState();
          if (el.coverUploadMeta) el.coverUploadMeta.classList.add('hidden');
          showToast(lang === 'bn' ? 'কভার ফটো রিমুভ করা হয়েছে।' : 'Cover photo removed.');
        }
      } catch {}
    });
  }

  if (el.editProfileForm) {
    el.editProfileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!authToken) return;
      if (el.editProfileErr) el.editProfileErr.classList.add('hidden');
      try {
        const res = await fetch('/api/auth/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({
            displayName: el.editDisplayName.value.trim(),
            city: el.editCity.value.trim(),
            birthYear: el.editBirthYear ? el.editBirthYear.value : '',
            email: el.editEmail ? el.editEmail.value.trim() : '',
            bio: el.editBio.value.trim(),
            avatar: pendingAvatarData ? undefined : editProfileAvatar,
            avatarData: pendingAvatarData || undefined
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (el.editProfileErr) { el.editProfileErr.textContent = (data && data.error) || 'Failed'; el.editProfileErr.classList.remove('hidden'); }
          return;
        }
        pendingAvatarData = '';
        if (el.profileAvatarFile) el.profileAvatarFile.value = '';
        if (el.avatarUploadMeta) el.avatarUploadMeta.classList.add('hidden');
        currentUser = data.user;
        renderAuthState();
        renderFeed();
        showToast(lang === 'bn' ? 'প্রোফাইল আপডেট হয়েছে!' : 'Profile updated!');
      } catch {
        if (el.editProfileErr) { el.editProfileErr.textContent = 'Network error'; el.editProfileErr.classList.remove('hidden'); }
      }
    });
  }
  if (el.changePassForm) {
    el.changePassForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!authToken) return;
      if (el.changePassErr) el.changePassErr.classList.add('hidden');
      try {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({
            currentPassword: el.curPassInput.value,
            newPassword: el.newPassInput.value
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (el.changePassErr) { el.changePassErr.textContent = (data && data.error) || 'Failed'; el.changePassErr.classList.remove('hidden'); }
          return;
        }
        el.changePassForm.reset();
        showToast(lang === 'bn' ? 'পাসওয়ার্ড পরিবর্তন হয়েছে!' : 'Password updated!');
      } catch {
        if (el.changePassErr) { el.changePassErr.textContent = 'Network error'; el.changePassErr.classList.remove('hidden'); }
      }
    });
  }

  function appendChatSys(text) {
    if (!el.chatMessages) return;
    const d = document.createElement('div');
    d.className = 'chat-sys';
    d.textContent = text;
    el.chatMessages.appendChild(d);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  const ICEBREAKERS = [
    'আজকের দিনটা কেমন কাটলো?',
    'রাত জাগার প্রিয় কাজ কী তোমার?',
    'কোন গানটা এখন সবচেয়ে বেশি শোনো?',
    'চায়ের টং নাকি কফি শপ—কোনটা বেশি পছন্দ?',
    'এমন একটা মুভির নাম বলো যেটা সবার দেখা উচিত!',
    'What made you smile today?',
    'Coffee or late-night tea?'
  ];

  function renderInterestChips() {
    if (el.chatSelectedInterests) {
      el.chatSelectedInterests.innerHTML = '';
      chatInterests.forEach((tag) => {
        const sp = document.createElement('span');
        sp.className = 'interest-tag';
        sp.innerHTML = `#${escHtml(tag)}<button type="button" aria-label="Remove">&times;</button>`;
        sp.querySelector('button').onclick = () => {
          chatInterests = chatInterests.filter((t) => t !== tag);
          renderInterestChips();
        };
        el.chatSelectedInterests.appendChild(sp);
      });
    }
    if (el.chatInterestPresets) {
      el.chatInterestPresets.querySelectorAll('.int-chip').forEach((b) => {
        b.classList.toggle('active', chatInterests.includes(b.getAttribute('data-tag')));
      });
    }
  }
  function toggleInterestTag(raw) {
    const clean = String(raw || '').trim().toLowerCase().replace(/^#/, '').slice(0, 20);
    if (!clean) return;
    if (chatInterests.includes(clean)) chatInterests = chatInterests.filter((x) => x !== clean);
    else if (chatInterests.length < 5) chatInterests.push(clean);
    renderInterestChips();
  }
  if (el.chatRegionPicker) {
    el.chatRegionPicker.querySelectorAll('.pick-chip').forEach((b) => {
      b.addEventListener('click', () => {
        chatRegion = b.getAttribute('data-region') || 'all';
        el.chatRegionPicker.querySelectorAll('.pick-chip').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
  }
  if (el.chatInterestPresets) {
    el.chatInterestPresets.querySelectorAll('.int-chip').forEach((b) => {
      b.addEventListener('click', () => toggleInterestTag(b.getAttribute('data-tag')));
    });
  }
  if (el.chatInterestInput) {
    el.chatInterestInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        toggleInterestTag(el.chatInterestInput.value);
        el.chatInterestInput.value = '';
      }
    });
  }

  function startRandomSearch() {
    if (!socket.connected) socket.connect();
    activeDmFriend = null;
    nextConfirmArmed = false;
    clearTimeout(nextConfirmTimer);
    if (el.chatNextBtn) { el.chatNextBtn.classList.remove('confirm'); el.chatNextBtn.textContent = 'Next'; }
    socket.emit('find_stranger', { interests: chatInterests, region: chatRegion });
  }

  function formatMsgTime(ts) {
    try {
      return new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch { return ''; }
  }

  let activeChatReply = null;
  function setChatReply(obj) {
    activeChatReply = obj || null;
    if (!el.chatReplyBar) return;
    if (!activeChatReply) {
      el.chatReplyBar.classList.add('hidden');
      return;
    }
    if (el.chatReplyLbl) {
      el.chatReplyLbl.textContent = activeChatReply.who === 'me'
        ? (lang === 'bn' ? 'নিজের মেসেজে রিপ্লাই' : 'Replying to yourself')
        : (lang === 'bn' ? 'মেসেজে রিপ্লাই দিচ্ছেন' : 'Replying to message');
    }
    if (el.chatReplySnippet) el.chatReplySnippet.textContent = String(activeChatReply.text || '').slice(0, 90);
    el.chatReplyBar.classList.remove('hidden');
    if (el.chatMsgInput) el.chatMsgInput.focus();
  }
  if (el.cancelChatReplyBtn) el.cancelChatReplyBtn.addEventListener('click', () => setChatReply(null));

  function updateChatMsgReactionUI(msgId, emojis) {
    if (!el.chatMessages || !msgId) return;
    const wrap = el.chatMessages.querySelector(`.chat-msg-wrap[data-msg-id="${CSS.escape(msgId)}"]`);
    if (!wrap) return;
    const badge = wrap.querySelector('.chat-msg-reacts');
    if (!badge) return;
    const list = (Array.isArray(emojis) ? emojis : [emojis]).filter(Boolean);
    if (!list.length) {
      badge.textContent = '';
      badge.classList.add('hidden');
    } else {
      badge.textContent = list.join(' ');
      badge.classList.remove('hidden');
    }
  }

  function appendChatMsg(who, text, ts, opts = {}) {
    if (!el.chatMessages) return;
    const isMe = who === 'me';
    const msgId = String((opts && opts.id) || `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`);
    if (isMe) {
      el.chatMessages.querySelectorAll('.chat-seen-tag').forEach((n) => n.remove());
    }
    const wrap = document.createElement('div');
    wrap.className = `chat-msg-wrap ${isMe ? 'me' : 'them'}`;
    wrap.dataset.msgId = msgId;

    const row = document.createElement('div');
    row.className = 'chat-msg-row';

    const bubble = document.createElement('div');
    bubble.className = `chat-msg ${isMe ? 'me' : 'them'}`;
    if (opts && opts.replyTo && opts.replyTo.text) {
      const q = document.createElement('div');
      q.className = 'chat-msg-quote';
      q.textContent = `↩ ${String(opts.replyTo.text).slice(0, 90)}`;
      bubble.appendChild(q);
    }
    const txtNode = document.createElement('span');
    txtNode.textContent = text;
    bubble.appendChild(txtNode);

    const tools = document.createElement('div');
    tools.className = 'chat-msg-tools';
    const rplBtn = document.createElement('button');
    rplBtn.type = 'button';
    rplBtn.className = 'chat-tool-btn';
    rplBtn.title = lang === 'bn' ? 'রিপ্লাই' : 'Reply';
    rplBtn.textContent = '↩';
    rplBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setChatReply({ id: msgId, text, who });
    });
    tools.appendChild(rplBtn);

    ['❤️', '😂', '😮', '👍'].forEach((em) => {
      const eb = document.createElement('button');
      eb.type = 'button';
      eb.className = 'chat-tool-btn';
      eb.textContent = em;
      eb.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        playUiSound('react');
        if (chatState === 'dm' && activeDmFriend && authToken) {
          try {
            const res = await fetch(`/api/dm/${encodeURIComponent(activeDmFriend.username)}/react`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
              body: JSON.stringify({ msgId, emoji: em })
            });
            const data = await res.json();
            if (res.ok && data && data.reactions) {
              updateChatMsgReactionUI(msgId, Object.values(data.reactions));
            }
          } catch {}
        } else if (chatState === 'connected') {
          const cur = wrap.dataset.myReact || '';
          const next = cur === em ? '' : em;
          wrap.dataset.myReact = next;
          const peer = wrap.dataset.peerReact || '';
          updateChatMsgReactionUI(msgId, [next, peer]);
          socket.emit('react_chat_msg', { msgId, emoji: next });
        }
      });
      tools.appendChild(eb);
    });

    bubble.addEventListener('click', () => {
      wrap.classList.toggle('show-tools');
    });

    row.appendChild(bubble);
    row.appendChild(tools);

    const reactBadge = document.createElement('div');
    const initReacts = opts && opts.reactions && typeof opts.reactions === 'object' ? Object.values(opts.reactions).filter(Boolean) : [];
    reactBadge.className = `chat-msg-reacts${initReacts.length ? '' : ' hidden'}`;
    reactBadge.textContent = initReacts.join(' ');

    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    meta.textContent = formatMsgTime(ts);

    wrap.appendChild(row);
    wrap.appendChild(reactBadge);
    wrap.appendChild(meta);
    el.chatMessages.appendChild(wrap);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    return msgId;
  }

  function markLastSentSeen() {
    if (!el.chatMessages) return;
    const myWraps = el.chatMessages.querySelectorAll('.chat-msg-wrap.me');
    if (!myWraps.length) return;
    el.chatMessages.querySelectorAll('.chat-seen-tag').forEach((n) => n.remove());
    const lastMeta = myWraps[myWraps.length - 1].querySelector('.chat-msg-meta');
    if (lastMeta) {
      const s = document.createElement('span');
      s.className = 'chat-seen-tag';
      s.textContent = 'Seen';
      lastMeta.appendChild(s);
    }
  }

  async function openFriendDm(friend) {
    if (!authToken || !currentUser || !friend) return;
    if (chatState === 'connected' || chatState === 'searching') {
      socket.emit('leave_chat');
    }
    activeDmFriend = friend;
    currentPartner = null;
    chatState = 'dm';
    switchView('chat');
    if (el.chatPeerAvatar) el.chatPeerAvatar.innerHTML = avatarSvg(friend.avatar);
    if (el.chatPeerName) el.chatPeerName.textContent = `${friend.displayName || friend.username} (@${friend.username})`;
    if (el.chatMessages) el.chatMessages.innerHTML = '';
    if (el.chatTypingBar) el.chatTypingBar.classList.add('hidden');
    setChatControls();
    try {
      const res = await fetch(`/api/dm/${encodeURIComponent(friend.username)}`, {
        headers: { Authorization: `Bearer ${authToken}` },
        cache: 'no-store'
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        appendChatSys((data && data.error) || 'চ্যাট লোড করা যায়নি।');
        return;
      }
      if (el.chatPeerSub && data.friend) {
        el.chatPeerSub.textContent = data.friend.online
          ? (lang === 'bn' ? 'বন্ধু · এখন অনলাইনে আছে' : 'Friend · Online now')
          : (lang === 'bn' ? 'বন্ধু · অফলাইন (মেসেজ সেভ থাকবে)' : 'Friend · Offline (messages saved)');
      }
      const msgs = Array.isArray(data.messages) ? data.messages : [];
      if (!msgs.length) {
        appendChatSys(lang === 'bn' ? 'আপনার বন্ধুকে প্রথম মেসেজ পাঠান!' : 'Send your first message to your friend!');
      } else {
        const myLower = currentUser.username.toLowerCase();
        msgs.forEach((m) => appendChatMsg(m.from.toLowerCase() === myLower ? 'me' : 'other', m.text, m.ts, { id: m.id, replyTo: m.replyTo, reactions: m.reactions }));
      }
      if (el.chatMsgInput) el.chatMsgInput.focus();
    } catch {
      appendChatSys('নেটওয়ার্ক সমস্যা—আবার চেষ্টা করুন।');
    }
  }

  function resetChatHeader() {
    if (el.chatPeerAvatar) el.chatPeerAvatar.innerHTML = '';
    if (el.chatPeerName) el.chatPeerName.textContent = lang === 'bn' ? '১-অন-১ মেম্বার চ্যাট' : '1-on-1 Member Chat';
    const curCount = el.chatOnlineMembers ? el.chatOnlineMembers.textContent : '0';
    if (el.chatPeerSub) {
      el.chatPeerSub.innerHTML = `অনলাইন মেম্বার: <strong id="chatOnlineMembers">${escHtml(curCount)}</strong>`;
      el.chatOnlineMembers = $('chatOnlineMembers');
    }
  }

  function setChatControls() {
    const inLobby = chatState === 'idle';
    const conn = chatState === 'connected' || chatState === 'dm';
    const searching = chatState === 'searching';
    if (el.chatLobbyPane) el.chatLobbyPane.classList.toggle('hidden', !inLobby);
    if (el.chatRoomPane) el.chatRoomPane.classList.toggle('hidden', inLobby);
    if (el.chatMsgInput) el.chatMsgInput.disabled = !conn;
    if (el.chatSendBtn) el.chatSendBtn.disabled = !conn;
    if (el.chatDiceBtn) el.chatDiceBtn.disabled = !conn;
    if (el.chatNextBtn) el.chatNextBtn.classList.toggle('hidden', chatState !== 'connected');
    if (el.chatReportBtn) el.chatReportBtn.classList.toggle('hidden', !conn);
    if (!conn) setChatReply(null);
    if (el.chatEndedBar) el.chatEndedBar.classList.toggle('hidden', chatState !== 'ended');
    if (el.chatAddFriendBtn) {
      const alreadyRevealed = Boolean(currentPartner && currentPartner.revealed && currentPartner.username);
      el.chatAddFriendBtn.classList.toggle('hidden', chatState !== 'connected' || !currentPartner || alreadyRevealed);
    }
    if (el.chatLeaveBtn) {
      el.chatLeaveBtn.textContent = chatState === 'dm'
        ? (lang === 'bn' ? '← লবি' : '← Lobby')
        : (searching ? (lang === 'bn' ? 'বাতিল' : 'Cancel') : t('endChat'));
    }
  }

  socket.on('connect', () => {
    if (authToken) socket.emit('auth_socket', { token: authToken });
    if (myPostIdsSet.size > 0) {
      socket.emit('watch_my_posts', { ids: Array.from(myPostIdsSet).slice(-30) });
    }
    if (chatState === 'connected' && activeRoomId) {
      socket.emit('resume_room', { roomId: activeRoomId });
    } else if (chatState === 'searching') {
      socket.emit('find_stranger', { interests: chatInterests, region: chatRegion });
    }
  });
  socket.on('disconnect', () => {
    if (chatState === 'connected' && el.chatPeerSub) {
      el.chatPeerSub.textContent = lang === 'bn' ? 'সংযোগ বিচ্ছিন্ন—রিকানেক্ট হচ্ছে...' : 'Connection lost — reconnecting...';
    }
  });
  socket.on('chat_stats', (d = {}) => {
    if (typeof d.onlineMembers === 'number' && d.onlineMembers > 0) {
      sessionStorage.setItem('mk_online', String(d.onlineMembers));
      const fmt = d.onlineMembers.toLocaleString();
      if (el.chatOnlineMembers) el.chatOnlineMembers.textContent = fmt;
      if (el.chatLobbyOnline) el.chatLobbyOnline.textContent = fmt;
    }
  });

  let isUserHoldingFeed = false;
  if (el.feedGrid) {
    el.feedGrid.addEventListener('pointerdown', () => { isUserHoldingFeed = true; });
    window.addEventListener('pointerup', () => { isUserHoldingFeed = false; });
    window.addEventListener('pointercancel', () => { isUserHoldingFeed = false; });
  }

  let currentAnnouncementId = '';
  function renderSiteAnnouncement(ann) {
    if (!el.siteNoticeBanner || !el.siteNoticeText) return;
    const text = ann && typeof ann.text === 'string' ? ann.text.trim() : '';
    const id = ann && ann.id ? String(ann.id) : '';
    if (!text || !id) {
      currentAnnouncementId = '';
      el.siteNoticeBanner.classList.add('hidden');
      return;
    }
    const dismissedId = localStorage.getItem('mk_dismissed_notice') || '';
    if (dismissedId === id) {
      el.siteNoticeBanner.classList.add('hidden');
      return;
    }
    currentAnnouncementId = id;
    el.siteNoticeText.textContent = text;
    el.siteNoticeBanner.classList.remove('hidden');
  }
  if (el.closeSiteNoticeBtn) {
    el.closeSiteNoticeBtn.addEventListener('click', () => {
      if (currentAnnouncementId) {
        try { localStorage.setItem('mk_dismissed_notice', currentAnnouncementId); } catch {}
      }
      if (el.siteNoticeBanner) el.siteNoticeBanner.classList.add('hidden');
    });
  }
  async function fetchSiteAnnouncement() {
    try {
      const res = await fetch('/api/announcement', { cache: 'no-store' });
      const data = await res.json();
      if (data && data.ok) renderSiteAnnouncement(data.announcement);
    } catch {}
  }

  socket.on('app_version', (d = {}) => {
    if (d && d.v && String(d.v) !== CLIENT_APP_VERSION) {
      scheduleSafeAutoReload(`v${d.v}`);
    }
  });

  socket.on('site_announcement', (ann) => {
    renderSiteAnnouncement(ann);
  });

  // Real-time live Wall post injection: live at top when idle at top, or right below current post while scrolling/holding
  socket.on('new_post', (post) => {
    if (!post || !post.id || !el.feedGrid) return;
    if (isAuthorBlocked(post.authorUsername || post.ownerUsername)) return;
    if (hiddenPostsSet.has(post.id)) return;
    if (loadedPosts.some((x) => x.id === post.id)) return;
    const catOk = activeTab === 'advice'
      ? post.category === 'advice'
      : (activeCat === 'all' || activeCat === post.category);
    if (searchQuery || !catOk) return;

    if (el.emptyState) el.emptyState.classList.add('hidden');
    const card = createPostCard(post);
    card.classList.add('live-in');
    if (postViewObserver) postViewObserver.observe(card);
    const badgesEl = card.querySelector('.card-badges');
    if (badgesEl) {
      const liveBadge = document.createElement('span');
      liveBadge.className = 'live-new-badge';
      liveBadge.textContent = lang === 'bn' ? 'নতুন' : 'New';
      badgesEl.insertBefore(liveBadge, badgesEl.firstChild);
    }

    // Check if user currently has an expanded ("আরও পড়ুন") post visible on screen
    const cards = Array.from(el.feedGrid.querySelectorAll('.post-card'));
    const viewH = window.innerHeight || 700;
    let expandedVisibleIdx = -1;
    for (let i = 0; i < cards.length; i += 1) {
      if (cards[i].classList.contains('is-expanded')) {
        const rect = cards[i].getBoundingClientRect();
        if (rect.bottom > 60 && rect.top < viewH) {
          expandedVisibleIdx = i;
          break;
        }
      }
    }

    if (expandedVisibleIdx >= 0) {
      // User is actively reading an expanded post: ALWAYS insert strictly AFTER it so it never shifts!
      const nextIdx = expandedVisibleIdx + 1;
      if (cards[nextIdx]) {
        loadedPosts.splice(nextIdx, 0, post);
        el.feedGrid.insertBefore(card, cards[nextIdx]);
      } else {
        loadedPosts.push(post);
        el.feedGrid.appendChild(card);
      }
      return;
    }

    if (activeView !== 'wall' || (window.scrollY < 120 && !isUserHoldingFeed)) {
      // User is at the very top of the Wall (and not holding/reading an expanded post): new post appears live at the TOP
      loadedPosts.unshift(post);
      el.feedGrid.insertBefore(card, el.feedGrid.firstChild);
      return;
    }

    // User has scrolled down or is holding a post: insert right BELOW the currently read post so screen never jumps!
    const viewMid = Math.min(viewH - 20, 380);
    let insertIdx = -1;
    for (let i = 0; i < cards.length; i += 1) {
      if (cards[i].getBoundingClientRect().top > viewMid) {
        insertIdx = i;
        break;
      }
    }
    if (insertIdx >= 0 && cards[insertIdx]) {
      loadedPosts.splice(insertIdx, 0, post);
      el.feedGrid.insertBefore(card, cards[insertIdx]);
    } else {
      loadedPosts.push(post);
      el.feedGrid.appendChild(card);
    }
  });

  // Real-time live View Counter update (in-place, visible only to post owner)
  socket.on('post_viewed', (d = {}) => {
    if (!d || !d.id || typeof d.views !== 'number') return;
    const item = loadedPosts.find((p) => p.id === d.id);
    if (item) item.views = d.views;
    const inMine = myPostsCache.find((p) => p.id === d.id);
    if (inMine) inMine.views = d.views;
    if (activeDetailPost && activeDetailPost.id === d.id) activeDetailPost.views = d.views;
    if (el.feedGrid) {
      const card = el.feedGrid.querySelector(`.post-card[data-post-id="${CSS.escape(d.id)}"]`);
      const vSpan = card && card.querySelector('.post-views-pill span');
      if (vSpan) vSpan.textContent = formatViewCount(d.views);
    }
  });

  // Real-time live Reaction updates (in-place count update, zero scroll jump or animation replay)
  socket.on('post_reacted', (d = {}) => {
    if (!d || !d.id || !d.reactions) return;
    const item = loadedPosts.find((p) => p.id === d.id);
    if (item) item.reactions = { ...d.reactions };
    const inMine = myPostsCache.find((p) => p.id === d.id);
    if (inMine) inMine.reactions = { ...d.reactions };
    if (activeDetailPost && activeDetailPost.id === d.id) activeDetailPost.reactions = { ...d.reactions };
    syncPostReactionButtons(d.id, d.reactions, null);
  });

  // Real-time live Comment & Reply updates (updates card count + open Advice modal live)
  socket.on('post_removed', (d = {}) => {
    if (!d || !d.id) return;
    loadedPosts = loadedPosts.filter((p) => p && p.id !== d.id);
    if (el.feedGrid) {
      const card = el.feedGrid.querySelector(`.post-card[data-post-id="${CSS.escape(d.id)}"]`);
      if (card) card.remove();
    }
    if (activeDetailPost && activeDetailPost.id === d.id) {
      closeDetailModal();
    }
  });

  socket.on('comment_removed', (d = {}) => {
    if (!d || !d.postId || !d.commentId) return;
    const item = loadedPosts.find((p) => p.id === d.postId);
    if (item) {
      if (Array.isArray(item.comments)) item.comments = item.comments.filter((c) => c && c.id !== d.commentId);
      item.commentCount = Math.max(0, Number(d.commentCount) || 0);
    }
    if (el.feedGrid) {
      const card = el.feedGrid.querySelector(`.post-card[data-post-id="${CSS.escape(d.postId)}"]`);
      const lbl = card && card.querySelector('[data-cmt-count="1"] .cmt-lbl');
      if (lbl) lbl.textContent = `${t('commentsLabel')} (${Math.max(0, Number(d.commentCount) || 0)})`;
    }
    if (activeDetailPost && activeDetailPost.id === d.postId) {
      if (Array.isArray(activeDetailPost.comments)) {
        activeDetailPost.comments = activeDetailPost.comments.filter((c) => c && c.id !== d.commentId);
      }
      activeDetailPost.commentCount = Math.max(0, Number(d.commentCount) || 0);
      if (el.detailCommentCount) el.detailCommentCount.textContent = String(activeDetailPost.commentCount);
      if (el.commentsList) {
        const node = el.commentsList.querySelector(`.comment-item[data-comment-id="${CSS.escape(d.commentId)}"]`);
        if (node) node.remove();
      }
    }
  });

  socket.on('comment_reacted', (d = {}) => {
    if (!d || !d.postId || !d.commentId) return;
    const likes = Number(d.likes) || 0;
    const dislikes = Number(d.dislikes) || 0;
    const syncList = (list) => {
      if (!Array.isArray(list)) return;
      const c = list.find((x) => x && x.id === d.commentId);
      if (c) { c.likes = likes; c.dislikes = dislikes; }
    };
    const item = loadedPosts.find((p) => p.id === d.postId);
    if (item) syncList(item.comments);
    if (activeDetailPost && activeDetailPost.id === d.postId) {
      syncList(activeDetailPost.comments);
      if (el.commentsList) {
        const node = el.commentsList.querySelector(`.comment-item[data-comment-id="${CSS.escape(d.commentId)}"]`);
        if (node) {
          const lSpan = node.querySelector('.cmt-like-cnt');
          const dSpan = node.querySelector('.cmt-dislike-cnt');
          if (lSpan) lSpan.textContent = String(likes);
          if (dSpan) dSpan.textContent = String(dislikes);
        }
      }
    }
  });

  socket.on('post_commented', (d = {}) => {
    if (!d || !d.postId || !d.comment) return;
    if (isAuthorBlocked(d.comment.authorUsername)) return;
    const item = loadedPosts.find((p) => p.id === d.postId);
    if (item) {
      item.commentCount = Number(d.commentCount) || ((item.commentCount || 0) + 1);
      if (Array.isArray(item.comments) && !item.comments.some((c) => c.id === d.comment.id)) {
        item.comments.push(d.comment);
      }
    }
    if (el.feedGrid) {
      const card = el.feedGrid.querySelector(`.post-card[data-post-id="${CSS.escape(d.postId)}"]`);
      const lbl = card && card.querySelector('[data-cmt-count="1"] .cmt-lbl');
      if (lbl) lbl.textContent = `${t('commentsLabel')} (${d.commentCount || 0})`;
    }
    if (activeDetailPost && activeDetailPost.id === d.postId) {
      if (!Array.isArray(activeDetailPost.comments)) activeDetailPost.comments = [];
      if (!activeDetailPost.comments.some((c) => c.id === d.comment.id)) {
        activeDetailPost.comments.push(d.comment);
        activeDetailPost.commentCount = Number(d.commentCount) || activeDetailPost.comments.length;
        appendLiveCommentToDetailModal(d.comment, activeDetailPost.commentCount);
      }
    }
    // Notify anonymous (guest) commenters live when someone replies to their comment!
    if (!authToken && !currentUser) {
      const myIds = getMyCommentIds();
      const targetId = d.comment.repliedToCommentId || d.comment.parentId;
      if (targetId && myIds.includes(targetId) && !myIds.includes(d.comment.id)) {
        const gList = getGuestNotifs();
        if (!gList.some((x) => x.id === `gr_${d.comment.id}`)) {
          const snip = String(d.comment.body || '').slice(0, 52);
          gList.unshift({
            id: `gr_${d.comment.id}`,
            type: 'comment',
            postId: d.postId,
            text: `↩️ ${d.comment.authorTag || 'নামহীন'} আপনার কমেন্টে রিপ্লাই দিয়েছেন: "${snip}${String(d.comment.body || '').length > 52 ? '…' : ''}"`,
            read: false,
            createdAt: Date.now()
          });
          saveGuestNotifs(gList);
          if (el.notifBtn) el.notifBtn.classList.remove('hidden');
          updateNotifBadge(gList.filter((x) => x && !x.read).length);
          playUiSound('react');
          showToast(lang === 'bn' ? '↩️ কেউ আপনার কমেন্টে রিপ্লাই দিয়েছেন!' : '↩️ Someone replied to your comment!');
        }
      }
    }
  });
  socket.on('auth_required', () => {
    showToast('চ্যাট ও বন্ধু বানাতে লগইন প্রয়োজন।');
    openAuthModal('login');
  });
  socket.on('searching', () => {
    chatState = 'searching';
    activeRoomId = null;
    currentPartner = null;
    if (el.chatPeerAvatar) el.chatPeerAvatar.innerHTML = '<div class="peer-spinner"></div>';
    if (el.chatPeerName) el.chatPeerName.textContent = lang === 'bn' ? 'পার্টনার খোঁজা হচ্ছে...' : 'Finding a stranger...';
    if (el.chatPeerSub) el.chatPeerSub.textContent = chatInterests.length ? `#${chatInterests.join(' #')}` : (lang === 'bn' ? 'অনলাইন মেম্বারদের সাথে ম্যাচ করা হচ্ছে' : 'Matching with someone online');
    if (el.chatMessages) {
      const onlineTxt = el.chatLobbyOnline ? el.chatLobbyOnline.textContent : '4,180';
      const titleTxt = lang === 'bn' ? 'নতুন পার্টনার খোঁজা হচ্ছে...' : 'Finding someone to chat with...';
      const subTxt = chatInterests.length
        ? (lang === 'bn' ? `পছন্দের টপিক: #${chatInterests.join(', #')}` : `Matching interests: #${chatInterests.join(', #')}`)
        : (lang === 'bn' ? `এখন ${onlineTxt} জন অনলাইনে আছেন` : `${onlineTxt} people online right now`);
      el.chatMessages.innerHTML = `
        <div class="finding-stage">
          <div class="finding-radar">
            <span class="finding-ring"></span>
            <span class="finding-ring r2"></span>
            <div class="finding-core"><svg aria-hidden="true"><use href="#ico-comment"></use></svg></div>
          </div>
          <div class="finding-title">${escHtml(titleTxt)}</div>
          <div class="finding-sub">${escHtml(subTxt)}</div>
          <div class="finding-dots" aria-hidden="true"><i></i><i></i><i></i></div>
        </div>`;
    }
    setChatControls();
  });
  socket.on('matched', (d = {}) => {
    chatState = 'connected';
    activeRoomId = d.roomId || null;
    currentPartner = d.partner || null;
    if (el.chatMessages) el.chatMessages.innerHTML = '';
    if (el.chatTypingBar) el.chatTypingBar.classList.add('hidden');
    const isRevealed = Boolean(currentPartner && (d.isFriendChat || currentPartner.revealed) && currentPartner.username);
    if (el.chatPeerAvatar && currentPartner) {
      el.chatPeerAvatar.innerHTML = isRevealed ? avatarSvg(currentPartner.avatar) : avatarSvg('boy');
    }
    if (el.chatPeerName && currentPartner) {
      el.chatPeerName.textContent = isRevealed
        ? `${currentPartner.displayName} (@${currentPartner.username})`
        : (lang === 'bn' ? 'অচেনা একজন' : 'Stranger');
    }
    if (el.chatPeerSub && currentPartner) {
      const subParts = [lang === 'bn' ? 'অনলাইন' : 'Online'];
      if (isRevealed && currentPartner.city) subParts.push(currentPartner.city);
      el.chatPeerSub.innerHTML = `<span class="dot-on" style="margin-right:5px;"></span>${escHtml(subParts.join(' · '))}`;
    }
    const common = Array.isArray(d.commonInterests) ? d.commonInterests : [];
    if (common.length) {
      appendChatSys(lang === 'bn' ? `আপনাদের দুজনেরই পছন্দ: #${common.join(', #')}` : `You both like #${common.join(', #')}`);
    } else {
      appendChatSys(d.isFriendChat ? 'বন্ধুর সাথে কানেক্ট হয়েছে!' : (lang === 'bn' ? 'একজন মেম্বারের সাথে কানেক্ট হয়েছে—হ্যালো বলুন!' : 'Connected to a stranger — say hi!'));
    }
    playUiSound('msg');
    setChatControls();
    switchView('chat');
    if (el.chatMsgInput && window.innerWidth > 860) el.chatMsgInput.focus();
  });
  socket.on('partner_reconnecting', () => {
    if (el.chatPeerSub) {
      el.chatPeerSub.textContent = lang === 'bn' ? 'পার্টনার রিকানেক্ট হচ্ছে...' : 'Stranger is reconnecting...';
    }
    appendChatSys(lang === 'bn' ? 'পার্টনারের নেটওয়ার্ক ড্রপ করেছে—রিকানেক্টের জন্য অপেক্ষা করা হচ্ছে...' : 'Stranger connection hiccup — waiting to reconnect...');
  });
  socket.on('room_resumed', () => {
    chatState = 'connected';
    if (el.chatPeerSub && currentPartner) {
      const subParts = [lang === 'bn' ? 'অনলাইন' : 'Online'];
      if (currentPartner.city) subParts.push(currentPartner.city);
      el.chatPeerSub.innerHTML = `<span class="dot-on" style="margin-right:5px;"></span>${escHtml(subParts.join(' · '))}`;
    }
    appendChatSys(lang === 'bn' ? 'আবার কানেক্ট হয়েছে!' : 'Reconnected!');
    setChatControls();
  });
  socket.on('receive_message', (d = {}) => {
    if (el.chatTypingBar) el.chatTypingBar.classList.add('hidden');
    if (d.text) {
      appendChatMsg('other', d.text, d.timestamp, { id: d.id, replyTo: d.replyTo });
      playUiSound('msg');
      socket.emit('mark_seen');
    }
  });
  socket.on('partner_msg_react', (d = {}) => {
    if (!d || !d.msgId || !el.chatMessages) return;
    const wrap = el.chatMessages.querySelector(`.chat-msg-wrap[data-msg-id="${CSS.escape(d.msgId)}"]`);
    if (!wrap) return;
    wrap.dataset.peerReact = d.emoji || '';
    updateChatMsgReactionUI(d.msgId, [wrap.dataset.myReact || '', wrap.dataset.peerReact || '']);
  });
  socket.on('dm_msg_react', (d = {}) => {
    if (!d || !d.msgId || !d.reactions) return;
    updateChatMsgReactionUI(d.msgId, Object.values(d.reactions));
  });
  socket.on('ip_banned', (d = {}) => {
    lockDeviceScreen(d && typeof d.until !== 'undefined' ? d.until : 0, (d && d.groupId) || '');
  });

  socket.on('admin_warning', (d = {}) => {
    if (!d || !d.text) return;
    playUiSound('msg');
    document.querySelectorAll('.admin-warn-toast').forEach((n) => n.remove());
    const box = document.createElement('div');
    box.className = 'admin-warn-toast';
    box.innerHTML = `<span>${escHtml(d.text)}</span><button type="button">বুঝেছি</button>`;
    box.querySelector('button').addEventListener('click', () => box.remove());
    document.body.appendChild(box);
  });
  socket.on('messages_seen', () => markLastSentSeen());
  socket.on('dm_receive', (d = {}) => {
    if (!d || !d.message || !d.from) return;
    if (isMsgSenderBlocked(d.from)) return;
    playUiSound('msg');
    if (chatState === 'dm' && activeDmFriend && activeDmFriend.username.toLowerCase() === String(d.from).toLowerCase()) {
      appendChatMsg('other', d.message.text, d.message.ts, { id: d.message.id, replyTo: d.message.replyTo, reactions: d.message.reactions });
      const fLow = String(d.from).toLowerCase();
      const ex = dmInboxThreads.find((t) => String(t.username || '').toLowerCase() === fLow);
      if (ex) {
        ex.lastText = String(d.message.text || '').slice(0, 120);
        ex.lastFromMe = false;
        ex.lastTs = Number(d.message.ts) || Date.now();
        ex.unreadCount = 0;
        dmInboxThreads.sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
        renderDmInbox();
      }
      return;
    }
    loadDmInbox();
    pendingDmOpenUser = { username: d.from, displayName: d.fromDisplayName || d.from, avatar: d.fromAvatar || 'boy' };
    pendingInviteFrom = null;
    if (el.friendInviteText) el.friendInviteText.textContent = `${d.fromDisplayName || d.from}: ${String(d.message.text).slice(0, 42)}`;
    if (el.friendInviteBar) el.friendInviteBar.classList.remove('hidden');
  });
  socket.on('partner_typing', (on) => {
    if (el.chatTypingBar) el.chatTypingBar.classList.toggle('hidden', !on);
  });
  socket.on('partner_disconnected', () => {
    chatState = 'ended';
    activeRoomId = null;
    currentPartner = null;
    if (el.chatTypingBar) el.chatTypingBar.classList.add('hidden');
    if (el.chatPeerSub) el.chatPeerSub.textContent = lang === 'bn' ? 'ডিসকানেক্টেড' : 'Disconnected';
    appendChatSys(lang === 'bn' ? 'পার্টনার চ্যাট ছেড়ে চলে গেছে।' : 'Stranger has disconnected.');
    setChatControls();
  });
  socket.on('chat_notice', (d = {}) => { if (d.text) appendChatSys(d.text); });
  socket.on('user_notification', (d = {}) => {
    if (!currentUser || !d || !d.notification) return;
    currentUser.unreadNotifs = Number(d.unreadCount) || ((currentUser.unreadNotifs || 0) + 1);
    updateNotifBadge(currentUser.unreadNotifs);
    playUiSound('react');
  });
  socket.on('wall_friend_request', (d = {}) => {
    if (!d || !d.request || !currentUser) return;
    if (!Array.isArray(currentUser.incomingRequests)) currentUser.incomingRequests = [];
    if (!currentUser.incomingRequests.some((r) => r.username.toLowerCase() === d.request.username.toLowerCase())) {
      currentUser.incomingRequests.unshift(d.request);
      renderAuthState();
      playUiSound('msg');
      showToast(lang === 'bn'
        ? `${d.request.displayName || d.request.username} আপনাকে ফ্রেন্ড রিকোয়েস্ট পাঠিয়েছে!`
        : `${d.request.displayName || d.request.username} sent you a friend request!`);
    }
  });
  socket.on('friend_request_sent', () => appendChatSys('ফ্রেন্ড রিকোয়েস্ট পাঠানো হয়েছে!'));
  socket.on('friend_request_received', (d = {}) => {
    if (!el.chatMessages) return;
    const box = document.createElement('div');
    box.className = 'friend-req-box';
    const label = d.anonymous || (!d.displayName && !d.username)
      ? (lang === 'bn' ? '<strong>অচেনা পার্টনার</strong> আপনাকে বন্ধু করতে চায়! (অ্যাকসেপ্ট করলে একে অপরের নাম দেখতে পাবেন)' : '<strong>Stranger</strong> wants to add you as a friend! (Accept to reveal names)')
      : `<strong>${escHtml(d.displayName || d.username)}</strong> আপনাকে বন্ধু করতে চায়!`;
    box.innerHTML = `<span>${label}</span><div style="display:flex;gap:8px;"><button type="button" class="btn-ghost">না</button><button type="button" class="btn-primary sm">অ্যাকসেপ্ট</button></div>`;
    const btns = box.querySelectorAll('button');
    btns[0].onclick = () => { socket.emit('friend_request_decline'); box.remove(); };
    btns[1].onclick = () => { socket.emit('friend_request_accept'); box.remove(); };
    el.chatMessages.appendChild(box);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  });
  socket.on('friend_declined', () => appendChatSys('ফ্রেন্ড রিকোয়েস্ট গ্রহণ করা হয়নি।'));
  socket.on('search_cancelled', () => {
    chatState = 'idle';
    resetChatHeader();
    setChatControls();
  });
  socket.on('friend_accepted', (d = {}) => {
    if (currentUser && Array.isArray(d.friends)) {
      currentUser.friends = d.friends;
      renderAuthState();
    }
    if (d.partner && d.partner.username) {
      currentPartner = { ...d.partner, revealed: true };
      if (el.chatPeerAvatar) el.chatPeerAvatar.innerHTML = avatarSvg(currentPartner.avatar);
      if (el.chatPeerName) el.chatPeerName.textContent = `${currentPartner.displayName} (@${currentPartner.username})`;
      if (el.chatPeerSub) {
        const subParts = [lang === 'bn' ? 'অনলাইন' : 'Online'];
        if (currentPartner.city) subParts.push(currentPartner.city);
        el.chatPeerSub.innerHTML = `<span class="dot-on" style="margin-right:5px;"></span>${escHtml(subParts.join(' · '))}`;
      }
      setChatControls();
      appendChatSys(lang === 'bn'
        ? `বন্ধু হয়েছেন! পার্টনারের নাম: ${currentPartner.displayName} (@${currentPartner.username})`
        : `You are now friends with ${currentPartner.displayName} (@${currentPartner.username})!`);
    } else {
      appendChatSys('বন্ধু লিস্টে সেভ হয়েছে!');
    }
  });
  socket.on('friends_online_status', (d = {}) => {
    onlineFriends = new Set((d.online || []).map((x) => String(x).toLowerCase()));
    renderFriendsList();
  });
  socket.on('friend_invite_offline', () => showToast('এই বন্ধু এখন অফলাইনে আছে।'));
  socket.on('friend_direct_invite_received', (d = {}) => {
    pendingInviteFrom = d.username;
    if (el.friendInviteText) el.friendInviteText.textContent = `${d.displayName || d.username} চ্যাট করতে চায়!`;
    if (el.friendInviteBar) el.friendInviteBar.classList.remove('hidden');
  });

  if (el.acceptInviteBtn) {
    el.acceptInviteBtn.addEventListener('click', () => {
      if (pendingDmOpenUser) {
        const target = pendingDmOpenUser;
        pendingDmOpenUser = null;
        if (el.friendInviteBar) el.friendInviteBar.classList.add('hidden');
        openFriendDm(target);
        return;
      }
      if (pendingInviteFrom) socket.emit('friend_direct_accept', { username: pendingInviteFrom });
      pendingInviteFrom = null;
      if (el.friendInviteBar) el.friendInviteBar.classList.add('hidden');
    });
  }
  if (el.declineInviteBtn) {
    el.declineInviteBtn.addEventListener('click', () => {
      pendingInviteFrom = null;
      pendingDmOpenUser = null;
      if (el.friendInviteBar) el.friendInviteBar.classList.add('hidden');
    });
  }

  if (el.chatFindBtn) el.chatFindBtn.addEventListener('click', startRandomSearch);
  if (el.chatFindNewBtn) el.chatFindNewBtn.addEventListener('click', startRandomSearch);
  if (el.chatBackLobbyBtn) {
    el.chatBackLobbyBtn.addEventListener('click', () => {
      chatState = 'idle'; currentPartner = null; activeDmFriend = null;
      resetChatHeader();
      setChatControls();
    });
  }
  if (el.chatNextBtn) {
    el.chatNextBtn.addEventListener('click', () => {
      if (chatState !== 'connected') return;
      if (!nextConfirmArmed) {
        nextConfirmArmed = true;
        el.chatNextBtn.classList.add('confirm');
        el.chatNextBtn.textContent = lang === 'bn' ? 'নিশ্চিত?' : 'Sure?';
        clearTimeout(nextConfirmTimer);
        nextConfirmTimer = setTimeout(() => {
          nextConfirmArmed = false;
          el.chatNextBtn.classList.remove('confirm');
          el.chatNextBtn.textContent = 'Next';
        }, 3000);
        return;
      }
      startRandomSearch();
    });
  }
  if (el.chatDiceBtn) {
    el.chatDiceBtn.addEventListener('click', () => {
      if (!el.chatMsgInput || el.chatMsgInput.disabled) return;
      const pick = ICEBREAKERS[Math.floor(Math.random() * ICEBREAKERS.length)];
      el.chatMsgInput.value = pick;
      el.chatMsgInput.focus();
    });
  }
  if (el.chatLeaveBtn) {
    el.chatLeaveBtn.addEventListener('click', () => {
      if (chatState === 'searching') socket.emit('cancel_search');
      else if (chatState === 'connected') socket.emit('leave_chat');
      chatState = 'idle'; activeRoomId = null; currentPartner = null; activeDmFriend = null;
      resetChatHeader();
      setChatControls();
    });
  }
  if (el.chatAddFriendBtn) {
    el.chatAddFriendBtn.addEventListener('click', () => {
      if (!authToken || !currentUser) {
        showToast(lang === 'bn' ? 'বন্ধু বানাতে লগইন করুন।' : 'Sign in to add friends.');
        openAuthModal('login');
        return;
      }
      socket.emit('friend_request');
    });
  }
  let typingTimer = null;
  if (el.chatMsgInput) {
    el.chatMsgInput.addEventListener('input', () => {
      if (chatState !== 'connected') return;
      socket.emit('typing', true);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => socket.emit('typing', false), 1200);
    });
  }
  if (el.chatReportBtn) {
    el.chatReportBtn.addEventListener('click', async () => {
      const reason = prompt(lang === 'bn' ? 'রিপোর্টের কারণ লিখুন (যেমন: গালি, বট, স্প্যাম লিংক):' : 'Reason for report (e.g. abuse, bot, spam):');
      if (reason === null) return;
      if (chatState === 'dm' && activeDmFriend && authToken) {
        try {
          await fetch(`/api/dm/${encodeURIComponent(activeDmFriend.username)}/report`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
            body: JSON.stringify({ reason: reason.trim() || 'DM Abuse / Spam' })
          });
          showToast(lang === 'bn' ? '🚩 রিপোর্ট অ্যাডমিনের কাছে পাঠানো হয়েছে!' : '🚩 Report sent to Admin!');
        } catch {}
      } else if (chatState === 'connected') {
        socket.emit('report_chat', { reason: reason.trim() || 'Abuse / Bot / Spam' });
      }
    });
  }
  if (el.chatSendForm) {
    el.chatSendForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!el.chatMsgInput) return;
      const text = el.chatMsgInput.value.trim();
      if (!text) return;
      const replyPayload = activeChatReply ? { id: activeChatReply.id, text: activeChatReply.text, who: activeChatReply.who } : null;
      setChatReply(null);
      if (chatState === 'dm' && activeDmFriend && authToken) {
        el.chatMsgInput.value = '';
        const tempId = appendChatMsg('me', text, Date.now(), { replyTo: replyPayload });
        playUiSound('reply');
        try {
          const res = await fetch(`/api/dm/${encodeURIComponent(activeDmFriend.username)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
            body: JSON.stringify({ text, replyTo: replyPayload })
          });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) {
            appendChatSys((d && d.error) || 'মেসেজ পাঠানো যায়নি।');
          } else if (d && d.message && d.message.id && el.chatMessages) {
            const w = el.chatMessages.querySelector(`.chat-msg-wrap[data-msg-id="${CSS.escape(tempId)}"]`);
            if (w) w.dataset.msgId = d.message.id;
          }
        } catch {
          appendChatSys('নেটওয়ার্ক সমস্যা—আবার চেষ্টা করুন।');
        }
        return;
      }
      if (chatState !== 'connected') return;
      const msgId = appendChatMsg('me', text, Date.now(), { replyTo: replyPayload });
      playUiSound('reply');
      socket.emit('send_message', { id: msgId, text, replyTo: replyPayload });
      el.chatMsgInput.value = '';
      socket.emit('typing', false);
    });
  }

  // Auth Modal Logic
  let usernameCheckTimer = null;
  let usernameTakenFlag = false;
  let authSubmitting = false;

  function showAuthError(msg, showCreateCta = false) {
    if (el.authErr) {
      el.authErr.textContent = msg;
      el.authErr.classList.remove('hidden');
      try { el.authErr.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch {}
    }
    if (el.authNoAccountCta) el.authNoAccountCta.classList.toggle('hidden', !showCreateCta);
  }
  function clearAuthError() {
    if (el.authErr) el.authErr.classList.add('hidden');
    if (el.authNoAccountCta) el.authNoAccountCta.classList.add('hidden');
  }
  function setUsernameStatus(msg, cls) {
    if (!el.authUserStatus) return;
    if (!msg) {
      el.authUserStatus.textContent = '';
      el.authUserStatus.className = 'field-status hidden';
      return;
    }
    el.authUserStatus.textContent = msg;
    el.authUserStatus.className = `field-status ${cls || ''}`;
  }
  function checkUsernameAvailabilityLive() {
    clearTimeout(usernameCheckTimer);
    usernameTakenFlag = false;
    if (authMode !== 'register' || !el.authUsername) {
      setUsernameStatus('', '');
      return;
    }
    const raw = el.authUsername.value.replace(/\s+/g, '');
    if (raw !== el.authUsername.value) el.authUsername.value = raw;
    if (!raw) {
      setUsernameStatus('', '');
      return;
    }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(raw)) {
      usernameTakenFlag = true;
      setUsernameStatus('ইউজারনেম ৩–২০ অক্ষরের (ইংরেজি অক্ষর, সংখ্যা বা _) হতে হবে।', 'is-err');
      return;
    }
    setUsernameStatus('ইউজারনেম চেক করা হচ্ছে...', 'is-checking');
    const targetVal = raw;
    usernameCheckTimer = setTimeout(async () => {
      if (authMode !== 'register' || !el.authUsername || el.authUsername.value.trim() !== targetVal) return;
      try {
        const res = await fetch(`/api/auth/check-username?u=${encodeURIComponent(targetVal)}`, { cache: 'no-store' });
        const data = await res.json();
        if (authMode !== 'register' || !el.authUsername || el.authUsername.value.trim() !== targetVal) return;
        if (data && data.ok) {
          if (data.available) {
            usernameTakenFlag = false;
            setUsernameStatus('✓ এই ইউজারনেমটি নেওয়া যাবে', 'is-ok');
          } else {
            usernameTakenFlag = true;
            setUsernameStatus(`✕ ${data.reason || 'এই ইউজারনেমটি ইতিমধ্যেই নেওয়া হয়েছে।'}`, 'is-err');
          }
        }
      } catch {
        setUsernameStatus('', '');
      }
    }, 300);
  }

  function setAuthMode(mode) {
    authMode = mode === 'register' ? 'register' : 'login';
    const isReg = authMode === 'register';
    if (el.authTabLogin) el.authTabLogin.classList.toggle('active', !isReg);
    if (el.authTabRegister) el.authTabRegister.classList.toggle('active', isReg);
    if (el.authEmailGroup) el.authEmailGroup.classList.toggle('hidden', !isReg);
    if (el.authEmail) el.authEmail.required = false;
    if (el.authDisplayGroup) el.authDisplayGroup.classList.toggle('hidden', !isReg);
    if (el.authAvatarGroup) el.authAvatarGroup.classList.toggle('hidden', !isReg);
    if (el.authSubmitBtn) {
      el.authSubmitBtn.disabled = false;
      el.authSubmitBtn.textContent = isReg ? 'একাউন্ট খুলুন' : 'লগইন করুন';
    }
    if (el.openResetPaneBtn) el.openResetPaneBtn.classList.toggle('hidden', isReg);
    clearAuthError();
    if (isReg) checkUsernameAvailabilityLive();
    else { usernameTakenFlag = false; setUsernameStatus('', ''); }
  }
  function openAuthModal(mode = 'login') {
    setAuthMode(mode);
    if (el.authMainPane) el.authMainPane.classList.remove('hidden');
    if (el.authResetPane) el.authResetPane.classList.add('hidden');
    if (el.authRecoveryPane) el.authRecoveryPane.classList.add('hidden');
    showModal(el.authModal);
  }
  function closeAuthModal() { hideModal(el.authModal); }

  if (el.authSwitchToRegBtn) {
    el.authSwitchToRegBtn.addEventListener('click', () => {
      setAuthMode('register');
      if (el.authUsername) el.authUsername.focus();
    });
  }
  if (el.authUsername) {
    el.authUsername.addEventListener('input', () => {
      clearAuthError();
      if (authMode === 'register') checkUsernameAvailabilityLive();
    });
  }
  if (el.authPassword) {
    el.authPassword.addEventListener('input', clearAuthError);
  }

  if (el.openResetPaneBtn) {
    el.openResetPaneBtn.addEventListener('click', () => {
      resetTargetEmail = '';
      if (el.authMainPane) el.authMainPane.classList.add('hidden');
      if (el.authResetPane) el.authResetPane.classList.remove('hidden');
      if (el.forgotForm) el.forgotForm.classList.remove('hidden');
      if (el.resetForm) el.resetForm.classList.add('hidden');
      if (el.forgotErr) el.forgotErr.classList.add('hidden');
      if (el.resetErr) el.resetErr.classList.add('hidden');
    });
  }
  if (el.backToLoginBtn) {
    el.backToLoginBtn.addEventListener('click', () => {
      if (el.authResetPane) el.authResetPane.classList.add('hidden');
      if (el.authMainPane) el.authMainPane.classList.remove('hidden');
    });
  }
  if (el.forgotForm) {
    el.forgotForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (el.forgotErr) el.forgotErr.classList.add('hidden');
      if (el.sendOtpBtn) el.sendOtpBtn.disabled = true;
      const emailVal = el.forgotEmail.value.trim().toLowerCase();
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailVal })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (el.forgotErr) { el.forgotErr.textContent = (data && data.error) || 'Failed'; el.forgotErr.classList.remove('hidden'); }
          return;
        }
        resetTargetEmail = emailVal;
        if (el.forgotForm) el.forgotForm.classList.add('hidden');
        if (el.resetForm) el.resetForm.classList.remove('hidden');
        if (el.resetInfoMsg) {
          el.resetInfoMsg.textContent = data.message || 'আপনার ইমেইলে ৬ সংখ্যার ভেরিফিকেশন কোড পাঠানো হয়েছে!';
        }
        if (el.resetOtp) el.resetOtp.focus();
      } catch {
        if (el.forgotErr) { el.forgotErr.textContent = 'Network error'; el.forgotErr.classList.remove('hidden'); }
      } finally {
        if (el.sendOtpBtn) el.sendOtpBtn.disabled = false;
      }
    });
  }
  if (el.resetForm) {
    el.resetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (el.resetErr) el.resetErr.classList.add('hidden');
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: resetTargetEmail || (el.forgotEmail ? el.forgotEmail.value.trim().toLowerCase() : ''),
            otp: el.resetOtp.value.trim(),
            newPassword: el.resetNewPass.value
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (el.resetErr) { el.resetErr.textContent = (data && data.error) || 'Failed'; el.resetErr.classList.remove('hidden'); }
          return;
        }
        authToken = data.token;
        currentUser = data.user;
        localStorage.setItem('mk_token', authToken);
        socket.emit('auth_socket', { token: authToken });
        renderAuthState();
        el.resetForm.reset();
        if (el.forgotForm) el.forgotForm.reset();
        closeAuthModal();
        showToast('পাসওয়ার্ড পরিবর্তন ও লগইন সফল হয়েছে!');
      } catch {
        if (el.resetErr) { el.resetErr.textContent = 'Network error'; el.resetErr.classList.remove('hidden'); }
      }
    });
  }

  [el.openAuthBtn, el.chatGateLoginBtn, el.friendsGateLoginBtn].forEach((b) => { if (b) b.addEventListener('click', () => openAuthModal('login')); });
  if (el.userChipBtn) el.userChipBtn.addEventListener('click', () => { switchView('friends'); switchProfileTab('posts'); });
  if (el.closeAuthModalBtn) el.closeAuthModalBtn.addEventListener('click', closeAuthModal);
  if (el.authModal) el.authModal.addEventListener('click', (e) => { if (e.target === el.authModal) closeAuthModal(); });
  if (el.authTabLogin) el.authTabLogin.addEventListener('click', () => setAuthMode('login'));
  if (el.authTabRegister) el.authTabRegister.addEventListener('click', () => setAuthMode('register'));
  if (el.authAvatarPicker) {
    el.authAvatarPicker.querySelectorAll('.av-pick').forEach((b) => {
      b.addEventListener('click', () => {
        regAvatar = b.getAttribute('data-av') || 'boy';
        el.authAvatarPicker.querySelectorAll('.av-pick').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
  }
  if (el.authForm) {
    el.authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (authSubmitting) return;
      clearAuthError();
      const usernameVal = (el.authUsername ? el.authUsername.value : '').trim();
      const passwordVal = el.authPassword ? el.authPassword.value : '';
      const emailVal = (el.authEmail ? el.authEmail.value : '').trim();
      const isReg = authMode === 'register';

      if (!usernameVal) {
        showAuthError('ইউজারনেম লিখুন।');
        if (el.authUsername) el.authUsername.focus();
        return;
      }
      if (isReg) {
        if (!/^[a-zA-Z0-9_]{3,20}$/.test(usernameVal)) {
          showAuthError('ইউজারনেম ৩–২০ অক্ষরের (ইংরেজি অক্ষর, সংখ্যা বা _) হতে হবে।');
          if (el.authUsername) el.authUsername.focus();
          return;
        }
        if (usernameTakenFlag) {
          showAuthError('এই ইউজারনেমটি ইতিমধ্যেই নেওয়া হয়েছে—অন্য ইউজারনেম দিন।');
          if (el.authUsername) el.authUsername.focus();
          return;
        }
        if (emailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailVal)) {
          showAuthError('সঠিক একটি ইমেইল এড্রেস দিন অথবা খালি রাখুন।');
          if (el.authEmail) el.authEmail.focus();
          return;
        }
      }
      if (passwordVal.length < 6) {
        showAuthError('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
        if (el.authPassword) el.authPassword.focus();
        return;
      }

      authSubmitting = true;
      const prevBtnText = el.authSubmitBtn ? el.authSubmitBtn.textContent : '';
      if (el.authSubmitBtn) {
        el.authSubmitBtn.disabled = true;
        el.authSubmitBtn.textContent = isReg ? 'একাউন্ট তৈরি হচ্ছে...' : 'লগইন হচ্ছে...';
      }

      const url = isReg ? '/api/auth/register' : '/api/auth/login';
      const body = isReg
        ? { email: emailVal, username: usernameVal, password: passwordVal, displayName: el.authDisplayName ? el.authDisplayName.value.trim() : '', avatar: regAvatar }
        : { username: usernameVal, password: passwordVal };

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal
        });
        let data = null;
        try { data = await res.json(); } catch {}
        if (!res.ok || !data || !data.ok) {
          const code = data && data.code;
          const errText = (data && data.error) || (isReg ? 'একাউন্ট তৈরি করা যায়নি—আবার চেষ্টা করুন।' : 'লগইন করা যায়নি—আবার চেষ্টা করুন।');
          showAuthError(errText, !isReg && code === 'NO_ACCOUNT');
          if (code === 'WRONG_PASSWORD' && el.authPassword) {
            el.authPassword.focus();
            el.authPassword.select();
          } else if (code === 'USERNAME_TAKEN') {
            usernameTakenFlag = true;
            setUsernameStatus(`✕ ${errText}`, 'is-err');
            if (el.authUsername) el.authUsername.focus();
          }
          return;
        }
        authToken = data.token;
        currentUser = data.user;
        localStorage.setItem('mk_token', authToken);
        socket.emit('auth_socket', { token: authToken });
        renderAuthState();
        el.authForm.reset();
        setUsernameStatus('', '');
        clearAuthError();
        closeAuthModal();
        showToast(isReg ? 'একাউন্ট তৈরি ও লগইন সফল হয়েছে!' : 'সফলভাবে লগইন হয়েছে!');
      } catch (err) {
        const isTimeout = err && err.name === 'AbortError';
        showAuthError(isTimeout ? 'সার্ভার থেকে উত্তর আসতে দেরি হচ্ছে—আবার চেষ্টা করুন।' : 'ইন্টারনেট বা সার্ভার সংযোগে সমস্যা হয়েছে—আবার চেষ্টা করুন।');
      } finally {
        clearTimeout(timer);
        authSubmitting = false;
        if (el.authSubmitBtn) {
          el.authSubmitBtn.disabled = false;
          el.authSubmitBtn.textContent = prevBtnText || (authMode === 'register' ? 'একাউন্ট খুলুন' : 'লগইন করুন');
        }
      }
    });
  }
  if (el.doneRecoveryBtn) el.doneRecoveryBtn.addEventListener('click', closeAuthModal);
  if (el.logoutBtn) {
    el.logoutBtn.addEventListener('click', async () => {
      if (authToken) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } }).catch(() => {});
      authToken = ''; currentUser = null; chatState = 'idle'; currentPartner = null;
      localStorage.removeItem('mk_token');
      resetChatHeader();
      setChatControls();
      socket.emit('auth_socket', { token: '' });
      renderAuthState();
      showToast('লগআউট হয়েছে।');
    });
  }

  async function restoreSession() {
    if (!authToken) { renderAuthState(); return; }
    try {
      const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${authToken}` }, cache: 'no-store' });
      if (!res.ok) { authToken = ''; localStorage.removeItem('mk_token'); renderAuthState(); return; }
      const data = await res.json();
      if (data && data.ok && data.user) {
        currentUser = data.user;
        if (socket.connected) socket.emit('auth_socket', { token: authToken });
        loadMyPosts();
      }
    } catch {}
    renderAuthState();
  }

  // Remaining Wall UI Event Bindings
  if (el.themeToggleBtn) el.themeToggleBtn.addEventListener('click', () => applyTheme(themeMode === 'dark' ? 'light' : 'dark'));
  if (el.langToggleBtn) el.langToggleBtn.addEventListener('click', () => { lang = lang === 'bn' ? 'en' : 'bn'; applyLanguage(); });
  document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-tab') || 'latest';
      document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      fetchPosts(true);
    });
  });
  document.querySelectorAll('.cat-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCat = btn.getAttribute('data-cat') || 'all';
      document.querySelectorAll('.cat-pill').forEach((b) => b.classList.toggle('active', b === btn));
      fetchPosts(true);
    });
  });
  let matchedPeople = [];

  function renderMatchedPeople() {
    if (!el.searchPeopleBox) return;
    if (!searchQuery || !matchedPeople.length) {
      el.searchPeopleBox.classList.add('hidden');
      el.searchPeopleBox.innerHTML = '';
      return;
    }
    el.searchPeopleBox.classList.remove('hidden');
    el.searchPeopleBox.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'search-people-head';
    head.textContent = lang === 'bn'
      ? `মানুষজন (${matchedPeople.length})`
      : `People (${matchedPeople.length})`;
    el.searchPeopleBox.appendChild(head);

    const list = document.createElement('div');
    list.className = 'search-people-list';
    matchedPeople.forEach((u) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-person-row';
      const subParts = [`@${u.username}`];
      if (u.city) subParts.push(u.city);
      btn.innerHTML = `
        <span class="search-person-av">${avatarSvg(u.avatar || 'boy')}</span>
        <span class="search-person-info">
          <span class="search-person-name">${escHtml(u.displayName)}<span class="member-vdot">✓</span></span>
          <span class="search-person-sub">${u.online ? '<span class="dot-on"></span>' : ''}${escHtml(subParts.join(' · '))}</span>
        </span>
        <span class="search-person-cta">${lang === 'bn' ? 'প্রোফাইল' : 'Profile'}</span>`;
      btn.addEventListener('click', () => openPublicProfile(u.username));
      list.appendChild(btn);
    });
    el.searchPeopleBox.appendChild(list);
  }

  async function fetchMatchedPeople(q) {
    const clean = String(q || '').trim();
    if (clean.length < 2) {
      matchedPeople = [];
      renderMatchedPeople();
      return;
    }
    try {
      const res = await fetch(`/api/users/search?q=${encodeURIComponent(clean)}`, { cache: 'no-store' });
      const data = await res.json();
      if (searchQuery !== clean) return;
      matchedPeople = (data && data.ok && Array.isArray(data.users)) ? data.users : [];
      renderMatchedPeople();
      if (el.emptyState && !loadedPosts.length && matchedPeople.length) {
        el.emptyState.classList.add('hidden');
      }
    } catch {}
  }

  let searchTimer = null;
  if (el.searchInput) {
    el.searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchQuery = el.searchInput.value.trim();
        fetchMatchedPeople(searchQuery);
        fetchPosts(true);
      }, 240);
    });
  }
  if (el.loadMoreBtn) el.loadMoreBtn.addEventListener('click', () => { currentPage += 1; fetchPosts(false); });
  // Facebook-style Infinite Scroll: auto-load next batch of posts smoothly as user scrolls near bottom
  if ('IntersectionObserver' in window && el.loadMoreBtn) {
    const feedObserver = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting) && activeView === 'wall' && hasMorePosts && !isFetchingPosts) {
        currentPage += 1;
        fetchPosts(false);
      }
    }, { rootMargin: '420px 0px' });
    feedObserver.observe(el.loadMoreBtn);
  }

  function syncWriteAuthorLock() {
    if (!el.postAuthorInput) return;
    if (currentUser && authToken) {
      el.postAuthorInput.value = currentUser.displayName || currentUser.username;
      el.postAuthorInput.readOnly = true;
      el.postAuthorInput.style.opacity = '0.75';
      if (el.postAuthorHint) el.postAuthorHint.classList.remove('hidden');
    } else {
      el.postAuthorInput.readOnly = false;
      el.postAuthorInput.style.opacity = '';
      if (el.postAuthorHint) el.postAuthorHint.classList.add('hidden');
    }
  }

  function applyWriteComposerTheme(themeVal) {
    selectedWriteTheme = themeVal || 'none';
    if (!el.postBodyInput) return;
    el.postBodyInput.style.background = '';
    el.postBodyInput.style.color = '';
    if (selectedWriteTheme === 'none' || selectedWriteTheme === 'paper') {
      el.postBodyInput.className = 'textarea-input';
    } else if (FB_COLOR_THEMES.has(selectedWriteTheme)) {
      el.postBodyInput.className = `textarea-input bg-${selectedWriteTheme}`;
    } else if (/^#[0-9a-f]{6}$/i.test(selectedWriteTheme)) {
      el.postBodyInput.className = 'textarea-input bg-custom';
      el.postBodyInput.style.background = selectedWriteTheme;
      el.postBodyInput.style.color = isLightHex(selectedWriteTheme) ? '#09090b' : '#ffffff';
    } else {
      el.postBodyInput.className = 'textarea-input';
    }
  }

  const RANDOM_WRITE_THEMES = ['emerald', 'ocean', 'indigo', 'crimson', 'amber', 'slate'];
  let lastRandomWriteTheme = '';
  let writeThemeManuallyPicked = false;

  function pickRandomWriteTheme() {
    const pool = RANDOM_WRITE_THEMES.filter((x) => x !== lastRandomWriteTheme);
    const chosen = pool[Math.floor(Math.random() * pool.length)] || 'emerald';
    lastRandomWriteTheme = chosen;
    applyWriteComposerTheme(chosen);
    if (el.writeThemePicker) {
      el.writeThemePicker.querySelectorAll('.swatch').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-theme-val') === chosen);
      });
    }
    if (el.writeCustomSwatch) el.writeCustomSwatch.classList.remove('active');
  }

  const openWrite = () => {
    if (el.writeErrorMsg) el.writeErrorMsg.classList.add('hidden');
    syncWriteAuthorLock();
    const hasDraft = Boolean((el.postBodyInput && el.postBodyInput.value.trim()) || (el.postTitleInput && el.postTitleInput.value.trim()));
    if (!writeThemeManuallyPicked && !hasDraft) {
      applyWriteComposerTheme('none');
      if (el.writeThemePicker) {
        el.writeThemePicker.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('active', b.getAttribute('data-theme-val') === 'none'));
      }
      if (el.writeCustomSwatch) el.writeCustomSwatch.classList.remove('active');
    }
    showModal(el.writeModal);
    if (el.postBodyInput) el.postBodyInput.focus();
  };
  const closeWrite = () => { hideModal(el.writeModal); };
  [el.heroWriteBtn, el.emptyWriteBtn, el.mnavWriteBtn].forEach((b) => { if (b) b.addEventListener('click', openWrite); });
  if (el.closeWriteModalBtn) el.closeWriteModalBtn.addEventListener('click', closeWrite);
  if (el.writeModal) el.writeModal.addEventListener('click', (e) => { if (e.target === el.writeModal) closeWrite(); });
  if (el.writeCatPicker) {
    el.writeCatPicker.querySelectorAll('.pick-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedWriteCat = btn.getAttribute('data-val') || 'none';
        el.writeCatPicker.querySelectorAll('.pick-chip').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
  }
  if (el.writeThemePicker) {
    el.writeThemePicker.querySelectorAll('.swatch[data-theme-val]').forEach((btn) => {
      btn.addEventListener('click', () => {
        writeThemeManuallyPicked = true;
        const val = btn.getAttribute('data-theme-val') || 'none';
        el.writeThemePicker.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('active', b === btn));
        applyWriteComposerTheme(val);
      });
    });
  }
  if (el.writeCustomColor) {
    el.writeCustomColor.addEventListener('input', () => {
      writeThemeManuallyPicked = true;
      if (el.writeThemePicker) el.writeThemePicker.querySelectorAll('.swatch[data-theme-val]').forEach((b) => b.classList.remove('active'));
      if (el.writeCustomSwatch) el.writeCustomSwatch.classList.add('active');
      applyWriteComposerTheme(el.writeCustomColor.value);
    });
  }
  if (el.postTitleInput && el.titleCountText) {
    el.postTitleInput.addEventListener('input', () => { el.titleCountText.textContent = `${el.postTitleInput.value.length} / 65`; });
  }
  if (el.postBodyInput && el.charCountText) {
    el.postBodyInput.addEventListener('input', () => { el.charCountText.textContent = `${el.postBodyInput.value.length} / 1200`; });
  }
  if (el.writeForm) {
    el.writeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (el.writeErrorMsg) el.writeErrorMsg.classList.add('hidden');
      if (el.submitPostBtn) el.submitPostBtn.disabled = true;
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/posts', {
          method: 'POST', headers,
          body: JSON.stringify({
            category: selectedWriteCat, theme: selectedWriteTheme,
            title: el.postTitleInput.value.trim(), body: el.postBodyInput.value.trim(), authorTag: el.postAuthorInput.value.trim()
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (el.writeErrorMsg) { el.writeErrorMsg.textContent = (data && data.error) || 'Failed'; el.writeErrorMsg.classList.remove('hidden'); }
          return;
        }
        el.writeForm.reset();
        if (data.post && data.post.id) rememberMyPostId(data.post.id);
        writeThemeManuallyPicked = false;
        playUiSound('reply');
        selectedWriteCat = 'none';
        if (el.writeCatPicker) {
          el.writeCatPicker.querySelectorAll('.pick-chip').forEach((b) => b.classList.toggle('active', b.getAttribute('data-val') === 'none'));
        }
        applyWriteComposerTheme('none');
        if (el.writeThemePicker) {
          el.writeThemePicker.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('active', b.getAttribute('data-theme-val') === 'none'));
        }
        if (el.titleCountText) el.titleCountText.textContent = '0 / 65';
        if (el.charCountText) el.charCountText.textContent = '0 / 1200';
        closeWrite();
        if (data.pending) {
          showToast(lang === 'bn'
            ? 'আপনার পোস্টটি জমা হয়েছে! অ্যাডমিন অ্যাপ্রুভ করলেই ওয়ালে দেখাবে।'
            : 'Post submitted! It will appear on the wall once approved by Admin.');
        } else {
          // Always show user's OWN newly published post right at the top (even if socket already placed it below fold)
          loadedPosts = [data.post, ...loadedPosts.filter((x) => x.id !== data.post.id)];
          switchView('wall');
          renderFeed();
          window.scrollTo({ top: 0, behavior: 'smooth' });
          showToast(t('posted'));
        }
      } finally { if (el.submitPostBtn) el.submitPostBtn.disabled = false; }
    });
  }

  if (el.closeDetailModalBtn) el.closeDetailModalBtn.addEventListener('click', closeDetailModal);
  if (el.detailModal) el.detailModal.addEventListener('click', (e) => { if (e.target === el.detailModal) closeDetailModal(); });
  if (el.detailStoryBtn) el.detailStoryBtn.addEventListener('click', () => { if (activeDetailPost) openStoryCardModal(activeDetailPost); });
  if (el.commentForm) {
    el.commentForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!activeDetailPost) return;
      if (el.submitCommentBtn && el.submitCommentBtn.disabled) return;
      if (el.commentErrorMsg) el.commentErrorMsg.classList.add('hidden');
      if (el.submitCommentBtn) el.submitCommentBtn.disabled = true;
      try {
        const commentHeaders = { 'Content-Type': 'application/json' };
        if (authToken) commentHeaders.Authorization = `Bearer ${authToken}`;
        try { const ap = localStorage.getItem('mk_admin_pin'); if (ap) commentHeaders['x-admin-pin'] = ap; } catch {}
        const res = await fetch(`/api/posts/${encodeURIComponent(activeDetailPost.id)}/comments`, {
          method: 'POST', headers: commentHeaders,
          body: JSON.stringify({
            body: el.commentBodyInput.value.trim(),
            parentId: activeReplyParentId || undefined
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (el.commentErrorMsg) { el.commentErrorMsg.textContent = (data && data.error) || 'Failed'; el.commentErrorMsg.classList.remove('hidden'); }
          return;
        }
        el.commentBodyInput.value = '';
        clearReplyTarget();
        playUiSound('reply');
        if (data.pending) {
          showToast(lang === 'bn'
            ? 'আপনার মন্তব্যটি রিভিউয়ের জন্য জমা হয়েছে।'
            : 'Your comment has been submitted for review.');
          return;
        }
        rememberMyCommentId(data.comment && data.comment.id);
        if (!Array.isArray(activeDetailPost.comments)) activeDetailPost.comments = [];
        if (data.comment && !activeDetailPost.comments.some((c) => c.id === data.comment.id)) {
          activeDetailPost.comments.push(data.comment);
        }
        activeDetailPost.commentCount = data.commentCount;
        const inFeed = loadedPosts.find((p) => p.id === activeDetailPost.id);
        if (inFeed) {
          inFeed.commentCount = data.commentCount;
          if (Array.isArray(inFeed.comments) && data.comment && !inFeed.comments.some((c) => c.id === data.comment.id)) {
            inFeed.comments.push(data.comment);
          }
        }
        renderDetailModal(activeDetailPost, false);
        renderFeed();
        showToast(t('commented'));
      } catch {} finally {
        if (el.submitCommentBtn) el.submitCommentBtn.disabled = false;
      }
    });
  }

  const closeStory = () => { hideModal(el.storyModal); };
  if (el.closeStoryModalBtn) el.closeStoryModalBtn.addEventListener('click', closeStory);
  if (el.storyModal) el.storyModal.addEventListener('click', (e) => { if (e.target === el.storyModal) closeStory(); });
  if (el.downloadStoryPngBtn && el.storyCanvas) {
    el.downloadStoryPngBtn.addEventListener('click', () => {
      const a = document.createElement('a');
      a.download = `twostrangersplus-${storyStyle}-${(activeStoryPost && activeStoryPost.id) || 'card'}.png`;
      a.href = el.storyCanvas.toDataURL('image/png');
      a.click();
    });
  }
  if (el.nativeShareStoryBtn && el.storyCanvas) {
    el.nativeShareStoryBtn.addEventListener('click', () => {
      el.storyCanvas.toBlob(async (blob) => {
        if (!blob) return;
        const file = new File([blob], `twostrangersplus-${storyStyle}.png`, { type: 'image/png' });
        try {
          if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: 'Two Strangers+' });
          else await navigator.share({ title: 'Two Strangers+', url: `${location.origin}/post/${activeStoryPost ? activeStoryPost.id : ''}` });
        } catch {}
      }, 'image/png');
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const pairs = [
        [el.storyModal, closeStory],
        [el.detailModal, closeDetailModal],
        [el.publicProfileModal, closePublicProfile],
        [el.writeModal, closeWrite],
        [el.authModal, closeAuthModal],
        [el.unfriendModal, closeUnfriendModal],
        [el.notifModal, () => hideModal(el.notifModal)],
        [el.iosInstallModal, () => hideModal(el.iosInstallModal)]
      ].filter(([m]) => m && !m.classList.contains('hidden'));
      if (pairs.length) {
        pairs.sort((a, b) => (Number(b[0].style.zIndex) || 70) - (Number(a[0].style.zIndex) || 70));
        pairs[0][1]();
      }
    }
  });

  // Mobile virtual keyboard handler: keeps topbar/chat header pinned & hides bottom nav while typing
  let baseViewportH = window.innerHeight;
  function syncVisualViewport() {
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    const topOff = vv ? vv.offsetTop : 0;
    if (h > baseViewportH) baseViewportH = h;
    document.documentElement.style.setProperty('--vvh', `${Math.round(h)}px`);
    document.documentElement.style.setProperty('--vvt', `${Math.round(topOff)}px`);

    const isMobile = window.innerWidth <= 860;
    const heightShrank = baseViewportH - h > 120;
    document.body.classList.toggle('keyboard-open', isMobile && heightShrank);

    if (document.body.classList.contains('in-chat-view')) {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      if (el.chatMessages) el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    }
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncVisualViewport);
    window.visualViewport.addEventListener('scroll', syncVisualViewport);
  }
  window.addEventListener('resize', syncVisualViewport);
  document.addEventListener('focusin', (e) => {
    if (window.innerWidth <= 860 && e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      setTimeout(() => {
        syncVisualViewport();
        if (e.target.closest('.modal-body')) {
          try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {}
        }
      }, 120);
    }
  });
  document.addEventListener('focusout', () => {
    setTimeout(syncVisualViewport, 120);
  });
  syncVisualViewport();

  applyTheme(themeMode);
  applyLanguage();
  // Instant 0ms feed paint from local cache on fresh visits (skip stale flash on explicit reload)
  try {
    const navEntries = performance && performance.getEntriesByType ? performance.getEntriesByType('navigation') : [];
    const isReloadNav = navEntries && navEntries[0] && navEntries[0].type === 'reload';
    if (!isReloadNav) {
      const cachedFeed = JSON.parse(localStorage.getItem(FEED_CACHE_KEY) || 'null');
      const seenSetInit = new Set(seenPostsHistory);
      const freshCached = Array.isArray(cachedFeed) ? cachedFeed.filter((p) => p && (p.pinned || !seenSetInit.has(p.id))) : [];
      if (freshCached.length > 0) {
        loadedPosts = freshCached;
        renderFeed();
      }
    }
  } catch {}
  if (!loadedPosts.length && !document.body.dataset.initialPost) renderFeed();
  restoreSession();
  fetchSiteAnnouncement();
  fetchPosts(true).then(() => {
    const initId = document.body.dataset.initialPost;
    if (initId) openPostDetail(initId);
  });
  setTimeout(() => {
    if (!socket.connected) socket.connect();
  }, 180);

  // Live relative-time ticker: automatically updates "এইমাত্র" -> "1 মি. আগে" -> "2 মি. আগে" without reloading!
  setInterval(() => {
    document.querySelectorAll('[data-ts]').forEach((node) => {
      const ts = Number(node.dataset.ts);
      if (ts > 0) {
        const nextText = formatRelativeTime(ts);
        if (node.textContent !== nextText) node.textContent = nextText;
      }
    });
  }, 30000);
})();
