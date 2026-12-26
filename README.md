# Sentence

A writing tool for one sentence. You write it, then go back through it word by word. For any word or phrase, the model suggests alternatives; you try them in place and keep the one you mean. It works for a paragraph or a few lines of verse too.

The idea: AI as a second reader, not a ghostwriter. It offers options and the next few words; every choice is yours.

## How it works

- **Two layouts.** The toggle at the top center picks one, and the choice is remembered. **Wrapped**, the default, is an ordinary column. **One line** scrolls sideways and follows you as you write; line breaks show as spaces, are kept in the draft and come back when you copy.
- **Bullets.** In the wrapped layout, start a line with `-` or `*` and a space and it shows as a bullet. Enter starts the next one; Enter on an empty bullet ends the list. The draft keeps the characters you typed, so it copies as Markdown.
- **One surface, no modes.** The text is always editable. Type anywhere. Select a word (double-click, or drag across a phrase), press up or down, and one short list opens around it in the same type: the word itself, up to six alternatives ordered from closest to boldest, and **cut it** last. Cutting works right away, while the alternatives are still loading. Once the list has filled in, it doesn't change while it's open. Keep typing, click away, or press Esc to let go. A line at the bottom of the window shows the keys that work: up and down once something is selected, then the rest while the list is open. Clicking a key there does the same as pressing it. Selecting everything, more than one sentence, or more than 12 words is an ordinary selection for copying, deleting or typing over, with no list.
- **Tab completion.** When the caret rests at the end of the text, the next few words appear faintly after it. Tab takes them; Esc dismisses them. Typing the same letters keeps the rest showing.
- **Try before you keep.** Press up and down and the word flips into place like a split-flap board. Only the letters that change move. The rest of the text dims a little, iA Writer style.
- **The sentence keeps up.** When an option needs a nearby repair to read right ("a" to "an", a verb that has to agree, a connective that no longer fits), it comes back with the whole sentence, minimally repaired. Options that drop straight in send only the word, which keeps responses short and fast. Those small repairs flip in with the word. The app checks every option against the sentence as it stands and drops it if it would double a word or rewrite more than three words beyond the swap.
- **The change moves outward.** A sentence is one thought, so keeping a new word rewrites the rest of its sentence around it. The word lands at once, the sentence breathes for a second or two while the model works, and the rewrite flips in. One undo goes back to just the swap. Words you picked earlier are never touched, and typing in the sentence cancels its rewrite. Then the app asks which other sentences the change reaches. Those get a dotted underline and are offered one at a time, nearest first: Tab uses the new version, Esc skips it. Cutting a word doesn't start any of this.
- **Pace.** After 20 words typed without a three-second pause, the word count also shows your speed and how many words you've typed in a row. The numbers change every ten words and fade out when you stop. Pasted and dictated text doesn't count.
- **Check.** Once the text looks finished (it ends in . ! or ?), it's checked against four rules. **Spelling and grammar** also covers punctuation and spacing. **Filler words** cuts words that add nothing ("really", "in order to"). **Plainer words** swaps a showy word for an everyday one ("utilize" to "use"). **Repeated words** replaces a word used twice by accident. If a rule finds something, a small icon appears in the top right: red for spelling and grammar, gray when it's only style. Click it to see the rules, rest the pointer on one's **Fix it** to see its changes in the text, and click to keep them. Every change is small, a word or two at a time, and the server drops anything bigger. The three style rules never touch a word you picked by hand, and deliberate choices, like fragments and verse, are left alone.
- **Fast swapping.** Picking an option closes the list. Reopen the word and the remaining alternatives (plus the one you replaced) are there at once, without waiting on another request.
- **Fetched ahead.** Alternates load before you get to a word. When the sentence looks finished (or you pause for a few seconds), one request fetches options for every content word at once. Resting the pointer on a word fetches that word. While a word is open, the app fetches the next word in the direction you're moving, the one just behind, and the next word that carries meaning. Requests for an outdated version of the text are cancelled.
- **Filled in place.** If a word isn't ready when you open it, bars hold the rows and the model's options replace them one by one.
- **About.** The question mark at the top right opens a short description and the six jobs the model does. A job is gray until it has run; after that it shows how long its latest call took, and opening it shows the model, thinking setting, timing, tokens, cost, exact prompt, input and reply. It's read-only and stays open while you write. The API sends these details back with each reply, so the prompts are public. They're kept in the tab and aren't saved.
- **Dev tools.** When you run the app locally, one panel at the bottom right holds everything for building it. Close it and it shrinks to a **Dev** button; the public site has neither. **First visit** shows what a new visitor sees, then puts your drafts back; nothing from it is saved. **Interface** switches off dimming, animation, word options, next words, rewrites, the check and hints, one by one or all at once, down to a plain text box; features that are off make no model calls. **Sample text** opens real dictations, made-up email replies and famous passages as drafts. **Drafts in menu** fills the Drafts menu with 12 or 100 made-up drafts, leaving the real ones alone. **Options per word** sets how many replacements each word gets, from 3 to 8 (the public site uses 6). **Option loading** turns loading ahead, loading on hover and streaming on or off. **Model** switches between Google, OpenAI and Anthropic models. **Speed** shows how fast each one has been, job by job. **Model calls** lists the last 20 calls; open one for its model, time, tokens, instructions, input and reply. **Last word opened** shows where its list came from (cached, earlier list, prefetch in flight, stream), when the first option showed, and when the list was complete.

