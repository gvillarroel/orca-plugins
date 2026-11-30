---
name: delete-agent
description: Review and confirm the retirement of a local Pi Durable agent.
disable-model-invocation: true
---

Work in an ordinary Pi chat. Use the first argument as a registered agent ID. If missing, ask for the full command `/skill:delete-agent <id>`.

For `/skill:delete-agent <id>`, call `delete_durable_agent` with action `preview`. Show the exact name and ID. Explain that confirmation removes the agent from the roster, retires the ID and removes its active agent file. Existing Orca transcripts remain. Give the exact `confirmCommand` from the result in inline code for the user to send in a new message.

When the user issues `/skill:delete-agent <id> confirm`, call the same tool with action `confirm`. Report success only after the service confirms deletion. If the agent has an active conversation or evolution, report the reason and let the user retry after it finishes.
