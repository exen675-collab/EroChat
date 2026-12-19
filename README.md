# EroChat

EroChat is a browser app for AI roleplay chat with automatic image generation.

It connects:

- **OpenRouter** for text replies
- **ComfyUI** with standard presets or the bundled MOSS workflow for image generation

The Express backend provides:

- Username + password account creation
- Username + password login
- Session-based auth with cookies
- SQLite storage for users, sessions, and credits

## What it does

- Login-protected chat app
- Chat with custom characters
- Regenerate a reply and page back through earlier versions, or continue a reply that was cut off
- Generate an image for each AI response (optional toggle)
- Run standalone image-generation jobs and keep their history
- Assign uploaded or generated media as character thumbnails
- Import Character Card V2 JSON and PNG files (alternate greetings included), and export characters
  as V2 JSON
- Publish characters to a shared Character Browse catalog
- Search, sort, import, and chat with community characters
- Let administrators generate and publish new catalog characters with OpenRouter
- Save chats, characters, memories, settings, gallery, presets, and statistics in SQLite
- Keep app data separate per account and available across browsers
- Download a backup of an account's data and restore it later
- Per-user credits
- Works on desktop and mobile layouts

## Existing browser data

After updating and restarting the server, open the app in each browser/profile that holds existing data and sign in to its original account. The app automatically imports that account's `erochat_data_user_<id>` entry into SQLite before allowing edits. Existing localStorage entries are never removed or overwritten.

Each distinct local payload is also backed up verbatim in `user_state_imports`. Reopening the same browser does not repeat an already completed import. Data from another browser adds missing records; existing database values win conflicts, with the original local values retained in the backup. Authenticated users can retrieve their own original backups at `/api/user-state/backups`.

Saves are serialized and checked against a database revision to prevent stale tabs from overwriting newer changes. Failed saves show a retry button and an option to download unsaved data. Keep the page open until saving succeeds, or download the recovery file before reloading. Back up the full `data` directory to preserve both the database and media.

## Run with Docker (recommended)

```bash
docker compose up -d --build
```

Open:

- `http://localhost:20121/` (login/create account)
- `http://localhost:20121/app/` (chat app after login)

### Docker notes

- `docker-compose.yml` maps `20121:20121`
- User/session database files are persisted in `./data`
- Existing databases must already use the current schema; startup does not run historical schema upgrades
- Set a real `SESSION_SECRET` in production
- The first start creates an administrator account `admin` with password `admin`. Sign in and change
  it under **Settings > Account**. The server logs a warning at startup while either default is in use
- Set `COOKIE_SECURE=true` only when running behind HTTPS
- Set `ALLOW_SIGNUP=false` to stop new accounts from being created (for example on a server reachable
  from the internet, where every account can use the shared Grok provider). Existing accounts can
  still sign in, and administrators can add accounts under **Settings > Admin**
- Optional credit environment variable: `DEFAULT_USER_CREDITS` (default: 100)

## Run without Docker

### 1) Install dependencies

```bash
npm install
```

### 2) Build TypeScript

```bash
npm run build
```

### 3) Start server

```bash
npm start
```

Open:

- `http://localhost:20121/`

## Development with Docker and hot reload

Build the development image once and start both the Express and Vite watchers:

```bash
docker compose -f docker-compose.dev.yml up --build
```

Open `http://localhost:20121/`. Changes under `src/client/` are applied through Vite
HMR, while changes to the server automatically restart Express. The project and
`data/` directories are mounted into the container, so ordinary source changes do
not require `docker compose down` or another image build.

For later starts, when dependencies have not changed, use:

```bash
docker compose -f docker-compose.dev.yml up
```

Rebuild the development image after changing `package.json` or `package-lock.json`.
The original `docker-compose.yml` and `Dockerfile` remain the production setup.

## Development scripts

```bash
npm run dev
npm run lint
npm run lint:fix
npm run typecheck
npm run build
npm run format
npm run format:check
npm run test
npm run test:watch
```

- `dev` starts the Express watcher and Vite React client dev server
- `dev:server` starts Express with polling-based automatic restarts that also work with Docker bind mounts
- `dev:client` starts the Vite React client dev server
- `lint` checks the server, frontend modules, config files, and tests with ESLint
- `typecheck` runs TypeScript across the server, browser modules, and tests
- `build` compiles the server and bundles the React client into `dist/`
- `format` runs Prettier across the repo
- `test` runs the Vitest unit suite in JSDOM

## Setup in the app

### Text provider (OpenRouter)

1. Open **Settings** and select **Providers**.
2. Paste your OpenRouter API key.
3. Load the available models.
4. Select a model.

### Image provider (optional)

