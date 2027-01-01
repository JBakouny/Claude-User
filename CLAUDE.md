# Claude JBakouny Portal development guide

Claude JBakouny Portal is the Claude-User app, called Folio until December 2026. The repository, site address, npm package and local Supabase project ID keep their old names. Read README.md, package.json and .github/workflows/pages.yml before changing the project. Check git status first and preserve local work. Use a review branch. A push to main publishes the frontend automatically.

## Architecture

The portal is a static Vite site with a Supabase backend. There is no other server.

| Part | Where | Role |
| --- | --- | --- |
| Frontend | index.html, src/app.js, src/style.css | Plain JavaScript, no framework. Sign-in, sidebar, home, project and chat views, memory and import dialogs. `#editor[data-view]` (home, project or thread) decides which parts show. Sessions live in memory, so a refresh signs the user out. |
| Exports | src/formats.mjs, src/downloads.mjs, src/office.mjs | Run in the browser on a saved reply. No extra Claude request. |
| Footnotes | src/footnotes.mjs | Parses Markdown with `[^1]` footnotes for the page and for Word. Use it instead of calling marked directly. |
| Pictures | src/images.mjs | Resizes a picture to at most 1,568 pixels in the browser before sending. Redrawing also drops photo metadata. |
| Import | src/import.mjs | Turns a claude.ai export into projects, chats and memories in the browser. |
| Backend | supabase/functions/generate | index.ts checks origin, user, membership and input, records the turn and calls the Messages API. context.mjs builds the request bodies, limits history and reads the reply stream. |
| Database | supabase/migrations | workroom_members, projects, documents, chats, turns, turn_images and memories, all under row-level security. |

Rules that are easy to break:

- A turn belongs to exactly one chat or one document. Clients can read turns but not write them. The function writes them with the service role, and the import_chat database function adds imported ones for the signed-in member.
- Each user can have one pending turn (the single_generation index). One left pending for over five minutes is marked failed on the next request.
- The function sends up to ten earlier exchanges within 60,000 characters, plus project and document instructions and one memory where they apply.
- There is one memory per project and one for personal chats (project_id is null). A project never sees another memory. Only the "Update from work" button rewrites memory with Claude, because each update is a paid request. Do not make it automatic without the owner's approval.
- With `stream: true` the function answers in newline-delimited JSON (`text`, `done`, `error`). It keeps reading if the browser leaves, so the reply is still saved. Without it, the function returns plain JSON as the older frontend expects.
- Pictures: up to four per message, stored in turn_images. Members can read their own, only the function writes them, and they are deleted with their turn. The four newest pictures from the history sent are included again, which costs input tokens.
- Web search is on by default at the owner's request (December 24, 2026), and the globe button turns it off for the open chat. The owner also asked for no search limit and no cost wording in the app. Searches are billed separately, and only the 125-second reply time bounds them. The tool version `web_search_20250305` is deliberate: it works with every model. `converse` continues each `pause_turn` and writes the cited pages as `[^web-1]` footnotes. Anthropic requires these sources to stay visible.
- Footnote notes are the only place in a reply where links are created, and only from addresses visible in the text.
- The format instructions in src/formats.mjs are stored inside the prompt, and readPrompt recognizes them by exact prefix. If you change the wording, keep the old version recognized, as `earlier` does for the Folio wording.
- Uploaded sources sit in documents.source: extracted text, or base64 for a PDF. Supabase Storage is not used.
- Release in this order: migration, function, then merge to main. The frontend from December 24, 2026 needs 202612240001_memory.sql. Footnotes, pictures and web search need 202612240002_turn_images.sql first.
- The live database has no Supabase CLI migration history. All four migrations up to 202612240002_turn_images.sql are applied there (the last two on December 24, 2026, through the Management API). Do not run `supabase db push` against it: it would try to apply them again. Compare the live schema first, then apply only the new file in one transaction.
- The repository is public. Keep real project content, memories and exports out of it, including test fixtures.
- Never edit a migration that has been applied. Add a new one.

`.github/workflows/supabase-keepalive.yml` sends one signed-out read of `projects` every Monday, Wednesday and Friday to keep the Supabase project from being paused. It uses the same repository variables as pages.yml, VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, and needs no secrets. Anon has no table access, so a refusal from Postgres (401 with code 42501) is the passing result. Any other answer fails the run. If anon grants on `projects` change, update the workflow too. A second job uses the built-in GITHUB_TOKEN with `actions: write` to re-enable the workflow on every run, so GitHub's 60-day limit on quiet public repositories does not stop the schedule. It names its own file, so update that path if you rename the workflow.

Production is https://jbakouny.github.io/Claude-User/ with Supabase project odgddxygwbyzghgwbuwl (organization Claude, project Claude-User). Keep that project. Public sign-ups are disabled there.

## Set up a development workstation

