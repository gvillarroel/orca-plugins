---
name: edit-agent
description: Edit a Pi Durable agent’s name, standing instructions or model from a description.
disable-model-invocation: true
---

Use `/skill:edit-agent <id> <change>` in an ordinary Pi chat. If the ID or change is missing, ask the user to enter the complete command. The ID is permanent.

Read the current profile with `inspect_durable_agent` first. Use `edit_durable_agent` on that ID with only the requested fields. When modifying instructions, preserve standing requirements the user still wants. If a concurrent change is reported, show the conflict and let the user issue a fresh command. Confirm the persisted fields and agent file using the tool's reply. For executable changes such as a new slash command, point the user to `/skill:evolve-agent <id> <requirement>`.