1. Start ComfyUI with CORS enabled for the EroChat origin. Set its URL in **Settings → Providers**.
2. In **Settings → Generation**, choose the scene prompt provider and model ID. An empty model uses the configured model for that provider. Automatic images make an extra text request after each complete reply. Disable them to generate only on demand.
3. For each new or regenerated chat image, the prompt model receives the target message, up to two previous messages, and the character name and appearance or description. It returns an English scene prompt. Existing images and older inline prompt blocks remain stored.
4. MOSS is the default for new chats unless a standard ComfyUI workflow is already configured. To use a standard preset, disable MOSS in Providers and select a checkpoint in **Create**. The standalone generator has its own workflow selector.

## Chats and memory

Use **New chat** beside a character to start a separate history. **Branch from here** copies the transcript through the selected message. The chat tree shows the parent and original message number. Existing characters start with their current history as chat 1.

Each chat holds up to 200 active messages. Sending requires two free slots. Choose **Compress memory** in the message tools, review the summary and accept it to archive the summarized messages. A single pass covers up to 200 of the oldest active messages. Archived messages and previous images remain available in the transcript.

## Characters

You can create multiple characters with their own:

- name and avatar;
- description and system prompt;
- separate conversation and memory state;
- optional uploaded, imported, or gallery-derived thumbnail.

The Characters view can also import Character Card V2 JSON and PNG files. **Export card** in a
character's editor downloads its profile as a Character Card V2 JSON file (no conversation, memories,
or user information). Importing that file into Wink restores the profile exactly.

Use **Publish** on a character to share its profile, prompt, greeting, and thumbnail in **Character
Browse**. Conversation history, memory snapshots, user information, and provider session data are
never included. Importing a community character creates an independent private copy in the current
user's browser library.

Administrators can also create catalog characters from **Character Browse**. Select any existing
characters that OpenRouter should avoid repeating (or select none for an empty catalog), choose a
text model, optionally add a creative brief, and click **Generate character**. Every creative field
from each selected profile, including its greeting and system prompt, is supplied as anti-repetition
context. Generation produces a complete editable draft; review its name, emoji avatar, description,
appearance, background, greeting, and system prompt before publishing it.
The selected model applies only to this generation and does not change the chat model.

The browser-stored OpenRouter key is forwarded to the server only for the generation request. It is
not persisted, returned, or logged by the server. Generated catalog characters do not include a
portrait, create generation history or a private browser copy, or consume app credits.

To set a generated thumbnail, create or select an image in the Gallery and choose **Use as thumbnail**.

## Project structure

```text
EroChat/
|-- src/
|   |-- server.ts             # runtime directories, database initialization, HTTP listener
|   |-- server/
|   |   |-- app.ts            # Express middleware, routes, static files, error handling
|   |   |-- config.ts         # environment settings and limits
|   |   |-- database.ts       # SQLite connection and query interface
|   |   |-- schema.ts         # schema migrations and default admin account
|   |   |-- characters.ts     # character validation and response mapping
|   |   |-- generator.ts      # job/asset validation, mapping, and asset lookup
|   |   |-- utils.ts          # shared JSON, integer, text, and ID helpers
|   |   |-- middleware/       # authentication, admin access, multipart uploads
|   |   |-- routes/           # auth, media, characters, providers, admin, generator
|   |   `-- services/         # media storage/import and provider response helpers
|   |-- character-card-import.ts
|   `-- client/
|       |-- main.tsx
|       |-- auth.ts
|       |-- config.ts
|       |-- chat-request.ts
|       |-- static-prompts.ts
|       |-- utils.ts
|       `-- modern/
|           |-- ModernApp.tsx
|           |-- useModernController.ts
|           |-- api.ts
|           |-- storage.ts
|           |-- types.ts
|           |-- character-thumbnails.ts
|           |-- message-format.ts
|           `-- modern.css
|-- tests/
|-- public/
|-- data/          # runtime databases and media; gitignored
|-- login.html
|-- index.html
|-- package.json
|-- vite.config.mjs
|-- vitest.config.mjs
`-- dist/         # generated by npm run build
```

## Privacy

- Login credentials are stored securely on the server (passwords hashed)
- Provider credentials are saved with account settings in the server database; protect access to the data directory and its backups
- Provider requests use the credentials saved in account settings
- App state is stored per user in `data/erochat.sqlite`; media files remain in `data/media`
- Persisted media and generator history are scoped to the authenticated server account

## Troubleshooting

- **No reply from AI** -> Check provider, API key, and selected model
- **No images** -> Check the selected provider URL, credentials, model, CORS/network access, and credits
- **Slow responses** -> Try a lighter model or lower generation settings

## Notes

- Intended for adults (18+)
- Use responsibly and follow provider/local rules
- MIT licensed

### Experimental ComfyUI MOSS workflow

Any signed-in user can turn on **Settings → Providers → ComfyUI MOSS workflow (experimental)**. Chat
reply images then run the bundled `src/client/modern/workflows/moss-image-base-dmd-8step.json`
workflow on ComfyUI at the configured ComfyUI URL (default `http://localhost:8188`). As with the
regular ComfyUI provider, the browser calls ComfyUI directly, so start it with CORS enabled for the
EroChat origin.

