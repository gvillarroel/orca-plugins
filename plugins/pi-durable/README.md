# Pi Durable for Orca

**Pi Durable** adds an English agent roster to Orca. Select a locally managed agent to open its native **Pi Chat** tab in the current workspace. Its stable ID, instructions, model and conversation live in the local Pi Durable service. **Details** opens the saved history and profile in the sidebar.

![The recruited Harbor Watch agent answers two messages in its native Orca chat while the roster lists its name and ID](../../docs/pi-durable/recruit-chat.png)

## Install Pi Durable

On Windows, use Orca Desktop 1.4.278 or later with Git and Node.js 24 with npm. The native Pi integration was tested with Pi Coding Agent 1.4.0.

1. In your usual Orca profile, open **Settings → Plugins → … → Catalog sources…**. Add `https://github.com/gvillarroel/orca-plugins.git` with Git ref `main`. Find **Pi Durable** by **gvillarroel**, select **Review & install**, review its workspace and agent permissions, then select **Install & enable**.
2. Open its sidebar panel in a local workspace and click **Set up local Pi**. It verifies the release selected by Orca, registers the Pi extension and starts the local service. A prior 0.3.0 service must be stopped once with **Ctrl+C** in the terminal that started it. You can use the setup button again after restarting Windows. [Windows installation and manual fallback (Spanish)](../../docs/instalacion.md)
3. In regular Pi, check that the model you want can answer. Use `/login` for a provider that requires credentials. Use `/model` and **Ctrl+S** to save a default model. The new `pi` profile routes through this configuration, including Pi OAuth and custom providers. The chat runs in the selected Orca workspace. [Pi model configuration](https://github.com/earendil-works/pi/blob/v1.4.0/packages/coding-agent/docs/models.md)

### Recruit with Pi

Open a fresh, ordinary Pi chat in Orca or in the Pi CLI. Type the whole skill command followed by a description.

```text
/skill:recruit Create a museum guide named Aurora Curator with ID aurora-curator. Check the inventory before giving an exhibit location.
```

Pi writes reusable instructions, registers the agent and reports its ID and the absolute path of its definition. With the default service directory the example creates `~/.pi-durable-orca/agents/aurora-curator/agent.json`. The file contains the name, model, instructions, active script and revision. Use **Details → Edit** or **Details → Evolve** for managed changes. [Recruit skill](../../integrations/pi-durable-provider/skills/recruit/SKILL.md)

Open **Pi Durable → Agents**. The roster updates automatically while it is visible. Select **Aurora Curator** to open its own native chat. To see a follow-up work, give the agent a fact, then ask it to recall that fact in a second message. The first chat is where you recruited it. The named tab is where you talk to it.

Recruitment uses the model in the Pi chat where you enter the command. The agent's native chat loads that workspace's Pi instructions, skills, extensions and tools. Script evolution runs a separate author with the service user's Pi configuration. These actions can consume model quota.

### Return to an agent

The roster lists the agent’s display name and ID. The first selection creates a native tab for that agent in the current workspace. Selecting the same agent again identifies its existing conversation. Click its named tab or reopen it from Orca’s **Session History**. Orca can restore the tab after a restart.

Use **Details → Edit** to change the name, instructions or backing model while retaining the ID and saved turns. **Details** also shows messages from the native tab and earlier sidebar conversations. The Orca tab displays the exchanges recorded in that native session. This matters when opening an existing agent in native chat for the first time or when working in another workspace.

### Upgrade an existing installation

Update Pi Durable under **Settings → Plugins**. On Windows, open the panel and select **Set up local Pi** to align the local service and extension with the catalog. Keep your existing SQLite database. Existing agents retain their model. To migrate an agent to your Pi setup, finish any active turn and select `pi` under **Details → Edit**. Reopen the native chat for the new selection. [Installation and upgrade](../../docs/instalacion.md)

### Evolve a local agent

1. Open the agent's **Details → Evolve**. Enter the new requirement. For an offline example, choose the **demo** builder and enter `When I say "status", reply "ready"`.
2. Optionally expand **Add an example**. Enter `status` as the message and `ready` as the expected reply. Click **Generate proposal**. You can leave the panel and return to the pending request.
3. Inspect **Proposed script** and **Passed checks**. A separate Pi Durable conversation writes the agent's JavaScript function. The service runs the proposed code with your example, the author's examples, saved checks and unrelated control messages. A failed proposal leaves the active revision in place.
4. Click **Apply change**. Send `status` in the agent's existing native Pi Chat tab. You should receive `ready`. The selected agent keeps its ID and conversation. SQLite stores the active script and its checks across restarts.
5. To undo the most recent application, expand **Active script** and click **Restore previous script**. New messages use the restored behavior. Replies already in the transcript keep their original text.

The builder model can differ from the agent's chat model. The offline builder supports exact-phrase replies in English and Spanish and a word-count command such as `Add a /words command that counts words.` For other requirements, select `pi` to use your configured Pi model or select an available service model. That provider receives the requirement, the current function and the examples, and may charge for generation. The author's conversation is separate from the target agent's chat history.

Each script implements `respond(text)`. It can return a reply or return `null` to pass the message to the agent's normal model and tools. The local service evaluates the script in an isolated QuickJS interpreter with time and memory limits. Requirements must be implementable from the input text. Filesystem operations, network requests and package installation are outside this interface. Messages with images follow the native model path.

![Wordsmith in Orca showing its original echo, a word count of 3 after applying the change, and a fresh count of 4 after restarting. The active JavaScript is visible alongside the chat.](../../docs/pi-durable/evolution/03-evolved-native-chat.png)

The desktop run started with the original agent and verified the proposal before applying it. [Original chat](../../docs/pi-durable/evolution/01-before-evolution.png) · [Verified proposal](../../docs/pi-durable/evolution/02-verified-proposal.png)

### Delete a local agent

Open **Details → Edit → Delete agent…**, verify the name and stable ID, then confirm **Delete agent**. Wait for any active conversation turn or evolution to finish first. The agent disappears from the roster and its old tabs stop accepting messages. Its ID stays reserved so a saved tab cannot accidentally reach another agent. Deletion retires the profile. Existing records remain in Pi Durable's SQLite log and in Orca's session transcripts. External agents are managed by the service that registered them. [Deletion confirmation](../../docs/pi-durable/evolution/04-delete-confirmation.png) · [Surviving agent and its conversation](../../docs/pi-durable/evolution/05-control-after-deletion.png)

### Choose a model

| Model in the agent profile | Setup on the machine running the service |
| --- | --- |
| `pi` | Agents recruited with the skill use your configured Pi model. Pi handles authentication, tools, images and streaming in the workspace. |
| `demo` | Local text echo. Works offline. |
| `openai/gpt-4.1-mini` | Set `OPENAI_API_KEY` before starting the service. |
| `anthropic/claude-sonnet-4-6` | Set `ANTHROPIC_API_KEY` before starting the service. |

The two service-managed API models appear when the service has their corresponding key. Restart the service and click **Refresh** after setting a key. The provider checks credentials and model access on the first request. A remote model receives the conversation, supported attachments, and the workspace instructions, tool definitions and tool results used in that native turn.

### Native chat controls

Orca owns the composer and the native Pi session. In `pi` mode, Pi runs the model, tools, streaming and extensions. The workspace's `AGENTS.md`, skills, custom tools and images on a vision model use normal Pi dispatch. Set a physical default model. Pi's virtual model routing accepts a physical destination. Extension interfaces requiring a terminal renderer depend on what Orca exposes in its chat client.

Pi's session file holds the full tool transcript and attachments. The local SQLite service keeps the user turn and final public answer, up to 32,000 characters per field, using an image marker for attachments. Reopening the same Pi session restores its rich history. A fresh tab for the same agent receives up to 16 recent durable messages within its context budget. A running native model or tool stops when its Pi process stops. Reopen the Pi session to reconcile a saved answer and check tool results before repeating a side effect.

With a service-managed API profile, the service can request a tool offered by the current Pi session. Pi executes the tool in Orca’s workspace and displays the usual tool card. The service waits for its result before continuing the same turn. For example, ask it to read a file and report a value that only appears in that file. Use `@` in the composer to select a workspace file by name.

![Orca’s native Read tool card expanded to show the file contents and the agent’s answer](../../docs/pi-durable/native-tool.png)

The screenshot comes from an end-to-end Windows test with the released Orca and Pi binaries. The file and its contents were real. A local test double supplied the model’s tool request and generated its final answer from the returned file contents. No paid model call was needed.

For service-managed profiles, **Stop** ends Pi’s wait and asks the service to cancel that specific request. If the service cannot confirm cancellation, check **Details** for the final outcome. After an interrupted tool handoff, check the native tool history before starting another action.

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

The registry resolves `configPath` relative to the connections file. The service must implement the Pi Durable v1 local console API at `127.0.0.1` and keep its `console-token` in its own state directory. Click **Refresh**. Entries appear as `external:team/reviewer` and open in the sidebar. Their source service owns profile edits, storage and availability. External-only setups can skip the local service and the Pi provider.

## Storage and troubleshooting

- **Native chat setup.** With the local service running and at least one agent recruited, run `pi --list-models pi-durable`. Look for the exact agent ID. If it is missing, run **Set up local Pi** in the roster or register the companion in Pi’s active configuration and check that Orca launches that installation of Pi. The panel displays the launch error and provides access to the durable conversation.
- **Local service.** The default address is `127.0.0.1:47896`. If the port is in use, check whether the service is already running. Stored data is in `~/.pi-durable-orca/`. To back it up, stop the service and copy that directory. Keep `connection.json` private. It contains a local access token.
- **Interrupted delivery.** Retrying an unacknowledged create or send reuses the original request ID. The service deduplicates retries even after reopening SQLite.
- **Long conversations.** The sidebar shows a bounded preview and indicates when it is partial. The service retains the full history. A native reply is read from its exact submission, independently of the sidebar’s display limit.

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
