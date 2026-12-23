# Folio development guide

Folio is the Claude-User app. Read README.md, package.json and .github/workflows/pages.yml before changing the project. Check git status first and preserve local work. Use a review branch. A push to main publishes the frontend automatically.

## Set up a development workstation

1. Use Git, Node 24 and npm. Install with npm ci from the repository root. Run npm test and npm run build. The tests use local fixtures and embedded PostgreSQL. They need no credentials or billed Claude calls.
2. Start with npm run dev. When the public settings are missing, the setup screen is expected. For functional development use an isolated local backend or an existing development project, configured in the ignored .env.local file. Use .env.example for the two public variable names. Keep existing local settings intact. Restart Vite after configuration changes.
3. For an isolated full stack, use Docker and the Supabase CLI. Check supabase status first, then supabase start from this directory if needed. The local migrations initialize a new local instance. Use the local API URL and local publishable key for Vite. Create a disposable confirmed local user through local Studio and grant that user's UUID membership using the README query. Use the local Studio SQL editor only. Never reset a shared instance.
4. For local function testing, serve generate with the Supabase CLI using a local ignored environment file. Set SITE_ORIGIN to the exact Vite origin. Keep ANTHROPIC_API_KEY and CLAUDE_MODEL in the function environment only. Without a key, exercise the offline tests and the unconfigured-generation path. Avoid paid generation unless expressly authorized. Do not copy production credentials or user data to a development system.
5. For deployment maintenance, keep the existing GitHub Pages and Supabase services. Read the current GitHub Actions public URL and compare it with the selected Claude organization project before any authorized remote work. A production dashboard migration may already exist outside CLI history. Compare schema and history before applying any changes. Do not deploy, change credentials, or modify remote data as part of setup.

## What to test

- Preserve email/password sign-in, membership, row-level security, project ownership, and existing chat and document history.
- Test personal chats without a source, project instructions, selection of a single document and reopening a saved chat. Test deletion only with disposable data.
- The composer and conversation views live in src/app.js. The output modes are in src/formats.mjs, browser actions in src/downloads.mjs and Office packaging in src/office.mjs. Use saved or synthetic replies to test export. Verify Word headings, Arabic, lists, Excel cells, print isolation, plain text and Markdown.
- The backend is supabase/functions/generate. Keep model access server-side. Never place service credentials in a browser bundle, a Git commit, a prompt or a log.
