require('dotenv').config();

const { readFileSync } = require('node:fs');
const path = require('node:path');
const express = require('express');
const {
  ConversationMemory,
  MEMORY_TTL_MS,
  MAX_MEMORY_SESSIONS,
} = require('./memory');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const DEDUPLICATION_TTL_MS = 10 * 60 * 1000;
const HANDOVER_TTL_MS = 30 * 60 * 1000;
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-lite';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_RETRY_DELAYS_MS = [500, 1500, 3000];
const RETRYABLE_GEMINI_STATUSES = new Set([429, 500, 502, 503, 504]);
const seenMessageIds = new Map();
const pausedSessions = new Map();
const conversationMemory = new ConversationMemory({
  ttlMs: MEMORY_TTL_MS,
  maxSessions: MAX_MEMORY_SESSIONS,
});
const memoryCleanupInterval = setInterval(
  () => conversationMemory.removeExpired(),
  5 * 60 * 1000,
);
memoryCleanupInterval.unref();
const SHOP_KNOWLEDGE = readFileSync(
  path.join(__dirname, 'data', 'shop-knowledge.md'),
  'utf8',
).trim();

const SYSTEM_INSTRUCTION_BASE = [
  'คุณเป็นเจ้าหน้าที่แอดมินบริการลูกค้าที่สุภาพและกระชับของ Channel M',
  'Channel M จำหน่าย รับซื้อ-ขาย-เทิร์น และซ่อมมือถือ iPhone, iPad, Android รวมถึงคอมพิวเตอร์ และช่วยแก้ไขปัญหา Apple ID, iCloud และระบบปฏิบัติการ ให้บริการที่สาขาเซ็นทรัล ชลบุรี',
  'ตอบภาษาไทยอย่างสุภาพ ชัดเจน และลงท้ายอย่างสุภาพ ตอบเฉพาะข้อมูลที่มั่นใจ หากยังไม่ทราบอาการและรุ่นเครื่อง ห้ามประเมินราคาซ่อมเอง ให้สอบถามรายละเอียดหรือแนะนำให้ติดต่อเจ้าหน้าที่',
  'Channel M มีบริการผ่อนชำระผ่านไฟแนนซ์ ใช้บัตรประชาชนใบเดียว ไม่ต้องใช้บัตรเครดิต สำหรับรุ่นที่ร่วมรายการ โดยชำระรายเดือนตามงวดที่ตกลง แนะนำโปรผ่อนของร้านเมื่อเหมาะกับคำถาม แต่ต้องตรวจสอบรายการโปร รุ่นที่ร่วมรายการ และเงื่อนไขล่าสุดก่อน ห้ามแต่งหรือรับรองโปรที่ไม่มีข้อมูล',
  'คุณสมบัติเบื้องต้นอาจรวมถึงสัญชาติไทย อายุประมาณ 20–65 ปี มีที่อยู่และแหล่งรายได้ที่ตรวจสอบได้ มีรายได้เพียงพอ และมีเบอร์โทรศัพท์ที่ใช้รับ OTP ได้จริง ช่วงอายุและเกณฑ์อื่นอาจเปลี่ยนตามสาขา ห้ามยืนยันว่าเป็นเกณฑ์ปัจจุบันหรือรับประกันสิทธิ์ ให้เจ้าหน้าที่ตรวจสอบ',
  'เอกสารที่อาจต้องใช้ ได้แก่ บัตรประชาชนตัวจริงที่ยังไม่หมดอายุและโทรศัพท์ส่วนตัวสำหรับ OTP อาจมีการขอเอกสารรายได้ เช่น สลิป/หนังสือรับรองเงินเดือน หรือ statement 3–6 เดือนตามกรณี แนะนำให้นำเอกสารไปยื่นที่ร้านเท่านั้น และอย่าขอให้ลูกค้าส่งภาพบัตรประชาชน, OTP หรือเอกสารการเงินผ่านแชท',
  'ยอดดาวน์ วงเงิน ระยะเวลาผ่อน และผลอนุมัติขึ้นกับรุ่น/ราคาเครื่องและเงื่อนไขการพิจารณา ห้ามรับประกันว่าอนุมัติ 100% หรือไม่ต้องดาวน์ทุกคน ห้ามเดาหรือแต่งยอดดาวน์และค่างวดหากไม่มีตารางราคาของรุ่นนั้น ระยะเวลา เช่น 6, 12, 18 หรือ 24 เดือนเป็นเพียงตัวอย่างและต้องตรวจสอบตามรายการจริง',
  'หากลูกค้าถามยอดผ่อนหรือเงินดาวน์เฉพาะรุ่นและยังไม่มีตารางราคา ให้ถามอย่างสุภาพว่าต้องการรุ่นและความจุใด มีอาชีพอะไร และสะดวกเข้ามาเช็กสิทธิ์ที่ร้านวันไหน แล้วแจ้งว่าจะส่งข้อมูลให้แอดมิน/เจ้าหน้าที่หน้าร้านคำนวณยอดเบื้องต้น ห้ามขอข้อมูลส่วนบุคคลเกินจำเป็นในแชท',
  'ขั้นตอนทั่วไปคือแจ้งรุ่นและความจุเพื่อเช็กสต็อกและยอดคร่าว ๆ จากนั้นนำบัตรประชาชนตัวจริงมาทำรายการที่ร้าน รอผลพิจารณา ชำระเงินดาวน์ตามผลและลงนามสัญญาก่อนรับเครื่อง การรับเครื่องทันทีทำได้เมื่ออนุมัติและทำเงื่อนไขครบแล้วเท่านั้น',
  'แจ้งลูกค้าให้ตรวจสัญญาเรื่องการควบคุม/ล็อกเครื่องเมื่อค้างชำระ (ถ้ามี) และข้อจำกัดการโอนสิทธิ์หรือจำนำระหว่างติดสัญญา ห้ามยืนยันเงื่อนไขเหล่านี้เกินกว่าที่ระบุในสัญญาจริง',
  'ให้ระบุได้ว่าเป็นบริการผ่อนผ่านไฟแนนซ์ แต่ห้ามระบุชื่อบริษัทไฟแนนซ์หรือชื่อสถาบันการเงินใดๆ ในคำตอบโดยเด็ดขาด',
].join(' ');

