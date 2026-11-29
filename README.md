# Channel M Facebook Chatbot

Node.js 18+ Express backend for the Channel-M Facebook Page Messenger bot, hosted
on Render at <https://channel-m-fb-chatbot.onrender.com>.

The bot supports Channel M's mobile phone and tablet sales and repairs,
including iPhone, iPad, iOS, and Android devices, at the Central Chonburi
branch. It can describe the shop's installment service as “ผ่อนผ่านไฟแนนซ์”
with one national ID card and no credit card required, but must never name a
finance company or financial institution in replies.

## Local setup

1. Install Node.js 18 or newer and run `npm ci`.
2. Copy `.env.example` to `.env` and set the required variables.
3. Start the server with `npm start`. It listens on `0.0.0.0` and uses `PORT`
   (default `3000`).

Keep `.env` private; it is ignored by Git.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | Render-provided | Listening port; defaults to `3000` locally. |
| `VERIFY_TOKEN` | Yes | Secret verification string also entered in Meta webhook setup. |
| `PAGE_ACCESS_TOKEN` | Yes | Page token used to send Messenger replies. |
| `GEMINI_API_KEY` | Yes | Google Gemini API key. |
| `GEMINI_MODEL` | No | Primary Gemini model; defaults to `gemini-2.5-flash-lite`. |

Gemini requests use the `generateContent` endpoint and pass the API key in the
`x-goog-api-key` header. The default model is `gemini-2.5-flash-lite`, with
`gemini-3.5-flash-lite` as the sole fallback when the primary model is
unavailable. The request uses a basic body without Google Search grounding or
other optional generation tools. HTTP 429 responses and `RESOURCE_EXHAUSTED`
errors stop retries and model fallback immediately; other transient server
errors may be retried.

## Deploy on Render

Create a **Web Service** for this repository. Use:

- **Build Command:** `npm ci`
- **Start Command:** `npm start`

The production service URL is
<https://channel-m-fb-chatbot.onrender.com>. In Render's **Environment**
settings, configure:

- `VERIFY_TOKEN` — required; use the same value in Meta's webhook setup.
- `PAGE_ACCESS_TOKEN` — required; the Facebook Page token.
- `GEMINI_API_KEY` — required; the Gemini API key sent in `x-goog-api-key`.
- `GEMINI_MODEL` — optional; defaults to `gemini-2.5-flash-lite`.
- `PORT` — supplied by Render; do not set it manually.

## Facebook webhook setup

In the Meta Developer dashboard, configure the callback URL as
`https://channel-m-fb-chatbot.onrender.com/webhook` and use the same
`VERIFY_TOKEN` configured above. Complete webhook verification, then subscribe
the Page to the `messages` webhook field.

`GET /` is a health check. `GET /webhook` handles verification and `POST /webhook` receives Page events. Duplicate-message tracking, paused handovers, and conversation context are held in memory and reset when the service restarts.

Conversation context is isolated by sender, retains up to 12 user/model messages, expires after 60 minutes of inactivity, and is limited to 500 sessions in memory. Users can send `/reset` or `เริ่มใหม่` to clear their own conversation history.

## Testing

Run the test suite with `npm test`. The tests mock Gemini and Meta responses;
they do not send real messages or require production credentials.
