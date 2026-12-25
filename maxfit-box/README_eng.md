# MaxFit - a kit for running your own training diary

For those who train without a coach and want the system on their own
infrastructure: you connect a Telegram bot and a Google Sheet once, and
from then on everything runs without your involvement. In the morning a
workout with weights arrives, in the evening you can submit a report and
a meal photo, once a week you get results with progress against your
goals. On Saturdays the trend analyst reviews fresh methods (supersets,
drop sets, circuits, rest-pause) and trendy healthy recipes (quesadillas,
bowls, avocado toasts - "Instagram food" adapted to your goal); the
planner brings the best of it into your plan marked "New from the
analyst" and inserts at least one trendy dish EVERY day (breakfast
one day yes, one day no at the least, up to 2 dishes a day) -
breakfasts first, then dinners: you try what has been vetted, not
random picks.
Your data stays with you: the sheet is in your account, the bot runs on
your token, and the kit holds no secrets.

## Where to start (new user)

Drop `MaxFitSetup.md` into your AI agent's project and say "set up
MaxFit". The agent introduces itself, picks a scenario (A - you have an
agent / B - you have a bot + Google / C - low-code) and walks you
through the setup step by step.

> **Footnote: what the AI tool must be able to do.** Any AI assistant
> works if you can put the kit files into its project and it can run
> code and access the internet - Z.ai (GLM), ChatGPT, Claude, Perplexity
> or your work assistant. There is no separate "MaxFit agent" product:
> the agent is the combination of "a protocol file + access to tools + a
> call schedule". Z.ai (GLM) is convenient because the free tier covers
> all three scheduled cycles (evening 22:00, weekly Sunday 19:00,
> analyst Saturday 12:00). Without a schedule the kit still works in
> manual mode: you trigger a cycle with "run the maxfit evening cycle"
> whenever you remember.

## How the setup goes (storyline)

You do not need to assemble anything in advance - the agent builds the
environment in a chain, every step is confirmed before the next one:

1. **Telegram bot** - a bot is created in @BotFather (the token stays in
   Apps Script Script Properties, never enters the chat).
2. **Google Sheet** - a spreadsheet is created with tabs per the
   structure in `sheet-templates/STRUCTURE.md`; the bot is wired to it
   via Apps Script (collector and sender from `appsscript/`): messages,
   meal photos and workout reports land in the sheet.
3. **GitHub** - if you want the Telegram Mini App: a front-end repo is
   created on GitHub Pages (step 3.7 in `MaxFitSetup.md`), the agent
   hosts the Mini App HTML page there and links it to the bot's Menu
   Button.
4. **Scheduler and LLM** - all that is left is running the agent on a
   schedule. If you have no scheduler of your own that can call an LLM,
   GLM (Z.ai) is recommended: the free tier handles a daily evening
   cycle and a Sunday weekly cycle at no cost; `INSTALL.md` covers all
   scenarios, including manual runs.
5. **Diagnostics** - the agent runs a checklist (message to the bot → a
   row in `msg_log`, a test row in outbox → a message in Telegram) and
   fills in your profile: goals, height/weight, gym, banned exercises.
   From then on it works per the `SKILL.md` protocol.

## What is inside the kit

- `MaxFitSetup.md`: onboarding for a new user.
- `SKILL.md`: the planner agent's protocol.
- `INSTALL.md` / `QUICKSTART.md`: build via 3 scenarios / in ~40 minutes.
- `appsscript/`: collector v3.1 and sender v2 (windows 09:00 / 22:30 /
  Sun 21:00).
- `config/maxfit_config.template.json`: your goals, gym equipment,
  wishes and restrictions go here.
- `engine/maxfit_engine.py`: parameterized sheet read/write engine.
- `references/trends-analyst.md`: trend analyst protocol (Saturday
  cycle, trend_research tab).
- `references/` (the rest) - training methodology, message style,
  experience ledger.
