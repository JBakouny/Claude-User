# Claude-User · Folio

A private document drafting workspace for one invited collaborator. GitHub Pages serves the interface. Supabase authenticates the user, stores their work, and calls the Anthropic Messages API. The collaborator signs in with the login you create.

## What the collaborator can do

After signing in, send a message from **Personal chats** immediately. Use **New chat** to start a separate conversation. The first message gives the chat its sidebar title. Reopen it to see the full transcript and continue. Enter inserts a new line; Ctrl+Enter or ⌘+Enter sends.

Create a project with a name, description and shared instructions. Open it to start a chat with those instructions, resume a project chat, or select one of its documents. A project description is for people navigating the workspace. Selecting a document opens its dedicated conversation. Choose **No document** or **New chat** for a fresh project conversation. Documents support PDF, DOCX, Markdown, plain text, pasted sources and blank drafts. Each document has its own instructions.

## Create and download files

Select **Word document**, **Excel workbook** or **PDF / print** beside the message box. Describe the file you want, choose **Create**, then use the download or print button below the reply. Choose **Chat reply** for a normal conversation. The format choice stays active until you change it or switch conversations. Document modes add formatting instructions to the stored prompt and count towards its 8,000-character limit.

- **Download Word** creates an editable A4 DOCX with headings, lists, tables, code and text emphasis. This creates a fresh document from the reply. It does not preserve an uploaded file's original layout or embed external images.
- **Download Excel** appears for Markdown tables. Each table becomes a worksheet with a frozen header and filters. Surrounding prose is omitted. Formula-like strings remain text.
- **Print / Save PDF** opens the browser print dialog for the selected reply. Select the PDF destination if supported by your browser.
- **Plain text** saves the visible text. **Download Markdown** and **Copy** keep the original Markdown.

These actions also work on saved replies. They run in your browser without another Claude request or a file conversion service. Only the selected reply is exported. Check for the output-limit warning before downloading a long document.

**Project settings** lets the owner edit the description, rename the project, change its instructions or delete it. Deletion requires a separate confirmation naming the project and permanently removes its chats, documents and replies. Cancel or Escape dismisses the confirmation.

The app renders headings, lists, tables and code. DOCX imports extract plain text. PDFs are sent as native PDF inputs. Files are limited to 2 MiB, extracted text to 120,000 characters and individual outputs to 8,192 tokens. The chosen API model must support the inputs you intend to use. For long outputs request sections or ask Claude to continue.

## Privacy boundary

The only Anthropic endpoint in the code is `POST https://api.anthropic.com/v1/messages`. The function sends the current message and up to three recent successful or truncated exchanges from the same conversation. A project chat also includes its project instructions. A document conversation additionally includes the selected source and its document instructions. A personal chat sends no project or document content. Other projects, Supabase login email and password, and other documents are outside that payload. Anything you put into those inputs is shared with Anthropic for processing. Replies and sources are stored in your Supabase database. Project administrators can administer that database.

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

### Updating an existing deployment

After review, apply the new SQL migration first, deploy the updated `generate` function second, then publish the frontend. Merging into `main` automatically starts the Pages workflow. Existing clients can still send `document_id`. The migration creates chat storage, permits turns to belong to a chat or document, and grants project deletion under the existing ownership and membership policy. It contains no deletes or data backfill. Keep the existing Supabase project, login, and function secrets.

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
