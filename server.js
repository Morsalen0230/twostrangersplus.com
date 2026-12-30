const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Server } = require('socket.io');

// Zero-dependency .env loader (for local dev; production env vars take priority)
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch {}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false,
  pingInterval: 20000,
  pingTimeout: 60000
});
const PORT = process.env.PORT || process.env.SERVER_PORT || 3005;
const SITE_NAME = (process.env.SITE_NAME || 'Two Strangers+').trim();
const SITE_URL = (process.env.SITE_URL || 'https://twostrangersplus.com').replace(/\/+$/, '');
const DEFAULT_ADMIN_PIN = (process.env.ADMIN_PIN || '78787878').trim();
const IP_SALT = (process.env.IP_SALT || 'mk_bd_salt_2026').trim();

const VALID_CATEGORIES = new Set(['love', 'campus', 'family', 'secret', 'advice']);
const VALID_THEMES = new Set(['none', 'paper', 'emerald', 'indigo', 'crimson', 'amber', 'slate', 'ocean', 'warm', 'mint', 'rose', 'sky', 'night']);
const VALID_REACTIONS = new Set(['heart', 'hug', 'insight', 'wow']);

const MAX_POSTS = 5000;
const MAX_COMMENTS_PER_POST = 200;
const APP_VERSION = '62';

// ============================================================
// PERSISTENT DATA STORAGE
// ============================================================
function resolveDataFile(filename) {
  try {
    const dir = process.env.DATA_DIR || path.join(os.homedir(), '.twostrangersplus-data');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, filename);
  } catch {
    return path.join(__dirname, filename);
  }
}

const POSTS_FILE = resolveDataFile('posts.json');
const BANS_FILE = resolveDataFile('bans.json');
const ADMIN_PIN_FILE = resolveDataFile('admin-pin.json');
const USERS_FILE = resolveDataFile('users.json');
const AVATARS_DIR = path.join(path.dirname(USERS_FILE), 'avatars');
try { fs.mkdirSync(AVATARS_DIR, { recursive: true }); } catch {}

function saveUserImage(dataUrl, prefix = 'av') {
  if (!dataUrl || typeof dataUrl !== 'string') return { url: '' };
  const m = dataUrl.match(/^data:image\/(webp|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return { error: 'শুধুমাত্র WebP বা JPEG ছবি সাপোর্ট করে।' };
  const ext = m[1].toLowerCase() === 'webp' ? 'webp' : 'jpg';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 80 || buf.length > 100 * 1024) {
    return { error: 'সব ছবির সাইজ অবশ্যই ১০০ KB-এর নিচে হতে হবে।' };
  }
  const isWebp = ext === 'webp' && buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  const isJpeg = ext === 'jpg' && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8;
  if (!isWebp && !isJpeg) return { error: 'সঠিক ছবির ফাইল সিলেক্ট করুন।' };
  const pfx = prefix === 'cv' ? 'cv' : 'av';
  const filename = `${pfx}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  try {
    fs.mkdirSync(AVATARS_DIR, { recursive: true });
    fs.writeFileSync(path.join(AVATARS_DIR, filename), buf);
    return { url: `/avatars/${filename}` };
  } catch {
    return { error: 'ছবি সেভ করা যায়নি।' };
  }
}

function saveUserAvatar(dataUrl) {
  return saveUserImage(dataUrl, 'av');
}

function deleteUserAvatarFile(avatarPath) {
  const m = String(avatarPath || '').match(/^\/avatars\/((?:av|cv)_[a-z0-9_-]{8,36}\.(?:webp|jpg))$/i);
  if (!m) return;
  try { fs.unlinkSync(path.join(AVATARS_DIR, m[1])); } catch {}
}
const SETTINGS_FILE = resolveDataFile('settings.json');
const DMS_FILE = resolveDataFile('dms.json');
const VISITS_FILE = resolveDataFile('visits.json');

// Real Visitor & Session Analytics (BD UTC+6 day rollover, persisted across restarts)
function getBdDayKey() {
  return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
}
let visitStats = { dayKey: getBdDayKey(), todayVisits: 0, totalVisits: 0, todayAppInstalls: 0, appInstalls: 0 };
const todayUniqueIps = new Set();
const sessionLastSeen = new Map(); // ipHash -> lastCountedTs
let visitsDirty = false;
try {
  if (fs.existsSync(VISITS_FILE)) {
    const sv = JSON.parse(fs.readFileSync(VISITS_FILE, 'utf8'));
    if (sv && typeof sv === 'object') {
      visitStats.totalVisits = Number(sv.totalVisits) || 0;
      visitStats.appInstalls = Number(sv.appInstalls) || 0;
      if (sv.dayKey === getBdDayKey()) {
        visitStats.todayVisits = Number(sv.todayVisits) || 0;
        visitStats.todayAppInstalls = Number(sv.todayAppInstalls) || 0;
        if (Array.isArray(sv.todayIps)) sv.todayIps.forEach((h) => todayUniqueIps.add(h));
      }
    }
  }
} catch {}

function saveVisitsToDisk(sync = false) {
  visitsDirty = false;
  const payload = JSON.stringify({
    dayKey: visitStats.dayKey,
    todayVisits: visitStats.todayVisits,
    totalVisits: visitStats.totalVisits,
    todayAppInstalls: visitStats.todayAppInstalls,
    appInstalls: visitStats.appInstalls,
    todayIps: Array.from(todayUniqueIps).slice(-25000)
  });
  try {
    if (sync) fs.writeFileSync(VISITS_FILE, payload, 'utf8');
    else fs.writeFile(VISITS_FILE, payload, 'utf8', () => {});
  } catch {}
}

function recordVisit(ipHash) {
  if (!ipHash) return;
  const curDay = getBdDayKey();
  if (visitStats.dayKey !== curDay) {
    visitStats.dayKey = curDay;
    visitStats.todayVisits = 0;
    visitStats.todayAppInstalls = 0;
    todayUniqueIps.clear();
    sessionLastSeen.clear();
    visitsDirty = true;
  }
  if (!todayUniqueIps.has(ipHash)) {
    todayUniqueIps.add(ipHash);
    visitsDirty = true;
  }
  const now = Date.now();
  const prev = sessionLastSeen.get(ipHash) || 0;
  if (now - prev > 30 * 60 * 1000) {
    sessionLastSeen.set(ipHash, now);
    visitStats.todayVisits += 1;
    visitStats.totalVisits += 1;
    visitsDirty = true;
    if (sessionLastSeen.size > 20000) {
      const first = sessionLastSeen.keys().next().value;
      if (first) sessionLastSeen.delete(first);
    }
  }
}

// Persistent Friend Direct Messages (pairKey -> [{ id, from, text, ts }])
const dmsByPair = new Map();
let dmsDirty = false;
try {
  if (fs.existsSync(DMS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(DMS_FILE, 'utf8'));
    if (saved && typeof saved === 'object') {
      for (const [k, list] of Object.entries(saved)) {
        if (Array.isArray(list)) dmsByPair.set(k, list.slice(-100));
      }
    }
  }
} catch {}

function saveDmsToDisk(sync = false) {
  dmsDirty = false;
  const obj = {};
  for (const [k, list] of dmsByPair.entries()) obj[k] = list.slice(-100);
  const payload = JSON.stringify(obj);
  try {
    if (sync) fs.writeFileSync(DMS_FILE, payload, 'utf8');
    else fs.writeFile(DMS_FILE, payload, 'utf8', () => {});
  } catch {}
}

function dmPairKey(a, b) {
  return [String(a || '').toLowerCase(), String(b || '').toLowerCase()].sort().join('::');
}

function areFriends(userA, targetLower) {
  return Boolean(userA && Array.isArray(userA.friends) && userA.friends.some((f) => f.username.toLowerCase() === targetLower));
}

function hasBlocked(userA, targetLower) {
  return Boolean(userA && Array.isArray(userA.blockedUsers) && userA.blockedUsers.includes(String(targetLower || '').toLowerCase()));
}

function hasMsgBlocked(userA, targetLower) {
  const t = String(targetLower || '').toLowerCase();
  if (!userA || !t) return false;
  if (Array.isArray(userA.blockedUsers) && userA.blockedUsers.includes(t)) return true;
  if (Array.isArray(userA.blockedMsgUsers) && userA.blockedMsgUsers.includes(t)) return true;
  return false;
}

function isMutuallyBlocked(userA, userB) {
  if (!userA || !userB) return false;
  return hasBlocked(userA, userB.username) || hasBlocked(userB, userA.username);
}

function isMsgBlockedBetween(userA, userB) {
  if (!userA || !userB) return false;
  return hasMsgBlocked(userA, userB.username) || hasMsgBlocked(userB, userA.username);
}

// Persistent User-to-User Block Log (visible to Admin in /admin -> Blocks tab)
const BLOCKS_LOG_FILE = resolveDataFile('blocks_log.json');
let blockEvents = [];
try {
  if (fs.existsSync(BLOCKS_LOG_FILE)) {
    const saved = JSON.parse(fs.readFileSync(BLOCKS_LOG_FILE, 'utf8'));
    if (Array.isArray(saved)) blockEvents = saved.slice(0, 500);
  }
} catch {}
function saveBlocksLogToDisk(sync = false) {
  const payload = JSON.stringify(blockEvents.slice(0, 500));
  try {
    if (sync) fs.writeFileSync(BLOCKS_LOG_FILE, payload, 'utf8');
    else fs.writeFile(BLOCKS_LOG_FILE, payload, 'utf8', () => {});
  } catch {}
}

// Persistent Chat Reports & Bot/Spam Alerts (Admin reviews: Warn or Ban — NO auto-block)
const CHAT_REPORTS_FILE = resolveDataFile('chat_reports.json');
let chatReports = [];
try {
  if (fs.existsSync(CHAT_REPORTS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(CHAT_REPORTS_FILE, 'utf8'));
    if (Array.isArray(saved)) chatReports = saved.slice(0, 200);
  }
} catch {}
function saveChatReportsToDisk(sync = false) {
  const payload = JSON.stringify(chatReports.slice(0, 200));
  try {
    if (sync) fs.writeFileSync(CHAT_REPORTS_FILE, payload, 'utf8');
    else fs.writeFile(CHAT_REPORTS_FILE, payload, 'utf8', () => {});
  } catch {}
}
const lastBotAlertByIp = new Map();
function addChatReport(entry) {
  const rec = {
    id: `cr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    type: entry.type === 'bot_alert' ? 'bot_alert' : 'user_report',
    reason: String(entry.reason || '').slice(0, 140),
    reportedIpHash: String(entry.reportedIpHash || ''),
    reportedIpMask: String(entry.reportedIpMask || ''),
    reportedDeviceId: String(entry.reportedDeviceId || ''),
    reportedHwFp: String(entry.reportedHwFp || ''),
    reportedUsername: String(entry.reportedUsername || '').slice(0, 32),
    reporterUsername: String(entry.reporterUsername || '').slice(0, 32),
    snippet: String(entry.snippet || '').slice(0, 240),
    recentMessages: Array.isArray(entry.recentMessages) ? entry.recentMessages.slice(-10) : [],
    createdAt: Date.now()
  };
  chatReports.unshift(rec);
  if (chatReports.length > 200) chatReports.length = 200;
  saveChatReportsToDisk(false);
  return rec;
}
function detectChatSpamOrBot(text, recentTexts) {
  const low = String(text || '').toLowerCase();
  if (/farabi[\s'’`._-]*s?[\s._-]*bot|bot\s+here|fariyasx|fariya[\s._-]*sx|fariya.*(room|http|www\.|\.com|\.xyz|\.dev|\.app|pages\.dev|t\.me|wa\.me)/i.test(low)) {
    return { reason: 'Blocked Bot Spam (Farabi/Fariya pattern)', blockDelivery: true };
  }
  if (/(pornhub|xvideos|xnxx|xhamster|redtube|onlyfans|brazzers|xnnx|porn\s*link|18\+\s*link|deshi\s*video\s*link)/i.test(low)) {
    return { reason: 'Blocked Porn / Adult Link in Chat', blockDelivery: true };
  }
  if (/(https?:\/\/|www\.|t\.me\/|wa\.me\/|bit\.ly\/|tinyurl\.com\/|youtu\.be\/|pages\.dev|workers\.dev|vercel\.app|netlify\.app|web\.app|[a-z0-9-]+\.(com|net|org|xyz|top|site|click|shop|vip|xxx|sex|porn|live|website|online|info|me|io|tv|dev|app)\b)/i.test(low) && !low.includes('twostrangersplus.com')) {
    return { reason: 'Blocked External / Spam Link in Chat', blockDelivery: true };
  }
  if (Array.isArray(recentTexts) && text.length >= 8) {
    const sameCount = recentTexts.filter((x) => x === text).length;
    if (sameCount >= 2) {
      return { reason: 'Repeated Copy-Paste Spam (3x same message)', blockDelivery: false };
    }
  }
  return null;
}

const CHAT_MORF_HARASS_RE = /(?:^|\b)(m\s*[/\\|]\s*f|m\s+or\s+f|f\s+or\s+m|male\s+or\s+female|boy\s+or\s+girl|horny|h0rny|sex\s*chat|nudes?|send\s*pic|chele\s+na\s+meye|ছেলে\s*না\s*মেয়ে)(?:\b|$)/i;

let appSettings = {
  requirePostApproval: true,
  seedVersion: 0,
  customBlockedWords: [],
  announcement: { id: '', text: '', updatedAt: 0 },
  ipCooldownMinutes: {}
};
try {
  if (fs.existsSync(SETTINGS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    if (saved && typeof saved.requirePostApproval === 'boolean') {
      appSettings.requirePostApproval = saved.requirePostApproval;
    }
    if (saved && typeof saved.seedVersion === 'number') {
      appSettings.seedVersion = saved.seedVersion;
    }
    if (saved && Array.isArray(saved.customBlockedWords)) {
      appSettings.customBlockedWords = saved.customBlockedWords
        .map((w) => String(w || '').trim().toLowerCase())
        .filter((w) => w.length >= 2)
        .slice(0, 500);
    }
    if (saved && saved.announcement && typeof saved.announcement.text === 'string') {
      appSettings.announcement = {
        id: String(saved.announcement.id || ''),
        text: saved.announcement.text.trim().slice(0, 400),
        updatedAt: Number(saved.announcement.updatedAt) || 0
      };
    }
    if (saved && saved.ipCooldownMinutes && typeof saved.ipCooldownMinutes === 'object') {
      const cleanMap = {};
      for (const [k, v] of Object.entries(saved.ipCooldownMinutes)) {
        const mins = Math.round(Number(v) || 0);
        if (k && mins >= 2 && mins <= 1440) cleanMap[String(k)] = mins;
      }
      appSettings.ipCooldownMinutes = cleanMap;
    }
  }
} catch {}

function saveSettingsToDisk(sync = false) {
  const payload = JSON.stringify(appSettings);
  try {
    if (sync) fs.writeFileSync(SETTINGS_FILE, payload, 'utf8');
    else fs.writeFile(SETTINGS_FILE, payload, 'utf8', () => {});
  } catch {}
}

function isValidThemeOrHex(val) {
  const s = String(val || '').trim().toLowerCase();
  return VALID_THEMES.has(s) || /^#[0-9a-f]{6}$/.test(s);
}

function isPostPublic(p) {
  return Boolean(p && !p.hidden && p.status !== 'pending');
}

// ============================================================
// USERNAME-ONLY ACCOUNTS & FRIENDS PERSISTENCE
// ============================================================
const usersByUsername = new Map(); // usernameLower -> user
const sessionsByToken = new Map(); // token -> { usernameLower, createdAt }
const SESSION_TTL_MS = 90 * 24 * 3600 * 1000;
let usersDirty = false;

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function hashPasswordAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(derivedKey.toString('hex'));
    });
  });
}