- **Drafts.** Work is kept as a stack of drafts, like sticky notes. ⌘↵ (or the plus at the top left) keeps the current draft and starts a blank one; ⌥↑ and ⌥↓ flip through them in the same order as the menu. The **Drafts** dropdown next to it lists them all by first line. Type to search for any words in the draft, use ↑ ↓ and ↵ to open one, and switch the order between last edited and created. Empty drafts are dropped when you leave them, and deleting one takes two clicks.

Drafts are saved in the browser (localStorage). Undo and redo cover every edit within a draft; a burst of typing is one step.

## Keys

| Key | Action |
| --- | --- |
| `tab` | Take the suggested words, or use the offered sentence |
| `esc` | With nothing open: dismiss the suggestion, skip the offered sentence, or open the word at the caret |
| `↑` `↓` | With a word open: turn the list like a wheel. The word stays put and the list slides so the option you're trying sits on it, looping back to the original |
| `↑` `↓` | With a word or phrase selected: open its list |
| `←` `→` | With a word open: move between words |
| `⇧←` `⇧→` | With a word open: widen to a phrase |
| `↵` | Keep the one you're trying and close the list |
| `esc` | Put it back, then let go of the word |
| `↵` | On a bullet, with no word open: start the next one, or end the list if it's empty |
| `⌘Z` / `⇧⌘Z` | Undo / redo |
| `⌘↵` | Keep this draft and start a new one |
| `⌥↑` `⌥↓` | Flip to the draft above or below in the menu's order |

## Running it

```bash
npm install
cp .env.example .env   # then add a key for each provider you want, and pick one with LLM_PROVIDER
npm run dev
```

The dev server serves `POST /api/sentence` through a small Vite plugin (`vite.config.ts`), using the same handler as production. The key stays on the server and never reaches the browser.

### Comparing models

The models, their thinking settings and their prices are one list in `server/providers.ts`. Add a line there to try another. Each runs at the least thinking it allows, because a model left free to think can take 20 seconds over one word.

While you use the app locally, every model call is timed and saved to `.perf/calls.jsonl` (numbers only, no text). The **Speed** section of Dev tools reads from it. **Typical** is the median and **Slow** is the time nine calls in ten beat. **Wait to first option** is what you feel: from opening a word to seeing something. To start over, stop the server and delete `.perf`.

To time every model on the same jobs, side by side:

```bash
npm run bench                       # every model with a key, under a minute
npm run bench -- gpt-5.4-nano       # just the ones you name
npm run bench -- --samples          # also print what each one wrote
```

It makes about 23 real calls per model, which cost a few cents in all.

### Timing model calls

In development the server prints one line per model call to the terminal running `npm run dev`:

```
[llm] alternates 200 total=2140ms ttfb=2131ms server=2088ms in=612 cached=0 out=930 reasoning=0 model=openai/gpt-5.4-nano
```

