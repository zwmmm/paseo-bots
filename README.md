<img src="assets/icon.png" width="80" height="80" alt="Paseo Bots icon">

# Paseo Bots

Add personal bots to the default Paseo sidebar. Each bot has a native Agent chat, its own role and memory, private Skills, and recurring tasks. Bots on the same host can delegate work to one another.

![Paseo Bots adds a dedicated Bot section to the Paseo sidebar, with long-term memory, private Skills, and recurring tasks.](assets/paseo-bots-promo.png)

## Features

- **Sidebar and native chat.** Select a bot to open or resume its Paseo chat. Bot sessions are grouped in the Bot section of the sidebar, where you can see running, waiting, and unread states.
- **Profiles and hosts.** Start with Ally or create additional bots from the sidebar or in chat. Set a name, avatar, color, role instructions, and an optional delegation note. Manage bots on connected hosts where Paseo Bots is installed. Each host owns its bot data.
- **Advanced configuration.** In a bot's Profile tab, choose a provider, model, thinking level, permission mode, and any options the provider supports on that host. New bot chats and delegated sessions use the bot's saved configuration.
- **Task delegation.** Start a message with `@Bot Name` followed by a task, or ask a bot to find a specialist. A bot's delegation note helps other bots decide when to choose it. You can also mention bots whose notes are blank. Each task runs in a separate native subagent session on the same host and returns its first result to the chat that started it. Open the Subagents panel to inspect the task, or ask the originating bot for its status.
- **Long-term memory.** Ask a bot to remember, update, or forget information. Search and filter memories, edit their details, pin important items, and archive or restore entries in settings. Memory can be disabled per bot, and automatic extraction can be disabled for the host.
- **Private Skills.** Save reusable workflows in chat or edit them in settings. Enable, disable, restore, or delete Skills. Import from a public GitHub repository, skills.sh, or a folder on the bot's host.
- **Schedules.** Create, edit, pause, resume, or run a recurring task from chat or settings. New Paseo Heartbeats run a separate Agent and post results back to the bot's chat. The editor starts with the bot's model settings. Each schedule saves its own settings and permission mode. The host needs to be online when it runs.
- **Chat review.** Confirm bot creation and profile proposals where they appear in chat. Review Skill and schedule changes according to the host's approval settings. Skill edits show a text diff. Schedule creation and permission changes requested in chat always require confirmation.
- **Appearance and language.** The sidebar and dialogs follow Paseo's theme and support English and Simplified Chinese. On desktop, hover over a bot or focus its settings button. On touch layouts the settings button stays visible.

## Try it

- “Create a research bot that checks release drafts for missing details.”
- “@Research Assistant Review this release note and return a short checklist.”
- “Remember that I prefer short handoffs with open questions at the end.”
- “Save this review workflow as a private Skill.”
- “Every Monday at 09:00, summarize the open launch decisions and send the result here.”

## Screenshots

### Sidebar and chat

![Paseo desktop showing the Bot sidebar and a delegated result in the originating chat](assets/screenshots/sidebar-and-chat.png)

### Delegation

![A delegated Research Assistant task in Paseo's native Subagents panel](assets/screenshots/bot-delegation.png)

### Bot settings

![The expanded two-column advanced configuration in the Bot Profile tab](assets/screenshots/bot-advanced.png)

[Profile](assets/screenshots/bot-profile.png) · [Memory](assets/screenshots/bot-memory.png) · [Skills](assets/screenshots/bot-skills.png) · [Schedules](assets/screenshots/bot-schedules.png)

## Install

Enable plugins on the Paseo host, then install **Paseo Bots** from the plugin catalog. Chat-based management and delegation require Paseo tools in the agent session. Enable **Inject Paseo tools into agents** under the host's **Tools & prompts** settings if needed.

## Event tasks

Open **Bot settings → Tasks → Event tasks**. Choose a generic Webhook, a GitHub PR or issue opening, or the end of a turn in the Bot's current chat. Each match starts a separate Agent using the saved instructions, model and permissions. The Bot's chat receives the status and a link to the run or its permission settings.

For remote senders, forward `/bot-events/` on your HTTPS reverse proxy to the loopback address shown in **Connection settings**. The listener keeps its port across restarts. Set `PASEO_BOT_EVENTS_PUBLIC_URL` in the daemon's environment to show the public HTTPS origin in copyable URLs. Keep the daemon running to receive events. Copy the signing secret or Bearer token from the task's connection settings.

- **GitHub** — Add the task's Payload URL and Secret in the repository's Webhooks settings. Choose `application/json` and select **Pull requests** or **Issues** for the task. Open a new PR or issue to verify delivery. Each run receives the event type and the GitHub URL of the newly opened item in addition to the task instructions.
- **Generic Webhook** — Send a POST with `Authorization: Bearer <token>`. Send an `Idempotency-Key` and reuse it for retries of the same delivery.

## Local development

Use Node.js 22 and a Paseo host running version 0.19.1 or later. Run these commands from the repository root on that host.

```sh
npm ci
npm run typecheck
npm test
paseo plugin install "$PWD"
```

The runtime ID is `personal-assistants`. Reload a local installation with `paseo plugin reload personal-assistants`.

## License

[MIT](LICENSE)