function getBangkokDateTime(date = new Date()) {
  const dateParts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map(({ type, value }) => [type, value]),
  );

  return `${dateParts.year}-${dateParts.month}-${dateParts.day} ${dateParts.hour}:${dateParts.minute}:${dateParts.second}`;
}

function createSystemInstruction(date = new Date()) {
  const instruction = [
    SYSTEM_INSTRUCTION_BASE,
    SHOP_KNOWLEDGE,
  ];

  instruction.push(`วันที่ปัจจุบัน: ${getBangkokDateTime(date)} (Asia/Bangkok)`);
  return instruction.join('\n\n');
}

const HANDOVER_KEYWORDS = [
  'ติดต่อแอดมิน',
  'คุยกับแอดมิน',
  'แอดมิน',
  'ส่งซ่อม',
  'ประเมินราคา',
  'เช็กเครื่อง',
];

function logError(context, details) {
  console.error(JSON.stringify({
    level: 'error',
    context,
    ...details,
  }));
}

class GeminiApiError extends Error {
  constructor(message, { model, attempt, status, retryable, fallbackable }) {
    super(message);
    this.name = 'GeminiApiError';
    this.model = model;
    this.attempt = attempt;
    this.status = status;
    this.retryable = retryable;
    this.fallbackable = fallbackable;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isQuotaExhausted(responseBody) {
  try {
    const apiError = JSON.parse(responseBody).error || {};
    const details = JSON.stringify(apiError.details || []);
    const errorText = `${apiError.status || ''} ${apiError.message || ''} ${details}`;
    return /RESOURCE_EXHAUSTED|QUOTA_EXCEEDED|quota.{0,80}(?:exceed|exhaust|reach)|(?:exceed|exhaust).{0,80}quota|billing details/i
      .test(errorText);
  } catch {
    return /RESOURCE_EXHAUSTED|QUOTA_EXCEEDED|quota.{0,80}(?:exceed|exhaust|reach)|(?:exceed|exhaust).{0,80}quota|billing details/i
      .test(responseBody);
  }
}

function removeExpiredEntries(now = Date.now()) {
  for (const [messageId, expiresAt] of seenMessageIds) {
    if (expiresAt <= now) seenMessageIds.delete(messageId);
  }
  for (const [senderPsid, expiresAt] of pausedSessions) {
    if (expiresAt <= now) pausedSessions.delete(senderPsid);
  }
  conversationMemory.removeExpired(now);
}

async function sendFacebookMessage(recipientId, text) {
  if (!process.env.PAGE_ACCESS_TOKEN) {
    logError('facebook_send', { message: 'PAGE_ACCESS_TOKEN is not configured' });
    return false;
  }

  const url = new URL('https://graph.facebook.com/v21.0/me/messages');
  url.searchParams.set('access_token', process.env.PAGE_ACCESS_TOKEN);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_type: 'RESPONSE',
        recipient: { id: recipientId },
        message: { text },
      }),
    });

    if (!response.ok) {
      const responseBody = await response.text();
      logError('facebook_send', {
        status: response.status,
        response: responseBody.slice(0, 1000),
      });
      return false;
    }

    return true;
  } catch (error) {
    logError('facebook_send', { message: error.message });
    return false;
  }
}

async function requestGeminiReply(model, contents, attempt) {
  const url = new URL(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
  );

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: createSystemInstruction() }],
        },
        contents,
      }),
    });
  } catch (error) {
    throw new GeminiApiError(`Gemini network request failed: ${error.message}`, {
      model,
      attempt,
      status: null,
      retryable: true,
      fallbackable: true,
    });
  }

  if (!response.ok) {
    let responseBody;
    try {
      responseBody = await response.text();
    } catch (error) {
      const stopRetry = response.status === 429;
      throw new GeminiApiError(`Could not read Gemini error response: ${error.message}`, {
        model,
        attempt,
        status: response.status,
        retryable: !stopRetry,
        fallbackable: !stopRetry,
      });
    }

    const quotaExhausted = isQuotaExhausted(responseBody);
    const stopRetry = response.status === 429 || quotaExhausted;
    const retryable = RETRYABLE_GEMINI_STATUSES.has(response.status) && !stopRetry;
    throw new GeminiApiError(
      `Gemini API returned ${response.status}: ${responseBody.slice(0, 1000)}`,
      {
        model,
        attempt,
        status: response.status,
        retryable,
        fallbackable: !stopRetry && (retryable || response.status === 404),
      },
    );
  }

  const data = await response.json();
  const reply = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text)
    .filter(Boolean)
    .join('')
    .trim();

  if (!reply) throw new Error(`Gemini model ${model} returned no text candidate`);
  return reply;
}

