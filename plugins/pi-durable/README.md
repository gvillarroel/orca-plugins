# Pi Durable for Orca

**Pi Durable** adds an English agent roster to Orca. Select a locally managed agent to open its native **Pi Chat** tab in the current workspace. Its stable ID, instructions, model and conversation live in the local Pi Durable service. Use the lifecycle skills in a regular Pi chat to change the agent or read its saved history.

![The recruited Harbor Watch agent answers two messages in its native Orca chat while the roster lists its name and ID](../../docs/pi-durable/recruit-chat.png)

## Install Pi Durable

On Windows, use Orca Desktop 1.4.278 or later with Git and Node.js 24 with npm. The native Pi integration was tested with Pi Coding Agent 1.4.0.

1. In your usual Orca profile, open **Settings → Plugins → … → Catalog sources…**. Add `https://github.com/gvillarroel/orca-plugins.git` with Git ref `main`. Find **Pi Durable** by **gvillarroel**, select **Review & install**, review its workspace and agent permissions, then select **Install & enable**.
2. Open the Orca command palette, search for **Set up local Pi**, and run **Pi Durable: Set up local Pi**. It verifies the release selected by Orca, registers the Pi extension and starts the local service. A prior 0.3.0 service must be stopped once with **Ctrl+C** in the terminal that started it. You can run this palette command again after restarting Windows. [Windows installation and manual fallback (Spanish)](../../docs/instalacion.md)
3. In regular Pi, check that the model you want can answer. Use `/login` for a provider that requires credentials. Use `/model` and **Ctrl+S** to save a default model. The new `pi` profile routes through this configuration, including Pi OAuth and custom providers. The chat runs in the selected Orca workspace. [Pi model configuration](https://github.com/earendil-works/pi/blob/v1.4.0/packages/coding-agent/docs/models.md)

### Recruit with Pi

Open a fresh, ordinary Pi chat in Orca or in the Pi CLI. Type the whole skill command followed by a description.

```text
/skill:recruit Create a museum guide named Aurora Curator with ID aurora-curator. Check the inventory before giving an exhibit location.
```

Pi writes reusable instructions, registers the agent and reports its ID and the absolute path of its definition. With the default service directory the example creates `~/.pi-durable-orca/agents/aurora-curator/agent.json`. The file contains the name, model, instructions, active script and revision. Use the edit and evolution skills below to update it. [Recruit skill](../../integrations/pi-durable-provider/skills/recruit/SKILL.md)

Open **Pi Durable → Agents**. The roster updates automatically while it is visible. Select **Aurora Curator** to open its own native chat. To see a follow-up work, give the agent a fact, then ask it to recall that fact in a second message. The first chat is where you recruited it. The named tab is where you talk to it.

Recruitment uses the model in the Pi chat where you enter the command. The agent's native chat loads that workspace's Pi instructions, skills, extensions and tools. Script evolution runs a separate author with the service user's Pi configuration. These actions can consume model quota.

### Return to an agent

The roster lists the agent’s display name and ID. The first selection creates a native tab for that agent in the current workspace. Selecting the same agent again identifies its existing conversation. Click its named tab or reopen it from Orca’s **Session History**. Orca can restore the tab after a restart.

Use `/skill:inspect-agent aurora-curator` in your regular Pi chat for the saved profile, recent durable conversation and script state. The named Orca tab displays the transcript of its particular Pi session.

### Upgrade an existing installation

In **Settings → Plugins**, update Pi Durable. On Windows run **Pi Durable: Set up local Pi** in the command palette to update the service and the Pi package. Open a fresh regular Pi chat to load the skills. Existing agents retain their ID, model and saved data. [Installation and upgrade](../../docs/instalacion.md)

### Edit a local agent

Send `/skill:edit-agent aurora-curator Rename it to Aurora Guide and keep the existing instructions.` You can also change its standing instructions or select an available model. Inspect the result with `/skill:inspect-agent aurora-curator`. After changing a model, reopen its native chat to use the new selection.

### Evolve a local agent

1. In your regular Pi chat, send `/skill:evolve-agent aurora-curator Add /caps to return its argument in uppercase. For example, /caps blue returns BLUE.` The author reads the current script and proposes a change. The service checks the candidate before making it available.
2. Send `/skill:evolve-agent aurora-curator status` to review the proposed code and its checks. Pi gives you an apply command containing the proposal token. Send that command in a new message to promote the reviewed script.
3. In the agent's own chat, try `/caps navy`. Open its `agent.json` to see the new script and revision. To restore the preceding script, send `/skill:evolve-agent aurora-curator rollback <active-revision>` in the management chat, substituting the revision reported by Pi.

The active JavaScript function `respond(text)` can return an answer or return `null` to pass the message to the agent's usual model and tools. The service evaluates it in QuickJS with time and memory limits. File reads and other workspace operations run through the agent's Pi tools. [Reproducible lifecycle scenario](../../docs/pi-durable/escenarios.md)

### Delete a local agent

Send `/skill:delete-agent aurora-curator` to see the target. Send `/skill:delete-agent aurora-curator confirm` to retire it. Its file is removed, its row disappears from Orca, and restored tabs can no longer send messages to it. Its ID stays reserved and previous transcripts are retained. Wait for any active chat turn or evolution to finish before deletion. Manage external agents through the service that owns them.

### Choose a model

| Model in the agent profile | Setup on the machine running the service |
| --- | --- |
| `pi` | Agents recruited with the skill use your configured Pi model. Pi handles authentication, tools, images and streaming in the workspace. |
| `demo` | Local text echo. Works offline. |
| `openai/gpt-4.1-mini` | Set `OPENAI_API_KEY` before starting the service. |
| `anthropic/claude-sonnet-4-6` | Set `ANTHROPIC_API_KEY` before starting the service. |

The two service-managed API models appear when the service has their corresponding key. Restart the service after setting a key. The provider checks credentials and model access on the first request. A remote model receives the conversation, supported attachments, and the workspace instructions, tool definitions and tool results used in that native turn.

### Native chat controls

Orca owns the composer and the native Pi session. In `pi` mode, Pi runs the model, tools, streaming and extensions. The workspace's `AGENTS.md`, skills, custom tools and images on a vision model use normal Pi dispatch. Set a physical default model. Pi's virtual model routing accepts a physical destination. Extension interfaces requiring a terminal renderer depend on what Orca exposes in its chat client.

Pi's session file holds the full tool transcript and attachments. The local SQLite service keeps the user turn and final public answer, up to 32,000 characters per field, using an image marker for attachments. Reopening the same Pi session restores its rich history. A fresh tab for the same agent receives up to 16 recent durable messages within its context budget. A running native model or tool stops when its Pi process stops. Reopen the Pi session to reconcile a saved answer and check tool results before repeating a side effect.

With a service-managed API profile, the service can request a tool offered by the current Pi session. Pi executes the tool in Orca’s workspace and displays the usual tool card. The service waits for its result before continuing the same turn. For example, ask it to read a file and report a value that only appears in that file. Use `@` in the composer to select a workspace file by name.

![Orca’s native Read tool card expanded to show the file contents and the agent’s answer](../../docs/pi-durable/native-tool.png)

The screenshot comes from an end-to-end Windows test with the released Orca and Pi binaries. The file and its contents were real. A local test double supplied the model’s tool request and generated its final answer from the returned file contents. No paid model call was needed.

For service-managed profiles, **Stop** ends Pi’s wait and asks the service to cancel that specific request. If the service cannot confirm cancellation, use `/skill:inspect-agent <id>` for the final outcome. After an interrupted tool handoff, check the native tool history before starting another action.

A Pi session fork has its own Orca transcript and still talks to the agent ID selected as its model. Use a new agent ID for a separate durable history. In native `pi` mode, auxiliary requests route to the configured physical model and stay out of the durable transcript. Profiles that forward requests to service-managed models require a separate model for those operations. If the attachment picker still reflects the previous model after editing a profile, reopen the native tab. [Orca’s native launch options](https://github.com/stablyai/orca/blob/v1.4.278/src/cli/specs/agent-launch.ts) · [Pi’s custom providers](https://github.com/earendil-works/pi/blob/v1.4.0/packages/coding-agent/docs/custom-provider.md)

### Connect an existing external service

In **Settings → Plugins → Pi Durable**, set **External registry** to the absolute path of a local `durable-agents.json`. For example:

```json
{
  "version": 1,
  "services": [
    { "id": "team", "name": "My team", "configPath": "../service/config.json" }
  ]
}
```

The registry resolves `configPath` relative to the connections file. The service must implement the Pi Durable v1 local console API at `127.0.0.1` and keep its `console-token` in its own state directory. The roster refreshes automatically. Entries appear as `external:team/reviewer` and open in the sidebar. Their source service owns profile edits, storage and availability. External-only setups can skip the local service and the Pi provider.

## Storage and troubleshooting

- **Native chat setup.** With the local service running and at least one agent recruited, run `pi --list-models pi-durable`. Look for the exact agent ID. If it is missing, run **Pi Durable: Set up local Pi** from Orca’s command palette or register the companion in Pi’s active configuration and check that Orca launches that installation of Pi. A failed launch leaves you in the roster with the error and a retry path.
- **Local service.** The default address is `127.0.0.1:47896`. If the port is in use, check whether the service is already running. Stored data is in `~/.pi-durable-orca/`. To back it up, stop the service and copy that directory. Keep `connection.json` private. It contains a local access token.
- **Interrupted delivery.** Retrying an unacknowledged create or send reuses the original request ID. The service deduplicates retries even after reopening SQLite.
- **Long conversations.** The inspection skill returns recent messages within a bounded preview. The service retains the full history. A native reply is read from its exact submission, independently of the sidebar’s display limit.

The persistence and retry behavior were inspired by the durable-pi reference. Its device/session API differs from the local console API used by the external-registry integration. [durable-pi API](https://github.com/disler/durable-pi/blob/37165c619573dbaf425463038bbffecfe576beec/apps/dpi-backend/API.md)

## Development

After `npm ci` in `runtime/`, run these checks from the repository root:

```sh
npm --prefix runtime test
node --test tests/*.test.mjs
python tests/panel_browser.py
orca plugin validate plugins/pi-durable
orca plugin check plugins/pi-durable
orca plugin validate orca-catalog.json
```

The browser test requires Python, Playwright and Chromium. Set `PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome. To load a development copy, run `orca plugin dev load plugins/pi-durable` and follow Orca’s permission review. The development ID is `local.pi-durable` and the catalog ID is `gvillarroel.pi-durable`.

Each plugin lives under `plugins/<id>/`. After committing a plugin release, run `orca plugin release-entry plugins/<id>` and add the version, commit and content hash to the root catalog. [Orca plugin authoring](https://github.com/stablyai/orca/blob/v1.4.278/docs/reference/plugin-authoring.md) · [MIT license](../../LICENSE)
