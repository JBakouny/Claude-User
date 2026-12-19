# Claude-User · Folio

A private document drafting workspace for one invited collaborator. GitHub Pages serves the interface. Supabase authenticates the user, stores their work, and calls the Anthropic Messages API. The collaborator signs in with the login you create.

## What the collaborator can do

Create projects, set project-wide instructions, and add documents with their own instructions. Upload PDF, DOCX, Markdown or plain text, paste a source, or start a blank document. Choose a document, save any instruction edits, and ask Claude to draft or revise it. Each generation is saved with its prompt. Copy the response or download the Markdown. The app renders headings, lists, tables and code. DOCX imports extract plain text. PDFs are sent as native PDF inputs. Files are limited to 2 MiB, extracted text to 120,000 characters and individual outputs to 8,192 tokens. The chosen API model must support the inputs you intend to use. For long outputs request sections or ask Claude to continue.

## Privacy boundary

The only Anthropic endpoint in the code is `POST https://api.anthropic.com/v1/messages`. The function sends the selected document, saved project and document instructions, the three most recent successful or truncated exchanges for that document, and the current request. Other projects, Supabase login email and password, and other documents are outside that payload. Anything you put into those inputs is shared with Anthropic for processing. Replies and sources are stored in your Supabase database. Project administrators can administer that database.

There is no Claude.ai sign-in, personal-account connector, browser-session access, admin API, chat-history import, or upstream tool execution. Use a new standard inference key from a dedicated Claude Console workspace. Keep personal data out of this workspace. The app owner supplies the key only to Supabase. Users see their own rows through Postgres row-level security. The service-role key is used only inside the function for generation bookkeeping after the caller is verified. Signing in alone does not grant membership. Browser sessions use memory and refreshing requires a new sign-in.

## 1. Set up a Claude API key with a monthly limit

1. Open the [Claude Console](https://platform.claude.com/) with an organization administrator account. Configure separate API billing or fund a prepaid balance. Your personal Claude Pro subscription does not pay API charges.
2. Open Settings → Workspaces and create a **new, non-default workspace** for this app. Open its Limits settings, select **Monthly spend limit**, and set the monthly amount you are comfortable paying. Confirm the saved value before enabling the app. For example, try $5/month if the Console accepts that amount.
3. In that workspace's API Keys section, create a standard API key. Limits apply to the workspace's combined usage. Keeping only this app in that workspace makes the budget specific to it. Do not use the default workspace or an organization admin key.
4. If you need to cap total prepaid purchases too, review automatic credit reload in Billing. Track usage for this workspace in the Console. Provider spending controls are distinct from the app's input and output size limits. Billing delays and in-flight requests can affect exact enforcement. The site does not promise a real-time dollar cutoff.
5. Store the key only in the function secrets below. To rotate, set the replacement secret and revoke the old key. To stop access immediately to future generations, remove the user's membership and revoke the dedicated key if needed. Previously accepted requests can finish.

Sources: [Workspace limits](https://platform.claude.com/docs/en/manage-claude/workspaces) · [API rate and spend limits](https://platform.claude.com/docs/en/api/rate-limits).

## 2. Create the Supabase backend

Create a fresh project in your Supabase organization. Save the database password privately. The **project ref**, **Project URL**, and **publishable key** are available in the dashboard. In Authentication settings enable email/password and disable public user signups. No OAuth configuration or third-party login is required.

From the repository root with the Supabase CLI installed:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
supabase functions deploy generate
```

In **Edge Functions → Secrets**, set these values. Keep them out of the repository.

| Secret | Value |
| --- | --- |
| ANTHROPIC_API_KEY | Standard key from the capped workspace |
| CLAUDE_MODEL | Exact Messages API model ID available in that workspace; choose a PDF-capable model for PDF uploads |
| SITE_ORIGIN | Exact Pages origin, e.g. https://jbakouny.github.io (no project path or trailing slash) |

The hosted function also reads Supabase's built-in SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY. Confirm they are available. The function verifies the access token against Supabase Auth using getUser and checks membership before calling Claude. The config disables the legacy gateway JWT verifier so newer signed user tokens work. Origin matching alone is never used for authorization.

## 3. Specify the login now or later

In **Authentication → Users → Add user → Create new user**, enter the email and a unique password; mark the email confirmed once you have verified the intended recipient. Share the password privately. In the SQL Editor grant access using the user's Supabase UUID:

```sql
insert into public.workroom_members(user_id) values ('USER_UUID')
on conflict do nothing;
```

To revoke, delete that UUID from workroom_members. Keep this table to one row for single-user access. Without a membership, the app denies access even with valid credentials.

## 4. Deploy the frontend to GitHub Pages

Use a standalone GitHub repository called **Claude-User** on a plan that supports Pages for its visibility. Source and frontend assets may be public. Never commit private documents, passwords or server secrets.

1. In repository **Settings → Pages**, set **Source** to **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions → Variables**, add **VITE_SUPABASE_URL** and **VITE_SUPABASE_PUBLISHABLE_KEY**. Use only the public project key here; Vite includes both values in the downloadable JavaScript.
3. Push this repository to the main branch or run **Publish Folio to GitHub Pages** from Actions. The workflow tests and builds the frontend and deploys only dist/. The successful deployment shows the actual site URL, usually https://OWNER.github.io/Claude-User/.
Until you supply the two public configuration values, Pages displays a setup screen with sign-in disabled. After changing the variables, run the Pages workflow again.

4. Sign in as the allowed user, create a project, upload a short source, set instructions and generate a draft. Confirm that the draft survives signing out and back in and the request appears under the correct Anthropic workspace. An authenticated non-member should be denied. Browser requests go to Supabase; an Anthropic key must never appear in browser storage, network requests or the generated dist/.

## Local development

Use Node 24, run npm ci, copy .env.example to .env.local, and enter the public Supabase values. Run npm run dev. For a separate development backend, set SITE_ORIGIN to the exact local development origin. Run npm test and npm run build to verify changes. Tests exercise the actual access policies in embedded Postgres and verify the Messages API payload without incurring charges. Deploying the static site alone does not configure billing, auth or the database.

[Supabase function authentication](https://supabase.com/docs/guides/functions/auth-headers) · [GitHub Pages Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