The workflow runs as saved: its models (`pornmasterMoss_v1.safetensors`,
`moss_image_base_8step_dmd_lora.safetensors`, `qwen3.5_9b_int8_convrot.safetensors`,
`flux2-vae_small.safetensors`), 1024×1024 size, 8 steps, CFG 1 and sampler. EroChat's presets, the
size, step, and LoRA settings are ignored. Each run uses a fresh random seed and a scene prompt from the separate text request. In **Create**, the MOSS workflow uses the prompt you enter directly.

### Experimental Grok subscription provider

Any **signed-in EroChat user** can select **Settings → Providers → Text provider → Grok subscription (experimental)**. Chat and text helpers then call the official Grok Build CLI on the machine running the EroChat server. No OpenRouter key is needed for these requests. Image generation and voice retain their existing providers.

1. Install [Grok Build](https://docs.x.ai/build/overview) on the server machine and run `grok login` as the same OS user that runs EroChat. Use your subscription login. Verify that a simple prompt works in the CLI.
2. Ensure `grok` is in the server's `PATH`, or set `EROCHAT_GROK_BIN` to its absolute executable path before starting EroChat.
3. Select the experimental provider and save settings. Leave the model blank for the CLI default, or enter a model ID available to your account (`grok models`).

The browser cannot launch a CLI installed on a different computer. With Docker, use the host bridge below to connect to Grok installed on your PC. The bridge uses the server owner's CLI configuration and login. All signed-in users can access it and share that account's usage allowance and the one-request-at-a-time limit. Use a dedicated OS account/Grok configuration if your usual CLI has custom hooks or integrations.

Each request supplies the current conversation (including memory) to a fresh CLI invocation in a temporary working directory. Built-in tools, web search and subagents are disabled; the CLI receives no `XAI_API_KEY` from the server environment. EroChat does not read or store Grok login tokens and does not fall back to an API provider on errors. CLI configuration can still affect the selected model and its billing, so use a subscription-backed model rather than a custom BYOK model.

This first version returns complete replies, not token streaming. It allows one request at a time, a 120-second timeout, and up to 512 KB of conversation text. OpenRouter sampling/reasoning settings do not apply. The temporary prompt is deleted afterward; Grok's own session retention and account policies still apply. Subscription allowances and content restrictions remain in effect; this is not unlimited or guaranteed cheaper usage. See [Grok headless integration](https://docs.x.ai/build/cli/headless-scripting) and [subscription usage limits](https://docs.x.ai/grok/faq#usage--limits).

#### Docker with Grok installed on your PC

Run these commands from the project folder **on your PC**, using the OS account already signed in to Grok:

```bash
npm run grok:bridge
```

Keep that terminal running. The bridge listens on port 20123 and automatically creates a private `.grok-bridge.env` file containing a random shared token. This file is excluded from Git and Docker builds. It reuses the token on subsequent starts. Grok login credentials stay on your PC.

In a second terminal, rebuild/restart EroChat with the bridge configuration:

```bash
docker compose --env-file .grok-bridge.env up -d --build
```

For the development container, add `-f docker-compose.dev.yml`. Both Compose files automatically load `.grok-bridge.env` when it exists, so ordinary `docker compose up -d` commands preserve the host connection. Running `npm run grok:bridge` again detects the existing authenticated bridge and exits successfully without starting a second instance. The Compose files map `host.docker.internal` to the Docker host, including on Linux.

Select **Grok subscription (experimental)** in EroChat. Every signed-in user can use the connection; the host bridge enforces the shared one-request limit. Its HTTP endpoint requires the token, which stays between the container and bridge and is never sent to the browser. It binds to `0.0.0.0` so Docker can reach it; do not forward port 20123 on your router. You can restrict the bind address with `EROCHAT_GROK_BRIDGE_HOST`. Restart `npm run grok:bridge` after rebooting the PC.

If EroChat reports that it cannot reach the bridge, check that the host process is running and your firewall allows connections from Docker to port 20123. `EROCHAT_GROK_BIN` can point to the local Grok executable when it is not on the host process's PATH. Without `EROCHAT_GROK_BRIDGE_URL`, EroChat continues to run Grok directly on the server.
