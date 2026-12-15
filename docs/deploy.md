# Deploying FlowForge for free

Three free services, none of which needs a card:

| Part                     | Host       | Set up by                 |
| ------------------------ | ---------- | ------------------------- |
| Web app (Next.js)        | **Vercel** | the Vercel dashboard      |
| API and worker (FastAPI) | **Render** | `render.yaml` (Blueprint) |
| Database (Postgres)      | **Neon**   | the Neon dashboard        |

The browser only talks to Vercel. The web app forwards every `/api` request to the API on Render
(the rewrite in `apps/web/next.config.ts`), so sign-in cookies belong to one site and the browser
never needs CORS.

## What the free plans give you

| Service | Free plan                                                                                      | What it means here                                                                                                                           |
| ------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel  | Next.js hosting. Proxied requests must start answering within 120 seconds; streams can run on. | Run updates stream fine: the API sends the first event at once. A deployed flow's API call waits at most 100 seconds (set in `render.yaml`). |
| Render  | Web services only, 512 MB RAM, sleeps after 15 idle minutes, about a minute to wake.           | The API runs the worker in its own process (`FLOWFORGE_RUN_WORKER_IN_API=true`). The first visit after a quiet spell is slow.                |
| Neon    | 1 GB storage per project, compute that scales to zero, pgvector available.                     | Plenty for flows, runs and events. The first query after idle takes a moment.                                                                |

**Limits to know:** uploaded files, vector collections and the downloaded embedding model live on
the API's disk, and a Render free service loses its disk on every deploy and restart. A PDF you
upload works until the service restarts. Flows, runs, history and API keys are in Postgres and
persist. Paying for a Render disk, or moving uploads to object storage, fixes this; see "What's
next" in the README.

**Why not Netlify:** its proxy cuts requests off at about 26 seconds and the limit can't be raised,
so the live run stream would stall on longer runs. Other API hosts checked: Railway costs about $1 a
month after its trial, Fly.io asks for a card, and Koyeb's free plan changes often.

## Steps

1. **Neon.** Sign up at neon.tech, create a project and copy its connection string (the one
   starting `postgresql://`). The API converts it for its async driver itself.
2. **Render.** Sign up at render.com with GitHub, choose New > Blueprint and pick the repository.
   Render reads `render.yaml` and asks for:
   - `FLOWFORGE_DATABASE_URL`: the Neon connection string.
   - `GROQ_API_KEY`, `GEMINI_API_KEY`: free keys from console.groq.com and aistudio.google.com.
     Either is enough.
   - `FLOWFORGE_APP_URL`: the Vercel URL from step 3. Put a placeholder in for now and change it
     after step 3.
   - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`: from step 4. Leave them empty at first if you
     like. Without them the site runs in local mode, where every visitor shares one account, which
     is fine for a private demo but not for a public link.

   The API applies database migrations on start and adds the example flows. Copy its URL, such as
   `https://flowforge-api.onrender.com`, and check that `<that URL>/api/health` answers
   `{"status":"ok"}`.

3. **Vercel.** Sign up at vercel.com with GitHub, choose Add New > Project and import the
   repository. Set:
   - Root Directory: `apps/web`. Vercel finds the pnpm workspace at the repository root and
     installs from there.
   - Environment variable `API_URL`: the Render URL from step 2, with no trailing slash.

   Deploy, then copy the site's URL (such as `https://flowforge.vercel.app`). `API_URL` is read
   when the site is built, so changing it later needs a redeploy.

4. **Connect them.** In Render, set `FLOWFORGE_APP_URL` to the Vercel URL. For GitHub sign-in,
   create an OAuth app at github.com/settings/developers with Homepage URL the Vercel URL and
   Authorization callback URL `<Vercel URL>/api/auth/github/callback`. Copy its client ID and a new
   client secret into Render. Render redeploys the API when its environment changes.
5. **Check it.** Open the Vercel URL, sign in, make a copy of the Support Triage example and run
   it. Nodes should light up and the reply should stream in.

## Calling a deployed flow

"Deploy as API" shows an endpoint on the Vercel URL. Through Vercel, a call that waits for the
result is cut off after 100 seconds. For longer flows, call the same path on the Render URL
instead, or use `?stream=true`, which starts answering at once.

## Docker

`docker compose up --build` runs Postgres, the API, one worker and the web app on one machine, for
any host with Docker and a persistent disk.

## Sources (checked December 2026)

- Render free plan: hostafrica.co.za/blog/web-development/render-free-tier-hcode,
  activepieces.com/blog/render-pricing-2026-free-tier-workers-total-cost, agentdeals.dev/vendor/render
- Railway, Fly.io, Koyeb: dev.to/abhijais1/railway-render-and-flyio-free-tiers-compared-what-you-get-in-2026-29bf,
  ondelva.com/blog/2026/05/railway-vs-render-vs-fly-vs-koyeb-2026
- Neon: neon.com/faqs/free-plan-limits-and-quotas, neon.com/blog/neon-free-plan-1-gb-per-project
- Vercel's 120-second proxy limit and streaming past it: github.com/KingHaim/StitchSpeak/pull/28,
  github.com/vercel/next.js/discussions/36598
- Netlify's 26-second proxy limit: answers.netlify.com/t/getting-timeout-on-proxy-rewrite-requests/2120,
  netlify.com/knowledge-base/how-to-configure-netlifytoml-redirects-headers-and-env-vars