- `sheet-templates/STRUCTURE.md`: Google Sheet structure.
- `version.json`: kit version; the agent checks it against the author's
  copy on startup and reminds you to update when a new one is out.
- `README_eng.md`: this file; `README.md` is the Russian original.

## Ground rules of the system

- The agent never sends to Telegram itself - only rows in
  `telegram_outbox`; sending is done strictly by Apps Script with the
  bot token.
- Secrets (bot token, service-account key) live with the user: Script
  Properties and a local config; they never enter the chat or the kit.
- Meal photos - calorie estimate within 30%, marked "approximate";
  weight dynamics are more honest than calorie sums.
- "The goal matters more than the plan": missed days are not "caught
  up", the rest of the week is rebuilt toward the final goals.

## Nutrition constructor

MaxFit is also a **healthy-eating constructor**: the
agent assembles a breakfast/lunch/dinner plan for your goal (calories /
protein) while respecting yesterday's leftovers, variety (no "porridge
every day") and default appliances (microwave + oven + stove/frying
pan; if a dish needs a multi-cooker or air fryer - a variant for regular
appliances sits right next to it). Every dish carries a
step-by-step recipe in the Mini App: ingredients, then "How to cook"
with numbered steps, temperatures and timings - shown after the
shopping list, so you tick off purchases and cook.

### Store

The kit connects to the VkusVill storefront through the official MCP
server (`https://mcp.vkusvill.ru/mcp`): the nutrition constructor sees
real availability and prices, and the shopping checklist in the Mini App
is built from storefront items. The connection is optional: without it
the menu is built from ordinary products and you plan shopping yourself.

The agent never orders anything silently - only with explicit
confirmation in the chat.

## How it all works (what connects to what)

Three agent cycles run one Google Sheet - it is the source of truth,
not the chat:

- **Evening (22:00)**: records the day's facts from msg_log (reports,
  weight, meal photos with VLM calorie estimates), sets the day status,
  rebuilds the rest of the week toward the goal, writes tomorrow's
  workout into outbox (delivered 09:00) and the day-after-tomorrow menu
  into meal_plan (shopping checklist next to it); at least one dish a
  day comes from the recipe_ideas pool (breakfast at least every other
  day, up to 2 a day), used ones are marked in used_dates.
- **Weekly (Sun 19:00)**: results (adherence, weight, nutrition),
  re-prescribe recalculation and a new program; verified analyst methods
  are rolled in marked "New from the analyst".
- **Analyst (Sat 12:00)**: fresh training methods (candidate/verified
  statuses in trend_research) and trendy healthy recipes (recipe_ideas);
  a snippet does not count as verification - the source is opened.

The Mini App (Telegram) reads the sheet through the Apps Script API:
"Today", Calendar, Nutrition, Diary (day fill = share completed and
nutrition-norm progress), Athlete. Whatever is filled in was recorded
by the agent in the sheet.

## Recovery after a failure

A branch/session got lost (sandbox rebuilt, chat deleted) - work
continues from the point of loss, not from zero:

1. **Move the files**: the whole kit (or the repo link
   https://github.com/ASDemin/maxfit - the agent downloads it itself),
   `config/` with the keys and two journals: `CHANGELOG.md` and
   `references/ledger.md` (the history of decisions and lessons -
   without them the agent starts from a clean slate).
2. **Tell the agent**: "restore MaxFit after a failure". It reads the
   journals, runs `engine/maxfit_engine.py status`, reconciles the
   sheet with the world (unclosed days, outbox mismatches, unprocessed
   messages) and reports where things stopped.
3. **The sheet is the source of truth**: all significant decisions are
   written into tabs (state, current_plan, weekly_summary,
   credits_log), so losing the chat does not lose the work.

The continuity protocol and the lesson-journal format (Experience
Ledger: entries with fields and rule/verified/hypothesis/rejected
statuses) are discipline of the Hoole family: state instead of chat
history, rejected things do not return silently, every fact has a
basis.

> Russian original: [README.md](README.md).
