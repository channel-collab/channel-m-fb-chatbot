const { afterEach, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { app } = require('../index');

const nativeFetch = global.fetch;
const originalEnvironment = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
  PAGE_ACCESS_TOKEN: process.env.PAGE_ACCESS_TOKEN,
};

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  process.env.GEMINI_MODEL = 'gemini-2.5-flash-lite';
  process.env.PAGE_ACCESS_TOKEN = 'test-page-token';
});

afterEach(() => {
  global.fetch = nativeFetch;
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function startServer(t) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function receiveMessage(t, geminiResponses, {
  senderId = `test-sender-${Date.now()}-${Math.random()}`,
  text = 'สวัสดีค่ะ',
} = {}) {
  let resolveFacebookMessage;
  const facebookMessage = new Promise((resolve) => {
    resolveFacebookMessage = resolve;
  });
  const geminiRequests = [];
  const responseQueue = [...geminiResponses];

  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'generativelanguage.googleapis.com') {
      geminiRequests.push({
        url,
        method: options.method,
        headers: options.headers,
        body: JSON.parse(options.body),
      });
      const response = responseQueue.shift();
      if (!response) throw new Error('No mocked Gemini response remains');
      return response;
    }
    if (url.hostname === 'graph.facebook.com') {
      resolveFacebookMessage({
        url,
        body: JSON.parse(options.body),
      });
      return new Response('{}', { status: 200 });
    }
    throw new Error(`Unexpected request to ${url.hostname}`);
  };

  const baseUrl = await startServer(t);
  const response = await nativeFetch(`${baseUrl}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      object: 'page',
      entry: [{
        messaging: [{
          sender: { id: senderId },
          message: { mid: `test-${Date.now()}-${Math.random()}`, text },
        }],
      }],
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'EVENT_RECEIVED');
  let timeout;
  const sentMessage = await Promise.race([
    facebookMessage,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Facebook reply timed out')), 20000);
    }),
  ]).finally(() => clearTimeout(timeout));
  return { geminiRequests, sentMessage, senderId };
}

function geminiResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function successfulGeminiResponse(text = 'ยินดีช่วยเหลือค่ะ', groundingMetadata) {
  return geminiResponse(200, {
    candidates: [{
      content: { parts: [{ text }] },
      ...(groundingMetadata ? { groundingMetadata } : {}),
    }],
  });
}

function unavailableGeminiResponse() {
  return geminiResponse(503, {
    error: { status: 'UNAVAILABLE', message: 'Model is experiencing high demand' },
  });
}

function quotaExceededGeminiResponse() {
  return geminiResponse(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'You exceeded your current quota, please check your plan and billing details.',
    },
  });
}

function rateLimitedGeminiResponse() {
  return geminiResponse(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'Requests per minute limit exceeded; try again shortly.',
    },
  });
}

function resourceExhaustedGeminiResponse() {
  return geminiResponse(403, {
    error: {
      code: 403,
      status: 'RESOURCE_EXHAUSTED',
      message: 'Quota exhausted',
    },
  });
}

function unreadable429GeminiResponse() {
  const response = geminiResponse(429, {});
  response.text = async () => {
    throw new Error('Response body unavailable');
  };
  return response;
}

test('calls the available Gemini model and sends its response', async (t) => {
  const result = await receiveMessage(
    t,
    [successfulGeminiResponse('Channel M มีบริการผ่อนผ่านไฟแนนซ์ ใช้บัตรประชาชนใบเดียว ไม่ต้องใช้บัตรเครดิตค่ะ', {
      webSearchQueries: ['iPhone 18 Pro Max specifications'],
      groundingChunks: [{
        web: { uri: 'https://example.com/specs', title: 'Technical specifications' },
      }],
    })],
  );

  assert.equal(
    result.geminiRequests[0].url.pathname,
    '/v1beta/models/gemini-2.5-flash-lite:generateContent',
  );
  assert.equal(result.geminiRequests[0].url.hostname, 'generativelanguage.googleapis.com');
  assert.equal(result.geminiRequests[0].method, 'POST');
  assert.equal(result.geminiRequests[0].url.searchParams.has('key'), false);
  assert.equal(result.geminiRequests[0].headers['Content-Type'], 'application/json');
  assert.equal(result.geminiRequests[0].headers['x-goog-api-key'], 'test-gemini-key');
  assert.equal(result.geminiRequests[0].body.tools, undefined);
  assert.equal(result.geminiRequests[0].body.generationConfig, undefined);
  const systemInstruction = result.geminiRequests[0].body.system_instruction.parts[0].text;
  assert.match(systemInstruction, /สาขาเซ็นทรัล ชลบุรี/);
  assert.match(
    systemInstruction,
    /บริการผ่อนชำระผ่านไฟแนนซ์ ใช้บัตรประชาชนใบเดียว ไม่ต้องใช้บัตรเครดิต/,
  );
  assert.match(systemInstruction, /แนะนำโปรผ่อนของร้าน/);
  assert.match(
    systemInstruction,
    /ให้ระบุได้ว่าเป็นบริการผ่อนผ่านไฟแนนซ์ แต่ห้ามระบุชื่อบริษัทไฟแนนซ์หรือชื่อสถาบันการเงินใดๆ ในคำตอบโดยเด็ดขาด/,
  );
  assert.doesNotMatch(systemInstruction, /ศรีสวัสดิ์/);
  assert.match(systemInstruction, /ห้ามรับประกันว่าอนุมัติ 100%/);
  assert.match(systemInstruction, /รุ่นและความจุ/);
  assert.match(systemInstruction, /อย่าขอให้ลูกค้าส่งภาพบัตรประชาชน, OTP/);
  assert.match(systemInstruction, /iPhone 18 Pro Max/);
  assert.match(systemInstruction, /ห้ามตอบว่ารุ่นที่ลูกค้าถาม/);
  assert.match(systemInstruction, /คำขอ Gemini ไม่ได้เปิด Google Search grounding/);
  assert.match(systemInstruction, /หากไม่มีข้อมูลที่เชื่อถือได้เกี่ยวกับสเปกหรือข้อมูลปัจจุบัน/);
  assert.match(systemInstruction, /ถามรุ่นและความจุ/);
  const dateParts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date()).map(({ type, value }) => [type, value]),
  );
  assert.match(
    systemInstruction,
    new RegExp(`วันที่ปัจจุบัน: ${dateParts.year}-${dateParts.month}-${dateParts.day} \\d{2}:\\d{2}:\\d{2} \\(Asia/Bangkok\\)`),
  );
  assert.equal(result.sentMessage.url.pathname, '/v21.0/me/messages');
  assert.equal(result.sentMessage.body.messaging_type, 'RESPONSE');
  assert.equal(
    result.sentMessage.body.message.text,
    'Channel M มีบริการผ่อนผ่านไฟแนนซ์ ใช้บัตรประชาชนใบเดียว ไม่ต้องใช้บัตรเครดิตค่ะ',
  );
});

test('uses GEMINI_MODEL as the primary model', async (t) => {
  process.env.GEMINI_MODEL = 'gemini-configured-flash';
  const result = await receiveMessage(t, [successfulGeminiResponse()]);

  assert.equal(
    result.geminiRequests[0].url.pathname,
    '/v1beta/models/gemini-configured-flash:generateContent',
  );
});

test('sends a customer-safe fallback when Gemini rejects the request', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [
    geminiResponse(404, { error: { code: 404, message: 'Model not found' } }),
    geminiResponse(404, { error: { code: 404, message: 'Model not found' } }),
  ]);

  assert.deepEqual(
    result.geminiRequests.map((request) => request.url.pathname),
    [
      '/v1beta/models/gemini-2.5-flash-lite:generateContent',
      '/v1beta/models/gemini-3.5-flash-lite:generateContent',
    ],
  );
  assert.equal(result.sentMessage.body.messaging_type, 'RESPONSE');
  assert.match(result.sentMessage.body.message.text, /ขออภัย/);
});

test('retries a transient 503 on the primary model and recovers', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [
    unavailableGeminiResponse(),
    successfulGeminiResponse('ลองใหม่สำเร็จค่ะ'),
  ]);

  assert.equal(result.geminiRequests.length, 2);
  assert.equal(result.geminiRequests[0].url.pathname, result.geminiRequests[1].url.pathname);
  assert.match(result.geminiRequests[0].url.pathname, /gemini-2\.5-flash-lite/);
  assert.equal(result.sentMessage.body.message.text, 'ลองใหม่สำเร็จค่ะ');
});

test('stops immediately on quota exhaustion without retrying or falling back', async (t) => {
  const originalConsoleError = console.error;
  const logs = [];
  console.error = (line) => logs.push(JSON.parse(line));
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [quotaExceededGeminiResponse()]);

  assert.equal(result.geminiRequests.length, 1);
  assert.match(result.geminiRequests[0].url.pathname, /gemini-2\.5-flash-lite/);
  const attemptLogs = logs.filter((log) => log.context === 'gemini_attempt');
  assert.deepEqual(attemptLogs.map((log) => log.attempt), [1]);
  assert.ok(logs.some((log) => log.context === 'gemini_reply'));
  assert.match(result.sentMessage.body.message.text, /ขออภัย/);
});

test('stops on RESOURCE_EXHAUSTED regardless of HTTP status', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [resourceExhaustedGeminiResponse()]);

  assert.equal(result.geminiRequests.length, 1);
  assert.match(result.geminiRequests[0].url.pathname, /gemini-2\.5-flash-lite/);
  assert.match(result.sentMessage.body.message.text, /ขออภัย/);
});

test('stops immediately on every 429 response', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [rateLimitedGeminiResponse()]);

  assert.equal(result.geminiRequests.length, 1);
  assert.match(result.geminiRequests[0].url.pathname, /gemini-2\.5-flash-lite/);
  assert.match(result.sentMessage.body.message.text, /ขออภัย/);
});

test('does not retry a 429 when the error body cannot be read', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [unreadable429GeminiResponse()]);

  assert.equal(result.geminiRequests.length, 1);
  assert.match(result.sentMessage.body.message.text, /ขออภัย/);
});

test('switches to the next model after exhausting primary retries', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(t, [
    unavailableGeminiResponse(),
    unavailableGeminiResponse(),
    unavailableGeminiResponse(),
    unavailableGeminiResponse(),
    successfulGeminiResponse('โมเดลสำรองตอบแล้วค่ะ'),
  ]);

  assert.equal(result.geminiRequests.length, 5);
  assert.ok(result.geminiRequests.slice(0, 4).every(
    (request) => request.url.pathname.includes('gemini-2.5-flash-lite'),
  ));
  assert.match(result.geminiRequests[4].url.pathname, /gemini-3\.5-flash-lite/);
  assert.equal(result.sentMessage.body.message.text, 'โมเดลสำรองตอบแล้วค่ะ');
});

test('sends fallback message when every Gemini model is unavailable', async (t) => {
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const result = await receiveMessage(
    t,
    Array.from({ length: 8 }, unavailableGeminiResponse),
  );

  assert.equal(result.geminiRequests.length, 8);
  assert.ok(result.geminiRequests.slice(0, 4).every(
    (request) => request.url.pathname.includes('gemini-2.5-flash-lite'),
  ));
  assert.ok(result.geminiRequests.slice(4).every(
    (request) => request.url.pathname.includes('gemini-3.5-flash-lite'),
  ));
  assert.match(result.sentMessage.body.message.text, /ขออภัย/);

  const nextTurn = await receiveMessage(
    t,
    [successfulGeminiResponse()],
    { senderId: result.senderId, text: 'มีคำถามใหม่ค่ะ' },
  );
  assert.deepEqual(nextTurn.geminiRequests[0].body.contents, [
    { role: 'user', parts: [{ text: 'มีคำถามใหม่ค่ะ' }] },
  ]);
});

test('keeps conversation context per sender without mixing users', async (t) => {
  const senderA = `memory-a-${Date.now()}-${Math.random()}`;
  const senderB = `memory-b-${Date.now()}-${Math.random()}`;

  await receiveMessage(t, [successfulGeminiResponse('รับทราบว่าใช้ iPhone 15 ค่ะ')], {
    senderId: senderA,
    text: 'ฉันใช้ iPhone 15 ค่ะ',
  });
  const followUp = await receiveMessage(t, [successfulGeminiResponse()], {
    senderId: senderA,
    text: 'ค่าซ่อมจอประมาณเท่าไร',
  });
  const otherSender = await receiveMessage(t, [successfulGeminiResponse()], {
    senderId: senderB,
    text: 'ค่าซ่อมจอเท่าไร',
  });

  assert.deepEqual(
    followUp.geminiRequests[0].body.contents.map((message) => message.role),
    ['user', 'model', 'user'],
  );
  assert.equal(followUp.geminiRequests[0].body.contents[0].parts[0].text, 'ฉันใช้ iPhone 15 ค่ะ');
  assert.deepEqual(otherSender.geminiRequests[0].body.contents, [
    { role: 'user', parts: [{ text: 'ค่าซ่อมจอเท่าไร' }] },
  ]);
});

test('clears only that sender history with /reset and เริ่มใหม่', async (t) => {
  const senderId = `reset-${Date.now()}-${Math.random()}`;

  await receiveMessage(t, [successfulGeminiResponse()], {
    senderId,
    text: 'ฉันใช้ iPhone 15',
  });
  const slashReset = await receiveMessage(t, [], { senderId, text: '/reset' });
  assert.equal(slashReset.geminiRequests.length, 0);
  assert.match(slashReset.sentMessage.body.message.text, /ล้างความจำ/);

  const afterSlashReset = await receiveMessage(t, [successfulGeminiResponse()], {
    senderId,
    text: 'ค่าซ่อมจอเท่าไร',
  });
  assert.deepEqual(afterSlashReset.geminiRequests[0].body.contents, [
    { role: 'user', parts: [{ text: 'ค่าซ่อมจอเท่าไร' }] },
  ]);

  await receiveMessage(t, [successfulGeminiResponse()], {
    senderId,
    text: 'ฉันใช้ iPad Air',
  });
  const thaiReset = await receiveMessage(t, [], { senderId, text: 'เริ่มใหม่' });
  assert.equal(thaiReset.geminiRequests.length, 0);

  const afterThaiReset = await receiveMessage(t, [successfulGeminiResponse()], {
    senderId,
    text: 'เปลี่ยนแบตเท่าไร',
  });
  assert.deepEqual(afterThaiReset.geminiRequests[0].body.contents, [
    { role: 'user', parts: [{ text: 'เปลี่ยนแบตเท่าไร' }] },
  ]);
});
