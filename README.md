# Smart Resume

Next.js app for AI resume parsing, job matching, ATS review, and live voice interviews for candidates and recruiters.

## Demo

[Watch the demo video](https://drive.google.com/file/d/1mVKnsd9n9WQ3Ke3Fz4hzczsQRjnCkO7M/view?usp=drive_link)

## Features

- Resume upload and structured extraction
- Job matching against a Qdrant index, plus ATS analysis and cover letters
- Candidate and recruiter dashboards, with Supabase auth and Stripe billing
- Live voice interviews. The provider is Vapi by default, or Deepgram Voice Agent when configured
- Interview report generated from the saved transcript

## Setup

1. Install dependencies and generate the Prisma client:

```bash
npm install
```

2. Create `.env` in the project root. This is the single local environment file used by Next.js and Prisma CLI. `lib/redisClient.js` reads Upstash at import time, so those two variables must be set or API routes that import Redis will fail.

```env
DATABASE_URL=postgresql://user:password@localhost:5432/smart_resume

NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
NEXT_PUBLIC_BASE_URL=http://localhost:3000

OPENAI_API_KEY=your_openai_api_key
GOOGLE_GENERATIVE_AI_API_KEY=your_google_api_key

QDRANT_URL=https://your-cluster.qdrant.io
QDRANT_API_KEY=your_qdrant_api_key

LLAMA_CLOUD_API_KEY=your_llama_cloud_api_key

UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_token

# Vapi credentials (provider is selected in the runtime Blob)
NEXT_PUBLIC_VAPI_API_KEY=your_vapi_public_key

# Required when voiceProvider is deepgram in the runtime Blob.
# The key needs Member permission so POST /v1/auth/grant succeeds.
# DEEPGRAM_API_KEY=your_deepgram_member_api_key

# Vercel Blob runtime config (server-only)
BLOB_STORE_ID=store_your_blob_store_id
BLOB_READ_WRITE_TOKEN=your_blob_read_write_token
INTERVIEW_RUNTIME_CONFIG_PATH=interview-runtime-config.json

# Billing (optional for local interview work)
# STRIPE_SECRET_KEY=
# STRIPE_WEBHOOK_SECRET=
# NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Add `http://localhost:3000/auth/callback` to the Supabase redirect allow list. `NEXT_PUBLIC_*` values are inlined at build time, so changing the interview provider requires a restart.

3. Apply the database schema:

```bash
npx prisma migrate dev
```

4. Start the app:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Interviews

When the runtime Blob selects `voiceProvider: "deepgram"`, the server loads the
Voice Agent settings from `POST /api/interview/deepgram/session` and mints a
short-lived token from `POST /api/interview/token`. The API key stays on the
server.

Interview provider, models, and timing values are loaded server-side from the
private Blob at `INTERVIEW_RUNTIME_CONFIG_PATH`. The Blob is validated and
cached for 30 seconds, so configuration changes apply to new sessions without
a code deployment. Existing sessions keep the values captured when they start.
Do not put API keys or other secrets in the JSON; Blob credentials stay in the
server environment and the JSON is never fetched by the browser.

Leaving the variable unset, or setting it to `vapi`, uses the Vapi web SDK.

Ending an interview writes the transcript, then `/interview/report` asks OpenAI for the report. Report generation currently also requires `GOOGLE_GENERATIVE_AI_API_KEY` to be present before that OpenAI call runs.

## Project layout

```
app/
  page.tsx                         Landing
  signin/                          Supabase sign-in
  (protected)/dashboard/           Candidate and recruiter home
  (protected)/interview/           Live interview
  (protected)/interview/report/    Interview report
  api/resumes/                     Upload, list, matches, ATS
  api/jobs/                        Jobs and matches
  api/interview/                   Start, transcript, token, report
  api/billing/                     Stripe checkout, portal, webhook
lib/
  resumeHelper.ts                  Resume persist and upload
  llama/                           LlamaCloud extract
  schema.js                        Resume Zod schema
  redisClient.js                   Upstash Redis
  prisma.js                        Prisma client
  interview/                       Session load and voice provider
  deepgram/                        Voice Agent settings and prompt
prisma/schema.prisma               Postgres models
```

## Scripts

- `npm run dev` — local server
- `npm run build` — `prisma generate` and Next.js production build
- `npm run ingest:jobs` — load jobs into the search index

## Main API routes

- `POST /api/resumes/upload` — upload a resume file or text
- `GET /api/resumes/[id]` — fetch one resume
- `GET /api/resumes/[id]/matches` — job matches for a resume
- `POST /api/ats/analyze` — ATS analysis
- `POST /api/interview/[id]/start` — mark an interview in progress
- `POST /api/interview/conversation` — save the transcript
- `POST /api/interview/token` — Deepgram browser token
- `POST /api/interview/deepgram/session` — Deepgram agent settings
- `POST /api/interview/report` — generate or return the interview report