`total` is the whole round trip, `ttfb` is time to the response headers, and `server` is the provider's own processing time (only OpenAI reports it, so the others show `?`); the gap between `total` and `server` is network. `out` and `reasoning` are the usual levers: generation time tracks output tokens. In production, set `LLM_TIMING=1` to get the same lines in the function logs.

Streamed requests log `alternates (stream)`, where `ttfb` is the time to the first piece of output. The sentence prefetch logs as `batch`. Options from the sentence prefetch skip the nearby repairs ("a" to "an") that single-word requests make.

Every non-streamed response also carries a `Server-Timing` header, so the browser's Network tab (Timing section) shows model time beside the full request.

## Stack

- Vite + React 19 + TypeScript, no UI framework. All styles are in `src/styles.css`.
- Type: Newsreader (serif, optical sizes) for the text, IBM Plex Mono for the interface.
- Model: `LLM_PROVIDER` picks `openai` (the default, `gpt-5.4-nano`), `google` (`gemini-3.5-flash-lite`) or `anthropic` (`claude-haiku-5-5`), and `.env.example` lists the settings that override each. The public site runs whatever its Worker is set to and ignores any model a visitor asks for. No SDK; each provider is one `fetch` call that returns JSON matching a schema.

### Files

| Path | What it is |
| --- | --- |
| `src/App.tsx` | The text surface (a transparent textarea over a drawn copy), selection, keys, completion, check |
| `src/Flap.tsx` | The split-flap animation for a changing word |
| `src/Panel.tsx` | The wheel of alternatives, centered on the selected word |
| `src/Offer.tsx` | The suggested change to another sentence |
| `src/tokens.ts` | Tokenizer and the edit operations (replace a span, accept a minimal rewrite, carry word ids across typing) |
| `src/api.ts` | Client for the endpoint (plain, streamed, and batch requests) |
| `src/pads.ts` | Saving and loading drafts |
| `src/About.tsx` | The **About** panel |
| `src/calls.ts` | The latest call for each job in that panel, collected as replies arrive |
| `src/DevPanel.tsx` | The **Dev tools** panel, in development only |
| `src/CallLog.tsx` | The list of model calls in that panel |
| `src/Speeds.tsx` | The speed table in that panel |
| `src/devServer.ts` | What that panel hears from the dev server: models, speeds, calls |
| `src/prefills.ts` | The sample texts: real dictations, made-up email replies and famous passages |
| `src/samplePads.ts` | Made-up drafts for filling the Drafts menu |
| `src/PadsMenu.tsx` | The **Drafts** dropdown and plus button at the top left |
| `src/knobs.ts` | How word options load, which parts of the interface are on, and the defaults the public site uses |
| `server/sentence.ts` | The prompts (alternates, batch, rewrite, spread, readback, complete) |
| `server/edits.ts` | The check's rules: finds each suggested edit in the text and drops any that are too big |
| `server/providers.ts` | The list of models, and one call each for Google, OpenAI and Anthropic |
| `server/speeds.ts` | Saves and sums up call times, in development only |
| `scripts/bench.ts` | Times every model on the same jobs |
| `worker/index.ts` | The hosted API: origin check, rate limit, and daily budget around the same handler |
| `api/sentence.ts` | Unprotected adapter for other hosts: a standard `Request -> Response` handler |

## Hosting

- **Front end**: pushing to `main` builds it with GitHub Actions and publishes it to https://williamminer.com/sentence/.
- **API**: `worker/index.ts`, a Cloudflare Worker named `sentence-api`. Deploy with `npx wrangler deploy`. The key is a Worker secret (`npx wrangler secret put OPENAI_API_KEY`).

The Worker only answers requests from the site's origin, limits each visitor to about 30 requests a minute, and stops calling the model once the day's estimated cost reaches `DAILY_BUDGET_USD` (resets at midnight UTC). Each call reserves its worst-case cost first and settles to the real token cost after, so the cap holds under parallel use. If you change the model in `wrangler.jsonc`, update the two `PRICE_` values too.

`api/sentence.ts` is an unprotected adapter for other hosts. Don't deploy it publicly without limits of its own.

## Ideas not built yet

- Show the readback for the alternative you're trying, before you keep it.
- A "compare" view: two versions of the text side by side with their readbacks.
- Share a finished sentence as a page, with the trail of words that didn't make it.
- Syllable and stress hints for verse.