function verifyPassword(password, salt, expectedHex) {
  try {
    const a = Buffer.from(hashPassword(password, salt), 'hex');
    const b = Buffer.from(String(expectedHex || ''), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

async function verifyPasswordAsync(password, salt, expectedHex) {
  try {
    const a = Buffer.from(await hashPasswordAsync(password, salt), 'hex');
    const b = Buffer.from(String(expectedHex || ''), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function generateRecoveryCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = () => Array.from({ length: 4 }, () => chars[crypto.randomInt(0, chars.length)]).join('');
  return `RCV-${seg()}-${seg()}-${seg()}`;
}

function normalizeAvatar(val, seed = '') {
  if (typeof val === 'string' && /^\/avatars\/av_[a-z0-9_-]{8,36}\.(webp|jpg)$/i.test(val)) return val;
  if (val === 'boy' || val === 'girl') return val;
  let sum = 0;
  for (let i = 0; i < String(seed).length; i++) sum += String(seed).charCodeAt(i);
  return sum % 2 === 0 ? 'boy' : 'girl';
}

function normalizeCover(val) {
  if (typeof val === 'string' && /^\/avatars\/cv_[a-z0-9_-]{8,36}\.(webp|jpg)$/i.test(val)) return val;
  return '';
}

function sanitizeFriends(raw, selfUsernameLower = '') {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const f of raw) {
    if (!f || typeof f !== 'object') continue;
    const uname = String(f.username || '').trim().slice(0, 20);
    const key = uname.toLowerCase();
    if (!key || key === selfUsernameLower || seen.has(key)) continue;
    seen.add(key);
    out.push({
      username: uname,
      displayName: String(f.displayName || uname).trim().slice(0, 24) || uname,
      avatar: normalizeAvatar(f.avatar, uname),
      addedAt: Number(f.addedAt) || Date.now()
    });
    if (out.length >= 100) break;
  }
  return out;
}

function toPublicUser(u) {
  const notifs = Array.isArray(u.notifications) ? u.notifications : [];
  return {
    username: u.username,
    email: u.email || '',
    displayName: u.displayName || u.username,
    bio: u.bio || '',
    city: u.city || '',
    birthYear: u.birthYear || null,
    avatar: normalizeAvatar(u.avatar, u.username),
    cover: normalizeCover(u.cover),
    friends: Array.isArray(u.friends) ? u.friends : [],
    blockedUsers: Array.isArray(u.blockedUsers) ? u.blockedUsers : [],
    blockedMsgUsers: Array.isArray(u.blockedMsgUsers) ? u.blockedMsgUsers : [],
    incomingRequests: Array.isArray(u.incomingRequests) ? u.incomingRequests : [],
    unreadNotifs: notifs.filter((n) => n && !n.read).length,
    createdAt: u.createdAt
  };
}

function pushUserNotification(usernameLower, notif) {
  if (!usernameLower) return;
  const user = usersByUsername.get(String(usernameLower).toLowerCase());
  if (!user) return;
  if (!Array.isArray(user.notifications)) user.notifications = [];
  // Collapse unread DM notifications from the same sender so offline messages stay clean
  if (notif.type === 'dm' && notif.fromUsername) {
    const fl = String(notif.fromUsername).toLowerCase();
    user.notifications = user.notifications.filter((n) => !(n && n.type === 'dm' && !n.read && String(n.fromUsername || '').toLowerCase() === fl));
  }
  const item = {
    id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    type: notif.type || 'info',
    text: String(notif.text || '').slice(0, 180),
    postId: notif.postId || '',
    fromUsername: notif.fromUsername || '',
    fromDisplayName: notif.fromDisplayName || '',
    fromAvatar: notif.fromAvatar || '',
    read: false,
    createdAt: Date.now()
  };
  user.notifications.unshift(item);
  if (user.notifications.length > 50) user.notifications.length = 50;
  saveUsersToDisk(false);
  const sid = onlineByUser.get(user.username.toLowerCase());
  if (sid && io.sockets.sockets.has(sid)) {
    io.to(sid).emit('user_notification', {
      notification: item,
      unreadCount: user.notifications.filter((n) => n && !n.read).length
    });
  }
}

try {
  if (fs.existsSync(USERS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    if (saved && Array.isArray(saved.users)) {
      for (const u of saved.users) {
        if (u && u.username && u.passwordHash && u.salt) {
          usersByUsername.set(u.username.toLowerCase(), u);
        }
      }
    }
    if (saved && Array.isArray(saved.sessions)) {
      const now = Date.now();
      for (const s of saved.sessions) {
        if (s && s.token && s.usernameLower && now - (s.createdAt || 0) < SESSION_TTL_MS) {
          sessionsByToken.set(s.token, { usernameLower: s.usernameLower, createdAt: s.createdAt });
        }
      }
    }
  }
} catch {}

function saveUsersToDisk(sync = false) {
  usersDirty = false;
  const payload = JSON.stringify({
    users: Array.from(usersByUsername.values()),
    sessions: Array.from(sessionsByToken.entries()).map(([token, v]) => ({ token, ...v }))
  });
  try {
    if (sync) fs.writeFileSync(USERS_FILE, payload, 'utf8');
    else fs.writeFile(USERS_FILE, payload, 'utf8', () => {});
  } catch {}
}

function extractBearer(req) {
  const h = String((req.headers && req.headers.authorization) || '').trim();
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

function getUserByToken(token) {
  if (!token) return null;
  const sess = sessionsByToken.get(String(token).trim());
  if (!sess) return null;
  if (Date.now() - sess.createdAt > SESSION_TTL_MS) {
    sessionsByToken.delete(token);
    usersDirty = true;
    return null;
  }
  return usersByUsername.get(sess.usernameLower) || null;
}

let currentAdminPin = DEFAULT_ADMIN_PIN;
try {
  if (fs.existsSync(ADMIN_PIN_FILE)) {
    const saved = JSON.parse(fs.readFileSync(ADMIN_PIN_FILE, 'utf8'));
    if (saved && typeof saved.pin === 'string' && saved.pin.trim().length >= 6) {
      currentAdminPin = saved.pin.trim();
    }
  }
} catch {}

const bannedIps = new Map(); // ipHash -> { ipMask, reason, until }
try {
  if (fs.existsSync(BANS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(BANS_FILE, 'utf8'));
    if (Array.isArray(saved)) {
      for (const b of saved) {
        if (b && b.ipHash) bannedIps.set(b.ipHash, b);
      }
    }
  }
} catch {}

function saveBansToDisk(sync = false) {
  const payload = JSON.stringify(Array.from(bannedIps.values()));
  try {
    if (sync) fs.writeFileSync(BANS_FILE, payload, 'utf8');
    else fs.writeFile(BANS_FILE, payload, 'utf8', () => {});
  } catch {}
}

const CURRENT_SEED_VERSION = 2;

function createSeedPosts() {
  const now = Date.now();
  const min = 60 * 1000;
  const hr = 3600 * 1000;
  return [
    {
      id: 'mk1009',
      category: '',
      theme: 'indigo',
      title: '',
      body: 'মানুষ বলে বড় হলে স্বাধীনতা পাওয়া যায়। বড় হয়ে বুঝলাম—স্বাধীনতা মানে আসলে নিজের সব কষ্টের কথা বাসায় না জানিয়ে হাসিমুখে "সব ঠিক আছে আম্মু" বলা।',
      authorTag: 'নামহীন · মিরপুর, ২৪',
      pinned: false,
      reactions: { heart: 194, hug: 128, insight: 46, wow: 9 },
      comments: [
        {
          id: 'c201',
          body: 'কথাটা কলিজায় গিয়ে লাগলো ভাই। মাস শেষে পকেটে ২০০ টাকা থাকলেও বাসায় ফোন দিলে বলি কোনো সমস্যা নেই।',
          authorTag: 'মেস মেম্বার · ফার্মগেট',
          createdAt: now - 6 * min
        }
      ],
      views: 340,
      reports: 0,
      hidden: false,
      createdAt: now - 14 * min
    },
    {
      id: 'mk1010',
      category: 'campus',
      theme: 'none',
      title: 'ক্লাসের শেষ বেঞ্চের মেয়েটা আজও জানলো না',
      body: 'ভার্সিটির চারটা বছর প্রতিদিন যার জন্য ১০ মিনিট আগে ক্লাসে গিয়ে বসতাম, আজ আমাদের ফেয়ারওয়েল হয়ে গেল অথচ একবারও সামনাসামনি বলা হলো না। গ্রুপ ছবি তোলার সময় ও পাশে দাঁড়িয়ে বলল, "ভালো থাকিস, যোগাযোগ রাখিস।" শুধু মাথা নাড়লাম। কিছু মানুষ বোধহয় না বলা গল্প হয়েই সুন্দর থাকে।',
      authorTag: 'নামহীন · ঢাবি, ২৪',
      pinned: false,
      reactions: { heart: 168, hug: 89, insight: 31, wow: 14 },
      comments: [
        {
          id: 'c202',
          body: 'এখনো সময় শেষ হয়ে যায়নি ভাই! একটা সুন্দর মেসেজ দিয়ে অন্তত সত্যিটা জানিয়ে রাখুন, নাহলে ১০ বছর পরও আফসোস থাকবে।',
          authorTag: 'নামহীন · ২৫',
          createdAt: now - 19 * min
        },
        {
          id: 'c203',
          parentId: 'c202',
          replyTo: 'নামহীন · ২৫',
          body: 'একদম ঠিক বলেছেন। হ্যাঁ বা না যাই হোক, বুকের পাথরটা অন্তত নেমে যাবে।',
          authorTag: 'সাদিয়া · ঢাকা',
          createdAt: now - 9 * min
        }
      ],
      views: 286,
      reports: 0,
      hidden: false,
      createdAt: now - 34 * min
    },
    {
      id: 'mk1011',
      category: 'advice',
      theme: 'none',
      title: 'বাসা থেকে বিয়ের চাপ দিচ্ছে, কিন্তু আমি এখনো প্রস্তুত না',
      body: 'বয়স ২৬ হতেই আত্মীয়স্বজনের যেন একটাই প্রশ্ন—বিয়ে কবে? সবে একটা ছোট চাকরিতে ঢুকেছি, নিজের পায়ে ঠিকমতো দাঁড়াতেই আরও ২ বছর লাগবে। এদিকে আম্মু প্রায়ই বায়োডাটা দেখায় আর না করলে মন খারাপ করে। বাসায় কীভাবে শান্তভাবে বোঝাবো যে আমি এখন এই দায়িত্ব নিতে প্রস্তুত না?',
      authorTag: 'নামহীন · উত্তরা, ২৬',
      pinned: false,
      reactions: { heart: 92, hug: 74, insight: 58, wow: 8 },
      comments: [
        {
          id: 'c204',
          body: 'আম্মুকে একদিন একা বসিয়ে আপনার আগামী ২ বছরের ফিন্যান্সিয়াল প্ল্যানটা খুলে বলুন। রাগ না করে একটা নির্দিষ্ট সময় চেয়ে নিলে মা-বাবা ঠিকই বোঝেন।',
          authorTag: 'একজন বড় বোন',
          createdAt: now - 25 * min
        }
      ],
      views: 245,
      reports: 0,
      hidden: false,
      createdAt: now - 52 * min
    },
    {
      id: 'mk1001',
      category: 'love',
      theme: 'none',
      title: '৩ বছর পরও তার কথা মনে পড়ে',
      body: 'সবাই ভাবে আমি মুভ অন করে ফেলেছি, হাসিখুশি থাকি। কিন্তু রাত ২টায় যখন চারপাশ শান্ত হয়ে যায়, তখনো পুরনো চ্যাটগুলোর কথা মনে পড়ে। কাউকে বলতে পারি না কারণ বন্ধুরা হাসাহাসি করে। সত্যিই কি প্রথম ভালোবাসা কখনো ভোলা যায়?',
      authorTag: 'নামহীন · ঢাকা, ২৩',
      pinned: false,
      reactions: { heart: 242, hug: 148, insight: 39, wow: 15 },
      comments: [
        {
          id: 'c101',
          body: 'সময় লাগবে ভাই, কিন্তু একদিন হঠাৎ দেখবেন মনে পড়লেও আর আগের মতো কষ্ট হচ্ছে না। নিজেকে ব্যস্ত রাখুন, আপনি পারবেন।',
          authorTag: 'একজন শুভাকাঙ্ক্ষী',
          createdAt: now - 75 * min
        },
        {
          id: 'c102',
          body: 'ভোলা যায় না, শুধু স্মৃতিটাকে সাথে নিয়ে সামনে এগোতে শিখে যেতে হয়। ভালো থাকবেন।',
          authorTag: 'নামহীন · চট্টগ্রাম',
          createdAt: now - 40 * min
        }
      ],
      views: 618,
      reports: 0,
      hidden: false,
      createdAt: now - 1.6 * hr
    },
    {
      id: 'mk1012',
      category: 'family',
      theme: 'emerald',
      title: '',
      body: 'আজ প্রথম নিজের টিউশনির জমানো টাকা দিয়ে বাবাকে একটা পাঞ্জাবি কিনে দিলাম। বাবা মুখে তেমন কিছু বলেননি, শুধু আলমারিতে রাখার সময় পাঞ্জাবিটায় হাত বুলিয়ে হাসছিলেন—দূর থেকে দেখে চোখ ভিজে গেল।',
      authorTag: 'নামহীন · চট্টগ্রাম, ২১',
      pinned: false,
      reactions: { heart: 386, hug: 142, insight: 64, wow: 27 },
      comments: [
        {
          id: 'c205',
          body: 'পৃথিবীর সবচেয়ে সুন্দর অনুভূতির একটা! বাবারা মুখে ভালোবাসি বলতে পারেন না, কিন্তু মনে মনে আজ উনি সবচেয়ে গর্বিত বাবা।',
          authorTag: 'তানভীর · ঢাকা',
          createdAt: now - 1.2 * hr
        }
      ],
      views: 710,
      reports: 0,
      hidden: false,
      createdAt: now - 2.4 * hr
    },
    {
      id: 'mk1002',
      category: 'family',
      theme: 'none',
      title: 'মধ্যবিত্ত পরিবারের বড় ছেলের চাপ',
      body: 'গ্র্যাজুয়েশন শেষ হয়েছে ৮ মাস হলো। এখনো ভালো চাকরি পাইনি। বাসায় কেউ কিছু বলে না, কিন্তু বাবার মুখের দিকে তাকালে নিজের ভেতরটা ভেঙে যায়। মাঝে মাঝে মনে হয় সব ছেড়ে কোথাও হারিয়ে যাই। যারা এই ফেজ পার করে এসেছেন, কীভাবে ধৈর্য ধরেছিলেন?',
      authorTag: 'বড় ছেলে · রাজশাহী',
      pinned: false,
      reactions: { heart: 265, hug: 204, insight: 53, wow: 11 },
      comments: [
        {
          id: 'c103',
          body: 'আমি দেড় বছর বেকার ছিলাম, এখন আলহামদুলিল্লাহ ভালো জায়গায় আছি। হাল ছাড়বেন না, প্রতিদিন ১% হলেও নিজের স্কিল বাড়ান। এই কঠিন সময়টাই একদিন আপনার সবচেয়ে বড় শক্তি হবে।',
          authorTag: 'নামহীন · ঢাকা, ২৭',
          createdAt: now - 2 * hr
        }
      ],
      views: 690,
      reports: 0,
      hidden: false,
      createdAt: now - 3.3 * hr
    },
    {
      id: 'mk1005',
      category: 'secret',
      theme: 'none',
      title: 'রাত জাগার আসল কারণ',
      body: 'বাসার সবাই ভাবে আমি রাত জেগে ফোন চালাই বা গেম খেলি। আসলে সারা দিন সবার প্রত্যাশা মেটাতে মেটাতে ক্লান্ত হয়ে যাই—রাত ১২টার পরের সময়টুকুই একমাত্র সময় যখন কেউ কিছু চায় না, আর আমি নিজের মতো করে নিঃশ্বাস নিতে পারি।',
      authorTag: 'নাইট আউল · ২৪',
      pinned: false,
      reactions: { heart: 318, hug: 171, insight: 92, wow: 19 },
      comments: [
        {
          id: 'c106',
          body: 'এই কথাটা যেন আমার মনের ভেতর থেকে তুলে এনে লিখলেন! একে "Revenge Bedtime Procrastination" বলে।',
          authorTag: 'নামহীন · ঢাকা',
          createdAt: now - 2.5 * hr
        }
      ],
      views: 812,
      reports: 0,
      hidden: false,
      createdAt: now - 4.2 * hr
    },
    {
      id: 'mk1013',
      category: 'secret',
      theme: 'none',
      title: 'অচেনা একজনের সাথে রাতের ২ ঘণ্টার কথা',
      body: 'কাল রাতে মনটা ভীষণ খারাপ ছিল, র‍্যান্ডম চ্যাটে ঢুকে একজনের সাথে পরিচয় হলো। তার নামও জানি না, চেহারাও দেখিনি—অথচ গত দুই বছরে আমার কোনো কাছের বন্ধুও এত মনোযোগ দিয়ে আমার কথা শোনেনি। মাঝে মাঝে অচেনা মানুষই সবচেয়ে ভালো শ্রোতা হয়।',
      authorTag: 'রাতের পথিক · ঢাকা',
      pinned: false,
      reactions: { heart: 176, hug: 93, insight: 67, wow: 16 },
      comments: [
        {
          id: 'c206',
          body: 'কারণ অচেনা মানুষ আপনাকে জাজ করে না। এই জন্যই এমন জায়গা মাঝে মাঝে বড্ড দরকার হয়।',
          authorTag: 'নামহীন · ২৩',
          createdAt: now - 3.8 * hr
        }
      ],
      views: 465,
      reports: 0,
      hidden: false,
      createdAt: now - 5.5 * hr
    },
    {
      id: 'mk1014',
      category: 'advice',
      theme: 'none',
      title: 'ক্লোজ ফ্রেন্ড টাকা ধার নিয়ে এখন মেসেজ সিন করে না',
      body: 'খুব বিপদে পড়েছিল দেখে নিজের জমানো ৮ হাজার টাকা ধার দিয়েছিলাম ৪ মাস আগে। বলেছিল পরের মাসেই দিয়ে দেবে। এখন দেখি রেস্টুরেন্টে খেতে যায়, ঘুরতে গিয়ে স্টোরি দেয়, অথচ আমার মেসেজ সিনই করে না। বন্ধুত্ব নষ্ট না করে টাকাটা কীভাবে ফেরত চাইবো?',
      authorTag: 'নামহীন · সিলেট, ২৫',
      pinned: false,
      reactions: { heart: 112, hug: 86, insight: 79, wow: 34 },
      comments: [
        {
          id: 'c207',
          body: 'মেসেজ না দিয়ে সরাসরি কল দিন। বলুন আপনার নিজের জরুরি প্রয়োজন, অন্তত দুই কিস্তিতে এই সপ্তাহে আর পরের সপ্তাহে পাঠিয়ে দিতে। যে সিন করে না সে এমনিতেই বন্ধুত্বের দাম দিচ্ছে না।',
          authorTag: 'অভিজ্ঞ একজন',
          createdAt: now - 5 * hr
        }
      ],
      views: 520,
      reports: 0,
      hidden: false,
      createdAt: now - 6.8 * hr
    },
    {
      id: 'mk1003',
      category: 'campus',
      theme: 'none',
      title: 'ভার্সিটিতে এত মানুষ, তবুও একা লাগে',
      body: 'সেকেন্ড ইয়ারে পড়ি। ক্লাসে সবার সাথে কথা হয়, কিন্তু দিন শেষে মন খুলে কথা বলার মতো একজনও নেই। সবার আলাদা আলাদা গ্রুপ আছে, আমি যেন কোথাও ফিট হই না। ভার্সিটি লাইফ কি সবার জন্যই এমন?',
      authorTag: 'ক্যাম্পাস · ২২',
      pinned: false,
      reactions: { heart: 124, hug: 138, insight: 29, wow: 8 },
      comments: [
        {
          id: 'c104',
          body: 'একদম একা নন! আমারও প্রথম ২ বছর এমনই ছিল। একটা ক্লাব বা লাইব্রেরি স্টাডি গ্রুপে জয়েন করুন, দেখবেন ২-৩ জন সত্যিকারের বন্ধু হয়ে যাবে।',
          authorTag: 'সিনিয়র আপু',
          createdAt: now - 6 * hr
        }
      ],
      views: 412,
      reports: 0,
      hidden: false,
      createdAt: now - 8.2 * hr
    },
    {
      id: 'mk1015',
      category: '',
      theme: 'crimson',
      title: '',
      body: 'সবাই শুধু রেজাল্ট আর সাকসেস দেখে, কিন্তু এই পর্যন্ত আসতে কয়টা রাত একা বালিশ ভিজিয়ে নিজেকে সামলাতে হয়েছে—সেই হিসাব কেউ রাখে না।',
      authorTag: 'নামহীন · ২২',
      pinned: false,
      reactions: { heart: 274, hug: 156, insight: 51, wow: 12 },
      comments: [],
      views: 538,
      reports: 0,
      hidden: false,
      createdAt: now - 9.6 * hr
    },
    {
      id: 'mk1004',
      category: 'advice',
      theme: 'none',
      title: 'বেস্ট ফ্রেন্ডের প্রতি অনুভূতি—বলবো নাকি লুকিয়ে রাখবো?',
      body: 'গত ২ বছর ধরে আমার সবচেয়ে কাছের বন্ধুর প্রতি অন্যরকম অনুভূতি কাজ করছে। ও আমাকে খুব বিশ্বাস করে। ভয় লাগছে যদি বলে ফেলি আর ও না করে দেয়, তাহলে আমাদের এত সুন্দর বন্ধুত্বটাও নষ্ট হয়ে যাবে। কী করা উচিত?',
      authorTag: 'নামহীন · খুলনা',
      pinned: false,
      reactions: { heart: 136, hug: 64, insight: 73, wow: 24 },
      comments: [
        {
          id: 'c105',
          body: 'না বললে সারাজীবন আফসোস থেকে যাবে। শান্তভাবে ওকে বলুন এবং এটাও জানান যে উত্তর যাই হোক, আপনি ওর সিদ্ধান্তকে সম্মান করবেন।',
          authorTag: 'নামহীন · ঢাকা',
          createdAt: now - 7.5 * hr
        }
      ],
      views: 485,
      reports: 0,
      hidden: false,
      createdAt: now - 11.4 * hr
    },
    {
      id: 'mk1016',
      category: 'family',
      theme: 'none',
      title: 'মায়ের হাতের খাবারের দাম মেসে না আসলে বোঝা যায় না',
      body: 'বাসায় থাকতে তরকারিতে একটু লবণ কম হলেই মুখ গোমড়া করতাম। আজ ৪ মাস ঢাকার মেসে থেকে বুঝি—মায়ের হাতের সাধারণ ডাল-ভাত আর আলুভর্তাও অমৃত ছিল। শুক্রবার বাসায় যাওয়ার টিকিট কেটেছি, শুধু আম্মুর হাতের রান্না খাবো বলে।',
      authorTag: 'মেস লাইফ · ধানমন্ডি',
      pinned: false,
      reactions: { heart: 295, hug: 118, insight: 44, wow: 9 },
      comments: [
        {
          id: 'c208',
          body: 'বাড়ি যাওয়ার আগের রাতের আনন্দটাই অন্যরকম ভাই! নিরাপদে যান।',
          authorTag: 'প্রবাসী ছাত্র · ময়মনসিংহ',
          createdAt: now - 10 * hr
        }
      ],
      views: 560,
      reports: 0,
      hidden: false,
      createdAt: now - 13.8 * hr
    },
    {
      id: 'mk1006',
      category: 'advice',
      theme: 'none',
      title: 'ক্যারিয়ার নাকি ভালোবাসা—কোনটা বেছে নেবো?',
      body: 'বিদেশে মাস্টার্স করার জন্য ফুল স্কলারশিপ পেয়েছি, যা আমার ছোটবেলার স্বপ্ন। কিন্তু আমার পার্টনার চায় আমি দেশেই থাকি, লং ডিস্ট্যান্সে ও রাজি না। মন আর মস্তিষ্কের মাঝে আটকে গেছি। আপনারা আমার জায়গায় হলে কী করতেন?',
      authorTag: 'নামহীন · ২৫',
      pinned: false,
      reactions: { heart: 107, hug: 62, insight: 124, wow: 35 },
      comments: [
        {
          id: 'c107',
          body: 'যে আপনাকে সত্যিই ভালোবাসে, সে আপনার স্বপ্নের পথে বাধা হবে না—বরং পাশে দাঁড়াবে। স্কলারশিপ ছাড়বেন না।',
          authorTag: 'একজন বড় ভাই',
          createdAt: now - 12 * hr
        }
      ],
      views: 498,
      reports: 0,
      hidden: false,
      createdAt: now - 16.5 * hr
    },
    {
      id: 'mk1017',
      category: 'secret',
      theme: 'ocean',
      title: '',
      body: 'Sometimes all you really need at 1 AM is one kind stranger who listens without trying to fix or judge your whole life.',
      authorTag: 'Night Listener · Dhaka',
      pinned: false,
      reactions: { heart: 212, hug: 109, insight: 68, wow: 14 },
      comments: [
        {
          id: 'c209',
          body: '100% true. Being heard without judgment is rare these days.',
          authorTag: 'Stranger · Gulshan',
          createdAt: now - 15 * hr
        }
      ],
      views: 445,
      reports: 0,
      hidden: false,
      createdAt: now - 19.2 * hr
    },
    {
      id: 'mk1007',
      category: 'campus',
      theme: 'none',
      title: 'শেষ ক্লাসের দিনটা খুব মিস করি',
      body: 'কর্পোরেট অফিসে সকাল ৯টা থেকে সন্ধ্যা ৭টা পর্যন্ত কাজ করতে করতে আজ হঠাৎ ভার্সিটির টং-এর চা আর বন্ধুদের সাথে বৃষ্টিতে ভেজার কথা মনে পড়ে গেল। তখন ভাবতাম কবে পড়াশোনা শেষ হবে, আর এখন মনে হয় ওই দিনগুলোই জীবনের সেরা সময় ছিল।',
      authorTag: 'এক্স-স্টুডেন্ট · ২৬',
      pinned: false,
      reactions: { heart: 184, hug: 81, insight: 52, wow: 14 },
      comments: [],
      views: 375,
      reports: 0,
      hidden: false,
      createdAt: now - 22.5 * hr
    },
    {
      id: 'mk1018',
      category: 'love',
      theme: 'none',
      title: 'ব্লক লিস্ট খুলে প্রোফাইল দেখাটা কি দুর্বলতা?',
      body: 'প্রায় ৮ মাস হয়ে গেল আমাদের কোনো কথা হয় না। তবুও মাসে এক-দুইবার দূর থেকে শুধু দেখে আসি ও ভালো আছে কি না। মেসেজ দিই না, বিরক্তও করি না—ওর হাসিখুশি ছবি দেখলে একধরনের অদ্ভুত শান্তি লাগে।',
      authorTag: 'নামহীন · বরিশাল, ২৩',
      pinned: false,
      reactions: { heart: 158, hug: 114, insight: 37, wow: 19 },
      comments: [
        {
          id: 'c210',
          body: 'এটা দুর্বলতা না, এটা নিঃস্বার্থ মায়া। তবে নিজের ভালোর জন্য ধীরে ধীরে এই অভ্যাসটা কমানোর চেষ্টা করুন, নাহলে নতুন করে শুরু করতে কষ্ট হবে।',
          authorTag: 'নামহীন · ২৪',
          createdAt: now - 24 * hr
        }
      ],
      views: 410,
      reports: 0,
      hidden: false,
      createdAt: now - 29 * hr
    },
    {
      id: 'mk1008',
      category: 'secret',
      theme: 'none',
      title: 'Still proud of surviving this year quietly',
      body: 'Nobody around me knows how close I came to giving up on my studies and myself a few months ago. I never posted about it on social media, never told my parents. Today I passed my finals and bought myself a cup of tea alone. Just wanted to tell someone—I made it.',
      authorTag: 'Anonymous · Dhaka',
      pinned: false,
      reactions: { heart: 268, hug: 149, insight: 63, wow: 24 },
      comments: [
        {
          id: 'c108',
          body: 'So proud of you stranger! Quiet victories are the strongest ones. Keep going!',
          authorTag: 'Anonymous',
          createdAt: now - 30 * hr
        }
      ],
      views: 610,
      reports: 0,
      hidden: false,
      createdAt: now - 38 * hr
    }
  ];
}

let posts = [];
let postsDirty = false;
try {
  if (fs.existsSync(POSTS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
    if (Array.isArray(saved) && saved.length > 0) {
      posts = saved;
    } else {
      posts = createSeedPosts();
      appSettings.seedVersion = CURRENT_SEED_VERSION;
      saveSettingsToDisk(true);
      postsDirty = true;
    }
  } else {
    posts = createSeedPosts();
    appSettings.seedVersion = CURRENT_SEED_VERSION;
    saveSettingsToDisk(true);
    postsDirty = true;
  }
} catch {
  posts = createSeedPosts();
  appSettings.seedVersion = CURRENT_SEED_VERSION;
  saveSettingsToDisk(true);
  postsDirty = true;
}

// One-time non-destructive seed upgrade so live servers get the 18 fresh demo stories while keeping all real user posts/comments
if (appSettings.seedVersion < CURRENT_SEED_VERSION) {
  const freshSeeds = createSeedPosts();
  const existingById = new Map(posts.map((p) => [p.id, p]));
  const userPosts = posts.filter((p) => p && !/^mk10\d{2}$/.test(String(p.id || '')));
  const upgradedSeeds = freshSeeds.map((seed) => {
    const old = existingById.get(seed.id);
    if (!old) return seed;
    const seedCmtIds = new Set((seed.comments || []).map((c) => c.id));
    const extraUserCmts = (Array.isArray(old.comments) ? old.comments : []).filter((c) => c && !seedCmtIds.has(c.id));
    return {
      ...seed,
      pinned: typeof old.pinned === 'boolean' ? old.pinned : seed.pinned,
      hidden: Boolean(old.hidden),
      comments: [...(seed.comments || []), ...extraUserCmts]
    };
  });
  posts = [...userPosts, ...upgradedSeeds];
  appSettings.seedVersion = CURRENT_SEED_VERSION;
  saveSettingsToDisk(true);
  postsDirty = true;
}

// Ensure legacy seeded demo posts are never stuck pinned above real user posts
for (const p of posts) {
  if (p && /^mk10\d{2}$/.test(String(p.id || '')) && p.pinned) {
    p.pinned = false;
    postsDirty = true;
  }
}

function savePostsToDisk(sync = false) {
  postsDirty = false;
  const payload = JSON.stringify(posts.slice(0, MAX_POSTS));
  try {
    if (sync) fs.writeFileSync(POSTS_FILE, payload, 'utf8');
    else fs.writeFile(POSTS_FILE, payload, 'utf8', () => {});
  } catch {}
}

setInterval(() => {
  if (postsDirty) savePostsToDisk(false);
  if (usersDirty) saveUsersToDisk(false);
  if (dmsDirty) saveDmsToDisk(false);
  if (visitsDirty) saveVisitsToDisk(false);
}, 8000).unref();

function emitPostViewToOwner(post) {
  if (!post || !post.id) return;
  const room = `owner:${post.id}`;
  const payload = { id: post.id, views: post.views };
  io.to(room).emit('post_viewed', payload);
  if (post.ownerUsername) {
    const sid = onlineByUser.get(String(post.ownerUsername).toLowerCase());
    const roomSet = io.sockets.adapter.rooms.get(room);
    if (sid && (!roomSet || !roomSet.has(sid))) {
      io.to(sid).emit('post_viewed', payload);
    }
  }
}

// Gradual organic post view growth: reaches 200+ in ~2-3h, then keeps growing slowly & naturally
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (let i = 0; i < posts.length; i += 1) {
    const p = posts[i];
    if (!p || p.hidden || p.status === 'pending') continue;
    const cur = Number(p.views) || 0;
    const ageMs = now - (Number(p.createdAt) || 0);
    let inc = 0;
    if (cur < 215) {
      if (Math.random() < 0.72) {
        inc = 1 + Math.floor(Math.random() * 4); // +1..4 every ~90s => ~200+ in 2-3 hours
      }
    } else if (ageMs < 48 * 3600 * 1000) {
      if (Math.random() < 0.22) {
        inc = 1 + Math.floor(Math.random() * 2); // +1..2 slowly on recent posts
      }
    } else if (Math.random() < 0.05) {
      inc = 1; // gentle long-tail trickle on older posts
    }
    if (inc > 0) {
      p.views = cur + inc;
      changed = true;
      if (ageMs < 7 * 24 * 3600 * 1000) {
        emitPostViewToOwner(p);
      }
    }
  }
  if (changed) postsDirty = true;
}, 90 * 1000).unref();

process.on('SIGTERM', () => {
  savePostsToDisk(true);
  saveBansToDisk(true);
  saveUsersToDisk(true);
  saveSettingsToDisk(true);
  saveDmsToDisk(true);
  saveVisitsToDisk(true);
  process.exit(0);
});
process.on('SIGINT', () => {
  savePostsToDisk(true);
  saveBansToDisk(true);
  saveUsersToDisk(true);
  saveSettingsToDisk(true);
  saveDmsToDisk(true);
  saveVisitsToDisk(true);
  process.exit(0);
});

// ============================================================
// HELPERS, MODERATION & RATE LIMITING
// ============================================================
function getClientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function hashIp(ip) {
  return crypto.createHash('sha256').update(`${IP_SALT}:${ip}`).digest('hex').slice(0, 16);
}

// Hash ISP/Mobile IPv6 /64 subscriber prefix (stops IPv6 privacy address rotation on same SIM/router; skips shared Cloudflare WARP 2a09:bac0::/29)
function hashIp64(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s.includes(':') || s.startsWith('2a09:bac')) return '';
  try {
    const clean = s.split('%')[0];
    const sides = clean.split('::');
    if (sides.length > 2) return '';
    const left = sides[0] ? sides[0].split(':').filter(Boolean) : [];
    const right = sides.length === 2 && sides[1] ? sides[1].split(':').filter(Boolean) : [];
    const fill = Math.max(0, 8 - (left.length + right.length));
    const full = [...left, ...Array(fill).fill('0'), ...right].map((h) => h.padStart(4, '0'));
    if (full.length < 4) return '';
    const prefix64 = full.slice(0, 4).join(':');
    return crypto.createHash('sha256').update(`${IP_SALT}:v6p64:${prefix64}`).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

function maskIp(ip) {
  const s = String(ip || 'unknown');
  if (s.includes('.')) {
    const parts = s.split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.*.*` : s;
  }
  return s.slice(0, 10) + '…';
}

function parseCookieMap(cookieHeader) {
  const out = {};
  const raw = String(cookieHeader || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function getDeviceIdFromReq(req) {
  const h = String((req && req.headers && req.headers['x-device-id']) || '').trim();
  if (/^[a-zA-Z0-9_-]{8,48}$/.test(h)) return h;
  const cookies = parseCookieMap(req && req.headers && req.headers.cookie);
  const c = String(cookies.mk_dev_id || '').trim();
  if (/^[a-zA-Z0-9_-]{8,48}$/.test(c)) return c;
  return '';
}

function getDeviceIdFromSocket(socket) {
  const authDev = String((socket && socket.handshake && socket.handshake.auth && socket.handshake.auth.deviceId) || '').trim();
  if (/^[a-zA-Z0-9_-]{8,48}$/.test(authDev)) return authDev;
  const cookies = parseCookieMap(socket && socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie);
  const c = String(cookies.mk_dev_id || '').trim();
  if (/^[a-zA-Z0-9_-]{8,48}$/.test(c)) return c;
  return '';
}

function getHwFpFromReq(req) {
  const h = String((req && req.headers && req.headers['x-hw-fp']) || '').trim().toLowerCase();
  if (/^[a-f0-9]{10,40}$/.test(h)) return h;
  const cookies = parseCookieMap(req && req.headers && req.headers.cookie);
  const c = String(cookies.mk_hw_fp || '').trim().toLowerCase();
  if (/^[a-f0-9]{10,40}$/.test(c)) return c;
  return '';
}

function getHwFpFromSocket(socket) {
  const authFp = String((socket && socket.handshake && socket.handshake.auth && socket.handshake.auth.hwFp) || '').trim().toLowerCase();
  if (/^[a-f0-9]{10,40}$/.test(authFp)) return authFp;
  const cookies = parseCookieMap(socket && socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie);
  const c = String(cookies.mk_hw_fp || '').trim().toLowerCase();
  if (/^[a-f0-9]{10,40}$/.test(c)) return c;
  return '';
}

function parseBanLockCookie(cookieHeader) {
  const cookies = parseCookieMap(cookieHeader);
  const raw = String(cookies.mk_ban_lock || '').trim();
  if (!raw) return null;
  if (raw.includes('|')) {
    const [gid, uStr] = raw.split('|');
    const until = (uStr === 'perm' || uStr === '0') ? 0 : Number(uStr);
    if (!gid) return null;
    if (until === 0 || (Number.isFinite(until) && until > Date.now())) {
      return { groupId: gid, until };
    }
    return null;
  }
  if (raw === 'perm' || raw === '0') return { groupId: '', until: 0 };
  const ts = Number(raw);
  if (Number.isFinite(ts) && ts > Date.now()) return { groupId: '', until: ts };
  return null;
}

function getBanRecord(key) {
  if (!key) return null;
  const rec = bannedIps.get(key);
  if (!rec) return null;
  if (rec.until && rec.until > 0 && rec.until <= Date.now()) {
    bannedIps.delete(key);
    saveBansToDisk(false);
    return null;
  }
  return rec;
}

function isBanGroupStillActive(groupId) {
  if (!groupId) return false;
  const now = Date.now();
  for (const [k, rec] of bannedIps.entries()) {
    if (!rec || rec.groupId !== groupId) continue;
    if (rec.until && rec.until > 0 && rec.until <= now) {
      bannedIps.delete(k);
      continue;
    }
    return rec;
  }
  return null;
}

function isIpBanned(ipHash) {
  return Boolean(getBanRecord(ipHash));
}

function findActiveBanRecord({ ipHash, ip64Hash, deviceId, hwFp, usernameLower, cookieHeader }) {
  const uLower = usernameLower ? String(usernameLower).toLowerCase() : '';
  let hit =
    (uLower && getBanRecord(`usr:${uLower}`)) ||
    (deviceId && getBanRecord(`dev:${deviceId}`)) ||
    (hwFp && getBanRecord(`hw:${hwFp}`)) ||
    (ipHash && getBanRecord(ipHash)) ||
    (ip64Hash && getBanRecord(`ip64:${ip64Hash}`)) ||
    null;

  if (!hit && cookieHeader) {
    const lockInfo = parseBanLockCookie(cookieHeader);
    if (lockInfo && lockInfo.groupId) {
      // Only honor cookie lock if the ban group is STILL active in bannedIps (so Admin Unban cleanly releases the device!)
      hit = isBanGroupStillActive(lockInfo.groupId);
    }
  }

  if (hit) {
    const gid = hit.groupId || `bg_${Date.now().toString(36)}`;
    if (!hit.groupId) hit.groupId = gid;
    // Auto-link (cross-infect) new IP, IPv6/64, deviceId & hardware fingerprint if a banned troll rotates VPN/cookies
    let linked = false;
    if (deviceId && !bannedIps.has(`dev:${deviceId}`)) {
      bannedIps.set(`dev:${deviceId}`, { ipHash: `dev:${deviceId}`, ipMask: `Device (${hit.ipMask || 'linked'})`, until: hit.until || 0, groupId: gid });
      linked = true;
    }
    if (hwFp && !bannedIps.has(`hw:${hwFp}`)) {
      bannedIps.set(`hw:${hwFp}`, { ipHash: `hw:${hwFp}`, ipMask: `HW (${hit.ipMask || 'linked'})`, until: hit.until || 0, groupId: gid });
      linked = true;
    }
    if (ipHash && !bannedIps.has(ipHash)) {
      bannedIps.set(ipHash, { ipHash, ipMask: `Linked IP (${hit.ipMask || 'ban'})`, until: hit.until || 0, groupId: gid });
      linked = true;
    }
    if (linked) saveBansToDisk(false);
    return hit;
  }
  return null;
}

function isBannedAny(ipHash, deviceId, usernameLower, hwFp = '', ip64Hash = '', cookieHeader = '') {
  return Boolean(findActiveBanRecord({ ipHash, ip64Hash, deviceId, hwFp, usernameLower, cookieHeader }));
}

function applyFullDeviceBan({ ipHash, ip64Hash, ipMask, deviceId, hwFp, username, until }) {
  const uLower = String(username || '').trim().toLowerCase();
  const maskLbl = String(ipMask || ipHash || uLower || 'unknown');
  const groupId = `bg_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  if (ipHash) bannedIps.set(ipHash, { ipHash, ipMask: maskLbl, until, groupId });
  if (ip64Hash) bannedIps.set(`ip64:${ip64Hash}`, { ipHash: `ip64:${ip64Hash}`, ipMask: `IPv6/64 (${maskLbl})`, until, groupId });
  if (deviceId) bannedIps.set(`dev:${deviceId}`, { ipHash: `dev:${deviceId}`, ipMask: `Device (${maskLbl})`, until, groupId });
  if (hwFp) bannedIps.set(`hw:${hwFp}`, { ipHash: `hw:${hwFp}`, ipMask: `HW (${maskLbl})`, until, groupId });
  if (uLower) bannedIps.set(`usr:${uLower}`, { ipHash: `usr:${uLower}`, ipMask: `User @${uLower}`, until, groupId });
  saveBansToDisk(false);
  for (const [, s] of io.sockets.sockets) {
    const d = (s && s.data) || {};
    const matchIp = (ipHash && d.ipHash === ipHash) || (ip64Hash && d.ip64Hash === ip64Hash);
    const matchDev = deviceId && d.deviceId === deviceId;
    const matchHw = hwFp && d.hwFp === hwFp;
    const matchUser = uLower && onlineByUser.get(uLower) === s.id;
    if (matchIp || matchDev || matchHw || matchUser) {
      try { s.emit('ip_banned', { until, groupId }); } catch {}
      try { s.disconnect(true); } catch {}
    }
  }
}

function touchUserDeviceMeta(user, req) {
  if (!user || !req) return;
  const rawIp = getClientIp(req);
  const nextIpHash = hashIp(rawIp);
  const nextIp64 = req._ip64Hash || hashIp64(rawIp);
  const nextDev = req._deviceId || getDeviceIdFromReq(req);
  const nextHw = req._hwFp || getHwFpFromReq(req);
  let changed = false;
  if (nextIpHash && user.lastIpHash !== nextIpHash) { user.lastIpHash = nextIpHash; user.lastIpMask = maskIp(rawIp); changed = true; }
  if (nextIp64 && user.lastIp64Hash !== nextIp64) { user.lastIp64Hash = nextIp64; changed = true; }
  if (nextDev && user.lastDeviceId !== nextDev) { user.lastDeviceId = nextDev; changed = true; }
  if (nextHw && user.lastHwFp !== nextHw) { user.lastHwFp = nextHw; changed = true; }
  if (changed) usersDirty = true;
}

// Track UNIQUE reporters per offender across Wall + Chat; 5 distinct reporters => automatic 24h Full Device Ban
const offenderReportsMap = new Map(); // key -> { reporters: Set<string>, firstAt: number }
function applyTripleBan({ ipHash, ip64Hash = '', ipMask, deviceId, hwFp = '', username, hours = 24 }) {
  const until = hours <= 0 ? 0 : (Date.now() + hours * 3600 * 1000);
  applyFullDeviceBan({ ipHash, ip64Hash, ipMask, deviceId, hwFp, username, until });
}

function recordOffenderReportAndAutoBan({ ipHash, ip64Hash = '', ipMask, deviceId, hwFp = '', username, reporterKey = '' }) {
  const keys = [];
  if (hwFp) keys.push(`hw:${hwFp}`);
  if (deviceId) keys.push(`dev:${deviceId}`);
  if (ipHash) keys.push(`ip:${ipHash}`);
  if (username) keys.push(`usr:${String(username).toLowerCase()}`);
  if (!keys.length) return false;
  const rKey = String(reporterKey || 'anon');
  // Prevent self-report or empty spam
  if (hwFp && rKey === `hw:${hwFp}`) return false;
  if (deviceId && rKey === `dev:${deviceId}`) return false;
  if (ipHash && rKey === `ip:${ipHash}`) return false;

  const now = Date.now();
  let hit = false;
  for (const key of keys) {
    let rec = offenderReportsMap.get(key);
    if (!rec || now - rec.firstAt > 24 * 3600 * 1000) {
      rec = { reporters: new Set(), firstAt: now };
    }
    rec.reporters.add(rKey);
    offenderReportsMap.set(key, rec);
    if (rec.reporters.size >= 5) hit = true;
  }
  if (offenderReportsMap.size > 10000) offenderReportsMap.clear();
  if (hit) {
    for (const key of keys) offenderReportsMap.delete(key);
    applyTripleBan({ ipHash, ip64Hash, ipMask, deviceId, hwFp, username, hours: 24 });
    return true;
  }
  return false;
}

function stripInvisibleChars(s) {
  return String(s || '').replace(/[\u200B-\u200F\u202A-\u202E\u2060\u3164\u2800\uFEFF]/g, '').trim();
}

function isReservedAdminName(raw) {
  const clean = stripInvisibleChars(raw).toLowerCase();
  if (!clean) return false;
  const folded = clean
    .replace(/[@4]/g, 'a').replace(/[1!|l]/g, 'i').replace(/0/g, 'o').replace(/3/g, 'e').replace(/[5$]/g, 's')
    .replace(/[^a-z\u0980-\u09FF]/g, '');
  if (/(admin|admln|admn|moderator|twostranger|official|staff|support|owner|অ্যাডমিন|এডমিন|অ্যাডমীন|এডমীন|মডারেটর)/.test(folded)) {
    return true;
  }
  return false;
}

const rateBuckets = new Map(); // key -> number[]
function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  const list = (rateBuckets.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxHits) {
    rateBuckets.set(bucketKey, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(bucketKey, list);
  if (rateBuckets.size > 15000) {
    const oldest = rateBuckets.keys().next().value;
    if (oldest) rateBuckets.delete(oldest);
  }
  return true;
}

const BLOCKED_TEXT_RE = /\b(csam|child\s*porn|rape\s*you|kill\s*yourself|kys)\b/i;

// Anti-bypass normalizer: strips hidden quotes/dots/stars/zero-width chars inside words (e.g. "শারী\"রিক" -> "শারীরিক", "s.e.x" -> "sex", "h0rny" -> "horny")
function normalizeForModeration(text) {
  const raw = String(text || '').replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '');
  // Remove punctuation injected *inside* words (letters/Bengali chars on both sides)
  const deSplit = raw.replace(/([A-Za-z\u0980-\u09FF])["'`*_~•·\-./\\|%]+(?=[A-Za-z\u0980-\u09FF])/g, '$1');
  const leet = deSplit
    .toLowerCase()
    .replace(/#/g, 'd')
    .replace(/0/g, 'o')
    .replace(/3/g, 'e')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/1/g, 'i')
    .replace(/!/g, 'i');
  // Collapse 3+ repeated letters (e.g. "hooooorny" -> "horny", "sexxxx" -> "sex")
  const squeezed = leet.replace(/([a-z])\1{2,}/g, '$1');
  return { raw, deSplit, leet, squeezed };
}

// Expanded ~400-term Adult/NSFW/Banglish/Bangla Auto-Hold Filter (ALL emojis allowed freely!)
const AUTO_HOLD_LATIN_RE = /\b(bal|baal|baler|baaler|balta|baler\s*jinis|sauwa|shauwa|sauwar|sauawr|shauwar|shauawr|sawa|shawa|sawar|shawar|sawaa|shauya|sauya|mang|maang|manger|magi|maagi|magir|khanki|khankir|kanki|cuda|cudi|coda|codi|cud|cudai|cudbo|cudacudi|codacodi|chuda|chudi|choda|chodo|chud|chudai|chudbo|chudachudi|chodachodi|madarcod|madarchod|madarchud|madarcud|banchod|bainchod|bainchud|baincud|bokachoda|bokachuda|bokacoda|voda|vodar|boda|bodar|bhoda|gud|guder|dhon|dhoner|nunu|nunur|bara|barar|kuttar|haramjada|haramzadi|randi|rendi|besha|beshya|potita|nangta|nengta|lengta|ulongo|dudh|dudher|dudu|choti|chotigolpo|bichi|bichir|chosa|chosha|chush|chushe|chushbo|tipa|tipbo|ghosha|ghoshbo|sharirik|shoririk|doihik|jouno|joun|jounota|kamuk|kamna|kamros|uttejito|uttejok|chuma|chumu|chummu|lipkiss|smootch|pacha|pachar|nitombo|buker|ontorbas|swopnodosh|birjo|biryo|lingo|joni|yoni|ston|songgom|hostomoithun|dusto|dushtu|dustumi|gorom\s*golpo|sx|sex|sexy|sxy|sexx|sexxx|sexchat|sext|sexting|sextoy|sextoys|sexlife|sexdrive|cybersex|phonesex|voicesex|camsex|videosex|nude|nudes|nud|nudz|nudity|naked|strip|stripping|stripper|undress|undressing|topless|bottomless|braless|pantyless|horny|hrny|hny|horni|hurni|horniness|naughty|noty|notty|naughtiness|lust|lusty|lustful|kinky|kink|kinks|erotic|erotica|sensual|sensuality|aroused|arousal|porn|porno|prn|pornstar|pornhub|xvideos|xnxx|xhamster|brazzers|xxx|nsfw|adult|adlt|boob|boobs|boobie|boobies|bobs|tits|titty|titties|tittie|nipple|nipples|areola|cleavage|bra|panty|panties|thong|lingerie|bikini|booty|butt|buttocks|ass|asses|asshole|arse|dick|dik|dck|dicks|cock|cok|cocks|penis|phallus|shaft|ballsack|testicle|pussy|pusy|pussies|vagina|vulva|clit|clitoris|labia|cunt|twat|anal|analsex|oral|oralsex|bj|blowjob|blowjobs|handjob|hj|titjob|boobjob|footjob|rimjob|rimming|deepthroat|gagging|cum|cums|cumming|cumshot|creampie|facial|sperm|semen|ejaculat\w*|orgasm|orgasms|climax|squirt|squirting|masturbat\w*|fap|fapping|fapper|wank|wanking|wanker|boner|erection|hardon|stiffie|wetness|fuck|fck|fk|fuk|fukc|fucked|fucking|fucker|fuckboy|fuckgirl|fuckbuddy|motherfucker|bitch|bitches|slut|sluts|slutty|whore|whores|hoe|hoes|skank|prostitut\w*|escort|escorts|callgirl|callgirls|gigolo|playboy|pimp|brothel|condom|condoms|dildo|vibrator|buttplug|lube|lubricant|viagra|fwb|ons|hookup|hookups|threesome|foursome|orgy|gangbang|bukkake|incest|taboo|bdsm|bondage|fetish|fetishes|dominatrix|submissive|femdom|cuckold|cuck|swinger|swingers|milf|milfs|gilf|cougar|hentai|ecchi|jav|onlyfans|camgirl|camboy|camshow|chaturbate|stripchat|moan|moaning|groan|spank|spanking|whipping|choking|licking|sucking|fingering|humping|dryhump|grinding|scissoring|doggy|doggystyle|cowgirl|missionary|69ing|pegging|flash|flashing|dickpic|dickpics|nood|noods|sexcam|hornygirl|hornyboy|dirtygirl|dirtyboy|badgirl|sugarbaby|sugardaddy|sugarmommy|quickie|bootycall|buttsex|rimjob)\b/i;

const AUTO_HOLD_BANGLA_RE = /(?:^|[\s.,!?;:()'"“”‘’\-—/|])(বাল|বালের|বালটা|বালছাল|সাওয়া|শাওয়া|সাওয়ার|শাওয়ার|মাং|মাঙ|মাগি|মাগী|মাগির|মাগীর|খানকি|খানকী|খানকির|খানকীর|চুদা|চুদি|চোদা|চোদি|চুদতে|চুদবো|চুদছি|চুদে|চুদাচুদি|চোদাচুদি|চোদনা|মাদারচোদ|বাইনচোদ|বোকাচোদা|চোদ|ধন|ধনের|নুনু|নুনুর|গুদ|গুদের|ভোদা|ভোদার|বাঁড়া|বাড়া|বাড়ার|বিচি|বিচির|রান্ডি|রেন্ডি|বেশ্যা|বেশ্যালয়|পতিতা|পতিতালয়|কলগার্ল|এসকর্ট|নটি|ন্যাংটা|লেংটা|উলঙ্গ|নগ্ন|নগ্নতা|সেক্স|সেক্সি|সেক্সচ্যাট|সেক্সটিং|সেক্সটয়|হর্নি|পর্ন|পর্ণ|পর্নোগ্রাফি|চটি|চটিগল্প|কন্ডম|ভায়াগ্রা|যৌন|যৌনতা|যৌনমিলন|যৌনসুখ|যৌনচাহিদা|যৌনাঙ্গ|সঙ্গম|হস্তমৈথুন|মাস্টারবেট|স্বপ্নদোষ|বীর্য|বীর্যপাত|লিঙ্গ|যোনি|ভগাঙ্কুর|স্তন|স্তনবৃন্ত|দুধ|দুধের|দুদু|নিতম্ব|পাছা|পাছার|অন্তর্বাস|ব্রা|প্যান্টি|বিকিনি|চুমু|চুম্বন|লিপকিস|চোষা|চুষে|চুষবো|টিপা|টিপে|টিপবো|ঘষা|ঘষে|কামুক|কামনা|কামরস|কামোত্তেজনা|উত্তেজক|উত্তেজিত|উত্তেজনা|অ্যাডাল্ট|এডাল্ট|দৈহিক|দৈহিক\s*(?:সম্পর্ক|চাহিদা|সুখ|মিলন)|শারীরিক\s*(?:চাহিদা|সম্পর্ক|সুখ|মিলন|তৃপ্তি)|দুধ\s*টিপা|বডি\s*শো|বডি\s*ম্যাসাজ|ডার্টি\s*(?:চ্যাট|টক|গল্প|মাইন্ড)|ডার্ক\s*(?:চ্যাট|টক|গল্প)|হট\s*(?:চ্যাট|মেয়ে|ছেলে|গল্প|ছবি|ভিডিও|ভাবী|কল|আন্টি)|গোপন\s*(?:ছবি|ভিডিও|সঙ্গী|অঙ্গ|মিলন)|প্রাইভেট\s*(?:ছবি|ভিডিও|চ্যাট|ফান)|রুম\s*ডেট|হোটেল\s*ডেট|ভিডিও\s*কল|নটি\s*(?:চ্যাট|গল্প|মেয়ে|ছেলে)|দুষ্টু\s*(?:কথা|চ্যাট|গল্প|ভাবী|মেয়ে|ছেলে)|পেইড\s*(?:ফান|সার্ভিস|ভিসি|চ্যাট)|রাতের\s*(?:সঙ্গী|ফান|গল্প|খেলা)|সুগার\s*(?:ড্যাডি|মমি|বেবি)|অশ্লীল|রগরগে|আদিম\s*সুখ|রাত\s*কাটাতে|রাত\s*কাটানো|বিছানায়|অর্গাজম|ফোরপ্লে|ব্লোজব|হ্যান্ডজব|মিলফ|থ্রিসাম|বিডিএসএম)(?=$|[\s.,!?;:()'"“”‘’\-—/|])/;

const AUTO_HOLD_OBFUSCATED_RE = /\b(s[*._@$3!]{1,3}x|f[*._@$u!]{1,3}c?k|p[*._@$0o!]{1,2}rn|n[*._@$u!]{1,2}des?|b[*._@$0o!]{1,3}bs?|c[*._@$u!]{1,2}d[ai]|m[*._@$a!]{1,2}gi|h[*._@$0o!]{0,2}rny|d[*._@$i1!]{1,2}ck|p[*._@$u!]{1,2}ssy|t[*._@$i1!]{1,2}ts)\b/i;

const AUTO_HOLD_SOLICIT_RE = /(18\s*\+|21\s*\+|dirty\s*(?:girl|gril|boy|woman|meye|chele|chat|talk|fun|mind|minded|story|game|roleplay)|nasty\s*(?:girl|gril|boy|woman|meye|chele|chat|talk|fun)|(?:open\s*minded|unfiltered|raw)\s*(?:girl|gril|meye|chat|talk|fun)|unfiltered\s*raw|bad\s*intention|dark\s*(?:chat|talk|fun|fantasy)|adult\s*(?:chat|fun|talk|girl|gril|boy|woman|man|story|friend|content|video|pic)|hot\s*(?:girl|gril|boy|chat|call|pic|pics|photo|photos|video|videos|talk|story|aunty|bhabi|vabi|mom)|private\s*(?:photo|photos|pic|pics|video|videos|chat|fun|part|parts|show)|secret\s*(?:photo|photos|pic|pics|video|videos|fun|meet)|(?:pic|pics|photo|photos|video|videos|chobi|nude)\s*(?:exchange|swap|share|trading|trade|daw|dao|send)|share\s*(?:private|hot|nude|secret)\s*(?:photo|photos|pic|pics|video|videos)|no\s*face\s*reveal|without\s*face|face\s*reveal\s*chara|body\s*show|show\s*(?:body|me|ur|your)|live\s*show|cam\s*show|video\s*call|vc\s*(?:kor|korbo|fun|girl|gril|available|paid)|room\s*date|hotel\s*date|real\s*meet|night\s*(?:fun|stand|partner|chat)|midnight\s*fun|late\s*night\s*fun|one\s*night\s*stand|make\s*out|hook\s*up|friends?\s*with\s*benefits|paid\s*(?:fun|service|vc|chat|meet|girl)|sugar\s*(?:daddy|baby|mommy)|happy\s*ending|body\s*massage|jerk\s*off|beat\s*off|rub\s*one\s*out|suck\s*(?:me|my|it)|lick\s*(?:me|my|it)|ride\s*(?:me|my)|kiss\s*me|choke\s*me|eat\s*(?:me|my)\s*out|turned\s*on|so\s*(?:wet|hard|horny)|get\s*me\s*(?:wet|hard|off)|sharirik\s*(?:chahida|somporko|sukh|milon)|voice\s*(?:sex|fun|moan)|role\s*play\s*(?:sex|dirty|adult)|need\s+(?:a\s+)?(?:18\+?\s*|hot\s*|adult\s*|hrny\s*|horny\s*|naughty\s*|dirty\s*|nasty\s*)?(?:gir[ls]{1,3}|gril[s]?|bhabi|aunty)|looking\s+for\s+(?:a\s+)?(?:18\+?\s*|hot\s*|adult\s*|hrny\s*|horny\s*|naughty\s*|dirty\s*|nasty\s*)?(?:gir[ls]{1,3}|gril[s]?|bhabi|aunty)|searching\s+for\s+(?:a\s+)?(?:18\+?\s*|hot\s*|adult\s*|hrny\s*|horny\s*|naughty\s*|dirty\s*|nasty\s*)?(?:gir[ls]{1,3}|gril[s]?|bhabi|aunty)|find\s+(?:a\s+)?(?:18\+?\s*|hot\s*|adult\s*|hrny\s*|horny\s*|naughty\s*|dirty\s*|nasty\s*)?(?:gir[ls]{1,3}|gril[s]?|bhabi|aunty)|any\s+(?:hot|horny|hrny|adult|naughty|dirty|nasty)\s+(?:girl|gril|boy|female|male|bhabi|aunty))/i;

const PHONE_RE = /(?:\+?88[\s.-]?)?01[3-9]\d[\s.-]?\d{3}[\s.-]?\d{4}\b|\b(?:\+?\d[\s.-]?){10,14}\b/;
const LINK_RE = /(https?:\/\/[^\s]+|\bwww\.[^\s]+|\b(?:t\.me|wa\.me|bit\.ly|tinyurl\.com|instagram\.com|facebook\.com|fb\.com|tiktok\.com)\/[^\s]*|\b[a-z0-9-]+\.(?:pages\.dev|workers\.dev|vercel\.app|netlify\.app|web\.app)\b|fariyasx)/i;

const AUTO_HOLD_BANGLA_STEM_RE = /(চুদা|চুদি|চোদা|চোদি|চুদে|চোদনা|চোদন|চুদ|চোদ|চূদ|ঠাপা|ঠাপি|ঠাপ|মাদারচোদ|বাইনচোদ|বোকাচোদা|মাগি|মাগী|খানকি|খানকী|ভোদা|ভুদা|গুদের|গুদ|বাঁড়া|বাড়া|বালের|ধোন|রান্ডি|রাণ্ডি|বেশ্যা|সাওয়া|শাওয়া|শালার|হারামি|হারামজাদা|কুত্তার|শুয়োর|শুওর|হিজলা|হিজড়া|হিলাই|হিলাও|পর্ণ|সেক্স|ন্যুড|পুটকি|দুদু|গোপনাঙ্গ|সুডোল|যৌনাঙ্গ|পুরুষাঙ্গ|স্তন)/;
const AUTO_HOLD_BANGLISH_STEM_RE = /(chuda|chudi|choda|chodi|chude|chodu|chudu|chuida|chodna|chudmaran|maranir|madarchod|maderchod|bainchod|behenchod|bokachoda|bokaachoda|khanki|khanky|khnkir|khnki|mgir|hawwar|hauwar|bhoda|voda|buda|vh[09o*]cd|bh[09o*]cd|guder|baler|randi|beshya|harami|haramjada|kuttar|shuor|hijla|hijra|hilai|hilao|putki|bhosdike|chutiya|lauda|gaand|randwa|\bsaxy\b|\bsexi\b|apu\s*need|come\s*to\s*inb?o?x|\binbx\b)/i;
// Hybrid Bangla+Latin evasion (e.g. "চুdi", "চোda", "মাgi", "খানki", "ভোda")
const AUTO_HOLD_HYBRID_RE = /(চু\s*d|চো\s*d|চ\s*u\s*d|মা\s*g\s*i|খা\s*n\s*k|ভো\s*d|ভু\s*d|গু\s*d|বাঁ\s*r|রা\s*n\s*d|বে\s*s\s*h|chu\s*দ|cho\s*দ|ma\s*গি|khan\s*কি|vo\s*দা)/i;

function hasCopyPasteFlood(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l.length >= 8);
  if (lines.length < 3) return false;
  const counts = new Map();
  for (const l of lines) {
    const c = (counts.get(l) || 0) + 1;
    if (c >= 3) return true;
    counts.set(l, c);
  }
  return false;
}

function needsManualReview(text) {
  const { raw, deSplit, leet, squeezed } = normalizeForModeration(text);
  if (
    hasCopyPasteFlood(raw)
    || AUTO_HOLD_LATIN_RE.test(raw) || AUTO_HOLD_LATIN_RE.test(deSplit) || AUTO_HOLD_LATIN_RE.test(leet) || AUTO_HOLD_LATIN_RE.test(squeezed)
    || AUTO_HOLD_BANGLA_RE.test(raw) || AUTO_HOLD_BANGLA_RE.test(deSplit)
    || AUTO_HOLD_BANGLA_STEM_RE.test(raw) || AUTO_HOLD_BANGLA_STEM_RE.test(deSplit)
    || AUTO_HOLD_BANGLISH_STEM_RE.test(raw) || AUTO_HOLD_BANGLISH_STEM_RE.test(deSplit) || AUTO_HOLD_BANGLISH_STEM_RE.test(leet) || AUTO_HOLD_BANGLISH_STEM_RE.test(squeezed)
    || AUTO_HOLD_HYBRID_RE.test(raw) || AUTO_HOLD_HYBRID_RE.test(deSplit)
    || AUTO_HOLD_OBFUSCATED_RE.test(raw)
    || AUTO_HOLD_SOLICIT_RE.test(raw) || AUTO_HOLD_SOLICIT_RE.test(deSplit) || AUTO_HOLD_SOLICIT_RE.test(leet) || AUTO_HOLD_SOLICIT_RE.test(squeezed)
  ) {
    return true;
  }
  const custom = Array.isArray(appSettings.customBlockedWords) ? appSettings.customBlockedWords : [];
  if (custom.length) {
    const rawLow = raw.toLowerCase();
    const deSplitLow = deSplit.toLowerCase();
    for (const w of custom) {
      if (!w) continue;
      if (rawLow.includes(w) || deSplitLow.includes(w) || leet.includes(w) || squeezed.includes(w)) {
        return true;
      }
    }
  }
  return false;
}

function validateContent(text) {
  if (BLOCKED_TEXT_RE.test(text)) return 'অনুগ্রহ করে শালীন ভাষা ব্যবহার করুন (Please keep content respectful).';
  if (PHONE_RE.test(text)) return 'নিরাপত্তার জন্য ফোন নম্বর পোস্ট করা নিষেধ (Phone numbers are not allowed).';
  if (LINK_RE.test(text)) return 'স্প্যাম প্রতিরোধে ওয়েব লিংক দেওয়া যাবে না (External links are not allowed).';
  return '';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeTrendingScore(p) {
  const r = p.reactions || {};
  const totalReacts = (r.heart || 0) + (r.hug || 0) + (r.insight || 0) + (r.wow || 0);
  const commentWeight = (Array.isArray(p.comments) ? p.comments.length : 0) * 3;
  const ageHours = Math.max(0.5, (Date.now() - (p.createdAt || Date.now())) / (3600 * 1000));
  const freshBonus = totalReacts >= 3 && ageHours < 12 ? Math.round((12 - ageHours) * 12) : 0;
  return (totalReacts * 2.5 + commentWeight * 2 + freshBonus + 1) / Math.pow(ageHours + 6, 0.75);
}

function toPublicPost(p, includeComments = false) {
  const ownerLower = p.isVerifiedAuthor && p.ownerUsername ? String(p.ownerUsername).toLowerCase() : '';
  const ownerUser = ownerLower ? usersByUsername.get(ownerLower) : null;
  const base = {
    id: p.id,
    category: p.category,
    theme: p.theme || 'paper',
    title: p.title || '',
    body: p.body,
    authorTag: p.authorTag || 'নামহীন',
    isAdminPost: Boolean(p.isAdminPost),
    isVerifiedAuthor: Boolean(ownerUser),
    authorUsername: ownerUser ? ownerUser.username : '',
    authorAvatar: ownerUser ? normalizeAvatar(ownerUser.avatar, ownerUser.username) : '',
    pinned: Boolean(p.pinned),
    reactions: {
      heart: Number(p.reactions && p.reactions.heart) || 0,
      hug: Number(p.reactions && p.reactions.hug) || 0,
      insight: Number(p.reactions && p.reactions.insight) || 0,
      wow: Number(p.reactions && p.reactions.wow) || 0
    },
    commentCount: Array.isArray(p.comments) ? p.comments.filter((c) => c && c.status !== 'pending').length : 0,
    views: Number(p.views) || 0,
    createdAt: p.createdAt
  };
  if (includeComments) {
    base.comments = (Array.isArray(p.comments) ? p.comments : [])
      .filter((c) => c && c.status !== 'pending')
      .map((c) => {
      const cuLower = c.authorUsername ? String(c.authorUsername).toLowerCase() : '';
      const cu = cuLower ? usersByUsername.get(cuLower) : null;
      return {
        id: c.id,
        parentId: c.parentId || null,
        repliedToCommentId: c.repliedToCommentId || null,
        replyTo: c.replyTo || '',
        body: c.body,
        authorTag: c.authorTag || 'নামহীন',
        isAdminComment: Boolean(c.isAdminComment),
        isVerifiedAuthor: Boolean(cu),
        authorUsername: cu ? cu.username : '',
        authorAvatar: cu ? normalizeAvatar(cu.avatar, cu.username) : '',
        likes: Number(c.likes) || 0,
        dislikes: Number(c.dislikes) || 0,
        createdAt: c.createdAt
      };
    });
  }
  return base;
}

// ============================================================
// EXPRESS MIDDLEWARE & ROUTES
// ============================================================
app.set('trust proxy', 1);

// Global IP + IPv6/64 + Device + Hardware Fingerprint + User Ban enforcement (blocks ENTIRE website entry; never blocks /admin)
app.use((req, res, next) => {
  if (req.path.startsWith('/admin') || req.path.startsWith('/api/admin') || req.path === '/favicon.svg') return next();
  const rawIp = getClientIp(req);
  const ipHash = hashIp(rawIp);
  const ip64Hash = hashIp64(rawIp);
  const hwFp = getHwFpFromReq(req);
  let devId = getDeviceIdFromReq(req);
  const cookiesToSet = [];
  if (!devId) {
    devId = `d${crypto.randomBytes(8).toString('hex')}`;
    cookiesToSet.push(`mk_dev_id=${devId}; Path=/; Max-Age=315360000; SameSite=Lax`);
  } else {
    const ck = parseCookieMap(req.headers && req.headers.cookie);
    if (ck.mk_dev_id !== devId) {
      cookiesToSet.push(`mk_dev_id=${devId}; Path=/; Max-Age=315360000; SameSite=Lax`);
    }
  }
  if (hwFp) {
    const ck = parseCookieMap(req.headers && req.headers.cookie);
    if (ck.mk_hw_fp !== hwFp) {
      cookiesToSet.push(`mk_hw_fp=${hwFp}; Path=/; Max-Age=315360000; SameSite=Lax`);
    }
  }
  req._deviceId = devId;
  req._hwFp = hwFp;
  req._ip64Hash = ip64Hash;
  const authUser = getUserByToken(extractBearer(req));
  const uLower = authUser ? authUser.username.toLowerCase() : '';
  const banRec = findActiveBanRecord({
    ipHash,
    ip64Hash,
    deviceId: devId,
    hwFp,
    usernameLower: uLower,
    cookieHeader: req.headers && req.headers.cookie
  });
  if (!banRec) {
    // If Admin unbanned this device or ban expired, cleanly clear stale mk_ban_lock cookie
    const ck = parseCookieMap(req.headers && req.headers.cookie);
    if (ck.mk_ban_lock) {
      cookiesToSet.push('mk_ban_lock=; Path=/; Max-Age=0; SameSite=Lax');
    }
    if (cookiesToSet.length) res.setHeader('Set-Cookie', cookiesToSet);
    if (authUser) touchUserDeviceMeta(authUser, req);
    return next();
  }
  const untilVal = Number(banRec.until) || 0;
  const gidVal = String(banRec.groupId || 'bg');
  const lockMaxAge = untilVal === 0 ? 315360000 : Math.max(60, Math.ceil((untilVal - Date.now()) / 1000));
  cookiesToSet.push(`mk_ban_lock=${gidVal}|${untilVal === 0 ? 'perm' : untilVal}; Path=/; Max-Age=${lockMaxAge}; SameSite=Lax`);
  res.setHeader('Set-Cookie', cookiesToSet);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const isPerm = untilVal === 0;
  const remMin = isPerm ? 0 : Math.max(1, Math.ceil((untilVal - Date.now()) / 60000));
  const durLabel = isPerm
    ? 'স্থায়ীভাবে (Permanent Device Ban)'
    : (remMin >= 60 ? `আরও প্রায় ${Math.ceil(remMin / 60)} ঘণ্টা` : `আরও ${remMin} মিনিট`);
  if (req.path.startsWith('/api/')) {
    return res.status(403).json({
      error: `🚫 কমিউনিটি নিয়ম ভঙ্গের কারণে আপনার ডিভাইসটি ${durLabel} এই ওয়েবসাইটে ব্লক করা হয়েছে।`,
      code: 'DEVICE_BANNED',
      until: untilVal,
      groupId: gidVal
    });
  }
  return res.status(403).type('text/html; charset=utf-8').send(
    `<!DOCTYPE html><html lang="bn"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Device Blocked</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#09090b;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px;text-align:center}.box{max-width:430px;background:#18181b;border:1px solid #3f3f46;border-radius:18px;padding:30px 24px;box-shadow:0 20px 50px rgba(0,0,0,.6)}.ico{font-size:2.4rem;margin-bottom:10px}h1{margin:0 0 10px;font-size:1.28rem;color:#f87171}p{margin:0 0 12px;color:#d4d4d8;font-size:0.94rem;line-height:1.6}.tag{display:inline-block;padding:5px 12px;border-radius:999px;background:rgba(239,68,68,.16);color:#fca5a5;font-size:0.82rem;font-weight:700}</style></head><body><div class="box"><div class="ico">🚫</div><h1>এই ডিভাইস থেকে ওয়েবসাইটে প্রবেশ নিষিদ্ধ</h1><p>কমিউনিটি গাইডলাইন ভঙ্গের কারণে আপনার ডিভাইসটি ব্লক করা হয়েছে। এই সময়ে আপনি ওয়েবসাইটে প্রবেশ বা নতুন একাউন্ট খুলতে পারবেন না।</p><span class="tag">মেয়াদ: ${durLabel}</span></div></body></html>`
  );
});

const smallJsonParser = express.json({ limit: '24kb' });
const avatarJsonParser = express.json({ limit: '650kb' });
const restoreJsonParser = express.json({ limit: '25mb' });
app.use((req, res, next) => {
  if (req.path === '/api/admin/restore') return restoreJsonParser(req, res, next);
  if (req.path === '/api/auth/sync' || req.path.endsWith('/comments')) return avatarJsonParser(req, res, next);
  return smallJsonParser(req, res, next);
});

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

const rawIndexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
const rawIndexBuf = Buffer.from(rawIndexHtml, 'utf8');
const gzipIndexBuf = zlib.gzipSync(rawIndexBuf, { level: 6 });
const brIndexBuf = zlib.brotliCompressSync(rawIndexBuf, {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 }
});

function sendFastHtml(req, res, customHtml, cacheHeader) {
  res.setHeader('Cache-Control', cacheHeader);
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const ae = String(req.headers['accept-encoding'] || '');
  if (customHtml === null) {
    if (/\bbr\b/.test(ae)) {
      res.setHeader('Content-Encoding', 'br');
      return res.end(brIndexBuf);
    }
    if (/\bgzip\b/.test(ae)) {
      res.setHeader('Content-Encoding', 'gzip');
      return res.end(gzipIndexBuf);
    }
    return res.end(rawIndexBuf);
  }
  const buf = Buffer.from(customHtml, 'utf8');
  if (/\bgzip\b/.test(ae)) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(zlib.gzipSync(buf, { level: 5 }));
  }
  return res.end(buf);
}

app.get('/', (req, res) => {
  return sendFastHtml(req, res, null, 'no-cache, no-store, must-revalidate');
});

function isPostIndexable(p) {
  if (!isPostPublic(p) || p.autoFlagged) return false;
  const cleanBody = String(p.body || '').replace(/\s+/g, ' ').trim();
  return cleanBody.length >= 25 && !needsManualReview(`${p.title || ''} ${cleanBody}`);
}

// Dynamic SEO-rendered single confession permalink (/post/:id)
app.get('/post/:id', (req, res) => {
  const post = posts.find((p) => p.id === req.params.id && isPostPublic(p));
  if (!post) {
    res.status(404);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return sendFastHtml(req, res, null, 'no-cache');
  }
  const indexable = isPostIndexable(post);
  if (!indexable) res.setHeader('X-Robots-Tag', 'noindex, follow');
  const pageTitle = post.title ? `${post.title} — ${SITE_NAME}` : `${post.body.slice(0, 56).replace(/\s+/g, ' ')} — ${SITE_NAME}`;
  const snippet = post.body.slice(0, 158).replace(/\s+/g, ' ');
  const canonical = `${SITE_URL}/post/${encodeURIComponent(post.id)}`;
  const ssrArticle = `<article class="post-card"><div class="card-top"><div class="card-author-line"><div class="card-author-stack"><span class="card-author">${escapeHtml(post.authorTag || 'নামহীন')}</span></div></div></div>${post.title ? `<h1 class="card-title">${escapeHtml(post.title)}</h1>` : ''}<p class="card-body">${escapeHtml(post.body)}</p></article>`;
  let html = rawIndexHtml
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(pageTitle)}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${escapeHtml(snippet)}" />`)
    .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonical}" />`)
    .replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${escapeHtml(pageTitle)}" />`)
    .replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${escapeHtml(snippet)}" />`)
    .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${canonical}" />`)
    .replace('data-initial-post=""', `data-initial-post="${escapeHtml(post.id)}"`)
    .replace('<section id="feedGrid" class="feed-stream" aria-live="polite"></section>', `<section id="feedGrid" class="feed-stream" aria-live="polite">${ssrArticle}</section>`);
  if (!indexable) {
    html = html.replace(/<meta name="robots" content="[^"]*" \/>/, '<meta name="robots" content="noindex, follow" />');
  }
  return sendFastHtml(req, res, html, 'no-cache');
});

const STATIC_PAGE_CACHE = 'public, max-age=300, s-maxage=14400, stale-while-revalidate=86400';
app.get('/about', (_req, res) => { res.setHeader('Cache-Control', STATIC_PAGE_CACHE); res.sendFile(path.join(__dirname, 'public', 'about.html')); });
app.get('/guidelines', (_req, res) => { res.setHeader('Cache-Control', STATIC_PAGE_CACHE); res.sendFile(path.join(__dirname, 'public', 'guidelines.html')); });
app.get('/privacy', (_req, res) => { res.setHeader('Cache-Control', STATIC_PAGE_CACHE); res.sendFile(path.join(__dirname, 'public', 'privacy.html')); });
app.get('/terms', (_req, res) => { res.setHeader('Cache-Control', STATIC_PAGE_CACHE); res.sendFile(path.join(__dirname, 'public', 'terms.html')); });
app.get('/contact', (_req, res) => { res.setHeader('Cache-Control', STATIC_PAGE_CACHE); res.sendFile(path.join(__dirname, 'public', 'contact.html')); });

app.get('/admin', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/robots.txt', (_req, res) => {
  res.setHeader('Cache-Control', STATIC_PAGE_CACHE);
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const staticUrls = ['/', '/about', '/guidelines', '/privacy', '/terms', '/contact'].map((p) => ({
    loc: `${SITE_URL}${p}`,
    lastmod: today,
    priority: p === '/' ? '1.0' : '0.6'
  }));
  const postUrls = posts
    .filter((p) => isPostIndexable(p))
    .slice(0, MAX_POSTS)
    .map((p) => ({
      loc: `${SITE_URL}/post/${encodeURIComponent(p.id)}`,
      lastmod: new Date(p.createdAt || Date.now()).toISOString().slice(0, 10),
      priority: '0.8'
    }));
  const xml = [...staticUrls, ...postUrls]
    .map((u) => `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n    <priority>${u.priority}</priority>\n  </url>`)
    .join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${xml}\n</urlset>`);
});

app.get('/avatars/:filename', (req, res) => {
  const fname = String(req.params.filename || '');
  if (!/^(?:av|cv)_[a-z0-9_-]{8,36}\.(webp|jpg)$/i.test(fname)) return res.status(404).end();
  const fullPath = path.join(AVATARS_DIR, fname);
  if (!fs.existsSync(fullPath)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(fname.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  return res.sendFile(fullPath);
});

app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// ============================================================
// PUBLIC CONFESSION WALL REST API
// ============================================================
function isDemoPost(p) {
  return Boolean(p && /^mk10\d{2}$/.test(String(p.id || '')));
}

function postEngagement(p) {
  const r = p.reactions || {};
  const totalReacts = (Number(r.heart) || 0) + (Number(r.hug) || 0) + (Number(r.insight) || 0) + (Number(r.wow) || 0);
  const cmtCount = Array.isArray(p.comments) ? p.comments.length : 0;
  return totalReacts * 3 + cmtCount * 5;
}

function seedHash(seed, id, salt = 0) {
  let h = (seed ^ Math.imul(salt + 1, 2654435761)) | 0;
  const s = String(id || '');
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 2246822519);
  }
  h = Math.imul(h ^ (h >>> 15), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function buildMixedTrendingFeed(list, feedSeed, seenSet) {
  const seed = feedSeed || 133791;
  const nowTs = Date.now();
  const adminPinnedReal = list
    .filter((p) => !isDemoPost(p) && Boolean(p.pinned))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const nonPinned = list.filter((p) => !p.pinned);

  const mixPool = (pool) => {
    const realPosts = pool.filter((p) => !isDemoPost(p));
    const demoPosts = pool.filter((p) => isDemoPost(p));

    const realByRecency = [...realPosts].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const recencyRank = new Map();
    realByRecency.forEach((p, idx) => recencyRank.set(p.id, idx));

    const freshReal = [...realPosts].sort((a, b) => {
      const scoreOf = (p) => {
        const r = recencyRank.get(p.id) || 0;
        const isBrandNew = (nowTs - (p.createdAt || 0)) < 10 * 60 * 1000;
        if (isBrandNew) return 100000 - r;
        return Math.max(0, 500 - r * 14) + seedHash(seed, p.id, 1) * 95;
      };
      return scoreOf(b) - scoreOf(a);
    });

    const topReal = [...realPosts].sort((a, b) => {
      const scoreOf = (p) => Math.min(postEngagement(p), 150) * 2.2 + seedHash(seed, p.id, 2) * 65;
      return scoreOf(b) - scoreOf(a);
    });

    const oldReal = [...realPosts].sort((a, b) => {
      const scoreOf = (p) => {
        const r = recencyRank.get(p.id) || 0;
        const bodyLen = Math.min(String(p.body || '').trim().length, 260);
        const eng = Math.min(postEngagement(p), 80);
        return (r >= 4 ? 140 : 0) + bodyLen * 0.25 + eng * 1.1 + seedHash(seed, p.id, 3) * 120;
      };
      return scoreOf(b) - scoreOf(a);
    });

    const maxDemoEng = Math.max(1, ...demoPosts.map((p) => postEngagement(p)));
    const topDemo = [...demoPosts].sort((a, b) => {
      const scoreOf = (p) => (postEngagement(p) / maxDemoEng) * 45 + seedHash(seed, p.id, 4) * 115;
      return scoreOf(b) - scoreOf(a);
    });

    const buckets = { freshReal, topDemo, topReal, oldReal };
    const cursors = { freshReal: 0, topDemo: 0, topReal: 0, oldReal: 0 };
    const used = new Set();
    const out = [];

    const takeNext = (name) => {
      const arr = buckets[name];
      while (cursors[name] < arr.length) {
        const cand = arr[cursors[name]++];
        if (!used.has(cand.id)) {
          used.add(cand.id);
          return cand;
        }
      }
      return null;
    };

    const CYCLE = ['freshReal', 'topDemo', 'topReal', 'freshReal', 'oldReal', 'topReal', 'freshReal'];
    const FALLBACK = ['freshReal', 'topReal', 'oldReal', 'topDemo'];
    let slot = 0;

    while (out.length < pool.length) {
      const preferred = CYCLE[slot % CYCLE.length];
      slot++;
      let picked = takeNext(preferred);
      if (!picked) {
        for (const fb of FALLBACK) {
          picked = takeNext(fb);
          if (picked) break;
        }
      }
      if (!picked) break;
      out.push(picked);
    }
    return out;
  };

  // Strict 2-tier feed: ALL unseen posts first, seen posts ONLY after unseen posts are exhausted
  const unseenPool = seenSet && seenSet.size ? nonPinned.filter((p) => !seenSet.has(p.id)) : nonPinned;
  const seenPool = seenSet && seenSet.size ? nonPinned.filter((p) => seenSet.has(p.id)) : [];

  const result = [];
  const added = new Set();
  for (const p of adminPinnedReal) {
    if (!added.has(p.id)) { added.add(p.id); result.push(p); }
  }
  for (const p of mixPool(unseenPool)) {
    if (!added.has(p.id)) { added.add(p.id); result.push(p); }
  }
  // Shuffle seen posts by seed so if a user finishes all posts, they don't see the exact same repeat order
  const shuffledSeen = [...seenPool].sort((a, b) => seedHash(seed, b.id, 7) - seedHash(seed, a.id, 7));
  for (const p of shuffledSeen) {
    if (!added.has(p.id)) { added.add(p.id); result.push(p); }
  }

  return result;
}

app.get('/api/sec/check', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ok: true });
});

app.get('/api/announcement', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ok: true, announcement: appSettings.announcement || { id: '', text: '', updatedAt: 0 } });
});

app.get('/api/posts', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  recordVisit(hashIp(getClientIp(req)));
  const tab = String(req.query.tab || 'trending').toLowerCase();
  const category = String(req.query.category || 'all').toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(30, parseInt(req.query.limit, 10) || 12));

  let list = posts.filter((p) => isPostPublic(p));
  const viewerForFeed = getUserByToken(extractBearer(req));
  if (viewerForFeed) {
    const vLow = viewerForFeed.username.toLowerCase();
    const bSet = new Set((Array.isArray(viewerForFeed.blockedUsers) ? viewerForFeed.blockedUsers : []).map((x) => String(x || '').toLowerCase()));
    list = list.filter((p) => {
      if (!p.ownerUsername) return true;
      const oLow = String(p.ownerUsername).toLowerCase();
      if (bSet.has(oLow)) return false;
      const ownerObj = usersByUsername.get(oLow);
      if (ownerObj && hasBlocked(ownerObj, vLow)) return false;
      return true;
    });
  }
  if (tab === 'advice') {
    list = list.filter((p) => p.category === 'advice');
  } else if (category !== 'all' && VALID_CATEGORIES.has(category)) {
    list = list.filter((p) => p.category === category);
  }

  if (q) {
    const cleanQ = q.replace(/^@+/, '');
    list = list.filter((p) => `${p.title || ''} ${p.body || ''} ${p.authorTag || ''} ${p.ownerUsername || ''}`.toLowerCase().includes(cleanQ));
  }

  const feedSeed = parseInt(req.query.seed, 10) || 0;
  const rawSeenHeader = String((req.headers && req.headers['x-seen-posts']) || '').trim().slice(0, 3600);
  const seenParam = rawSeenHeader || String(req.query.seen || '').trim().slice(0, 1800);
  const seenSet = new Set(seenParam ? seenParam.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200) : []);

  let sorted;
  if (tab === 'latest') {
    sorted = [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } else if (q) {
    sorted = [...list].sort((a, b) => computeTrendingScore(b) - computeTrendingScore(a));
  } else {
    sorted = buildMixedTrendingFeed(list, feedSeed, seenSet);
  }

  const total = sorted.length;
  const start = (page - 1) * limit;
  const slice = sorted.slice(start, start + limit).map((p) => toPublicPost(p, false));
  const payloadStr = JSON.stringify({
    ok: true,
    posts: slice,
    total,
    page,
    hasMore: start + limit < total
  });
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (payloadStr.length > 512 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(zlib.gzipSync(Buffer.from(payloadStr, 'utf8'), { level: 5 }));
  }
  return res.end(payloadStr);
});

app.get('/api/posts/:id', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const post = posts.find((p) => p.id === req.params.id && isPostPublic(p));
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const viewer = getUserByToken(extractBearer(req));
  if (viewer && post.ownerUsername) {
    const ownerObj = usersByUsername.get(String(post.ownerUsername).toLowerCase());
    if (ownerObj && isMutuallyBlocked(viewer, ownerObj)) {
      return res.status(404).json({ error: 'Post not found.' });
    }
  }
  post.views = (Number(post.views) || 0) + 1;
  postsDirty = true;
  emitPostViewToOwner(post);
  const pub = toPublicPost(post, true);
  if (viewer && Array.isArray(pub.comments) && pub.comments.length) {
    const vLow = viewer.username.toLowerCase();
    const bSet = new Set((Array.isArray(viewer.blockedUsers) ? viewer.blockedUsers : []).map((x) => String(x || '').toLowerCase()));
    pub.comments = pub.comments.filter((c) => {
      if (!c || !c.authorUsername) return true;
      const cLow = String(c.authorUsername).toLowerCase();
      if (bSet.has(cLow)) return false;
      const cu = usersByUsername.get(cLow);
      if (cu && hasBlocked(cu, vLow)) return false;
      return true;
    });
  }
  return res.json({ ok: true, post: pub });
});

app.post('/api/posts/views', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`views:${ipHash}`, 30, 60 * 1000)) {
    return res.status(429).json({ ok: false });
  }
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.slice(0, 30) : [];
  let updated = 0;
  for (const rawId of ids) {
    const id = String(rawId || '').trim();
    if (!id) continue;
    const p = posts.find((x) => x.id === id && isPostPublic(x));
    if (p) {
      p.views = (Number(p.views) || 0) + 1;
      updated += 1;
      emitPostViewToOwner(p);
    }
  }
  if (updated > 0) postsDirty = true;
  return res.json({ ok: true, updated });
});

const lastPostTsByKey = new Map();
const recentPostTsByIp = new Map();
const postSlowModeUntilByIp = new Map();
const POST_COOLDOWN_MS = 60 * 1000;          // Normal: 1 minute between posts
const POST_SLOW_COOLDOWN_MS = 4 * 60 * 1000; // After 4 posts in 10 min: 4 minutes between posts
const POST_BURST_WINDOW_MS = 10 * 60 * 1000; // 10-minute burst window
const POST_BURST_THRESHOLD = 4;              // 4 posts in 10 minutes triggers slow mode
const POST_SLOW_DURATION_MS = 60 * 60 * 1000; // Slow mode lasts 1 hour, then back to 1 minute

function formatWaitBn(secTotal) {
  const s = Math.max(1, Math.ceil(secTotal));
  if (s < 60) return `${s} সেকেন্ড`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} মিনিট ${rem} সেকেন্ড` : `${m} মিনিট`;
}

app.post('/api/posts', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ip = getClientIp(req);
  const ipHash = hashIp(ip);
  if (isIpBanned(ipHash)) {
    return res.status(403).json({ error: 'আপনার আইপি সাময়িকভাবে সীমিত করা হয়েছে (Temporarily restricted).' });
  }
  const nowCheck = Date.now();
  const customCooldownMin = Number((appSettings.ipCooldownMinutes && appSettings.ipCooldownMinutes[ipHash]) || 0);
  const slowUntil = postSlowModeUntilByIp.get(ipHash) || 0;
  if (slowUntil && nowCheck >= slowUntil) {
    postSlowModeUntilByIp.delete(ipHash);
  }
  const isSlowMode = slowUntil > nowCheck;
  const requiredGapMs = customCooldownMin >= 2
    ? customCooldownMin * 60 * 1000
    : (isSlowMode ? POST_SLOW_COOLDOWN_MS : POST_COOLDOWN_MS);

  const authUser = getUserByToken(extractBearer(req));
  const cooldownKey = authUser ? `u:${authUser.username.toLowerCase()}` : `ip:${ipHash}`;
  const lastPostTs = Math.max(lastPostTsByKey.get(cooldownKey) || 0, lastPostTsByKey.get(`ip:${ipHash}`) || 0);
  const elapsed = nowCheck - lastPostTs;
  if (lastPostTs && elapsed < requiredGapMs) {
    const secLeft = Math.max(1, Math.ceil((requiredGapMs - elapsed) / 1000));
    const waitTxt = formatWaitBn(secLeft);
    return res.status(429).json({
      error: customCooldownMin >= 2
        ? `পরবর্তী পোস্ট করতে আরও ${waitTxt} অপেক্ষা করুন (প্রতি ${customCooldownMin} মিনিটে ১টি পোস্ট)।`
        : (isSlowMode
          ? `একটানা অনেক পোস্ট করেছেন—পরবর্তী পোস্ট করতে আরও ${waitTxt} অপেক্ষা করুন (প্রতি ৪ মিনিটে ১টি পোস্ট)।`
          : `আরেকটি পোস্ট করতে অনুগ্রহ করে ${waitTxt} অপেক্ষা করুন (প্রতি ১ মিনিটে ১টি পোস্ট)।`)
    });
  }
  if (!checkRateLimit(`post:${ipHash}`, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'অনেক দ্রুত পোস্ট করছেন—কিছুক্ষণ পর আবার চেষ্টা করুন।' });
  }

  const category = String((req.body && req.body.category) || '').trim().toLowerCase();
  const rawTheme = String((req.body && req.body.theme) || 'none').trim().toLowerCase();
  const title = String((req.body && req.body.title) || '').trim().slice(0, 65);
  const body = String((req.body && req.body.body) || '').trim().slice(0, 1200);
  const rawAuthor = String((req.body && (req.body.authorTag || req.body.alias)) || '').trim().slice(0, 32);
  // Logged-in users ALWAYS post with their account displayName (cannot spoof); guests can type any custom name
  // Guests ALWAYS post as "নামহীন" (cannot type custom names or spoof "Admin")
  const authorTag = authUser ? (stripInvisibleChars(authUser.displayName || authUser.username) || authUser.username) : 'নামহীন';

  if (body.length < 15) {
    return res.status(400).json({ error: 'কমপক্ষে ১৫ অক্ষরের মধ্যে আপনার মনের কথা লিখুন।' });
  }
  const err = validateContent(`${title} ${body} ${authorTag}`);
  if (err) return res.status(400).json({ error: err });

  const id = `mk${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const autoFlagged = needsManualReview(`${title} ${body} ${authorTag}`);
  const status = (appSettings.requirePostApproval || autoFlagged) ? 'pending' : 'approved';
  const newPost = {
    id,
    category: VALID_CATEGORIES.has(category) ? category : '',
    theme: isValidThemeOrHex(rawTheme) ? rawTheme : 'none',
    title,
    body,
    authorTag,
    ownerUsername: authUser ? authUser.username.toLowerCase() : '',
    isVerifiedAuthor: Boolean(authUser),
    status,
    autoFlagged,
    pinned: false,
    reactions: { heart: 0, hug: 0, insight: 0, wow: 0 },
    comments: [],
    views: 1,
    reports: 0,
    hidden: false,
    ipHash,
    ip64Hash: req._ip64Hash || hashIp64(ip),
    ipMask: maskIp(ip),
    deviceId: req._deviceId || getDeviceIdFromReq(req),
    hwFp: req._hwFp || getHwFpFromReq(req),
    createdAt: Date.now()
  };

  posts.unshift(newPost);
  const nowPostTs = Date.now();
  lastPostTsByKey.set(cooldownKey, nowPostTs);
  lastPostTsByKey.set(`ip:${ipHash}`, nowPostTs);
  if (lastPostTsByKey.size > 10000) lastPostTsByKey.clear();

  // Track 10-minute burst per IP: 4 posts in 10 min => 4-minute cooldown for 1 hour
  const prevHits = (recentPostTsByIp.get(ipHash) || []).filter((ts) => nowPostTs - ts <= POST_BURST_WINDOW_MS);
  prevHits.push(nowPostTs);
  recentPostTsByIp.set(ipHash, prevHits);
  if (prevHits.length >= POST_BURST_THRESHOLD) {
    postSlowModeUntilByIp.set(ipHash, nowPostTs + POST_SLOW_DURATION_MS);
  }
  if (recentPostTsByIp.size > 10000) recentPostTsByIp.clear();
  if (postSlowModeUntilByIp.size > 10000) postSlowModeUntilByIp.clear();
  if (posts.length > MAX_POSTS) posts.length = MAX_POSTS;
  savePostsToDisk(false);
  const pubPost = toPublicPost(newPost, false);
  if (status === 'approved') {
    io.emit('new_post', pubPost);
  }
  return res.status(201).json({ ok: true, pending: status === 'pending', post: toPublicPost(newPost, true) });
});

app.post('/api/posts/:id/react', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`react:${ipHash}`, 40, 60 * 1000)) {
    return res.status(429).json({ error: 'Too many reactions.' });
  }
  const post = posts.find((p) => p.id === req.params.id && isPostPublic(p));
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const type = String((req.body && req.body.type) || '').trim();
  const delta = Number(req.body && req.body.delta) === -1 ? -1 : 1;
  if (!VALID_REACTIONS.has(type)) return res.status(400).json({ error: 'Invalid reaction.' });

  if (!post.reactions) post.reactions = { heart: 0, hug: 0, insight: 0, wow: 0 };
  post.reactions[type] = Math.max(0, (Number(post.reactions[type]) || 0) + delta);
  postsDirty = true;
  // Notify registered post owner once total reactions hit 5+ (and milestones 10, 25, 50, 100...)
  if (delta > 0 && post.ownerUsername) {
    const r = post.reactions;
    const totalReacts = (r.heart || 0) + (r.hug || 0) + (r.insight || 0) + (r.wow || 0);
    const milestones = [5, 10, 25, 50, 100, 250, 500, 1000];
    const lastMs = Number(post.lastNotifiedReactMilestone) || 0;
    const hit = milestones.find((m) => totalReacts >= m && m > lastMs);
    if (hit) {
      post.lastNotifiedReactMilestone = hit;
      const snippet = (post.title || post.body || '').slice(0, 42);
      pushUserNotification(post.ownerUsername, {
        type: 'reaction',
        postId: post.id,
        text: `❤️ আপনার পোস্টে ${totalReacts} জন রিঅ্যাকশন দিয়েছেন${snippet ? ` — "${snippet}…"` : '!'}`
      });
    }
  }
  io.emit('post_reacted', { id: post.id, reactions: post.reactions });
  return res.json({ ok: true, reactions: post.reactions });
});

app.post('/api/posts/:id/comments', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ip = getClientIp(req);
  const ipHash = hashIp(ip);
  if (isIpBanned(ipHash)) {
    return res.status(403).json({ error: 'আপনার আইপি সাময়িকভাবে সীমিত করা হয়েছে।' });
  }
  if (!checkRateLimit(`cmt:${ipHash}`, 120, 5 * 60 * 1000)) {
    return res.status(429).json({ error: 'একটু ধীরে কমেন্ট করুন।' });
  }

  const post = posts.find((p) => p.id === req.params.id && isPostPublic(p));
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const isAdminCmt = Boolean(req.headers['x-admin-pin'] && String(req.headers['x-admin-pin']).trim() === currentAdminPin);
  const commenter = isAdminCmt ? null : getUserByToken(extractBearer(req));
  if (!isAdminCmt && post.ownerUsername) {
    const ownerObj = usersByUsername.get(String(post.ownerUsername).toLowerCase());
    if (ownerObj) {
      if (commenter && isMutuallyBlocked(ownerObj, commenter)) {
        return res.status(403).json({ error: 'এই পোস্টে কমেন্ট করার অনুমতি নেই (ব্লক করা আছে)।' });
      }
      // Also prevent a blocked user from logging out and commenting anonymously from the same device/hardware!
      const cDev = req._deviceId || getDeviceIdFromReq(req);
      const cHw = req._hwFp || getHwFpFromReq(req);
      const ownerBlocked = Array.isArray(ownerObj.blockedUsers) ? ownerObj.blockedUsers : [];
      for (const bUname of ownerBlocked) {
        const bObj = usersByUsername.get(String(bUname || '').toLowerCase());
        if (bObj && ((cDev && bObj.lastDeviceId === cDev) || (cHw && bObj.lastHwFp === cHw))) {
          return res.status(403).json({ error: 'এই পোস্টে কমেন্ট করার অনুমতি নেই (ব্লক করা আছে)।' });
        }
      }
    }
  }
  const body = String((req.body && req.body.body) || '').trim().slice(0, 20000);
  // Guests ALWAYS comment/reply as "নামহীন" (cannot spoof custom names like "Admin")
  const authorTag = isAdminCmt ? 'Admin' : (commenter ? (commenter.displayName || commenter.username) : 'নামহীন');
  if (body.length < 2) return res.status(400).json({ error: 'কমপক্ষে ২ অক্ষরের পরামর্শ বা কমেন্ট লিখুন।' });

  const err = isAdminCmt ? '' : validateContent(`${body} ${authorTag}`);
  if (err) return res.status(400).json({ error: err });

  if (!Array.isArray(post.comments)) post.comments = [];

  let parentId = null;
  let repliedToCommentId = null;
  let replyTo = '';
  let targetComment = null;
  const rawParentId = String((req.body && req.body.parentId) || '').trim().slice(0, 40);
  if (rawParentId) {
    targetComment = post.comments.find((c) => c.id === rawParentId) || null;
    if (targetComment) {
      // Keep threads cleanly 2 levels deep while preserving who is being replied to
      parentId = targetComment.parentId || targetComment.id;
      repliedToCommentId = targetComment.id;
      replyTo = String(targetComment.authorTag || 'নামহীন').slice(0, 28);
    }
  }

  const cmtAutoFlagged = isAdminCmt ? false : needsManualReview(`${body} ${authorTag}`);
  const comment = {
    id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    parentId,
    repliedToCommentId,
    replyTo,
    body,
    authorTag,
    isAdminComment: isAdminCmt,
    authorUsername: commenter ? commenter.username : '',
    isVerifiedAuthor: Boolean(commenter),
    status: cmtAutoFlagged ? 'pending' : 'approved',
    autoFlagged: cmtAutoFlagged,
    likes: 0,
    dislikes: 0,
    reports: 0,
    ipHash,
    ip64Hash: req._ip64Hash || hashIp64(ip),
    ipMask: maskIp(ip),
    deviceId: req._deviceId || getDeviceIdFromReq(req),
    hwFp: req._hwFp || getHwFpFromReq(req),
    createdAt: Date.now()
  };
  post.comments.push(comment);
  savePostsToDisk(false);

  if (cmtAutoFlagged) {
    return res.status(201).json({
      ok: true,
      pending: true,
      commentCount: post.comments.filter((c) => c && c.status !== 'pending').length
    });
  }

  const publicComment = {
    id: comment.id,
    parentId: comment.parentId,
    repliedToCommentId: comment.repliedToCommentId,
    replyTo: comment.replyTo,
    body: comment.body,
    authorTag: comment.authorTag,
    isAdminComment: Boolean(comment.isAdminComment),
    isVerifiedAuthor: Boolean(commenter),
    authorUsername: commenter ? commenter.username : '',
    authorAvatar: commenter ? normalizeAvatar(commenter.avatar, commenter.username) : '',
    likes: 0,
    dislikes: 0,
    createdAt: comment.createdAt
  };
  const liveCommentCount = post.comments.filter((c) => c && c.status !== 'pending').length;
  io.emit('post_commented', { postId: post.id, comment: publicComment, commentCount: liveCommentCount });

  const commenterLower = commenter ? commenter.username.toLowerCase() : '';
  const cSnippet = comment.body.slice(0, 52);
  const notifiedUsers = new Set();

  // Notify registered comment author when someone (even anonymous!) replies to their comment
  if (targetComment && targetComment.authorUsername) {
    const tLower = String(targetComment.authorUsername).toLowerCase();
    if (tLower && tLower !== commenterLower) {
      notifiedUsers.add(tLower);
      pushUserNotification(tLower, {
        type: 'comment',
        postId: post.id,
        text: `↩️ ${comment.authorTag} আপনার কমেন্টে রিপ্লাই দিয়েছেন: "${cSnippet}${comment.body.length > 52 ? '…' : ''}"`
      });
    }
  }
  // Notify registered post owner on every comment (minimum 1 comment!)
  if (post.ownerUsername) {
    const oLower = String(post.ownerUsername).toLowerCase();
    if (oLower && oLower !== commenterLower && !notifiedUsers.has(oLower)) {
      pushUserNotification(oLower, {
        type: 'comment',
        postId: post.id,
        text: `💬 ${comment.authorTag} আপনার পোস্টে পরামর্শ দিয়েছেন: "${cSnippet}${comment.body.length > 52 ? '…' : ''}"`
      });
    }
  }
  return res.status(201).json({
    ok: true,
    comment: publicComment,
    commentCount: liveCommentCount
  });
});

app.post('/api/posts/:postId/comments/:commentId/react', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`creact:${ipHash}`, 120, 60 * 1000)) {
    return res.status(429).json({ error: 'Too many requests.' });
  }
  const post = posts.find((p) => p.id === req.params.postId && isPostPublic(p));
  if (!post || !Array.isArray(post.comments)) {
    return res.status(404).json({ error: 'Post not found.' });
  }
  const comment = post.comments.find((c) => c && c.id === req.params.commentId && c.status !== 'pending');
  if (!comment) {
    return res.status(404).json({ error: 'Comment not found.' });
  }
  const action = String((req.body && req.body.action) || '').toLowerCase();
  const prev = String((req.body && req.body.prev) || '').toLowerCase();
  if (action !== 'like' && action !== 'dislike' && action !== 'none') {
    return res.status(400).json({ error: 'Invalid reaction.' });
  }
  comment.likes = Number(comment.likes) || 0;
  comment.dislikes = Number(comment.dislikes) || 0;
  if (prev === 'like') comment.likes = Math.max(0, comment.likes - 1);
  else if (prev === 'dislike') comment.dislikes = Math.max(0, comment.dislikes - 1);
  if (action === 'like') comment.likes += 1;
  else if (action === 'dislike') comment.dislikes += 1;
  postsDirty = true;
  const payload = { postId: post.id, commentId: comment.id, likes: comment.likes, dislikes: comment.dislikes };
  io.emit('comment_reacted', payload);
  return res.json({ ok: true, ...payload });
});

app.post('/api/posts/:postId/comments/:commentId/report', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawIp = getClientIp(req);
  const ipHash = hashIp(rawIp);
  const devId = req._deviceId || getDeviceIdFromReq(req);
  const hwFp = req._hwFp || getHwFpFromReq(req);
  const authRep = getUserByToken(extractBearer(req));
  const repKey = authRep ? `usr:${authRep.username.toLowerCase()}` : (hwFp ? `hw:${hwFp}` : (devId ? `dev:${devId}` : `ip:${ipHash}`));
  if (!checkRateLimit(`cmtrep:${repKey}:${req.params.commentId}`, 1, 24 * 3600 * 1000)) {
    return res.json({ ok: true, alreadyReported: true });
  }
  const post = posts.find((p) => p.id === req.params.postId && isPostPublic(p));
  if (!post || !Array.isArray(post.comments)) return res.status(404).json({ error: 'Not found.' });
  const comment = post.comments.find((c) => c && c.id === req.params.commentId);
  if (!comment) return res.status(404).json({ error: 'Comment not found.' });
  if (!Array.isArray(comment.reportedBy)) comment.reportedBy = [];
  const dupKeys = [repKey, `ip:${ipHash}`, devId ? `dev:${devId}` : '', hwFp ? `hw:${hwFp}` : ''].filter(Boolean);
  if (dupKeys.some((k) => comment.reportedBy.includes(k))) {
    return res.json({ ok: true, alreadyReported: true });
  }
  comment.reportedBy.push(...dupKeys);
  if (comment.reportedBy.length > 60) comment.reportedBy = comment.reportedBy.slice(-60);
  comment.reports = (Number(comment.reports) || 0) + 1;
  postsDirty = true;
  let autoBanned = false;
  if (!comment.isAdminComment) {
    autoBanned = recordOffenderReportAndAutoBan({
      ipHash: comment.ipHash || '',
      ip64Hash: comment.ip64Hash || '',
      ipMask: comment.ipMask || '',
      deviceId: comment.deviceId || '',
      hwFp: comment.hwFp || '',
      username: comment.authorUsername || '',
      reporterKey: hwFp ? `hw:${hwFp}` : (devId ? `dev:${devId}` : `ip:${ipHash}`)
    });
    if (comment.reports >= 5) {
      if (!autoBanned) {
        applyTripleBan({
          ipHash: comment.ipHash || '',
          ip64Hash: comment.ip64Hash || '',
          ipMask: comment.ipMask || '',
          deviceId: comment.deviceId || '',
          hwFp: comment.hwFp || '',
          username: comment.authorUsername || '',
          hours: 24
        });
        autoBanned = true;
      }
      const idx = post.comments.findIndex((c) => c && c.id === comment.id);
      if (idx !== -1) {
        post.comments.splice(idx, 1);
        const liveCount = post.comments.filter((x) => x && x.status !== 'pending').length;
        io.emit('comment_removed', { postId: post.id, commentId: comment.id, commentCount: liveCount });
      }
    }
  }
  return res.json({ ok: true, reports: comment.reports, autoBanned });
});

app.post('/api/posts/:id/report', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawIp = getClientIp(req);
  const ipHash = hashIp(rawIp);
  const devId = req._deviceId || getDeviceIdFromReq(req);
  const hwFp = req._hwFp || getHwFpFromReq(req);
  const authRep = getUserByToken(extractBearer(req));
  const repKey = authRep ? `usr:${authRep.username.toLowerCase()}` : (hwFp ? `hw:${hwFp}` : (devId ? `dev:${devId}` : `ip:${ipHash}`));
  if (!checkRateLimit(`rep:${repKey}:${req.params.id}`, 1, 24 * 3600 * 1000)) {
    return res.json({ ok: true, alreadyReported: true });
  }
  const post = posts.find((p) => p.id === req.params.id && isPostPublic(p));
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (!Array.isArray(post.reportedBy)) post.reportedBy = [];
  const dupKeys = [repKey, `ip:${ipHash}`, devId ? `dev:${devId}` : '', hwFp ? `hw:${hwFp}` : ''].filter(Boolean);
  if (dupKeys.some((k) => post.reportedBy.includes(k))) {
    return res.json({ ok: true, alreadyReported: true });
  }
  post.reportedBy.push(...dupKeys);
  if (post.reportedBy.length > 60) post.reportedBy = post.reportedBy.slice(-60);
  post.reports = (Number(post.reports) || 0) + 1;
  if (!post.isAdminPost) {
    const autoBanned = recordOffenderReportAndAutoBan({
      ipHash: post.ipHash || '',
      ip64Hash: post.ip64Hash || '',
      ipMask: post.ipMask || '',
      deviceId: post.deviceId || '',
      hwFp: post.hwFp || '',
      username: post.ownerUsername || '',
      reporterKey: hwFp ? `hw:${hwFp}` : (devId ? `dev:${devId}` : `ip:${ipHash}`)
    });
    if (post.reports >= 5) {
      if (!autoBanned) {
        applyTripleBan({
          ipHash: post.ipHash || '',
          ip64Hash: post.ip64Hash || '',
          ipMask: post.ipMask || '',
          deviceId: post.deviceId || '',
          hwFp: post.hwFp || '',
          username: post.ownerUsername || '',
          hours: 24
        });
      }
      post.hidden = true;
      io.emit('post_removed', { id: post.id });
    }
  }
  savePostsToDisk(false);
  return res.json({ ok: true });
});

app.post('/api/track/app-install', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`pwa:${ipHash}`, 2, 24 * 3600 * 1000)) {
    return res.json({ ok: true, counted: false });
  }
  const curDay = getBdDayKey();
  if (visitStats.dayKey !== curDay) {
    visitStats.dayKey = curDay;
    visitStats.todayVisits = 0;
    visitStats.todayAppInstalls = 0;
    todayUniqueIps.clear();
  }
  visitStats.todayAppInstalls = (Number(visitStats.todayAppInstalls) || 0) + 1;
  visitStats.appInstalls = (Number(visitStats.appInstalls) || 0) + 1;
  saveVisitsToDisk(false);
  return res.json({ ok: true, counted: true });
});

// ============================================================
// ADMIN MODERATION API
// ============================================================
function requireAdminPin(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const pin = String(req.headers['x-admin-pin'] || '').trim();
  if (pin !== currentAdminPin) {
    res.status(401).json({ error: 'Invalid PIN' });
    return false;
  }
  return true;
}

app.get('/api/admin/stats', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayTs = startOfDay.getTime();

  let totalComments = 0;
  let reportedCount = 0;
  let hiddenCount = 0;
  let pendingCount = 0;
  let todayPosts = 0;
  let pendingCommentsCount = 0;
  for (const p of posts) {
    if (Array.isArray(p.comments)) {
      totalComments += p.comments.length;
      for (const c of p.comments) {
        if (c && (c.status === 'pending' || (c.reports || 0) > 0)) pendingCommentsCount += 1;
      }
    }
    if (p.status === 'pending' && !p.hidden) pendingCount += 1;
    if ((p.reports || 0) > 0 && !p.hidden) reportedCount += 1;
    if (p.hidden) hiddenCount += 1;
    if ((p.createdAt || 0) >= todayTs) todayPosts += 1;
  }

  const curDay = getBdDayKey();
  if (visitStats.dayKey !== curDay) {
    visitStats.dayKey = curDay;
    visitStats.todayVisits = 0;
    todayUniqueIps.clear();
  }
  const realOnline = io.sockets.sockets.size;
  const activeRooms = chatRooms.size;
  const chattingUsers = activeRooms * 2;
  const waitingInQueue = chatQueue.length;

  let todayRegistrations = 0;
  for (const u of usersByUsername.values()) {
    if ((u.createdAt || 0) >= todayTs) todayRegistrations += 1;
  }
  let onlineRegisteredUsers = 0;
  for (const sid of onlineByUser.values()) {
    if (io.sockets.sockets.has(sid)) onlineRegisteredUsers += 1;
  }

  return res.json({
    ok: true,
    liveOnline: realOnline,
    activeRooms,
    chatReportsCount: chatReports.length,
    chattingUsers,
    waitingInQueue,
    todayUniqueVisitors: todayUniqueIps.size,
    todayVisits: visitStats.todayVisits,
    totalVisits: visitStats.totalVisits,
    appInstalls: Number(visitStats.appInstalls) || 0,
    todayAppInstalls: Number(visitStats.todayAppInstalls) || 0,
    registeredUsers: usersByUsername.size,
    todayRegistrations,
    onlineRegisteredUsers,
    totalPosts: posts.length,
    todayPosts,
    totalComments,
    pendingCount,
    pendingCommentsCount,
    reportedCount,
    hiddenCount,
    requirePostApproval: appSettings.requirePostApproval,
    customBlockedWords: Array.isArray(appSettings.customBlockedWords) ? appSettings.customBlockedWords : [],
    announcement: appSettings.announcement || { id: '', text: '', updatedAt: 0 },
    bannedIpsCount: bannedIps.size,
    memoryMB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    uptimeSeconds: Math.floor(process.uptime())
  });
});

app.get('/api/admin/posts', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const filter = String(req.query.filter || 'all').toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(10, Math.min(60, parseInt(req.query.limit, 10) || 40));
  let list = posts;
  if (filter === 'pending') list = list.filter((p) => p.status === 'pending' && !p.hidden);
  else if (filter === 'reported') list = list.filter((p) => (p.reports || 0) > 0);
  else if (filter === 'hidden') list = list.filter((p) => p.hidden);
  else if (filter === 'pinned') list = list.filter((p) => p.pinned);
  if (q) list = list.filter((p) => `${p.id} ${p.title} ${p.body} ${p.authorTag}`.toLowerCase().includes(q));

  const total = list.length;
  const start = (page - 1) * limit;
  const slice = list.slice(start, start + limit);

  return res.json({
    ok: true,
    total,
    page,
    hasMore: start + limit < total,
    posts: slice.map((p) => ({
      ...toPublicPost(p, false),
      status: p.status === 'pending' ? 'pending' : 'approved',
      autoFlagged: Boolean(p.autoFlagged),
      reports: p.reports || 0,
      hidden: Boolean(p.hidden),
      ipHash: p.ipHash || '',
      ip64Hash: p.ip64Hash || '',
      ipMask: p.ipMask || '',
      deviceId: p.deviceId || '',
      hwFp: p.hwFp || '',
      ownerUsername: p.ownerUsername || ''
    }))
  });
});

app.post('/api/admin/posts/:id/approve', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const post = posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  const wasPending = post.status === 'pending';
  if (wasPending) post.createdAt = Date.now();
  post.status = 'approved';
  post.hidden = false;
  savePostsToDisk(false);
  if (wasPending) {
    io.emit('new_post', toPublicPost(post, false));
  }
  return res.json({ ok: true, status: 'approved' });
});

app.get('/api/admin/comments', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const out = [];
  for (const p of posts) {
    if (!Array.isArray(p.comments)) continue;
    for (const c of p.comments) {
      if (c && (c.status === 'pending' || (c.reports || 0) > 0)) {
        out.push({
          id: c.id,
          postId: p.id,
          postSnippet: (p.title || p.body || '').slice(0, 60),
          body: c.body,
          authorTag: c.authorTag || 'নামহীন',
          status: c.status || 'approved',
          reports: Number(c.reports) || 0,
          ipHash: c.ipHash || '',
          ip64Hash: c.ip64Hash || '',
          ipMask: c.ipMask || '',
          deviceId: c.deviceId || '',
          hwFp: c.hwFp || '',
          authorUsername: c.authorUsername || '',
          createdAt: c.createdAt || 0
        });
      }
    }
  }
  out.sort((a, b) => (b.reports - a.reports) || (b.createdAt || 0) - (a.createdAt || 0));
  return res.json({ ok: true, comments: out.slice(0, 120), total: out.length });
});

app.get('/api/admin/chat-reports', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  return res.json({ ok: true, reports: chatReports });
});

app.post('/api/admin/chat-reports/:id/dismiss', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const idx = chatReports.findIndex((r) => r && r.id === req.params.id);
  if (idx !== -1) {
    chatReports.splice(idx, 1);
    saveChatReportsToDisk(false);
  }
  return res.json({ ok: true });
});

app.post('/api/admin/warn-ip', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const ipHash = String((req.body && req.body.ipHash) || '').trim();
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const message = String((req.body && req.body.message) || '').trim().slice(0, 280)
    || '⚠️ অ্যাডমিন সতর্কবার্তা: স্প্যাম, বট বা অশালীন মেসেজ বন্ধ করুন—অন্যথায় আপনার আইপি ব্যান করা হবে।';
  let delivered = 0;
  for (const [, s] of io.sockets.sockets) {
    const matchIp = ipHash && s && s.data && s.data.ipHash === ipHash;
    const matchUser = username && onlineByUser.get(username) === s.id;
    if (matchIp || matchUser) {
      s.emit('admin_warning', { text: message });
      delivered += 1;
    }
  }
  if (username) {
    pushUserNotification(username, { type: 'warning', text: message });
  }
  return res.json({ ok: true, delivered });
});

app.post('/api/admin/posts/:postId/comments/:commentId/approve', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const post = posts.find((p) => p.id === req.params.postId);
  if (!post || !Array.isArray(post.comments)) return res.status(404).json({ error: 'Not found' });
  const c = post.comments.find((x) => x && x.id === req.params.commentId);
  if (!c) return res.status(404).json({ error: 'Comment not found' });
  c.status = 'approved';
  c.autoFlagged = false;
  savePostsToDisk(false);
  const cuLower = c.authorUsername ? String(c.authorUsername).toLowerCase() : '';
  const cu = cuLower ? usersByUsername.get(cuLower) : null;
  const pubCmt = {
    id: c.id, parentId: c.parentId || null, repliedToCommentId: c.repliedToCommentId || null,
    replyTo: c.replyTo || '', body: c.body, authorTag: c.authorTag || 'নামহীন',
    isVerifiedAuthor: Boolean(cu), authorUsername: cu ? cu.username : '',
    authorAvatar: cu ? normalizeAvatar(cu.avatar, cu.username) : '', createdAt: c.createdAt
  };
  const liveCount = post.comments.filter((x) => x && x.status !== 'pending').length;
  io.emit('post_commented', { postId: post.id, comment: pubCmt, commentCount: liveCount });
  return res.json({ ok: true });
});

app.delete('/api/admin/posts/:postId/comments/:commentId', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const post = posts.find((p) => p.id === req.params.postId);
  if (!post || !Array.isArray(post.comments)) return res.status(404).json({ error: 'Not found' });
  const idx = post.comments.findIndex((x) => x && x.id === req.params.commentId);
  if (idx === -1) return res.status(404).json({ error: 'Comment not found' });
  post.comments.splice(idx, 1);
  savePostsToDisk(false);
  const liveCount = post.comments.filter((x) => x && x.status !== 'pending').length;
  io.emit('comment_removed', { postId: post.id, commentId: req.params.commentId, commentCount: liveCount });
  return res.json({ ok: true });
});

app.get('/api/admin/users', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = Array.from(usersByUsername.values()).map((u) => {
    const sid = onlineByUser.get(u.username.toLowerCase());
    return {
      username: u.username,
      displayName: u.displayName || u.username,
      email: u.email || '',
      city: u.city || '',
      birthYear: u.birthYear || null,
      avatar: normalizeAvatar(u.avatar, u.username),
      friendsCount: Array.isArray(u.friends) ? u.friends.length : 0,
      online: Boolean(sid && io.sockets.sockets.has(sid)),
      createdAt: u.createdAt || 0
    };
  });
  if (q) {
    list = list.filter((u) => `${u.username} ${u.displayName} ${u.email} ${u.city}`.toLowerCase().includes(q));
  }
  list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return res.json({ ok: true, total: list.length, users: list.slice(0, 150) });
});

app.post('/api/admin/users/:username/permaban', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const rawU = String(req.params.username || '').trim().replace(/^@+/, '');
  const uLower = rawU.toLowerCase();
  if (!uLower) return res.status(400).json({ error: 'Username required' });

  const user = usersByUsername.get(uLower);
  const ipHash = user && user.lastIpHash ? String(user.lastIpHash) : '';
  const ip64Hash = user && user.lastIp64Hash ? String(user.lastIp64Hash) : '';
  const ipMask = user && user.lastIpMask ? String(user.lastIpMask) : '';
  const deviceId = user && user.lastDeviceId ? String(user.lastDeviceId) : '';
  const hwFp = user && user.lastHwFp ? String(user.lastHwFp) : '';

  const liveSid = onlineByUser.get(uLower);
  const liveSock = liveSid ? io.sockets.sockets.get(liveSid) : null;
  const finalIpHash = ipHash || (liveSock && liveSock.data && liveSock.data.ipHash) || '';
  const finalIp64Hash = ip64Hash || (liveSock && liveSock.data && liveSock.data.ip64Hash) || '';
  const finalIpMask = ipMask || (liveSock && liveSock.data && liveSock.data.ipMask) || `@${uLower}`;
  const finalDevId = deviceId || (liveSock && liveSock.data && liveSock.data.deviceId) || '';
  const finalHwFp = hwFp || (liveSock && liveSock.data && liveSock.data.hwFp) || '';

  applyFullDeviceBan({
    ipHash: finalIpHash,
    ip64Hash: finalIp64Hash,
    ipMask: `${finalIpMask} (@${uLower})`,
    deviceId: finalDevId,
    hwFp: finalHwFp,
    username: uLower,
    until: 0
  });

  // Delete all posts & comments by this user and broadcast removals live
  let deletedPosts = 0;
  let deletedComments = 0;
  const remainingPosts = [];
  for (const p of posts) {
    if (!p) continue;
    if (String(p.ownerUsername || '').toLowerCase() === uLower) {
      deletedPosts += 1;
      io.emit('post_removed', { id: p.id });
      continue;
    }
    if (Array.isArray(p.comments) && p.comments.length) {
      const kept = [];
      for (const c of p.comments) {
        if (c && String(c.ownerUsername || '').toLowerCase() === uLower) {
          deletedComments += 1;
          io.emit('comment_removed', { postId: p.id, commentId: c.id });
        } else {
          kept.push(c);
        }
      }
      if (kept.length !== p.comments.length) p.comments = kept;
    }
    remainingPosts.push(p);
  }
  if (deletedPosts > 0 || deletedComments > 0) {
    posts = remainingPosts;
    savePostsToDisk(false);
  }

  // Delete custom avatar file, account, sessions, and friend references
  let deletedAccount = false;
  if (user) {
    deleteUserAvatarFile(user.avatar);
    deleteUserAvatarFile(user.cover);
    usersByUsername.delete(uLower);
    onlineByUser.delete(uLower);
    for (const [tok, sess] of sessionsByToken.entries()) {
      if (sess && sess.usernameLower === uLower) sessionsByToken.delete(tok);
    }
    for (const other of usersByUsername.values()) {
      if (Array.isArray(other.friends)) {
        other.friends = other.friends.filter((f) => f && String(f.username || '').toLowerCase() !== uLower);
      }
      if (Array.isArray(other.incomingRequests)) {
        other.incomingRequests = other.incomingRequests.filter((r) => r && String(r.username || '').toLowerCase() !== uLower);
      }
    }
    saveUsersToDisk(false);
    deletedAccount = true;
  }

  return res.json({
    ok: true,
    username: rawU,
    deletedAccount,
    deletedPosts,
    deletedComments,
    bannedIp: Boolean(finalIpHash),
    bannedDevice: Boolean(finalDevId)
  });
});

app.post('/api/admin/settings/approval', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  appSettings.requirePostApproval = Boolean(req.body && req.body.enabled);
  saveSettingsToDisk(false);
  return res.json({ ok: true, requirePostApproval: appSettings.requirePostApproval });
});

app.post('/api/admin/settings/blocked-words', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const raw = String((req.body && req.body.words) || '');
  const list = [...new Set(
    raw
      .split(/[,\n\r]+/)
      .map((w) => w.trim().toLowerCase())
      .filter((w) => w.length >= 2 && w.length <= 40)
  )].slice(0, 500);
  appSettings.customBlockedWords = list;
  saveSettingsToDisk(false);
  return res.json({ ok: true, customBlockedWords: list, count: list.length });
});

app.post('/api/admin/settings/announcement', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const text = String((req.body && req.body.text) || '').trim().slice(0, 400);
  appSettings.announcement = text
    ? { id: `ann_${Date.now().toString(36)}`, text, updatedAt: Date.now() }
    : { id: '', text: '', updatedAt: 0 };
  saveSettingsToDisk(false);
  io.emit('site_announcement', appSettings.announcement);
  return res.json({ ok: true, announcement: appSettings.announcement });
});

app.post('/api/admin/official-post', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const title = String((req.body && req.body.title) || '').trim().slice(0, 80);
  const body = String((req.body && req.body.body) || '').trim().slice(0, 1200);
  const pinned = Boolean(req.body && req.body.pinned);
  if (body.length < 5) return res.status(400).json({ error: 'কমপক্ষে ৫ অক্ষরের পোস্ট লিখুন।' });
  const id = `mkadm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`;
  const newPost = {
    id,
    category: '',
    theme: 'none',
    title,
    body,
    authorTag: 'Two Strangers+ Admin',
    ownerUsername: '',
    isAdminPost: true,
    isVerifiedAuthor: false,
    status: 'approved',
    autoFlagged: false,
    pinned,
    reactions: { heart: 0, hug: 0, insight: 0, wow: 0 },
    comments: [],
    views: 1,
    reports: 0,
    hidden: false,
    ipHash: '',
    ipMask: 'admin',
    createdAt: Date.now()
  };
  posts.unshift(newPost);
  if (posts.length > MAX_POSTS) posts.length = MAX_POSTS;
  savePostsToDisk(false);
  const pubPost = toPublicPost(newPost, false);
  io.emit('new_post', pubPost);
  return res.status(201).json({ ok: true, post: pubPost });
});

app.get('/api/admin/backup', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const dmsObj = {};
  for (const [k, list] of dmsByPair.entries()) dmsObj[k] = list.slice(-100);
  const backup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    posts: posts.slice(0, MAX_POSTS),
    users: Array.from(usersByUsername.values()),
    dms: dmsObj,
    visits: visitStats,
    settings: appSettings,
    bans: Array.from(bannedIps.values())
  };
  const fname = `twostrangersplus-backup-${new Date().toISOString().slice(0, 10)}.json`;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
  return res.json(backup);
});

app.post('/api/admin/restore', express.json({ limit: '25mb' }), (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const b = req.body;
  if (!b || typeof b !== 'object') return res.status(400).json({ error: 'Invalid backup JSON.' });
  let restoredPosts = 0;
  let restoredUsers = 0;
  if (Array.isArray(b.posts) && b.posts.length > 0) {
    posts = b.posts.slice(0, MAX_POSTS);
    restoredPosts = posts.length;
    savePostsToDisk(true);
  }
  if (Array.isArray(b.users)) {
    usersByUsername.clear();
    for (const u of b.users) {
      if (u && u.username && u.passwordHash && u.salt) {
        usersByUsername.set(String(u.username).toLowerCase(), u);
        restoredUsers += 1;
      }
    }
    saveUsersToDisk(true);
  }
  if (b.dms && typeof b.dms === 'object') {
    dmsByPair.clear();
    for (const [k, list] of Object.entries(b.dms)) {
      if (Array.isArray(list)) dmsByPair.set(k, list.slice(-100));
    }
    saveDmsToDisk(true);
  }
  if (b.visits && typeof b.visits === 'object') {
    visitStats.totalVisits = Math.max(visitStats.totalVisits, Number(b.visits.totalVisits) || 0);
    visitStats.todayVisits = Math.max(visitStats.todayVisits, Number(b.visits.todayVisits) || 0);
    visitStats.appInstalls = Math.max(visitStats.appInstalls || 0, Number(b.visits.appInstalls) || 0);
    visitStats.todayAppInstalls = Math.max(visitStats.todayAppInstalls || 0, Number(b.visits.todayAppInstalls) || 0);
    if (Array.isArray(b.visits.todayUniques)) {
      for (const h of b.visits.todayUniques) {
        if (!visitStats.todayUniques.includes(h)) visitStats.todayUniques.push(h);
      }
    }
    saveVisitsToDisk(true);
  }
  if (b.settings && typeof b.settings === 'object') {
    if (typeof b.settings.requirePostApproval === 'boolean') appSettings.requirePostApproval = b.settings.requirePostApproval;
    if (Array.isArray(b.settings.customBlockedWords)) appSettings.customBlockedWords = b.settings.customBlockedWords;
    if (b.settings.announcement && typeof b.settings.announcement.text === 'string') appSettings.announcement = b.settings.announcement;
    saveSettingsToDisk(true);
  }
  if (Array.isArray(b.bans)) {
    bannedIps.clear();
    for (const rec of b.bans) {
      if (rec && rec.ipHash) bannedIps.set(rec.ipHash, rec);
    }
    saveBansToDisk(true);
  }
  return res.json({ ok: true, restoredPosts, restoredUsers });
});

app.post('/api/admin/posts/:id/pin', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const post = posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  post.pinned = !post.pinned;
  savePostsToDisk(false);
  return res.json({ ok: true, pinned: post.pinned });
});

app.post('/api/admin/posts/:id/hide', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const post = posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  post.hidden = !post.hidden;
  if (!post.hidden) post.reports = 0;
  savePostsToDisk(false);
  if (post.hidden) io.emit('post_removed', { id: post.id });
  return res.json({ ok: true, hidden: post.hidden });
});

app.delete('/api/admin/posts/:id', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const idx = posts.findIndex((p) => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const removedId = posts[idx].id;
  posts.splice(idx, 1);
  savePostsToDisk(false);
  io.emit('post_removed', { id: removedId });
  return res.json({ ok: true });
});

app.post('/api/admin/ban', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  let ipHash = String((req.body && req.body.ipHash) || '').trim();
  let ip64Hash = String((req.body && req.body.ip64Hash) || '').trim();
  const ipMask = String((req.body && req.body.ipMask) || '').trim() || ipHash;
  let deviceId = String((req.body && req.body.deviceId) || '').trim();
  let hwFp = String((req.body && req.body.hwFp) || '').trim().toLowerCase();
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  if (username && usersByUsername.has(username)) {
    const uObj = usersByUsername.get(username);
    if (!ipHash && uObj.lastIpHash) ipHash = uObj.lastIpHash;
    if (!ip64Hash && uObj.lastIp64Hash) ip64Hash = uObj.lastIp64Hash;
    if (!deviceId && uObj.lastDeviceId) deviceId = uObj.lastDeviceId;
    if (!hwFp && uObj.lastHwFp) hwFp = uObj.lastHwFp;
  }
  const isPermanent = Boolean(req.body && (req.body.permanent === true || Number(req.body.hours) === 0));
  const purgePosts = Boolean(req.body && req.body.purgePosts);
  const hours = isPermanent ? 0 : Math.max(1, Math.min(8760, Number((req.body && req.body.hours) || 24)));
  if (!ipHash && !deviceId && !hwFp && !username) return res.status(400).json({ error: 'ipHash or deviceId required' });
  const until = isPermanent ? 0 : (Date.now() + hours * 3600 * 1000);
  applyFullDeviceBan({ ipHash, ip64Hash, ipMask, deviceId, hwFp, username, until });
  let deletedPosts = 0;
  let deletedComments = 0;
  if (purgePosts) {
    const keptPosts = [];
    for (const p of posts) {
      if (!p) continue;
      const matchP = !p.isAdminPost && (
        (ipHash && p.ipHash === ipHash) ||
        (deviceId && p.deviceId === deviceId) ||
        (username && String(p.ownerUsername || '').toLowerCase() === username)
      );
      if (matchP) {
        deletedPosts += 1;
        io.emit('post_removed', { id: p.id });
        continue;
      }
      if (Array.isArray(p.comments) && p.comments.length) {
        const keptCmts = [];
        for (const c of p.comments) {
          const matchC = c && !c.isAdminComment && (
            (ipHash && c.ipHash === ipHash) ||
            (deviceId && c.deviceId === deviceId) ||
            (username && String(c.ownerUsername || c.authorUsername || '').toLowerCase() === username)
          );
          if (matchC) {
            deletedComments += 1;
            io.emit('comment_removed', { postId: p.id, commentId: c.id });
          } else {
            keptCmts.push(c);
          }
        }
        if (keptCmts.length !== p.comments.length) p.comments = keptCmts;
      }
      keptPosts.push(p);
    }
    if (deletedPosts > 0 || deletedComments > 0) {
      posts = keptPosts;
      savePostsToDisk(false);
    }
  }
  return res.json({ ok: true, permanent: isPermanent, deletedPosts, deletedComments });
});

app.post('/api/admin/unban', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const ipHash = String((req.body && req.body.ipHash) || '').trim();
  const rec = bannedIps.get(ipHash);
  const gid = rec && rec.groupId ? rec.groupId : '';
  bannedIps.delete(ipHash);
  // Also remove all linked IP / IPv6/64 / Device / Hardware / User entries in the same ban group
  if (gid) {
    for (const [k, v] of bannedIps.entries()) {
      if (v && v.groupId === gid) bannedIps.delete(k);
    }
  }
  saveBansToDisk(false);
  return res.json({ ok: true });
});

app.get('/api/admin/bans', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  return res.json({ ok: true, bans: Array.from(bannedIps.values()) });
});

app.get('/api/admin/blocks', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const countsByBlocked = new Map();
  for (const u of usersByUsername.values()) {
    if (!u) continue;
    const combined = new Set([
      ...(Array.isArray(u.blockedUsers) ? u.blockedUsers : []),
      ...(Array.isArray(u.blockedMsgUsers) ? u.blockedMsgUsers : [])
    ]);
    for (const b of combined) {
      const k = String(b || '').toLowerCase();
      if (k) countsByBlocked.set(k, (countsByBlocked.get(k) || 0) + 1);
    }
  }
  const items = blockEvents.slice(0, 200).map((ev) => {
    const blockerU = usersByUsername.get(String(ev.blocker || '').toLowerCase());
    const targetLow = String(ev.blocked || '').toLowerCase();
    const isFull = Boolean(blockerU && hasBlocked(blockerU, targetLow));
    const isMsgOnly = Boolean(!isFull && blockerU && hasMsgBlocked(blockerU, targetLow));
    return {
      ...ev,
      mode: ev.mode === 'msg' ? 'msg' : 'full',
      active: isFull || isMsgOnly,
      currentMode: isFull ? 'full' : (isMsgOnly ? 'msg' : ''),
      totalBlockedByCount: countsByBlocked.get(targetLow) || 0
    };
  });
  return res.json({ ok: true, total: items.length, items });
});

app.post('/api/admin/blocks/unblock', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const blockerLower = String((req.body && req.body.blocker) || '').trim().toLowerCase().replace(/^@+/, '');
  const blockedLower = String((req.body && req.body.blocked) || '').trim().toLowerCase().replace(/^@+/, '');
  if (!blockerLower || !blockedLower) return res.status(400).json({ error: 'blocker and blocked required' });
  const blockerU = usersByUsername.get(blockerLower);
  if (blockerU) {
    if (Array.isArray(blockerU.blockedUsers)) {
      blockerU.blockedUsers = blockerU.blockedUsers.filter((x) => String(x || '').toLowerCase() !== blockedLower);
    }
    if (Array.isArray(blockerU.blockedMsgUsers)) {
      blockerU.blockedMsgUsers = blockerU.blockedMsgUsers.filter((x) => String(x || '').toLowerCase() !== blockedLower);
    }
    saveUsersToDisk(false);
  }
  return res.json({ ok: true });
});

app.get('/api/admin/multi-post-ips', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const now = Date.now();
  const byIp = new Map();
  for (const p of posts) {
    if (!p || !p.ipHash || p.isAdminPost) continue;
    let rec = byIp.get(p.ipHash);
    if (!rec) {
      rec = {
        ipHash: p.ipHash,
        ip64Hash: p.ip64Hash || '',
        ipMask: p.ipMask || p.ipHash,
        deviceId: p.deviceId || '',
        hwFp: p.hwFp || '',
        totalPosts: 0,
        last3hPosts: 0,
        last10mPosts: 0,
        latestPostAt: 0,
        authors: new Set(),
        samplePosts: []
      };
      byIp.set(p.ipHash, rec);
    }
    if (!rec.ip64Hash && p.ip64Hash) rec.ip64Hash = p.ip64Hash;
    if (!rec.deviceId && p.deviceId) rec.deviceId = p.deviceId;
    if (!rec.hwFp && p.hwFp) rec.hwFp = p.hwFp;
    rec.totalPosts += 1;
    const ts = Number(p.createdAt) || 0;
    if (ts > rec.latestPostAt) rec.latestPostAt = ts;
    if (now - ts <= 3 * 3600 * 1000) rec.last3hPosts += 1;
    if (now - ts <= 10 * 60 * 1000) rec.last10mPosts += 1;
    if (p.authorTag) rec.authors.add(String(p.authorTag).slice(0, 28));
    if (rec.samplePosts.length < 3) {
      rec.samplePosts.push({
        id: p.id,
        body: String(p.body || '').slice(0, 90),
        createdAt: ts
      });
    }
  }
  const items = [];
  for (const rec of byIp.values()) {
    const customMin = Number((appSettings.ipCooldownMinutes && appSettings.ipCooldownMinutes[rec.ipHash]) || 0);
    if (rec.last3hPosts >= 6 || customMin >= 2) {
      items.push({
        ipHash: rec.ipHash,
        ip64Hash: rec.ip64Hash || '',
        ipMask: rec.ipMask,
        deviceId: rec.deviceId || '',
        hwFp: rec.hwFp || '',
        totalPosts: rec.totalPosts,
        last3hPosts: rec.last3hPosts,
        last10mPosts: rec.last10mPosts,
        latestPostAt: rec.latestPostAt,
        authors: Array.from(rec.authors).slice(0, 5),
        samplePosts: rec.samplePosts,
        cooldownMinutes: customMin,
        isBanned: isIpBanned(rec.ipHash)
      });
    }
  }
  items.sort((a, b) => (b.last3hPosts - a.last3hPosts) || (b.totalPosts - a.totalPosts) || (b.latestPostAt - a.latestPostAt));
  return res.json({ ok: true, items: items.slice(0, 120) });
});

app.post('/api/admin/ip-cooldown', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const ipHash = String((req.body && req.body.ipHash) || '').trim();
  const minutes = Math.round(Number((req.body && req.body.minutes) || 0));
  if (!ipHash) return res.status(400).json({ error: 'ipHash required' });
  if (!appSettings.ipCooldownMinutes || typeof appSettings.ipCooldownMinutes !== 'object') {
    appSettings.ipCooldownMinutes = {};
  }
  if (minutes <= 1) {
    delete appSettings.ipCooldownMinutes[ipHash];
    postSlowModeUntilByIp.delete(ipHash);
  } else {
    appSettings.ipCooldownMinutes[ipHash] = Math.min(1440, minutes);
  }
  saveSettingsToDisk(false);
  return res.json({ ok: true, ipHash, minutes: appSettings.ipCooldownMinutes[ipHash] || 1 });
});

app.post('/api/admin/pin', (req, res) => {
  if (!requireAdminPin(req, res)) return;
  const newPin = String((req.body && req.body.newPin) || '').trim();
  if (newPin.length < 6 || newPin.length > 64) {
    return res.status(400).json({ error: 'নতুন পিন/পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (Min 6 characters).' });
  }
  currentAdminPin = newPin;
  try {
    fs.writeFileSync(ADMIN_PIN_FILE, JSON.stringify({ pin: currentAdminPin, updatedAt: Date.now() }), 'utf8');
  } catch {
    return res.status(500).json({ error: 'Failed to save new PIN to disk.' });
  }
  return res.json({ ok: true });
});

// ============================================================
// USERNAME-ONLY AUTH REST API (Required for Chat & Friends)
// ============================================================
app.get('/api/auth/check-username', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`chkuser:${ipHash}`, 90, 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'Too many requests' });
  }
  const username = String(req.query.u || '').trim();
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
    return res.json({ ok: true, valid: false, available: false, reason: 'ইউজারনেম ৩–২০ অক্ষরের (ইংরেজি অক্ষর, সংখ্যা বা _) হতে হবে।' });
  }
  if (isReservedAdminName(username)) {
    return res.json({ ok: true, valid: false, available: false, reason: 'Admin বা অফিশিয়াল নাম ব্যবহার করা যাবে না।' });
  }
  const taken = usersByUsername.has(username.toLowerCase());
  return res.json({
    ok: true,
    valid: true,
    available: !taken,
    reason: taken ? 'এই ইউজারনেমটি ইতিমধ্যেই নেওয়া হয়েছে—অন্য ইউজারনেম দিন।' : ''
  });
});

app.post('/api/auth/register', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`auth:${ipHash}`, 12, 60 * 1000)) {
    return res.status(429).json({ error: 'অনেকবার চেষ্টা করেছেন—১ মিনিট পর চেষ্টা করুন।' });
  }
  const email = String((req.body && req.body.email) || '').trim().toLowerCase().slice(0, 120);
  const username = String((req.body && req.body.username) || '').trim();
  const password = String((req.body && req.body.password) || '');
  if (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return res.status(400).json({ error: 'সঠিক একটি ইমেইল এড্রেস দিন অথবা খালি রাখুন।' });
    }
    for (const existing of usersByUsername.values()) {
      if (existing.email && existing.email.toLowerCase() === email) {
        return res.status(409).json({ error: 'এই ইমেইল দিয়ে ইতিমধ্যেই একটি একাউন্ট খোলা আছে।', code: 'EMAIL_TAKEN' });
      }
    }
  }
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({ error: 'ইউজারনেম ৩–২০ অক্ষরের (ইংরেজি অক্ষর, সংখ্যা বা _) হতে হবে।' });
  }
  if (isReservedAdminName(username)) {
    return res.status(400).json({ error: 'Admin বা অফিশিয়াল নাম ইউজারনেম হিসেবে ব্যবহার করা যাবে না।' });
  }
  if (needsManualReview(username)) {
    return res.status(400).json({ error: 'ইউজারনেমে অশ্লীল বা অনুপযুক্ত শব্দ ব্যবহার করা যাবে না।' });
  }
  const lower = username.toLowerCase();
  if (isIpBanned(`usr:${lower}`)) {
    return res.status(403).json({ error: 'এই ইউজারনেমটি স্থায়ীভাবে ব্যান করা হয়েছে।' });
  }
  if (usersByUsername.has(lower)) {
    return res.status(409).json({ error: 'এই ইউজারনেমটি ইতিমধ্যেই নেওয়া হয়েছে—অন্য ইউজারনেম দিন।', code: 'USERNAME_TAKEN' });
  }
  if (password.length < 6 || password.length > 64) {
    return res.status(400).json({ error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
  }
  const displayName = stripInvisibleChars((req.body && req.body.displayName) || '').slice(0, 20) || username;
  if (isReservedAdminName(displayName)) {
    return res.status(400).json({ error: 'Admin বা অফিশিয়াল নাম ডিসপ্লে নাম হিসেবে ব্যবহার করা যাবে না।' });
  }
  if (needsManualReview(displayName)) {
    return res.status(400).json({ error: 'নামে অশ্লীল বা অনুপযুক্ত শব্দ ব্যবহার করা যাবে না।' });
  }
  const regIp = getClientIp(req);
  const regIpHash = hashIp(regIp);
  const regIp64Hash = req._ip64Hash || hashIp64(regIp);
  const regDevId = req._deviceId || getDeviceIdFromReq(req);
  const regHwFp = req._hwFp || getHwFpFromReq(req);

  // Stop multi-account creation from same device/hardware/IP (Max 1 new account per 24h per device/HW, Max 2 per IP)
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  let sameDev24h = 0;
  let sameIp24h = 0;
  for (const existing of usersByUsername.values()) {
    if (!existing) continue;
    if ((existing.createdAt || 0) >= dayAgo) {
      if ((regDevId && existing.lastDeviceId === regDevId) || (regHwFp && existing.lastHwFp === regHwFp)) {
        sameDev24h += 1;
      }
      if ((regIpHash && existing.lastIpHash === regIpHash) || (regIp64Hash && existing.lastIp64Hash === regIp64Hash)) {
        sameIp24h += 1;
      }
    }
  }
  if (sameDev24h >= 1 || sameIp24h >= 2) {
    return res.status(429).json({
      error: 'একই ডিভাইস থেকে ২৪ ঘণ্টায় একাধিক নতুন একাউন্ট খোলা যাবে না। আপনার আগের একাউন্টে লগইন করুন।'
    });
  }

  const avatar = normalizeAvatar(req.body && req.body.avatar, username);
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = await hashPasswordAsync(password, salt);
  if (usersByUsername.has(lower)) {
    return res.status(409).json({ error: 'এই ইউজারনেমটি ইতিমধ্যেই নেওয়া হয়েছে—অন্য ইউজারনেম দিন।', code: 'USERNAME_TAKEN' });
  }
  const recoveryCode = generateRecoveryCode();
  const user = {
    email, username, displayName, bio: '', city: '', birthYear: null, avatar, salt, passwordHash, recoveryCode,
    friends: [], dmReadAt: {}, createdAt: Date.now(),
    lastIpHash: regIpHash, lastIp64Hash: regIp64Hash, lastIpMask: maskIp(regIp), lastDeviceId: regDevId, lastHwFp: regHwFp
  };
  usersByUsername.set(lower, user);
  const token = crypto.randomBytes(32).toString('hex');
  sessionsByToken.set(token, { usernameLower: lower, createdAt: Date.now() });
  saveUsersToDisk(false);
  return res.json({ ok: true, token, user: toPublicUser(user), recoveryCode });
});

app.post('/api/auth/login', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`auth:${ipHash}`, 15, 60 * 1000)) {
    return res.status(429).json({ error: 'অনেকবার চেষ্টা করেছেন—১ মিনিট পর চেষ্টা করুন।' });
  }
  const rawInput = String((req.body && req.body.username) || '').trim();
  const password = String((req.body && req.body.password) || '');
  if (!rawInput) {
    return res.status(400).json({ error: 'ইউজারনেম লিখুন।' });
  }
  if (!password) {
    return res.status(400).json({ error: 'পাসওয়ার্ড লিখুন।' });
  }
  const lower = rawInput.toLowerCase();
  let user = usersByUsername.get(lower);
  let resolvedLower = lower;
  if (!user && lower.includes('@')) {
    for (const [k, u] of usersByUsername.entries()) {
      if (u.email && u.email.toLowerCase() === lower) {
        user = u;
        resolvedLower = k;
        break;
      }
    }
  }
  if (!user) {
    return res.status(404).json({
      error: 'এই ইউজারনেমে কোনো একাউন্ট নেই! নিচের বাটনে ক্লিক করে নতুন একাউন্ট খুলুন।',
      code: 'NO_ACCOUNT'
    });
  }
  const passOk = await verifyPasswordAsync(password, user.salt, user.passwordHash);
  if (!passOk) {
    return res.status(401).json({
      error: 'পাসওয়ার্ড ভুল হয়েছে! সঠিক পাসওয়ার্ড দিন অথবা রিকভার করুন।',
      code: 'WRONG_PASSWORD'
    });
  }
  const loginIp = getClientIp(req);
  user.lastIpHash = hashIp(loginIp);
  user.lastIp64Hash = req._ip64Hash || hashIp64(loginIp);
  user.lastIpMask = maskIp(loginIp);
  const loginDev = req._deviceId || getDeviceIdFromReq(req);
  if (loginDev) user.lastDeviceId = loginDev;
  const loginHw = req._hwFp || getHwFpFromReq(req);
  if (loginHw) user.lastHwFp = loginHw;
  const token = crypto.randomBytes(32).toString('hex');
  sessionsByToken.set(token, { usernameLower: resolvedLower, createdAt: Date.now() });
  saveUsersToDisk(false);
  return res.json({ ok: true, token, user: toPublicUser(user) });
});

app.get('/api/auth/me', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  return res.json({ ok: true, user: toPublicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = extractBearer(req);
  if (token && sessionsByToken.delete(token)) saveUsersToDisk(false);
  return res.json({ ok: true });
});

app.post('/api/auth/sync', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const syncIp = getClientIp(req);
  user.lastIpHash = hashIp(syncIp);
  user.lastIp64Hash = req._ip64Hash || hashIp64(syncIp);
  user.lastIpMask = maskIp(syncIp);
  const syncDev = req._deviceId || getDeviceIdFromReq(req);
  if (syncDev) user.lastDeviceId = syncDev;
  const syncHw = req._hwFp || getHwFpFromReq(req);
  if (syncHw) user.lastHwFp = syncHw;
  if (req.body && typeof req.body.displayName === 'string') {
    const cleanDn = stripInvisibleChars(req.body.displayName).slice(0, 20) || user.username;
    if (isReservedAdminName(cleanDn)) {
      return res.status(400).json({ error: 'Admin বা অফিশিয়াল নাম ব্যবহার করা যাবে না।' });
    }
    if (needsManualReview(cleanDn)) {
      return res.status(400).json({ error: 'নামে অশ্লীল বা অনুপযুক্ত শব্দ ব্যবহার করা যাবে না।' });
    }
    user.displayName = cleanDn;
  }
  if (req.body && typeof req.body.bio === 'string') {
    const cleanBio = req.body.bio.trim().slice(0, 140);
    const bioErr = cleanBio ? validateContent(cleanBio) : '';
    if (bioErr) return res.status(400).json({ error: bioErr });
    user.bio = cleanBio;
  }
  if (req.body && typeof req.body.city === 'string') {
    user.city = req.body.city.trim().slice(0, 32);
  }
  if (req.body && typeof req.body.email === 'string') {
    const newEmail = req.body.email.trim().toLowerCase().slice(0, 120);
    if (newEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newEmail)) {
        return res.status(400).json({ error: 'সঠিক একটি ইমেইল এড্রেস দিন অথবা খালি রাখুন।' });
      }
      for (const existing of usersByUsername.values()) {
        if (existing.username.toLowerCase() !== user.username.toLowerCase() && existing.email && existing.email.toLowerCase() === newEmail) {
          return res.status(409).json({ error: 'এই ইমেইলটি অন্য একাউন্টে ব্যবহৃত হচ্ছে।' });
        }
      }
    }
    user.email = newEmail;
  }
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'birthYear')) {
    const rawY = req.body.birthYear;
    if (rawY === '' || rawY === null || rawY === undefined) {
      user.birthYear = null;
    } else {
      const y = parseInt(rawY, 10);
      if (Number.isInteger(y) && y >= 1945 && y <= 2015) {
        user.birthYear = y;
      } else {
        return res.status(400).json({ error: 'জন্মসাল ১৯৪৫ থেকে ২০১৫-এর মধ্যে হতে হবে।' });
      }
    }
  }
  if (req.body && typeof req.body.avatarData === 'string' && req.body.avatarData) {
    const savedAv = saveUserAvatar(req.body.avatarData);
    if (savedAv.error) return res.status(400).json({ error: savedAv.error });
    deleteUserAvatarFile(user.avatar);
    user.avatar = savedAv.url;
  } else if (req.body && (req.body.avatar === 'boy' || req.body.avatar === 'girl')) {
    deleteUserAvatarFile(user.avatar);
    user.avatar = req.body.avatar;
  }
  if (req.body && typeof req.body.coverData === 'string' && req.body.coverData) {
    const savedCv = saveUserImage(req.body.coverData, 'cv');
    if (savedCv.error) return res.status(400).json({ error: savedCv.error });
    deleteUserAvatarFile(user.cover);
    user.cover = savedCv.url;
  } else if (req.body && req.body.cover === '') {
    deleteUserAvatarFile(user.cover);
    user.cover = '';
  }
  const activeSid = onlineByUser.get(user.username.toLowerCase());
  if (activeSid && chatUsers.has(activeSid)) {
    const cst = chatUsers.get(activeSid);
    cst.displayName = user.displayName || user.username;
    cst.avatar = normalizeAvatar(user.avatar, user.username);
  }
  if (req.body && Array.isArray(req.body.friends)) {
    user.friends = sanitizeFriends(req.body.friends, user.username.toLowerCase());
  }
  saveUsersToDisk(false);
  return res.json({ ok: true, user: toPublicUser(user) });
});

app.post('/api/auth/change-password', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const currentPassword = String((req.body && req.body.currentPassword) || '');
  const newPassword = String((req.body && req.body.newPassword) || '');
  if (!verifyPassword(currentPassword, user.salt, user.passwordHash)) {
    return res.status(401).json({ error: 'বর্তমান পাসওয়ার্ড সঠিক নয়।' });
  }
  if (newPassword.length < 6 || newPassword.length > 64) {
    return res.status(400).json({ error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  user.salt = salt;
  user.passwordHash = hashPassword(newPassword, salt);
  saveUsersToDisk(false);
  return res.json({ ok: true });
});

app.post('/api/auth/unfriend', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const targetLower = String((req.body && req.body.username) || '').trim().toLowerCase();
  if (!targetLower) return res.status(400).json({ error: 'Username required' });
  const myLower = user.username.toLowerCase();
  user.friends = (Array.isArray(user.friends) ? user.friends : []).filter((f) => f.username.toLowerCase() !== targetLower);
  const other = usersByUsername.get(targetLower);
  if (other && Array.isArray(other.friends)) {
    other.friends = other.friends.filter((f) => f.username.toLowerCase() !== myLower);
  }
  saveUsersToDisk(false);
  return res.json({ ok: true, friends: user.friends });
});

app.get('/api/auth/my-posts', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const myLower = user.username.toLowerCase();
  const mine = posts.filter((p) => p.ownerUsername === myLower && !p.hidden);
  let totalSupport = 0;
  mine.forEach((p) => {
    const r = p.reactions || {};
    totalSupport += (r.heart || 0) + (r.hug || 0) + (r.insight || 0) + (r.wow || 0);
  });
  return res.json({
    ok: true,
    totalSupport,
    posts: mine.slice(0, 60).map((p) => ({
      ...toPublicPost(p, false),
      status: p.status === 'pending' ? 'pending' : 'approved'
    }))
  });
});

app.delete('/api/posts/:id', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const myLower = user.username.toLowerCase();
  const idx = posts.findIndex((p) => p.id === req.params.id && p.ownerUsername === myLower);
  if (idx === -1) return res.status(404).json({ error: 'Post not found.' });
  const removedId = posts[idx].id;
  posts.splice(idx, 1);
  savePostsToDisk(false);
  io.emit('post_removed', { id: removedId });
  return res.json({ ok: true });
});

// Persistent Friend Direct Message (DM) REST API
const MAX_DAILY_FRIEND_REQUESTS = 6;
function getDailyFriendReqStatus(user) {
  const today = new Date().toISOString().slice(0, 10);
  const used = (user && user.dailyReqDay === today) ? (Number(user.dailyReqCount) || 0) : 0;
  return { today, used, limit: MAX_DAILY_FRIEND_REQUESTS, remaining: Math.max(0, MAX_DAILY_FRIEND_REQUESTS - used) };
}
function consumeDailyFriendReq(user) {
  const st = getDailyFriendReqStatus(user);
  if (st.used >= st.limit) return { ok: false, ...st };
  user.dailyReqDay = st.today;
  user.dailyReqCount = st.used + 1;
  return { ok: true, today: st.today, used: st.used + 1, limit: st.limit, remaining: Math.max(0, st.limit - (st.used + 1)) };
}

function isSoftOnline(unameLower) {
  const timeBucket = Math.floor(Date.now() / (12 * 60 * 1000)); // rotates naturally every 12 minutes
  let h = 2166136261;
  const key = `${String(unameLower || '').toLowerCase()}:${timeBucket}`;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100) < 66; // ~66% (~600 out of 900 members)
}

function isDisplayOnline(unameLower) {
  const key = String(unameLower || '').toLowerCase();
  const sid = onlineByUser.get(key);
  return Boolean(sid && io.sockets.sockets.has(sid)) || isSoftOnline(key);
}

// Public Member Directory API (registered BEFORE /api/users/:username)
app.get('/api/users/directory', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const viewer = getUserByToken(extractBearer(req));
  if (!viewer) return res.status(401).json({ error: 'লগইন করুন।' });
  const viewerLower = viewer.username.toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@+/, '').slice(0, 50);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(10, Math.min(50, parseInt(req.query.limit, 10) || 30));

  const list = [];
  for (const u of usersByUsername.values()) {
    const uLower = u.username.toLowerCase();
    if (uLower === viewerLower) continue;
    if (isMutuallyBlocked(viewer, u)) continue;
    if (q) {
      const hay = `${u.username} ${u.displayName || ''} ${u.city || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const sid = onlineByUser.get(uLower);
    const isRealOnline = Boolean(sid && io.sockets.sockets.has(sid));
    const displayOnline = isRealOnline || isSoftOnline(uLower);
    const sortRank = isRealOnline ? 0 : (displayOnline ? 1 : 2);
    let relation = 'none';
    if (areFriends(viewer, uLower)) relation = 'friend';
    else if (Array.isArray(u.incomingRequests) && u.incomingRequests.some((r) => r.username.toLowerCase() === viewerLower)) relation = 'outgoing';
    else if (Array.isArray(viewer.incomingRequests) && viewer.incomingRequests.some((r) => r.username.toLowerCase() === uLower)) relation = 'incoming';
    list.push({
      username: u.username,
      displayName: u.displayName || u.username,
      avatar: normalizeAvatar(u.avatar, u.username),
      city: u.city || '',
      online: displayOnline,
      relation,
      sortRank,
      createdAt: u.createdAt || 0
    });
  }
  list.sort((a, b) => {
    if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
  const total = list.length;
  const start = (page - 1) * limit;
  const slice = list.slice(start, start + limit).map(({ createdAt: _c, sortRank: _r, ...u }) => u);
  const quota = getDailyFriendReqStatus(viewer);
  return res.json({
    ok: true,
    total,
    page,
    hasMore: start + limit < total,
    dailyLimit: quota.limit,
    dailyUsed: quota.used,
    dailyRemaining: quota.remaining,
    users: slice
  });
});

// Public Member Search API (must be registered BEFORE /api/users/:username)
app.get('/api/users/search', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`usearch:${ipHash}`, 45, 60 * 1000)) {
    return res.status(429).json({ error: 'Too many searches.' });
  }
  const rawQ = String(req.query.q || '').trim().toLowerCase().replace(/^@+/, '').slice(0, 50);
  if (rawQ.length < 2) {
    return res.json({ ok: true, users: [] });
  }
  const searchViewer = getUserByToken(extractBearer(req));
  const matches = [];
  for (const u of usersByUsername.values()) {
    if (searchViewer && isMutuallyBlocked(searchViewer, u)) continue;
    const uname = String(u.username || '').toLowerCase();
    const dname = String(u.displayName || '').toLowerCase();
    const city = String(u.city || '').toLowerCase();
    let score = 0;
    if (uname === rawQ || dname === rawQ) score = 100;
    else if (uname.startsWith(rawQ) || dname.startsWith(rawQ)) score = 60;
    else if (uname.includes(rawQ) || dname.includes(rawQ)) score = 35;
    else if (city && city.includes(rawQ)) score = 15;
    if (score > 0) {
      const isOnline = isDisplayOnline(uname);
      matches.push({
        score: score + (isOnline ? 10 : 0),
        username: u.username,
        displayName: u.displayName || u.username,
        avatar: normalizeAvatar(u.avatar, u.username),
        city: u.city || '',
        online: isOnline
      });
    }
  }
  matches.sort((a, b) => b.score - a.score);
  const top = matches.slice(0, 12).map(({ score: _s, ...u }) => u);
  return res.json({ ok: true, users: top });
});

// Public Member Profile & Wall Friend Request APIs
app.get('/api/users/:username', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const targetLower = String(req.params.username || '').trim().toLowerCase();
  const target = usersByUsername.get(targetLower);
  if (!target) return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি।' });

  const viewer = getUserByToken(extractBearer(req));
  const viewerLower = viewer ? viewer.username.toLowerCase() : '';
  const isFullBlockedByViewer = Boolean(viewer && hasBlocked(viewer, targetLower));
  const isMsgBlockedByViewer = Boolean(!isFullBlockedByViewer && viewer && hasMsgBlocked(viewer, targetLower));
  const blockMode = isFullBlockedByViewer ? 'full' : (isMsgBlockedByViewer ? 'msg' : '');
  const isBlockedByTarget = Boolean(viewer && hasBlocked(target, viewerLower));
  let relation = 'none';
  if (viewer) {
    if (viewerLower === targetLower) relation = 'self';
    else if (areFriends(viewer, targetLower)) relation = 'friend';
    else if (Array.isArray(target.incomingRequests) && target.incomingRequests.some((r) => r.username.toLowerCase() === viewerLower)) relation = 'outgoing';
    else if (Array.isArray(viewer.incomingRequests) && viewer.incomingRequests.some((r) => r.username.toLowerCase() === targetLower)) relation = 'incoming';
  }
  const online = isDisplayOnline(targetLower);
  const memberPosts = (isFullBlockedByViewer || isBlockedByTarget)
    ? []
    : posts
      .filter((p) => p.ownerUsername === targetLower && isPostPublic(p))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return res.json({
    ok: true,
    relation,
    isBlocked: Boolean(blockMode),
    blockMode,
    blockedMe: isBlockedByTarget,
    profile: {
      username: target.username,
      displayName: target.displayName || target.username,
      avatar: normalizeAvatar(target.avatar, target.username),
      cover: normalizeCover(target.cover),
      city: target.city || '',
      bio: target.bio || '',
      online,
      postsCount: memberPosts.length,
      friendsCount: Array.isArray(target.friends) ? target.friends.length : 0,
      createdAt: target.createdAt || 0
    },
    posts: memberPosts.slice(0, 20).map((p) => toPublicPost(p, false))
  });
});

app.post('/api/users/:username/block', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const viewer = getUserByToken(extractBearer(req));
  if (!viewer) return res.status(401).json({ error: 'লগইন করুন।' });
  const targetLower = String(req.params.username || '').trim().toLowerCase().replace(/^@+/, '');
  const myLower = viewer.username.toLowerCase();
  if (!targetLower || targetLower === myLower) return res.status(400).json({ error: 'সঠিক ইউজার পাওয়া যায়নি।' });
  const target = usersByUsername.get(targetLower);
  if (!target) return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি।' });

  const mode = String((req.body && req.body.mode) || 'full').toLowerCase() === 'msg' ? 'msg' : 'full';
  if (!Array.isArray(viewer.blockedUsers)) viewer.blockedUsers = [];
  if (!Array.isArray(viewer.blockedMsgUsers)) viewer.blockedMsgUsers = [];

  if (mode === 'msg') {
    viewer.blockedUsers = viewer.blockedUsers.filter((x) => String(x || '').toLowerCase() !== targetLower);
    if (!viewer.blockedMsgUsers.includes(targetLower)) {
      viewer.blockedMsgUsers.unshift(targetLower);
      if (viewer.blockedMsgUsers.length > 300) viewer.blockedMsgUsers.length = 300;
    }
  } else {
    viewer.blockedMsgUsers = viewer.blockedMsgUsers.filter((x) => String(x || '').toLowerCase() !== targetLower);
    if (!viewer.blockedUsers.includes(targetLower)) {
      viewer.blockedUsers.unshift(targetLower);
      if (viewer.blockedUsers.length > 300) viewer.blockedUsers.length = 300;
    }
    // Remove mutual friendship & pending friend requests on Full Block
    if (Array.isArray(viewer.friends)) viewer.friends = viewer.friends.filter((f) => f && f.username.toLowerCase() !== targetLower);
    if (Array.isArray(target.friends)) target.friends = target.friends.filter((f) => f && f.username.toLowerCase() !== myLower);
    if (Array.isArray(viewer.incomingRequests)) viewer.incomingRequests = viewer.incomingRequests.filter((r) => r && r.username.toLowerCase() !== targetLower);
    if (Array.isArray(target.incomingRequests)) target.incomingRequests = target.incomingRequests.filter((r) => r && r.username.toLowerCase() !== myLower);
  }

  blockEvents.unshift({
    id: `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    blocker: viewer.username,
    blockerName: viewer.displayName || viewer.username,
    blocked: target.username,
    blockedName: target.displayName || target.username,
    mode,
    createdAt: Date.now()
  });
  if (blockEvents.length > 500) blockEvents.length = 500;
  saveBlocksLogToDisk(false);
  saveUsersToDisk(false);
  return res.json({ ok: true, blocked: true, blockMode: mode, user: toPublicUser(viewer) });
});

app.post('/api/users/:username/unblock', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const viewer = getUserByToken(extractBearer(req));
  if (!viewer) return res.status(401).json({ error: 'লগইন করুন।' });
  const targetLower = String(req.params.username || '').trim().toLowerCase().replace(/^@+/, '');
  if (!Array.isArray(viewer.blockedUsers)) viewer.blockedUsers = [];
  if (!Array.isArray(viewer.blockedMsgUsers)) viewer.blockedMsgUsers = [];
  viewer.blockedUsers = viewer.blockedUsers.filter((x) => String(x || '').toLowerCase() !== targetLower);
  viewer.blockedMsgUsers = viewer.blockedMsgUsers.filter((x) => String(x || '').toLowerCase() !== targetLower);
  saveUsersToDisk(false);
  return res.json({ ok: true, blocked: false, blockMode: '', user: toPublicUser(viewer) });
});

app.post('/api/friends/request', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const viewer = getUserByToken(extractBearer(req));
  if (!viewer) return res.status(401).json({ error: 'বন্ধু রিকোয়েস্ট পাঠাতে আগে একাউন্টে লগইন বা সাইন আপ করুন।' });
  const targetLower = String((req.body && req.body.username) || '').trim().toLowerCase();
  const target = usersByUsername.get(targetLower);
  const viewerLower = viewer.username.toLowerCase();
  if (!target || targetLower === viewerLower) {
    return res.status(400).json({ error: 'সঠিক ইউজার পাওয়া যায়নি।' });
  }
  if (isMutuallyBlocked(viewer, target)) {
    return res.status(403).json({ error: 'এই ইউজারকে ফ্রেন্ড রিকোয়েস্ট পাঠানো যাবে না (ব্লক করা আছে)।' });
  }
  if (areFriends(viewer, targetLower)) {
    return res.json({ ok: true, relation: 'friend', friends: viewer.friends });
  }
  // If target already sent a request to viewer, accept immediately!
  if (Array.isArray(viewer.incomingRequests) && viewer.incomingRequests.some((r) => r.username.toLowerCase() === targetLower)) {
    viewer.incomingRequests = viewer.incomingRequests.filter((r) => r.username.toLowerCase() !== targetLower);
    addMutualFriends(viewerLower, targetLower);
    const tSid = onlineByUser.get(targetLower);
    if (tSid) {
      io.to(tSid).emit('friend_added', { friend: { username: viewer.username, displayName: viewer.displayName || viewer.username, avatar: normalizeAvatar(viewer.avatar, viewer.username) } });
    }
    return res.json({ ok: true, relation: 'friend', user: toPublicUser(viewer) });
  }
  if (!Array.isArray(target.incomingRequests)) target.incomingRequests = [];
  if (!target.incomingRequests.some((r) => r.username.toLowerCase() === viewerLower)) {
    const quota = consumeDailyFriendReq(viewer);
    if (!quota.ok) {
      return res.status(429).json({
        error: `আপনি আজকের সর্বোচ্চ ${MAX_DAILY_FRIEND_REQUESTS}টি ফ্রেন্ড রিকোয়েস্ট পাঠিয়ে ফেলেছেন। আগামীকাল আবার চেষ্টা করুন।`,
        dailyRemaining: 0,
        dailyLimit: MAX_DAILY_FRIEND_REQUESTS
      });
    }
    const reqObj = {
      username: viewer.username,
      displayName: viewer.displayName || viewer.username,
      avatar: normalizeAvatar(viewer.avatar, viewer.username),
      sentAt: Date.now()
    };
    target.incomingRequests.unshift(reqObj);
    if (target.incomingRequests.length > 50) target.incomingRequests.length = 50;
    saveUsersToDisk(false);
    const tSid = onlineByUser.get(targetLower);
    if (tSid) io.to(tSid).emit('wall_friend_request', { request: reqObj });
    pushUserNotification(targetLower, {
      type: 'friend_request',
      fromUsername: viewer.username,
      text: `👤 ${viewer.displayName || viewer.username} (@${viewer.username}) আপনাকে ফ্রেন্ড রিকোয়েস্ট পাঠিয়েছে!`
    });
  }
  const curQuota = getDailyFriendReqStatus(viewer);
  return res.json({ ok: true, relation: 'outgoing', dailyRemaining: curQuota.remaining, dailyLimit: curQuota.limit });
});

app.get('/api/notifications', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const list = Array.isArray(user.notifications) ? user.notifications : [];
  return res.json({
    ok: true,
    unreadCount: list.filter((n) => n && !n.read).length,
    notifications: list.slice(0, 40)
  });
});

app.post('/api/notifications/read', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const id = String((req.body && req.body.id) || '').trim();
  const list = Array.isArray(user.notifications) ? user.notifications : [];
  list.forEach((n) => {
    if (n && (!id || n.id === id)) n.read = true;
  });
  saveUsersToDisk(false);
  return res.json({ ok: true, unreadCount: list.filter((n) => n && !n.read).length });
});

app.post('/api/friends/respond', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const viewer = getUserByToken(extractBearer(req));
  if (!viewer) return res.status(401).json({ error: 'Unauthorized' });
  const fromLower = String((req.body && req.body.username) || '').trim().toLowerCase();
  const accept = Boolean(req.body && req.body.accept);
  const viewerLower = viewer.username.toLowerCase();
  if (!Array.isArray(viewer.incomingRequests)) viewer.incomingRequests = [];
  viewer.incomingRequests = viewer.incomingRequests.filter((r) => r.username.toLowerCase() !== fromLower);
  if (accept && usersByUsername.has(fromLower)) {
    addMutualFriends(viewerLower, fromLower);
    const fSid = onlineByUser.get(fromLower);
    if (fSid) {
      io.to(fSid).emit('friend_added', { friend: { username: viewer.username, displayName: viewer.displayName || viewer.username, avatar: normalizeAvatar(viewer.avatar, viewer.username) } });
    }
  } else {
    saveUsersToDisk(false);
  }
  return res.json({ ok: true, user: toPublicUser(viewer) });
});

// Messenger-style DM Inbox: shows ONLY friends who have DM conversations OR became friends via 1-on-1 chat
app.get('/api/dm-inbox', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const myLower = user.username.toLowerCase();
  const readMap = (user.dmReadAt && typeof user.dmReadAt === 'object') ? user.dmReadAt : {};
  const threadsByUser = new Map();
  let totalUnread = 0;

  for (const [pairKey, msgs] of dmsByPair.entries()) {
    if (!Array.isArray(msgs) || msgs.length === 0) continue;
    const parts = String(pairKey).split('::');
    if (parts.length !== 2) continue;
    let otherLower = '';
    if (parts[0] === myLower) otherLower = parts[1];
    else if (parts[1] === myLower) otherLower = parts[0];
    if (!otherLower || otherLower === myLower) continue;
    if (!areFriends(user, otherLower)) continue;
    if (hasMsgBlocked(user, otherLower)) continue;

    const otherUser = usersByUsername.get(otherLower);
    const lastMsg = msgs[msgs.length - 1];
    if (!lastMsg) continue;
    const lastReadTs = Number(readMap[otherLower]) || 0;
    let unreadCount = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m) continue;
      if ((m.ts || 0) <= lastReadTs) break;
      if (String(m.from || '').toLowerCase() !== myLower) unreadCount += 1;
    }
    totalUnread += unreadCount;
    threadsByUser.set(otherLower, {
      username: otherUser ? otherUser.username : otherLower,
      displayName: otherUser ? (otherUser.displayName || otherUser.username) : (lastMsg.fromDisplayName || otherLower),
      avatar: otherUser ? normalizeAvatar(otherUser.avatar, otherUser.username) : normalizeAvatar('', otherLower),
      online: otherUser ? isDisplayOnline(otherLower) : false,
      isFriend: true,
      lastText: String(lastMsg.text || '').slice(0, 120),
      lastFromMe: String(lastMsg.from || '').toLowerCase() === myLower,
      lastTs: Number(lastMsg.ts) || 0,
      unreadCount
    });
  }

  // Also include friends who became friends directly from 1-on-1 Random Chat even before their first DM
  for (const f of (Array.isArray(user.friends) ? user.friends : [])) {
    if (!f || !f.fromChat || !f.username) continue;
    const fLow = String(f.username).toLowerCase();
    if (threadsByUser.has(fLow) || hasMsgBlocked(user, fLow)) continue;
    const otherUser = usersByUsername.get(fLow);
    if (!otherUser) continue;
    threadsByUser.set(fLow, {
      username: otherUser.username,
      displayName: otherUser.displayName || otherUser.username,
      avatar: normalizeAvatar(otherUser.avatar, otherUser.username),
      online: isDisplayOnline(fLow),
      isFriend: true,
      lastText: 'চ্যাট থেকে বন্ধু হয়েছেন — মেসেজ দিন',
      lastFromMe: false,
      lastTs: Number(f.addedAt) || 0,
      unreadCount: 0
    });
  }

  const threads = Array.from(threadsByUser.values()).sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
  return res.json({ ok: true, totalUnread, threads: threads.slice(0, 120) });
});

app.get('/api/dm/:username', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const targetLower = String(req.params.username || '').trim().toLowerCase();
  const targetUser = usersByUsername.get(targetLower);
  if (!targetUser || targetLower === user.username.toLowerCase()) {
    return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি।' });
  }
  if (!user.dmReadAt || typeof user.dmReadAt !== 'object') user.dmReadAt = {};
  user.dmReadAt[targetLower] = Date.now();
  saveUsersToDisk(false);
  const key = dmPairKey(user.username, targetLower);
  const messages = dmsByPair.get(key) || [];
  const dmBlocked = isMsgBlockedBetween(user, targetUser);
  const isOnline = dmBlocked ? false : isDisplayOnline(targetLower);
  return res.json({
    ok: true,
    blocked: dmBlocked,
    friend: { username: targetUser.username, displayName: targetUser.displayName || targetUser.username, avatar: normalizeAvatar(targetUser.avatar, targetUser.username), online: isOnline },
    messages: messages.slice(-80)
  });
});

app.post('/api/dm/:username', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const targetLower = String(req.params.username || '').trim().toLowerCase();
  const targetUser = usersByUsername.get(targetLower);
  if (!targetUser || targetLower === user.username.toLowerCase()) {
    return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি।' });
  }
  if (isMsgBlockedBetween(user, targetUser)) {
    return res.status(403).json({ error: 'এই ইউজারকে মেসেজ পাঠানো যাবে না (মেসেজ ব্লক করা আছে)।' });
  }
  const text = String((req.body && req.body.text) || '').trim().slice(0, 800);
  if (!text) return res.status(400).json({ error: 'মেসেজ লিখুন।' });
  const err = validateContent(text);
  if (err) return res.status(400).json({ error: err });
  const dmBotHit = detectChatSpamOrBot(text, []);
  if ((dmBotHit && dmBotHit.blockDelivery) || needsManualReview(text) || CHAT_MORF_HARASS_RE.test(text)) {
    return res.status(400).json({ error: '🚫 অশালীন কথা, সেক্স/হর্নি চ্যাট বা কোনো লিংক ইনবক্সে পাঠানো সম্পূর্ণ নিষেধ!' });
  }

  const rawReply = req.body && req.body.replyTo && typeof req.body.replyTo === 'object' ? req.body.replyTo : null;
  const replyTo = rawReply && rawReply.text
    ? { id: String(rawReply.id || '').slice(0, 40), text: String(rawReply.text).slice(0, 140), from: String(rawReply.from || '').slice(0, 32) }
    : null;
  const msg = {
    id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    from: user.username,
    fromDisplayName: user.displayName || user.username,
    text,
    replyTo,
    reactions: {},
    ts: Date.now()
  };
  if (!user.dmReadAt || typeof user.dmReadAt !== 'object') user.dmReadAt = {};
  user.dmReadAt[targetLower] = Date.now();
  saveUsersToDisk(false);
  const key = dmPairKey(user.username, targetLower);
  const list = dmsByPair.get(key) || [];
  list.push(msg);
  if (list.length > 100) list.splice(0, list.length - 100);
  dmsByPair.set(key, list);
  dmsDirty = true;
  saveDmsToDisk(false);

  const senderAvatar = normalizeAvatar(user.avatar, user.username);
  const targetSid = onlineByUser.get(targetLower);
  const targetSock = targetSid ? io.sockets.sockets.get(targetSid) : null;
  if (targetSock) {
    targetSock.emit('dm_receive', {
      from: user.username,
      fromDisplayName: user.displayName || user.username,
      fromAvatar: senderAvatar,
      message: msg
    });
  }
  // Always save a Bell notification so offline/away recipients can tap it and jump straight into DM chat
  pushUserNotification(targetLower, {
    type: 'dm',
    fromUsername: user.username,
    fromDisplayName: user.displayName || user.username,
    fromAvatar: senderAvatar,
    text: `💬 ${user.displayName || user.username} আপনাকে মেসেজ পাঠিয়েছেন: "${text.slice(0, 52)}${text.length > 52 ? '…' : ''}"`
  });
  return res.status(201).json({ ok: true, message: msg });
});

app.post('/api/dm/:username/react', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const targetLower = String(req.params.username || '').trim().toLowerCase();
  const targetUser = usersByUsername.get(targetLower);
  if (targetUser && isMsgBlockedBetween(user, targetUser)) {
    return res.status(403).json({ error: 'ব্লক করা ইউজারের সাথে রিঅ্যাকশন দেওয়া যাবে না।' });
  }
  const msgId = String((req.body && req.body.msgId) || '').trim();
  const emoji = String((req.body && req.body.emoji) || '').trim().slice(0, 8);
  const allowed = new Set(['', '❤️', '😂', '😮', '😢', '👍']);
  if (!msgId || !allowed.has(emoji)) return res.status(400).json({ error: 'Invalid reaction' });
  const key = dmPairKey(user.username, targetLower);
  const list = dmsByPair.get(key) || [];
  const msg = list.find((m) => m && m.id === msgId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  if (!msg.reactions || typeof msg.reactions !== 'object') msg.reactions = {};
  if (!emoji || msg.reactions[user.username] === emoji) delete msg.reactions[user.username];
  else msg.reactions[user.username] = emoji;
  dmsDirty = true;
  const targetSid = onlineByUser.get(targetLower);
  const targetSock = targetSid ? io.sockets.sockets.get(targetSid) : null;
  if (targetSock) {
    targetSock.emit('dm_msg_react', { from: user.username, msgId, reactions: msg.reactions });
  }
  return res.json({ ok: true, msgId, reactions: msg.reactions });
});

app.post('/api/dm/:username/report', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = getUserByToken(extractBearer(req));
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const targetLower = String(req.params.username || '').trim().toLowerCase();
  const targetUser = usersByUsername.get(targetLower);
  if (!targetUser) return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি।' });
  const reason = String((req.body && req.body.reason) || 'DM Abuse / Spam Report').trim().slice(0, 140);
  const key = dmPairKey(user.username, targetLower);
  const list = (dmsByPair.get(key) || []).slice(-10).map((m) => `${m.from}: ${m.text}`);
  const targetSid = onlineByUser.get(targetLower);
  const targetSock = targetSid ? io.sockets.sockets.get(targetSid) : null;
  const reportedIpHash = (targetSock && targetSock.data && targetSock.data.ipHash) || targetUser.lastIpHash || '';
  const reportedIp64Hash = (targetSock && targetSock.data && targetSock.data.ip64Hash) || targetUser.lastIp64Hash || '';
  const reportedIpMask = (targetSock && targetSock.data && targetSock.data.ipMask) || targetUser.lastIpMask || `@${targetUser.username}`;
  const reportedDeviceId = (targetSock && targetSock.data && targetSock.data.deviceId) || targetUser.lastDeviceId || '';
  const reportedHwFp = (targetSock && targetSock.data && targetSock.data.hwFp) || targetUser.lastHwFp || '';
  addChatReport({
    type: 'user_report',
    reason,
    reportedIpHash,
    reportedIpMask,
    reportedDeviceId,
    reportedHwFp,
    reportedUsername: targetUser.username,
    reporterUsername: user.username,
    snippet: list[list.length - 1] || reason,
    recentMessages: list
  });
  recordOffenderReportAndAutoBan({
    ipHash: reportedIpHash,
    ip64Hash: reportedIp64Hash,
    ipMask: reportedIpMask,
    deviceId: reportedDeviceId,
    hwFp: reportedHwFp,
    username: targetUser.username,
    reporterKey: `usr:${user.username.toLowerCase()}`
  });
  return res.json({ ok: true });
});

// Email OTP Password Recovery (Resend HTTPS API or local preview fallback)
const passwordResetOtps = new Map(); // emailLower -> { code, usernameLower, expiresAt, attempts }

async function sendResetOtpEmail(toEmail, username, otp) {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.MAIL_FROM || `${SITE_NAME} <onboarding@resend.dev>`).trim();
  if (!apiKey) {
    console.log(`[Email OTP - Dev Mode] To: ${toEmail} (@${username}) | Code: ${otp}`);
    return { sent: false };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject: `${SITE_NAME} — Password Reset Code: ${otp}`,
        html: `<div style="font-family:sans-serif;max-width:460px;margin:0 auto;padding:24px;border:1px solid #e4e4e7;border-radius:12px;">
          <h2 style="margin:0 0 12px;color:#09090b;">${escapeHtml(SITE_NAME)} Password Recovery</h2>
          <p style="color:#27272a;font-size:15px;">Hello <strong>@${escapeHtml(username)}</strong>,</p>
          <p style="color:#27272a;font-size:15px;">Use this 6-digit verification code to reset your password (valid for 10 minutes):</p>
          <div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px;background:#f4f4f5;border-radius:10px;text-align:center;color:#09090b;margin:16px 0;">${otp}</div>
          <p style="color:#71717a;font-size:13px;">If you did not request this, you can safely ignore this email.</p>
        </div>`
      })
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error('[Email OTP Resend Rejected]', res.status, errBody.slice(0, 240));
      return { sent: false };
    }
    return { sent: true };
  } catch (e) {
    console.error('[Email OTP Send Error]', e && e.message);
    return { sent: false };
  }
}

app.post('/api/auth/forgot-password', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`forgot:${ipHash}`, 5, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'অনেকবার কোড চেয়েছেন—১৫ মিনিট পর আবার চেষ্টা করুন।' });
  }
  const email = String((req.body && req.body.email) || '').trim().toLowerCase().slice(0, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return res.status(400).json({ error: 'সঠিক একটি ইমেইল এড্রেস দিন।' });
  }
  let foundUser = null;
  for (const u of usersByUsername.values()) {
    if (u.email && u.email.toLowerCase() === email) {
      foundUser = u;
      break;
    }
  }
  if (!foundUser) {
    return res.status(404).json({ error: 'এই ইমেইলের সাথে কোনো একাউন্ট পাওয়া যায়নি।' });
  }
  const otp = String(crypto.randomInt(100000, 1000000));
  passwordResetOtps.set(email, {
    code: otp,
    usernameLower: foundUser.username.toLowerCase(),
    expiresAt: Date.now() + 10 * 60 * 1000,
    attempts: 0
  });
  const mailResult = await sendResetOtpEmail(email, foundUser.username, otp);
  if (!mailResult.sent) {
    passwordResetOtps.delete(email);
    return res.status(503).json({
      error: 'এই মুহূর্তে ইমেইলে কোড পাঠানো যাচ্ছে না—কিছুক্ষণ পর আবার চেষ্টা করুন।'
    });
  }
  return res.json({
    ok: true,
    emailSent: true,
    usernameHint: foundUser.username,
    message: 'আপনার ইমেইলে ৬ সংখ্যার ভেরিফিকেশন কোড পাঠানো হয়েছে! (ইনবক্স বা Spam ফোল্ডার চেক করুন)'
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ipHash = hashIp(getClientIp(req));
  if (!checkRateLimit(`reset:${ipHash}`, 6, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'অনেকবার চেষ্টা করেছেন—১৫ মিনিট পর আবার চেষ্টা করুন।' });
  }
  const newPass = String((req.body && req.body.newPassword) || '');
  if (newPass.length < 6 || newPass.length > 64) {
    return res.status(400).json({ error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
  }

  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const otp = String((req.body && req.body.otp) || '').trim();
  let user = null;
  let lower = '';

  if (email && otp) {
    const rec = passwordResetOtps.get(email);
    if (!rec || Date.now() > rec.expiresAt) {
      passwordResetOtps.delete(email);
      return res.status(401).json({ error: 'কোডটির মেয়াদ শেষ হয়ে গেছে—নতুন কোড নিন।' });
    }
    rec.attempts += 1;
    if (rec.attempts > 5) {
      passwordResetOtps.delete(email);
      return res.status(429).json({ error: 'অনেকবার ভুল কোড দিয়েছেন—নতুন কোড নিন।' });
    }
    if (rec.code !== otp) {
      return res.status(401).json({ error: '৬ সংখ্যার কোডটি সঠিক নয়।' });
    }
    lower = rec.usernameLower;
    user = usersByUsername.get(lower);
    passwordResetOtps.delete(email);
  } else {
    const username = String((req.body && req.body.username) || '').trim();
    const code = String((req.body && req.body.recoveryCode) || '').trim().toUpperCase();
    lower = username.toLowerCase();
    const cand = usersByUsername.get(lower);
    if (cand && cand.recoveryCode && cand.recoveryCode.toUpperCase() === code) {
      user = cand;
    }
  }

  if (!user) {
    return res.status(401).json({ error: 'ইমেইল বা ভেরিফিকেশন কোড সঠিক নয়।' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  user.salt = salt;
  user.passwordHash = hashPassword(newPass, salt);
  for (const [tok, sess] of sessionsByToken.entries()) {
    if (sess.usernameLower === lower) sessionsByToken.delete(tok);
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessionsByToken.set(token, { usernameLower: lower, createdAt: Date.now() });
  saveUsersToDisk(false);
  return res.json({ ok: true, token, user: toPublicUser(user) });
});

// ============================================================
// LOGGED-IN + GUEST 1-ON-1 RANDOM CHAT & FRIENDS (SOCKET.IO)
// ============================================================
// Organic live online counter (3,100 to 6,200, moves ±25..180 every 20s)
const DISPLAY_MIN = 3100;
const DISPLAY_MAX = 6200;
const DISPLAY_MAX_STEP = 180;
let displayBaseOnline = 3600 + Math.floor(Math.random() * 1400);
let displayTrend = 1;

function getDisplayedOnlineCount() {
  const realCount = io.engine ? io.engine.clientsCount : io.sockets.sockets.size;
  return Math.max(DISPLAY_MIN, Math.min(DISPLAY_MAX, displayBaseOnline + realCount));
}

const chatQueue = []; // { socketId, usernameLower, lastPartnerId, interests, region }
const chatRooms = new Map(); // roomId -> [sidA, sidB]
const chatUsers = new Map(); // socketId -> { isGuest, usernameLower, username, displayName, avatar, roomId, partnerId, lastPartnerId, msgTs }
const onlineByUser = new Map(); // usernameLower -> socketId
const pendingReconnects = new Map(); // roomId -> { partnerSocketId, timer }
const resumeWaiting = new Map(); // roomId -> { socketId, timer }
const RECONNECT_GRACE_MS = 10000;

function broadcastChatStats() {
  io.emit('chat_stats', {
    onlineMembers: getDisplayedOnlineCount(),
    realOnline: io.sockets.sockets.size,
    activeRooms: chatRooms.size
  });
}

setInterval(() => {
  if (displayBaseOnline >= DISPLAY_MAX - 350) displayTrend = -1;
  else if (displayBaseOnline <= DISPLAY_MIN + 350) displayTrend = 1;
  else if (Math.random() < 0.35) displayTrend *= -1;
  const step = 25 + Math.floor(Math.random() * (DISPLAY_MAX_STEP - 25 + 1));
  const dir = Math.random() < 0.72 ? displayTrend : -displayTrend;
  displayBaseOnline = Math.max(DISPLAY_MIN, Math.min(DISPLAY_MAX, displayBaseOnline + dir * step));
  broadcastChatStats();
}, 20 * 1000).unref();

function cancelPendingForSocket(sid) {
  for (const [rId, p] of pendingReconnects.entries()) {
    if (p.partnerSocketId === sid) {
      clearTimeout(p.timer);
      pendingReconnects.delete(rId);
    }
  }
  for (const [rId, w] of resumeWaiting.entries()) {
    if (w.socketId === sid) {
      clearTimeout(w.timer);
      resumeWaiting.delete(rId);
    }
  }
}

function removeFromChatQueue(sid) {
  const idx = chatQueue.findIndex((e) => e.socketId === sid);
  if (idx !== -1) chatQueue.splice(idx, 1);
}

function leaveChatRoom(sid, notify = true) {
  cancelPendingForSocket(sid);
  const st = chatUsers.get(sid);
  if (!st || !st.roomId) return;
  const { roomId, partnerId } = st;
  const sock = io.sockets.sockets.get(sid);
  if (sock) sock.leave(roomId);
  st.roomId = null;
  st.partnerId = null;
  if (partnerId) {
    st.lastPartnerId = partnerId;
    st.lastPartnerAt = Date.now();
  }
  chatRooms.delete(roomId);

  if (partnerId) {
    const pSock = io.sockets.sockets.get(partnerId);
    const pSt = chatUsers.get(partnerId);
    if (pSock) {
      pSock.leave(roomId);
      if (notify) pSock.emit('partner_disconnected');
    }
    if (pSt) {
      pSt.roomId = null;
      pSt.partnerId = null;
      pSt.lastPartnerId = sid;
      pSt.lastPartnerAt = Date.now();
    }
  }
  broadcastChatStats();
}

function addMutualFriends(lowerA, lowerB, fromChat = false) {
  const uA = usersByUsername.get(lowerA);
  const uB = usersByUsername.get(lowerB);
  if (!uA || !uB || lowerA === lowerB) return;
  if (!Array.isArray(uA.friends)) uA.friends = [];
  if (!Array.isArray(uB.friends)) uB.friends = [];
  if (!uA.friends.some((f) => f.username.toLowerCase() === lowerB)) {
    uA.friends.unshift({ username: uB.username, displayName: uB.displayName || uB.username, avatar: normalizeAvatar(uB.avatar, uB.username), fromChat: Boolean(fromChat), addedAt: Date.now() });
  }
  if (!uB.friends.some((f) => f.username.toLowerCase() === lowerA)) {
    uB.friends.unshift({ username: uA.username, displayName: uA.displayName || uA.username, avatar: normalizeAvatar(uA.avatar, uA.username), fromChat: Boolean(fromChat), addedAt: Date.now() });
  }
  saveUsersToDisk(false);
}

function getSocketIp(socket) {
  const h = (socket && socket.handshake && socket.handshake.headers) || {};
  const cf = h['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const xff = h['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return (socket && socket.handshake && socket.handshake.address) || 'unknown';
}

io.on('connection', (socket) => {
  const sockRawIp = getSocketIp(socket);
  const sockIpHash = hashIp(sockRawIp);
  const sockIp64Hash = hashIp64(sockRawIp);
  const sockDevId = getDeviceIdFromSocket(socket);
  const sockHwFp = getHwFpFromSocket(socket);
  const sockCookie = socket && socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie;
  socket.data = socket.data || {};
  socket.data.ipHash = sockIpHash;
  socket.data.ip64Hash = sockIp64Hash;
  socket.data.ipMask = maskIp(sockRawIp);
  socket.data.deviceId = sockDevId;
  socket.data.hwFp = sockHwFp;
  const sockBan = findActiveBanRecord({
    ipHash: sockIpHash,
    ip64Hash: sockIp64Hash,
    deviceId: sockDevId,
    hwFp: sockHwFp,
    usernameLower: '',
    cookieHeader: sockCookie
  });
  if (sockBan) {
    try { socket.emit('ip_banned', { until: Number(sockBan.until) || 0 }); } catch {}
    try { socket.disconnect(true); } catch {}
    return;
  }
  recordVisit(sockIpHash);
  socket.emit('app_version', { v: APP_VERSION });
  broadcastChatStats();

  socket.on('watch_my_posts', (d = {}) => {
    const ids = Array.isArray(d && d.ids) ? d.ids.slice(-30) : [];
    for (const rawId of ids) {
      const clean = String(rawId || '').trim();
      if (/^[a-zA-Z0-9_-]{4,40}$/.test(clean)) {
        socket.join(`owner:${clean}`);
      }
    }
  });

  function getOrCreateChatState() {
    let st = chatUsers.get(socket.id);
    if (!st) {
      st = {
        isGuest: true,
        usernameLower: `guest_${socket.id}`,
        username: '',
        displayName: 'Stranger',
        avatar: normalizeAvatar('', socket.id),
        roomId: null,
        partnerId: null,
        lastPartnerId: null,
        msgTs: []
      };
      chatUsers.set(socket.id, st);
    }
    return st;
  }

  socket.on('auth_socket', (payload = {}) => {
    const user = getUserByToken(payload.token);
    const prev = chatUsers.get(socket.id);
    if (prev && !prev.isGuest && onlineByUser.get(prev.usernameLower) === socket.id) {
      onlineByUser.delete(prev.usernameLower);
    }
    if (!user) {
      if (prev && !prev.isGuest) {
        removeFromChatQueue(socket.id);
        leaveChatRoom(socket.id, true);
        chatUsers.delete(socket.id);
      }
      socket.emit('auth_state', { authenticated: false });
      broadcastChatStats();
      return;
    }
    const lower = user.username.toLowerCase();
    const uBan = findActiveBanRecord({
      ipHash: sockIpHash,
      ip64Hash: sockIp64Hash,
      deviceId: sockDevId,
      hwFp: sockHwFp,
      usernameLower: lower,
      cookieHeader: sockCookie
    });
    if (uBan) {
      try { socket.emit('ip_banned', { until: Number(uBan.until) || 0 }); } catch {}
      try { socket.disconnect(true); } catch {}
      return;
    }
    if (sockIpHash) user.lastIpHash = sockIpHash;
    if (sockIp64Hash) user.lastIp64Hash = sockIp64Hash;
    if (sockDevId) user.lastDeviceId = sockDevId;
    if (sockHwFp) user.lastHwFp = sockHwFp;
    chatUsers.set(socket.id, {
      isGuest: false,
      usernameLower: lower,
      username: user.username,
      displayName: user.displayName || user.username,
      avatar: normalizeAvatar(user.avatar, user.username),
      roomId: prev ? prev.roomId : null,
      partnerId: prev ? prev.partnerId : null,
      lastPartnerId: prev ? prev.lastPartnerId : null,
      lastPartnerAt: prev ? prev.lastPartnerAt : 0,
      msgTs: prev ? prev.msgTs : []
    });
    onlineByUser.set(lower, socket.id);
    socket.emit('auth_state', { authenticated: true, user: toPublicUser(user) });
    broadcastChatStats();
  });

  function requireSocketAuth() {
    const st = chatUsers.get(socket.id);
    if (!st || st.isGuest) {
      socket.emit('auth_required', { message: 'বন্ধু বানাতে লগইন প্রয়োজন।' });
      return null;
    }
    return st;
  }

  socket.on('find_stranger', (payload = {}) => {
    const st = getOrCreateChatState();
    leaveChatRoom(socket.id, true);
    removeFromChatQueue(socket.id);

    const interests = Array.isArray(payload.interests)
      ? [...new Set(payload.interests.map((x) => String(x || '').trim().toLowerCase().replace(/^#/, '').slice(0, 20)).filter(Boolean))].slice(0, 5)
      : [];
    const region = ['bd', 'global', 'all'].includes(String(payload.region || '').toLowerCase())
      ? String(payload.region).toLowerCase()
      : 'all';

    // Score candidates: prefer shared interests & matching region, still connect anyone waiting
    let bestIdx = -1;
    let bestScore = -1;
    let bestCommon = [];
    const nowMatchTs = Date.now();
    for (let i = 0; i < chatQueue.length; i++) {
      const c = chatQueue[i];
      if (c.socketId === socket.id || (!st.isGuest && c.usernameLower === st.usernameLower) || !io.sockets.sockets.has(c.socketId)) continue;
      // Never match two users who have Full-Blocked each other
      const cSt = chatUsers.get(c.socketId);
      if (!st.isGuest && cSt && !cSt.isGuest) {
        const uMeChk = usersByUsername.get(st.usernameLower);
        const uCandChk = usersByUsername.get(cSt.usernameLower);
        if (uMeChk && uCandChk && isMutuallyBlocked(uMeChk, uCandChk)) continue;
      }
      // Do not immediately re-match the exact same partner right after pressing Next (45s cooldown)
      const recentlySkippedMe = c.socketId === st.lastPartnerId && (nowMatchTs - (st.lastPartnerAt || 0)) < 45000;
      const recentlySkippedByThem = cSt && cSt.lastPartnerId === socket.id && (nowMatchTs - (cSt.lastPartnerAt || 0)) < 45000;
      if (recentlySkippedMe || recentlySkippedByThem) continue;
      let score = 1;
      if (c.socketId !== st.lastPartnerId) score += 2;
      if (region === 'all' || c.region === 'all' || c.region === region) score += 3;
      const common = interests.filter((t) => Array.isArray(c.interests) && c.interests.includes(t));
      score += common.length * 10;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
        bestCommon = common;
      }
    }

    if (bestIdx !== -1) {
      const partner = chatQueue.splice(bestIdx, 1)[0];
      const pSock = io.sockets.sockets.get(partner.socketId);
      const pSt = chatUsers.get(partner.socketId);
      if (pSock && pSt) {
        const roomId = `mkchat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        socket.join(roomId);
        pSock.join(roomId);
        chatRooms.set(roomId, [socket.id, partner.socketId]);
        st.roomId = roomId; st.partnerId = partner.socketId;
        pSt.roomId = roomId; pSt.partnerId = socket.id;
        const uMe = !st.isGuest ? usersByUsername.get(st.usernameLower) : null;
        const uP = !pSt.isGuest ? usersByUsername.get(pSt.usernameLower) : null;
        const alreadyFriends = Boolean(uMe && uP && areFriends(uMe, pSt.usernameLower));
        socket.emit('matched', {
          roomId,
          partner: alreadyFriends
            ? { isGuest: false, revealed: true, username: pSt.username || '', displayName: pSt.displayName, avatar: pSt.avatar, city: (uP && uP.city) || '' }
            : { isGuest: Boolean(pSt.isGuest), revealed: false, username: '', displayName: 'Stranger', avatar: 'boy', city: '' },
          commonInterests: bestCommon,
          isFriendChat: alreadyFriends
        });
        pSock.emit('matched', {
          roomId,
          partner: alreadyFriends
            ? { isGuest: false, revealed: true, username: st.username || '', displayName: st.displayName, avatar: st.avatar, city: (uMe && uMe.city) || '' }
            : { isGuest: Boolean(st.isGuest), revealed: false, username: '', displayName: 'Stranger', avatar: 'boy', city: '' },
          commonInterests: bestCommon,
          isFriendChat: alreadyFriends
        });
        broadcastChatStats();
        return;
      }
    }
    chatQueue.push({ socketId: socket.id, usernameLower: st.usernameLower, lastPartnerId: st.lastPartnerId, interests, region });
    socket.emit('searching');
  });

  socket.on('cancel_search', () => {
    removeFromChatQueue(socket.id);
    socket.emit('search_cancelled');
  });

  socket.on('leave_chat', () => {
    removeFromChatQueue(socket.id);
    leaveChatRoom(socket.id, true);
  });

  socket.on('send_message', (payload = {}) => {
    const st = chatUsers.get(socket.id);
    if (!st || !st.roomId || !st.partnerId) return;
    const text = String(payload.text || '').trim().slice(0, 800);
    if (!text) return;
    const now = Date.now();
    st.msgTs = st.msgTs.filter((ts) => now - ts < 5000);
    if (st.msgTs.length >= 7) {
      socket.emit('chat_notice', { text: 'একটু ধীরে মেসেজ পাঠান।' });
      return;
    }
    st.msgTs.push(now);
    const err = validateContent(text);
    if (err) {
      socket.emit('chat_notice', { text: err });
      return;
    }
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (!pSock) {
      leaveChatRoom(socket.id, false);
      socket.emit('partner_disconnected');
      return;
    }
    const msgId = String(payload.id || `r${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`).slice(0, 40);
    const rawReply = payload.replyTo && typeof payload.replyTo === 'object' ? payload.replyTo : null;
    const replyTo = rawReply && rawReply.text
      ? { id: String(rawReply.id || '').slice(0, 40), text: String(rawReply.text).slice(0, 140), who: String(rawReply.who || '').slice(0, 16) }
      : null;

    // Keep recent 10 messages in room for reports & bot/spam detection (NO auto-block!)
    const room = chatRooms.get(st.roomId);
    if (room) {
      if (!Array.isArray(room.history)) room.history = [];
      room.history.push(`${st.username || 'Stranger'}: ${text}`);
      if (room.history.length > 12) room.history.splice(0, room.history.length - 12);
    }
    if (!Array.isArray(st.recentTexts)) st.recentTexts = [];
    const botHit = detectChatSpamOrBot(text, st.recentTexts);
    st.recentTexts.push(text);
    if (st.recentTexts.length > 8) st.recentTexts.shift();
    if (botHit) {
      const sIpHash = (socket.data && socket.data.ipHash) || '';
      const lastAl = lastBotAlertByIp.get(sIpHash) || 0;
      if (now - lastAl > 60 * 1000) {
        lastBotAlertByIp.set(sIpHash, now);
        addChatReport({
          type: 'bot_alert',
          reason: botHit.reason,
          reportedIpHash: sIpHash,
          reportedIpMask: (socket.data && socket.data.ipMask) || maskIp(getSocketIp(socket)),
          reportedDeviceId: (socket.data && socket.data.deviceId) || '',
          reportedUsername: st.username || '',
          reporterUsername: 'Auto-Detector',
          snippet: text,
          recentMessages: (room && room.history) ? room.history.slice(-10) : [text]
        });
      }
      if (botHit.blockDelivery) {
        const warnTxt = '🚫 স্প্যাম, বট বা কোনো ওয়েবসাইট লিংক মেসেজে পাঠানো সম্পূর্ণ নিষেধ! আপনার মেসেজটি পাঠানো হয়নি—আবার চেষ্টা করলে আপনার ডিভাইস ব্যান করা হবে।';
        socket.emit('chat_notice', { text: warnTxt });
        socket.emit('admin_warning', { text: warnTxt });
        return;
      }
    }

    if (needsManualReview(text)) {
      const sIpHash = (socket.data && socket.data.ipHash) || '';
      const lastAl = lastBotAlertByIp.get(`harass:${sIpHash}`) || 0;
      if (now - lastAl > 60 * 1000) {
        lastBotAlertByIp.set(`harass:${sIpHash}`, now);
        addChatReport({
          type: 'bot_alert',
          reason: 'Blocked Abusive / Adult Message in Chat',
          reportedIpHash: sIpHash,
          reportedIpMask: (socket.data && socket.data.ipMask) || maskIp(getSocketIp(socket)),
          reportedDeviceId: (socket.data && socket.data.deviceId) || '',
          reportedUsername: st.username || '',
          reporterUsername: 'Auto-Detector',
          snippet: text,
          recentMessages: (room && room.history) ? room.history.slice(-10) : [text]
        });
      }
      const warnTxt = '🚫 অশালীন কথা, গালি বা অ্যাডাল্ট মেসেজ পাঠানো সম্পূর্ণ নিষেধ! আপনার মেসেজটি পাঠানো হয়নি—আবার চেষ্টা করলে আপনার ডিভাইস ব্যান করা হবে।';
      socket.emit('chat_notice', { text: warnTxt });
      socket.emit('admin_warning', { text: warnTxt });
      return;
    }

    if (CHAT_MORF_HARASS_RE.test(text)) {
      socket.emit('chat_notice', { text: '⚠️ অনুগ্রহ করে "m or f" বা অশালীন কথা এড়িয়ে ভদ্রভাবে কথা বলুন—হ্যারাসমেন্টের রিপোর্ট হলে আপনার ডিভাইস ব্যান করা হবে।' });
    }

    pSock.emit('receive_message', { id: msgId, text, timestamp: now, replyTo });
  });

  socket.on('react_chat_msg', (payload = {}) => {
    const st = chatUsers.get(socket.id);
    if (!st || !st.partnerId) return;
    const msgId = String(payload.msgId || '').trim().slice(0, 40);
    const emoji = String(payload.emoji || '').trim().slice(0, 8);
    const allowed = new Set(['', '❤️', '😂', '😮', '😢', '👍']);
    if (!msgId || !allowed.has(emoji)) return;
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (pSock) pSock.emit('partner_msg_react', { msgId, emoji });
  });

  socket.on('report_chat', (payload = {}) => {
    const st = chatUsers.get(socket.id);
    if (!st || !st.partnerId) return;
    const pSock = io.sockets.sockets.get(st.partnerId);
    const pSt = chatUsers.get(st.partnerId);
    const room = st.roomId ? chatRooms.get(st.roomId) : null;
    const reason = String((payload && payload.reason) || 'User reported chat partner').trim().slice(0, 140);
    const pIpHash = (pSock && pSock.data && pSock.data.ipHash) || '';
    const pIp64Hash = (pSock && pSock.data && pSock.data.ip64Hash) || '';
    const pIpMask = (pSock && pSock.data && pSock.data.ipMask) || (pSock ? maskIp(getSocketIp(pSock)) : 'unknown');
    const pDevId = (pSock && pSock.data && pSock.data.deviceId) || '';
    const pHwFp = (pSock && pSock.data && pSock.data.hwFp) || '';
    addChatReport({
      type: 'user_report',
      reason,
      reportedIpHash: pIpHash,
      reportedIpMask: pIpMask,
      reportedDeviceId: pDevId,
      reportedHwFp: pHwFp,
      reportedUsername: (pSt && pSt.username) || '',
      reporterUsername: st.username || 'Guest',
      snippet: (room && room.history && room.history.length) ? room.history[room.history.length - 1] : reason,
      recentMessages: (room && room.history) ? room.history.slice(-10) : []
    });
    recordOffenderReportAndAutoBan({
      ipHash: pIpHash,
      ip64Hash: pIp64Hash,
      ipMask: pIpMask,
      deviceId: pDevId,
      hwFp: pHwFp,
      username: (pSt && pSt.username) || '',
      reporterKey: sockHwFp ? `hw:${sockHwFp}` : (sockDevId ? `dev:${sockDevId}` : `ip:${sockIpHash}`)
    });
    socket.emit('chat_notice', { text: '🚩 রিপোর্ট অ্যাডমিনের কাছে পাঠানো হয়েছে—ধন্যবাদ!' });
  });

  socket.on('typing', (isTyping) => {
    const st = chatUsers.get(socket.id);
    if (!st || !st.partnerId) return;
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (pSock) pSock.emit('partner_typing', Boolean(isTyping));
  });

  socket.on('mark_seen', () => {
    const st = chatUsers.get(socket.id);
    if (!st || !st.partnerId) return;
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (pSock) pSock.emit('messages_seen');
  });

  socket.on('friend_request', () => {
    const st = requireSocketAuth();
    if (!st || !st.partnerId) return;
    const pSt = chatUsers.get(st.partnerId);
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (!pSt || pSt.isGuest) {
      socket.emit('chat_notice', { text: 'পার্টনার লগইন করা নেই—শুধু লগইন ইউজারদের বন্ধু করা যায়।' });
      return;
    }
    if (pSock) {
      const uMe = usersByUsername.get(st.usernameLower);
      if (uMe && !areFriends(uMe, pSt.usernameLower)) {
        const quota = consumeDailyFriendReq(uMe);
        if (!quota.ok) {
          socket.emit('chat_notice', { text: `আপনি আজকের সর্বোচ্চ ${MAX_DAILY_FRIEND_REQUESTS}টি ফ্রেন্ড রিকোয়েস্ট পাঠিয়ে ফেলেছেন। আগামীকাল আবার চেষ্টা করুন।` });
          return;
        }
        saveUsersToDisk(false);
      }
      // Never leak identity before friend request is accepted in random chat!
      pSock.emit('friend_request_received', { anonymous: true });
      socket.emit('friend_request_sent');
    }
  });

  socket.on('friend_request_accept', () => {
    const st = requireSocketAuth();
    if (!st || !st.partnerId) return;
    const pSt = chatUsers.get(st.partnerId);
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (!pSt || pSt.isGuest || !pSock) return;
    addMutualFriends(st.usernameLower, pSt.usernameLower, true);
    const uMe = usersByUsername.get(st.usernameLower);
    const uPartner = usersByUsername.get(pSt.usernameLower);
    socket.emit('friend_accepted', {
      friends: uMe ? uMe.friends : [],
      partner: { isGuest: false, revealed: true, username: pSt.username, displayName: pSt.displayName, avatar: pSt.avatar, city: (uPartner && uPartner.city) || '' }
    });
    pSock.emit('friend_accepted', {
      friends: uPartner ? uPartner.friends : [],
      partner: { isGuest: false, revealed: true, username: st.username, displayName: st.displayName, avatar: st.avatar, city: (uMe && uMe.city) || '' }
    });
  });

  socket.on('friend_request_decline', () => {
    const st = chatUsers.get(socket.id);
    if (!st || !st.partnerId) return;
    const pSock = io.sockets.sockets.get(st.partnerId);
    if (pSock) pSock.emit('friend_declined');
  });

  socket.on('check_friends_online', (payload = {}) => {
    const st = requireSocketAuth();
    if (!st) return;
    const names = Array.isArray(payload.usernames) ? payload.usernames.slice(0, 100) : [];
    const online = names.filter((n) => {
      const sid = onlineByUser.get(String(n || '').toLowerCase());
      return Boolean(sid && io.sockets.sockets.has(sid));
    });
    socket.emit('friends_online_status', { online });
  });

  socket.on('friend_direct_invite', (payload = {}) => {
    const st = requireSocketAuth();
    if (!st) return;
    const targetLower = String(payload.username || '').trim().toLowerCase();
    const uMe = usersByUsername.get(st.usernameLower);
    const uTarget = usersByUsername.get(targetLower);
    if (uMe && uTarget && isMsgBlockedBetween(uMe, uTarget)) return;
    const targetSid = onlineByUser.get(targetLower);
    const targetSock = targetSid ? io.sockets.sockets.get(targetSid) : null;
    if (!targetSock || targetSid === socket.id) {
      socket.emit('friend_invite_offline');
      return;
    }
    targetSock.emit('friend_direct_invite_received', { username: st.username, displayName: st.displayName, avatar: st.avatar });
    socket.emit('friend_invite_sent');
  });

  socket.on('friend_direct_accept', (payload = {}) => {
    const st = requireSocketAuth();
    if (!st) return;
    const fromLower = String(payload.username || '').trim().toLowerCase();
    const uMe = usersByUsername.get(st.usernameLower);
    const uFrom = usersByUsername.get(fromLower);
    if (uMe && uFrom && isMsgBlockedBetween(uMe, uFrom)) return;
    const fromSid = onlineByUser.get(fromLower);
    const fromSock = fromSid ? io.sockets.sockets.get(fromSid) : null;
    const fromSt = fromSid ? chatUsers.get(fromSid) : null;
    if (!fromSock || !fromSt || fromSid === socket.id) {
      socket.emit('friend_invite_offline');
      return;
    }
    removeFromChatQueue(socket.id);
    removeFromChatQueue(fromSid);
    leaveChatRoom(socket.id, true);
    leaveChatRoom(fromSid, true);

    const roomId = `mkf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    socket.join(roomId);
    fromSock.join(roomId);
    chatRooms.set(roomId, [socket.id, fromSid]);
    st.roomId = roomId; st.partnerId = fromSid;
    fromSt.roomId = roomId; fromSt.partnerId = socket.id;

    socket.emit('matched', { roomId, partner: { username: fromSt.username, displayName: fromSt.displayName, avatar: fromSt.avatar }, isFriendChat: true });
    fromSock.emit('matched', { roomId, partner: { username: st.username, displayName: st.displayName, avatar: st.avatar }, isFriendChat: true });
    broadcastChatStats();
  });

  socket.on('resume_room', (payload = {}) => {
    const roomId = String(payload.roomId || '').trim().slice(0, 64);
    const st = getOrCreateChatState();
    if (!roomId || !st || st.roomId) return;

    // Case 1: Partner stayed online during brief network blip
    const pending = pendingReconnects.get(roomId);
    if (pending && pending.partnerSocketId !== socket.id) {
      clearTimeout(pending.timer);
      pendingReconnects.delete(roomId);
      const pSock = io.sockets.sockets.get(pending.partnerSocketId);
      const pSt = chatUsers.get(pending.partnerSocketId);
      const pBusy = !pSt || Boolean(pSt.roomId) || chatQueue.some((e) => e.socketId === pending.partnerSocketId);
      if (pSock && pSt && !pBusy) {
        socket.join(roomId);
        pSock.join(roomId);
        chatRooms.set(roomId, [socket.id, pSock.id]);
        st.roomId = roomId; st.partnerId = pSock.id;
        pSt.roomId = roomId; pSt.partnerId = socket.id;
        socket.emit('room_resumed', { roomId });
        pSock.emit('room_resumed', { roomId });
        broadcastChatStats();
        return;
      }
      socket.emit('partner_disconnected');
      return;
    }

    // Case 2: Both reconnecting after server restart
    const waiting = resumeWaiting.get(roomId);
    if (waiting && waiting.socketId !== socket.id) {
      clearTimeout(waiting.timer);
      resumeWaiting.delete(roomId);
      const pSock = io.sockets.sockets.get(waiting.socketId);
      const pSt = chatUsers.get(waiting.socketId);
      const pBusy = !pSt || Boolean(pSt.roomId) || chatQueue.some((e) => e.socketId === waiting.socketId);
      if (pSock && pSt && !pBusy) {
        socket.join(roomId);
        pSock.join(roomId);
        chatRooms.set(roomId, [socket.id, pSock.id]);
        st.roomId = roomId; st.partnerId = pSock.id;
        pSt.roomId = roomId; pSt.partnerId = socket.id;
        socket.emit('room_resumed', { roomId });
        pSock.emit('room_resumed', { roomId });
        broadcastChatStats();
        return;
      }
      socket.emit('partner_disconnected');
      return;
    }

    // First user back after server restart — wait up to 10s for partner
    if (waiting) clearTimeout(waiting.timer);
    const timer = setTimeout(() => {
      const w = resumeWaiting.get(roomId);
      if (w && w.socketId === socket.id) {
        resumeWaiting.delete(roomId);
        const stNow = chatUsers.get(socket.id);
        const inQ = chatQueue.some((e) => e.socketId === socket.id);
        if (stNow && !stNow.roomId && !inQ) socket.emit('partner_disconnected');
      }
    }, RECONNECT_GRACE_MS);
    resumeWaiting.set(roomId, { socketId: socket.id, timer });
  });

  socket.on('disconnect', () => {
    const st = chatUsers.get(socket.id);
    if (st && !st.isGuest && onlineByUser.get(st.usernameLower) === socket.id) {
      onlineByUser.delete(st.usernameLower);
    }
    cancelPendingForSocket(socket.id);
    removeFromChatQueue(socket.id);

    // 10s grace period for active chat room so brief mobile/WiFi drops seamlessly recover!
    if (st && st.roomId && st.partnerId) {
      const roomId = st.roomId;
      const partnerId = st.partnerId;
      const pSock = io.sockets.sockets.get(partnerId);
      const pSt = chatUsers.get(partnerId);
      chatRooms.delete(roomId);
      if (pSock && pSt) {
        pSt.roomId = null;
        pSt.partnerId = null;
        pSock.emit('partner_reconnecting');
        const existing = pendingReconnects.get(roomId);
        if (existing) clearTimeout(existing.timer);
        const timer = setTimeout(() => {
          const p = pendingReconnects.get(roomId);
          if (p && p.partnerSocketId === partnerId) {
            pendingReconnects.delete(roomId);
            const ps = io.sockets.sockets.get(partnerId);
            const pst = chatUsers.get(partnerId);
            const inQ = chatQueue.some((e) => e.socketId === partnerId);
            if (ps && pst && !pst.roomId && !inQ) {
              ps.leave(roomId);
              ps.emit('partner_disconnected');
            }
          }
        }, RECONNECT_GRACE_MS);
        pendingReconnects.set(roomId, { partnerSocketId: partnerId, timer });
      }
    }
    chatUsers.delete(socket.id);
    broadcastChatStats();
  });
});

app.get('/health', (_req, res) => res.json({ status: 'ok', posts: posts.length, users: usersByUsername.size }));

server.listen(PORT, () => {
  // Startup Auto-Cleanup: remove existing abusive posts/comments & rename fake "Admin" names to "namechange"
  try {
    let removedPosts = 0;
    let removedComments = 0;
    let renamedCount = 0;
    const cleanedPosts = [];
    for (const p of posts) {
      if (!p) continue;
      const isSeed = /^mk10\d{2}$/.test(String(p.id || ''));
      if (!p.isAdminPost && !isSeed && needsManualReview(`${p.title || ''} ${p.body || ''}`)) {
        removedPosts += 1;
        continue;
      }
      if (!p.isAdminPost && isReservedAdminName(p.authorTag)) {
        p.authorTag = 'namechange';
        renamedCount += 1;
      }
      if (Array.isArray(p.comments)) {
        const beforeLen = p.comments.length;
        p.comments = p.comments.filter((c) => {
          if (!c) return false;
          if (!c.isAdminComment && needsManualReview(c.body || '')) return false;
          if (!c.isAdminComment && isReservedAdminName(c.authorTag)) {
            c.authorTag = 'namechange';
            renamedCount += 1;
          }
          return true;
        });
        removedComments += (beforeLen - p.comments.length);
      }
      cleanedPosts.push(p);
    }
    if (removedPosts > 0 || removedComments > 0 || renamedCount > 0) {
      posts = cleanedPosts;
      savePostsToDisk(true);
    }
    let usersChanged = false;
    for (const u of usersByUsername.values()) {
      if (u && (isReservedAdminName(u.displayName) || isReservedAdminName(u.username) || needsManualReview(u.displayName || ''))) {
        if (u.displayName !== 'namechange') {
          u.displayName = 'namechange';
          renamedCount += 1;
          usersChanged = true;
        }
      }
    }
    if (usersChanged) saveUsersToDisk(true);
    if (removedPosts || removedComments || renamedCount) {
      console.log(`[Startup Cleanup] Removed ${removedPosts} abusive posts, ${removedComments} abusive comments, renamed ${renamedCount} fake-admin names.`);
    }
  } catch {}
  console.log(`${SITE_NAME} server listening on ${PORT}`);
});
