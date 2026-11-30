---
name: recruit
description: Recruit one Pi Durable agent from a description and register it in the local Orca roster.
disable-model-invocation: true
---

Use the description following this command as the job for one new agent. If no job was supplied, ask what the agent should do and wait for the user's answer.

Choose a recognizable name and stable lowercase ID. Honor any name or ID the user supplied. Write reusable instructions in the user's language that describe the role, the work it should perform and what a good answer contains.

Call `create_durable_agent` once with the name, ID and instructions. The service creates the agent file and registers the agent in Orca. If the tool is unavailable or returns an error, tell the user what happened. If the ID is already taken, ask the user for a different ID.

On success, give the user the registered name, ID and exact agent file path returned by the tool. Put the path in inline code so Windows backslashes are preserved. They can select the agent in the Pi Durable panel in Orca and send a first message in its native chat.