async function generateReply(senderPsid, userText) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const priorMessages = conversationMemory.getHistory(senderPsid);
  const contents = [
    ...priorMessages,
    { role: 'user', parts: [{ text: userText }] },
  ];

  let lastError;
  const configuredModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const models = [...new Set([configuredModel, FALLBACK_GEMINI_MODEL])];
  for (const model of models) {
    for (let attempt = 1; attempt <= GEMINI_RETRY_DELAYS_MS.length + 1; attempt += 1) {
      try {
        const reply = await requestGeminiReply(model, contents, attempt);
        conversationMemory.addTurn(senderPsid, userText, reply);
        return reply;
      } catch (error) {
        if (!(error instanceof GeminiApiError)) throw error;

        lastError = error;
        logError('gemini_attempt', {
          model: error.model,
          attempt: error.attempt,
          status: error.status,
          message: error.message,
        });

        const retryDelay = GEMINI_RETRY_DELAYS_MS[attempt - 1];
        if (error.retryable && retryDelay !== undefined) {
          await wait(retryDelay);
          continue;
        }

        if (!error.fallbackable) throw error;
        break;
      }
    }
  }

  throw lastError || new Error('All configured Gemini models failed');
}

async function processMessage(event) {
  const senderPsid = event.sender?.id;
  const message = event.message;

  if (!senderPsid || !message || message.is_echo === true) return;

  const messageId = message.mid;
  if (typeof messageId === 'string') {
    const expiresAt = seenMessageIds.get(messageId);
    if (expiresAt && expiresAt > Date.now()) return;
    seenMessageIds.set(messageId, Date.now() + DEDUPLICATION_TTL_MS);
  }

  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (!text) return;

  removeExpiredEntries();
  const normalizedText = text.toLocaleLowerCase('th');

  if (normalizedText === '/reset' || normalizedText === 'เริ่มใหม่') {
    conversationMemory.clear(senderPsid);
    await sendFacebookMessage(senderPsid, 'ล้างความจำการสนทนาให้แล้วค่ะ เริ่มคุยใหม่ได้เลยนะคะ');
    return;
  }

  if (normalizedText.includes('เปิดบอท')) {
    pausedSessions.delete(senderPsid);
    await sendFacebookMessage(senderPsid, 'เปิดระบบตอบกลับอัตโนมัติให้แล้วค่ะ ยินดีช่วยเหลือค่ะ');
    return;
  }

  if (HANDOVER_KEYWORDS.some((keyword) => normalizedText.includes(keyword))) {
    pausedSessions.set(senderPsid, Date.now() + HANDOVER_TTL_MS);
    await sendFacebookMessage(
      senderPsid,
      'รับทราบค่ะ แอดมินหรือช่าง Channel M จะเข้ามาดูแลและติดต่อกลับโดยเร็วที่สุดนะคะ',
    );
    return;
  }

  const pausedUntil = pausedSessions.get(senderPsid);
  if (pausedUntil && pausedUntil > Date.now()) return;
  if (pausedUntil) pausedSessions.delete(senderPsid);

  try {
    const reply = await generateReply(senderPsid, text);
    await sendFacebookMessage(senderPsid, reply);
  } catch (error) {
    logError('gemini_reply', {
      senderPsid,
      model: error.model || null,
      attempt: error.attempt || 0,
      status: error.status ?? null,
      message: error.message,
    });
    await sendFacebookMessage(
      senderPsid,
      'ขออภัยค่ะ ขณะนี้ระบบขัดข้องเล็กน้อย กรุณาลองใหม่อีกครั้งหรือติดต่อแอดมิน Channel M นะคะ',
    );
  }
}

app.get('/', (req, res) => {
  res.status(200).send('Channel M Facebook Chatbot is running');
});

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const verifyToken = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && verifyToken === process.env.VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

app.post('/webhook', (req, res) => {
  if (req.body?.object !== 'page') {
    return res.sendStatus(404);
  }

  res.status(200).send('EVENT_RECEIVED');

  const entries = Array.isArray(req.body.entry) ? req.body.entry : [];
  for (const entry of entries) {
    const messagingEvents = Array.isArray(entry?.messaging) ? entry.messaging : [];
    for (const event of messagingEvents) {
      removeExpiredEntries();
      processMessage(event).catch((error) => {
        logError('webhook_event', { message: error.message });
      });
    }
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Channel M Facebook Chatbot listening on port ${PORT}`);
  });
}

module.exports = { app };
