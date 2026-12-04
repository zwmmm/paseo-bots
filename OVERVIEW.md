# Paseo Bots

Paseo Bots adds personal bots to the default sidebar. Open or resume a native Agent chat, then use each bot's own role instructions, long-term memory, private Skills, and recurring tasks. The sidebar shows running, waiting, and unread states. Bot settings follow Paseo's theme and support English and Simplified Chinese.

Rename the built-in Ally bot, create more bots, and manage bots on connected hosts that have the plugin installed. Bot data stays on the owning host. Profile settings include the avatar, color, role, optional delegation note, and a collapsible area for the provider, model, thinking level, permission mode, and provider options. The choices come from the bot's host. New bot sessions use the saved settings.

Paste a public OpenBot Agent detail URL or an Octop expert ZIP URL into your Bot chat and ask to import it. The Bot adapts the role and private Skills for Paseo and proposes a new Bot for review. Confirm the card to save the Bot, and select any configured schedules you want to enable.

Start a message with `@Bot Name` and a task to delegate it to another bot on the same host. A bot can also look for a specialist by reading current delegation notes. Bots with an empty note can still receive direct mentions. Each task opens as a separate native subagent with the target bot's role, memory, private Skills, and runtime settings. Its first result returns to the original chat. Open the Subagents panel to see the task and respond to its permission requests.

Paseo Bots requires Paseo 0.17.5 or later and npm on the host to fetch locked dependencies. Chat-based management and delegation require Paseo tools to be enabled in the agent session. Remote Skill imports require Git and outbound access to GitHub. Installed bots, settings, task histories, and private files belong to their respective hosts.

Manage memories, Skills, and schedules from chat or the bot's settings. Search, pin, edit, archive, or restore saved memories. Turn off memory per bot or disable automatic extraction in Chat approvals. Skill drafts show changes for review, and Skills can be imported from public GitHub repositories, skills.sh, or a folder on the host. Chat approvals control when Skill and schedule edits need confirmation. Chat proposals for bot profile changes, new schedules, or schedule permission changes always require confirmation.

New schedules use Paseo Heartbeats to start a separate Agent and return results to the bot's chat. The schedule form starts with the bot's provider, model, and thinking level. Every schedule saves its own model settings and a permission mode when the provider offers one. Full-access modes allow actions without additional approval. A scheduled run that requests approval ends and reports it in chat. The host must be online at the scheduled time. Paseo 0.17.5 may show schedules for older background bot sessions under Ended even while the daemon continues to run them. You can manage those schedules from the bot's settings.

## Event tasks

In **Bot settings → Tasks → Event tasks**, choose a generic webhook, a newly opened GitHub pull request or issue, or the end of a turn in the Bot's chat. Each match starts a separate Agent with the task's saved instructions, model, and permission mode where available. The Bot's chat receives the result or a notice if the run ends because it needs approval. Creating or editing an event task from chat requires confirmation.

The inbound webhook listener binds only to `127.0.0.1`. Remote senders need an HTTPS reverse proxy that forwards `/bot-events/` to the loopback address shown in the task's connection settings. Generic webhook requests use the task's Bearer token. GitHub deliveries are verified with the task's signing secret. GitHub runs add the event type and the opened item's URL to the saved instructions. The Paseo host must be running to receive deliveries.

The plugin stores bot profiles, memory, Skills, and task records on the daemon. Role instructions and relevant memory summaries go into the agent prompt. Chat, delegated tasks, and tool results go to their configured providers. Automatic extraction is enabled by default and sends up to 2,000 characters each of user and assistant text, plus relevant saved summaries, to the first available provider with a usable model. That provider can differ from the bot's chat provider.
