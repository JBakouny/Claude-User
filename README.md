# Claude JBakouny Portal

A private chat workspace for one invited collaborator, laid out like the Claude app. It was previously called Folio. GitHub Pages serves the interface. Supabase authenticates the user, stores their work, and calls the Anthropic Messages API. It is not an official Anthropic product.

## What the collaborator can do

- **Chats.** Type on the home screen to start a chat. Replies appear as they are written. Enter sends and Shift+Enter adds a line. On a phone, use the arrow button. Star, rename or delete a chat from its ⋯ menu.
- **Projects.** A project page holds its chats, memory, instructions and files. Every chat in the project uses its instructions and memory.
- **Pictures.** Add up to four per message with the picture button, or paste or drop them into the message box. They are resized in the browser and saved with the chat. The four newest are sent again with follow-up questions.
- **Web search.** On by default. Claude decides when and how often to search. The globe button turns it off until you open another chat. Sources appear as footnotes.
- **Files.** Add PDF, DOCX, Markdown or plain text, or paste text. Each file has its own conversation and instructions.
- **Search.** The sidebar search filters projects and chats by name.

## Memory

Each project has one memory, and personal chats share another. Projects do not see each other's memory. Open it from the project page, or from **Personal memory** in the account menu.

- Edit the notes by hand, or turn them off without deleting them.
- **Update from work** asks Claude to read up to 60 recent exchanges from chats, up to 60 about files, and the text files in that scope, then rewrite the notes. It makes one paid API request, and it only runs when you press it. PDFs are not read, but conversations about them are.

## Import from Claude

**Import from Claude** in the account menu reads the ZIP or JSON files from a claude.ai data export (Settings, then Privacy). The files are opened in the browser, and only the ticked items are saved.

- A project brings its description, instructions, text files and memory, plus any chats the export links to it.
- Chats become ordinary chats. If the export does not say which project a chat belongs to, choose one in the import window.
- Projects are matched by name and chats by ID, so importing twice does not create duplicates. Existing descriptions and instructions are kept.

Anthropic does not document the export format. The importer recognizes records by their shape and is tested with synthetic files.

## Create and download files

Select **Word document**, **Excel workbook** or **PDF / print** beside the message box. Describe the file you want, choose **Create**, then use the download or print button below the reply. Choose **Chat reply** for a normal conversation. The format choice stays active until you change it or switch conversations. Document modes add formatting instructions to the stored prompt and count towards its 8,000-character limit.

- **Footnotes** written by Claude become real Word footnotes that renumber themselves. In print and PDF they are listed at the end of the reply. Excel leaves them out.
- **Download Word** creates an editable A4 DOCX with headings, lists, tables, code and text emphasis. This creates a fresh document from the reply. It does not preserve an uploaded file's original layout or embed external images.
- **Download Excel** appears for Markdown tables. Each table becomes a worksheet with a frozen header and filters. Surrounding prose is omitted. Formula-like strings remain text.
- **Print / Save PDF** opens the browser print dialog for the selected reply. Select the PDF destination if supported by your browser.
- **Plain text** saves the visible text. **Download Markdown** and **Copy** keep the original Markdown.

These actions also work on saved replies. They run in your browser without another Claude request or a file conversion service. Only the selected reply is exported. Check for the output-limit warning before downloading a long document.

Deleting a project, chat or file asks for confirmation first and is permanent.

The app renders headings, lists, tables and code. DOCX imports extract plain text. PDFs are sent as native PDF inputs. Files are limited to 2 MiB, extracted text to 120,000 characters and individual outputs to 8,192 tokens. The chosen API model must support the inputs you intend to use. For long outputs request sections or ask Claude to continue.

## Privacy boundary

The only Anthropic endpoint in the code is `POST https://api.anthropic.com/v1/messages`. The function sends the current message and up to ten recent exchanges from the same conversation, within about 60,000 characters. A project chat also includes its project instructions and memory. A document conversation additionally includes the selected source and its document instructions. A personal chat includes the personal memory and no project or document content. **Update from work** sends the recent conversations and text files of one project, or the recent personal chats. Other projects, Supabase login email and password, and other documents are outside that payload. Anything you put into those inputs is shared with Anthropic for processing. Replies and sources are stored in your Supabase database. Project administrators can administer that database. Pictures from the current message and the four newest from those exchanges go along. With web search on, Claude also sends search queries based on the conversation to Anthropic's search tool.

There is no Claude.ai sign-in, personal-account connector, browser-session access, admin API, or upstream tool execution. Use a new standard inference key from a dedicated Claude Console workspace. Keep personal data out of this workspace. The app owner supplies the key only to Supabase. Users see their own rows through Postgres row-level security. The service-role key is used only inside the function for generation bookkeeping after the caller is verified. Signing in alone does not grant membership. Browser sessions use memory and refreshing requires a new sign-in.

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

After review, apply the new SQL migration first, deploy the updated `generate` function second, then publish the frontend. Merging into `main` automatically starts the Pages workflow. The new frontend cannot load without the `202612240001_memory.sql` migration, so do not merge before it is applied. The migration adds memories, chat import, starring, and chat and file deletion under the existing ownership and membership rules. It deletes no data. The updated function still accepts requests from the older frontend. Keep the existing Supabase project, login, and function secrets.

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
3. Push this repository to the main branch or run **Publish Claude JBakouny Portal to GitHub Pages** from Actions. The workflow tests and builds the frontend and deploys only dist/. The successful deployment shows the actual site URL, usually https://OWNER.github.io/Claude-User/.
Until you supply the two public configuration values, Pages displays a setup screen with sign-in disabled. After changing the variables, run the Pages workflow again.

4. Sign in as the allowed user, create a project, upload a short source, set instructions and generate a draft. Confirm that the draft survives signing out and back in and the request appears under the correct Anthropic workspace. An authenticated non-member should be denied. Browser requests go to Supabase; an Anthropic key must never appear in browser storage, network requests or the generated dist/.

### Keep the Supabase project awake

Supabase can pause a free project after a week with little database activity. The **Keep Supabase awake** workflow sends one small read-only query every Monday, Wednesday and Friday, and you can also run it from the Actions tab. In **Settings → Secrets and variables → Actions → Secrets**, add:

| Secret | Value |
| --- | --- |
| SUPABASE_URL | Project URL, the same value as the VITE_SUPABASE_URL variable |
| SUPABASE_ANON_KEY | Publishable (anon) key, the same value as VITE_SUPABASE_PUBLISHABLE_KEY. Never use the secret or service-role key |

The query is refused because signed-out visitors cannot read any table. That refusal comes from the database, so the run passes. The run fails if a secret is missing, the key is wrong, the project cannot be reached or the answer is anything else. GitHub turns off scheduled workflows in a public repository after 60 days without repository activity. To prevent that, each run also re-enables the workflow through GitHub's API with the token GitHub provides, so there is no extra secret to add and no commit is made. If the schedule ever stops, re-enable it in the Actions tab.

## Local development

Use Node 24, run npm ci, copy .env.example to .env.local, and enter the public Supabase values. Run npm run dev. For a separate development backend, set SITE_ORIGIN to the exact local development origin. Run npm test and npm run build to verify changes. Tests exercise the actual access policies in embedded Postgres and verify the Messages API payload without incurring charges. Deploying the static site alone does not configure billing, auth or the database.

[Supabase function authentication](https://supabase.com/docs/guides/functions/auth-headers) · [GitHub Pages Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
