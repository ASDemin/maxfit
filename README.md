# MaxFit - a training log that keeps itself

You train without a coach. The plan lives in your head, the log gets
abandoned around week two, progress is "I think there's some." MaxFit
closes that gap: a Telegram bot collects your reports and meal photos,
an AI agent reconciles the facts every evening and fixes the plan, and
the next morning the workout lands in your phone with weights attached.
Skip a day - the rest of the week gets rebuilt around your goal instead
of being "made up."

Food is a separate loop. A menu builder assembles meals under your
calorie and protein targets: everyday groceries, variety instead of
"buckwheat and chicken again," and a shopping list pulled from the
VkusVill storefront with real prices.

## What happens without you

1. **Collecting.** The Telegram bot takes reports, meal photos and
   weigh-ins. An Apps Script collector writes everything into a Google
   Sheet - in your account, not the author's.
2. **Thinking.** On a schedule, the agent closes out the day, sets its
   status (done / partial / skipped), rebuilds the rest of the week and
   generates tomorrow's workout. It only reaches Telegram through an
   Apps Script sender - the agent itself never sees the bot token.
3. **Growing.** On Saturdays a trend analyst checks fresh training
   methods (supersets, drop sets, rest-pause) and fashionable healthy
   recipes - quesadillas, bowls, avocado toasts. What lands in your plan
   is verified, at least two "trendy" dishes a week, breakfasts first.
4. **Eating.** The menu is written two days ahead: a full day for
   shopping. Yesterday's leftovers get eaten first; the assumed kitchen
   is ordinary (oven, stove, microwave - need an air fryer, and a stove
   variant sits right next to it).

## Where to start

Open `maxfit-box/MaxFitSetup.md` in your AI assistant's project and say
"настроить MaxFit" (set up MaxFit). The agent introduces itself, asks
how much hand-holding you want - screen by screen or a plain list of
steps - picks a scenario (A: already have an agent / B: have a bot and
a Google Sheet / C: low-code) and walks you through: sheet → service
account → bot → Apps Script → diagnostics → profile. After that the
system runs on the `maxfit-box/SKILL.md` protocol.

> **Which AI tool works.** Any assistant you can hand project files to,
   as long as it can run code and reach the internet: Z.ai (GLM),
   ChatGPT, Claude, Perplexity. There is no separate "MaxFit agent" -
   the agent is the combination of box protocols in a project plus a
   calling schedule. Z.ai's free tier covers all three cycles. No
   scheduler? It works on demand: type "run the maxfit evening cycle"
   whenever you remember.

## What's in the box

| Path | What's there |
| --- | --- |
| `maxfit-box/MaxFitSetup.md` | onboarding: the agent walks you through |
| `maxfit-box/SKILL.md` | the planner agent's protocol |
| `maxfit-box/INSTALL.md`, `maxfit-box/QUICKSTART.md` | three setup scenarios / a ~40-minute path |
| `maxfit-box/appsscript/` | collector v3.1, sender v2, Mini App server v3.2, front end v3.22 |
| `maxfit-box/config/` | `maxfit_config.template.json` - your ids and keys go here |
| `maxfit-box/engine/` | `maxfit_engine.py` - the parameterized sheet engine |
| `maxfit-box/references/` | methodology, message style, experience ledger, trend analyst |
| `maxfit-box/sheet-templates/` | Google Sheet structure |
| `maxfit-box/maxfit-box.zip` | the whole kit as an archive |

License: MIT (`LICENSE`). Russian version of this README:
[README_rus.md](README_rus.md).

## If something breaks

The agent's session is gone (fresh sandbox, deleted chat) - the work
isn't. Move the whole box (or just link this repository) plus `config/`
with keys and two journals - `CHANGELOG.md` and `references/ledger.md` -
into the new environment. Tell the agent "restore MaxFit after a crash":
it reads the journals, runs `engine/maxfit_engine.py status`, checks the
sheet against reality and reports where you left off. The sheet is the
source of truth: every meaningful decision lands in its tabs, not in
the chat.

## The front-end repository and updates

If you connect the Telegram Mini App, the agent creates one repository
in your GitHub to host the front end (GitHub Pages). Why separate:
Telegram draws a "made in Apps Script" banner over pages hosted there -
on Pages there is none. The repo is public (that's how Pages works) and
holds no secrets: the bot token lives in Script Properties, the API is
PIN-protected. No GitHub account - the Mini App just stays off; the bot
and the sheet work without it.

Updates: the agent compares `version.json` against the author's
repository, and on a new version asks "a new MaxFit version is out -
update?" It updates only on your command. What shipped and which manual
steps are needed - see [RELEASES.md](RELEASES.md) (in Russian).