1. Use Git, Node 24 and npm. Install with npm ci from the repository root. Run npm test and npm run build. The tests use local fixtures and embedded PostgreSQL. They need no credentials or billed Claude calls.
2. Start with npm run dev. When the public settings are missing, the setup screen is expected. For functional development use an isolated local backend or an existing development project, configured in the ignored .env.local file. Use .env.example for the two public variable names. Keep existing local settings intact. Restart Vite after configuration changes.
3. For an isolated full stack, use Docker and the Supabase CLI. Check supabase status first, then supabase start from this directory if needed. The local migrations initialize a new local instance. Use the local API URL and local publishable key for Vite. Create a disposable confirmed local user through local Studio and grant that user's UUID membership using the README query. Use the local Studio SQL editor only. Never reset a shared instance.
4. For local function testing, serve generate with the Supabase CLI using a local ignored environment file. Set SITE_ORIGIN to the exact Vite origin. Keep ANTHROPIC_API_KEY and CLAUDE_MODEL in the function environment only. Without a key, exercise the offline tests and the unconfigured-generation path. Avoid paid generation unless expressly authorized. Do not copy production credentials or user data to a development system.
5. For deployment maintenance, keep the existing GitHub Pages and Supabase services. Read the current GitHub Actions public URL and compare it with the selected Claude organization project before any authorized remote work. A production dashboard migration may already exist outside CLI history. Compare schema and history before applying any changes. Do not deploy, change credentials, or modify remote data as part of setup.

## Claude Code cloud sessions

These steps were run in a cloud container in December 2026 with Node 24.24.0, Supabase CLI 3.8.0 and Deno 2.9.10. Background processes stop when the container restarts, so start at step 2 again after a restart.

1. Tools. The container defaults to Node 22. Run `export PATH=/opt/node24/bin:$PATH`, then `npm i -g supabase@3.8.0 deno@2.9.10` and `npm ci`.
2. Docker. If `docker info` fails, start `dockerd` in the background. If it reports a stale /var/run/docker.pid and no dockerd is running, remove that file first.
3. Images. Layers from the default registry come from a CloudFront host that the network policy blocks. Run `export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io` before any supabase command.
4. Start the parts the portal uses: `supabase start -x vector,logflare,imgproxy,realtime,storage-api,mailpit,supavisor`. If it reports that the database is not ready, run `supabase stop` and start again. Local data is kept.
5. Write .env.local from `supabase status -o json` (API_URL and PUBLISHABLE_KEY). That output also contains the local secret keys, so send it to a file outside the repository instead of the screen.
6. Create supabase/functions/.env.local (ignored by Git) with `SITE_ORIGIN=http://localhost:5173`, `DENO_TLS_CA_STORE=system` and `SSL_CERT_FILE=/root/.cache/deno/sandbox-ca.crt`. Copy the proxy certificate into the function container: `docker cp /root/.ccr/ca-bundle.crt supabase_edge_runtime_folio-workroom:/root/.cache/deno/sandbox-ca.crt`. Without it the function fails with BOOT_ERROR because it cannot download its npm import. DENO_CERT alone does not work.
7. Run `supabase functions serve generate --env-file supabase/functions/.env.local` and `npm run dev -- --port 5173 --strictPort` in the background. The app is at http://localhost:5173/. SITE_ORIGIN must match that origin exactly, so 127.0.0.1 is refused.

The URL is only reachable inside the container. Drive it with the preinstalled Playwright.

### Testing generation without spending credits

With no ANTHROPIC_API_KEY the function answers 503 "Owner must configure Claude API access." and records no turn. To test successful replies, run index.ts with host Deno and a `--preload` file, kept outside the repository, that replaces fetch for api.anthropic.com with a canned answer and points Deno.serve at a spare port. Pass `--allow-net=127.0.0.1` so a mistake cannot reach Anthropic, give it the local Supabase values and a dummy key, and route the browser's /functions/v1/generate requests to that port. Create disposable users through the local admin API and delete them afterwards.

### Checking production without changing it

Safe requests: load the site, GET auth/v1/health and auth/v1/settings, read tables with the public key and no sign-in (expect 401), and send OPTIONS to the function (204 from https://jbakouny.github.io, 403 from any other origin). Do not sign in, POST to the function or run linked Supabase commands without the owner's approval. The proxy blocks the GitHub Actions variables, but the public URL and key can be read from the live JavaScript.

A match for `sb_secret_` in the bundle is a prefix check inside supabase-js. Treat it as a leak only if key characters follow the prefix.

## What to test

- Preserve email/password sign-in, membership, row-level security, project ownership, and existing chat and document history.
- Test memory scope (personal, project, turned off), import run twice, streaming, and a browser that closes mid-reply.
- Test footnotes on the page, in print and in Word (Arabic and repeated markers), pictures (large, unreadable, more than four, a failed reply) and web search (a paused turn, sources as footnotes).
- Test personal chats without a source, project instructions, selection of a single document and reopening a saved chat. Test deletion only with disposable data.
- The composer and conversation views live in src/app.js. The output modes are in src/formats.mjs, browser actions in src/downloads.mjs and Office packaging in src/office.mjs. Use saved or synthetic replies to test export. Verify Word headings, Arabic, lists, Excel cells, print isolation, plain text and Markdown.
- The backend is supabase/functions/generate. Keep model access server-side. Never place service credentials in a browser bundle, a Git commit, a prompt or a log.

Keep this file current. When a change affects the architecture, setup or production facts above, update it in the same branch.
