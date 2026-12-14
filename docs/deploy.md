# Deploying FlowForge for free

The cheapest setup that runs the whole app: Postgres on **Neon**, and the API and the web app as
two free **Render** web services, described in `render.yaml`. Nothing here needs a card.

## What the free plans give you

| Service | Free plan                                                                                                                               | What it means here                                                                                                                                              |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render  | Web services only, 512 MB RAM, sleeps after 15 minutes idle, about a minute to wake, 750 instance hours a month. No background workers. | The API runs the worker in its own process (`FLOWFORGE_RUN_WORKER_IN_API=true`). The first visit after a quiet spell is slow. Disk is not kept between deploys. |
| Neon    | 1 GB storage per project, compute that scales to zero, pgvector available.                                                              | Plenty for flows, runs and events. The first query after idle takes a moment.                                                                                   |

Other hosts checked: Railway costs about $1 a month after its trial, Fly.io asks for a card, and
Koyeb's free plan changes often.

**Limits to know:** uploaded files, vector collections and the downloaded embedding model live on
the API's disk, and a Render free service loses its disk on every deploy and restart. A PDF you
upload works until the service restarts. Flows, runs, history and API keys are in Postgres and
persist. Paying for a Render disk, or moving uploads to object storage, fixes this; see "What's
next" in the README.

## Steps

1. **Push the repository to GitHub** (public or private).
2. **Neon:** create a project at neon.tech and copy the connection string (the one starting
   `postgresql://`). The API converts it for its async driver on its own.
3. **Render:** New > Blueprint, pick the repository. Render reads `render.yaml` and asks for:
   - `FLOWFORGE_DATABASE_URL`: the Neon connection string.
   - `GROQ_API_KEY`, `GEMINI_API_KEY`: free keys from console.groq.com and aistudio.google.com.
     Either is enough.
   - `FLOWFORGE_APP_URL`: the web service's URL, such as `https://flowforge-web.onrender.com`.
   - `API_URL`: the API service's URL, such as `https://flowforge-api.onrender.com`.
   - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`: from step 4. Leave them empty at first if you
     like. Without them the site runs in local mode, where every visitor shares one account, which
     is fine for a private demo but not for a public link.

   The API applies database migrations on start and adds the example flows.

4. **GitHub sign-in:** at github.com/settings/developers create an OAuth app. Homepage URL: the
   web service's URL. Callback URL: `<web URL>/api/auth/github/callback`. Copy the client ID and a
   new client secret into the Render environment of `flowforge-api`, then redeploy it.
5. Open the web URL, sign in, and run the Web Page Summarizer example to check that streaming works.

## Vercel for the web app

The web app also builds on Vercel (root directory `apps/web`, environment variable `API_URL`).
Its `/api` rewrite then goes through Vercel's proxy. Vercel's documentation doesn't say whether that
proxy streams long server-sent event responses, and some users report streams cut off after a few
seconds. A run that streams for longer could stall in the editor. The Render web service uses the
same Next.js server as local development, where streaming is covered by tests, so it is the default.

## Docker

`docker compose up --build` runs Postgres, the API, one worker and the web app on one machine, for
any host with Docker and a persistent disk.

## Sources (checked December 2026)

- Render free plan: hostafrica.co.za/blog/web-development/render-free-tier-hcode,
  activepieces.com/blog/render-pricing-2026-free-tier-workers-total-cost, agentdeals.dev/vendor/render
- Railway, Fly.io, Koyeb: dev.to/abhijais1/railway-render-and-flyio-free-tiers-compared-what-you-get-in-2026-29bf,
  ondelva.com/blog/2026/05/railway-vs-render-vs-fly-vs-koyeb-2026
- Neon: neon.com/faqs/free-plan-limits-and-quotas, neon.com/blog/neon-free-plan-1-gb-per-project
- Vercel rewrites and SSE: vercel.com/docs/routing/rewrites, community.vercel.com/t/sse-time-limits/5954
