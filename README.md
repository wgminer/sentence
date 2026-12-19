# Sentence

A writing tool for one sentence. You write it, then go back through it word by word. For any word or phrase, the model suggests alternatives; you try them in place and keep the one you mean. It works for a paragraph or a few lines of verse too.

The idea: AI as a second reader, not a ghostwriter. It offers options and the next few words; every choice is yours.

## How it works

- **One surface, no modes.** The text is always editable. Type anywhere. Select a word (double-click, or drag across a phrase) and a column of about eight alternatives opens around it in the same type, ordered from closest to boldest, with the word itself as the current row. Keep typing, click away, or press Esc to let go.
- **Tab completion.** When the caret rests at the end of the text, the next few words appear faintly after it. Tab takes them; Esc dismisses them. Typing the same letters keeps the rest showing.
- **Try before you keep.** Press up and down and the word flips into place like a split-flap board. Only the letters that change move. The rest of the text dims a little, iA Writer style.
- **The sentence keeps up.** When an option needs a nearby repair to read right ("a" to "an", a verb that has to agree, a connective that no longer fits), it comes back with the whole sentence, minimally repaired. Options that drop straight in send only the word, which keeps responses short and fast. Those small repairs flip in with the word. The app checks every option against the sentence as it stands and drops it if it would double a word or rewrite more than three words beyond the swap.
- **Check.** Once the sentence looks finished (it ends in . ! or ?), it's proofread for mechanical problems. If there is one, a small icon appears in the top right; click it to see the problem and **Fix it**.
- **Fast swapping.** Picking an option closes the list. Reopen the word and the remaining alternatives (plus the one you replaced) are there at once, without waiting on another request.
- **Fetched ahead.** Alternates load before you get to a word. When the sentence looks finished (or you pause for a few seconds), one request fetches options for every content word at once. Resting the pointer on a word fetches that word. While a word is open, the app fetches the next word in the direction you're moving, the one just behind, and the next word that carries meaning. Requests for an outdated version of the text are cancelled.
- **Never a blank list.** If a word isn't ready when you open it, context-aware synonyms from [Datamuse](https://www.datamuse.com/api/) show at once while the model works, and the model's options stream in below them one by one. Datamuse gets only the word and its two neighbors.
- **Speed settings.** **Speed** in the top bar turns each of these on or off (thesaurus, sentence prefetch, hover prefetch, streaming), sets how many options the sentence prefetch asks for, and shows or hides a timing readout in the bottom left: where the list came from (cached, prefetch in flight, stream), when the first option showed, and when the list was complete. Settings are kept in the browser.

- **Clarity.** While you write, the text is marked the way the Hemingway app does it: hard-to-read sentences get a faint amber background (very hard ones, red), and adverbs and qualifiers (blue), passive voice (green), and wordy phrases that have a plainer form (purple) are underlined. Below the text, a readout gives the reading grade (aim for 9 or lower), the word count, and a count of each kind. Click a count to open the next one. Open a marked word and the plainer option comes first in its list: "use" for "utilize", "to" for "in order to", or a cut for an adverb; Esc on a word inside a marked phrase opens the whole phrase. The analysis runs in the browser, with no model call. **Clarity** in the top bar turns it all off.
- **Tighten.** Asks the model for a clearer, shorter version of the whole text: fewer words, active voice, strong verbs, plain words, with the meaning and voice kept. It shows under the readout with what changed, the word count and grade before and after. **Use it** flips it into place (one undo step), and any edit to the text puts the suggestion away.

- **Pads.** Work is kept as a stack of scratch pads, like sticky notes. ⌘↵ (or **New**) keeps the current pad and starts a blank one; ⌥↑ and ⌥↓ flip to the next newer or older pad. Past pads stay out of sight behind a small **Pads** count in the top bar, which lists them with their first line and age. Empty pads are dropped when you leave them, and deleting one takes two clicks.

Pads are saved in the browser (localStorage). Undo and redo cover every edit within a pad; a burst of typing is one step.

## Keys

| Key | Action |
| --- | --- |
| `tab` | Take the suggested words |
| `esc` | With nothing open: dismiss the suggestion, or open the word (or marked phrase) at the caret |
| `↑` `↓` | With a word open: turn the list like a wheel. The word stays put and the list slides so the option you're trying sits on it, looping back to the original |
| `←` `→` | With a word open: move between words |
| `⇧←` `⇧→` | With a word open: widen to a phrase |
| `↵` | Keep the one you're trying and close the list |
| `esc` | Put it back, then let go of the word |
| `⌘Z` / `⇧⌘Z` | Undo / redo |
| `⌘↵` | Keep this pad and start a new one |
| `⌥↑` `⌥↓` | Flip to the next newer or older pad |

## Running it

```bash
npm install
cp .env.example .env   # then add OPENAI_API_KEY, or LLM_PROVIDER=google and GOOGLE_API_KEY
npm run dev
```

The dev server serves `POST /api/sentence` through a small Vite plugin (`vite.config.ts`), using the same handler as production. The key stays on the server and never reaches the browser.

### Timing model calls

In development the server prints one line per model call to the terminal running `npm run dev`:

```
[llm] alternates 200 total=2140ms ttfb=2131ms server=2088ms in=612 cached=0 out=930 reasoning=0 model=openai/gpt-5.4-nano
```

`total` is the whole OpenAI round trip, `ttfb` is time to the response headers, and `server` is the provider's own processing time (OpenAI reports it; Gemini doesn't, so it shows `?`); the gap between `total` and `server` is network. `out` and `reasoning` are the usual levers: generation time tracks output tokens. In production, set `LLM_TIMING=1` to get the same lines in the function logs.

Streamed requests log `alternates (stream)`, where `ttfb` is the time to the first piece of output. The sentence prefetch logs as `batch`. Options from the sentence prefetch skip the nearby repairs ("a" to "an") that single-word requests make.

Every non-streamed response also carries a `Server-Timing` header, so the browser's Network tab (Timing section) shows model time beside the full request.

## Stack

- Vite + React 19 + TypeScript, no UI framework. All styles are in `src/styles.css`.
- Type: Newsreader (serif, optical sizes) for the text, IBM Plex Mono for the interface. The serif column is about 31em, roughly 60-65 characters per line.
- Model: OpenAI `gpt-5.4-nano` by default, through the Chat Completions API with strict JSON schema output and no reasoning effort set, for speed. Override with `OPENAI_MODEL` and `OPENAI_REASONING_EFFORT`. Set `LLM_PROVIDER=google` and `GOOGLE_API_KEY` to use Gemini instead (`gemini-flash-latest`, thinking level `low`; override with `GOOGLE_MODEL` and `GOOGLE_THINKING_LEVEL`). No SDK; each is one `fetch` call, same as WordCalc.

### Files

| Path | What it is |
| --- | --- |
| `src/App.tsx` | The text surface (a transparent textarea over a drawn copy), selection, keys, completion, check |
| `src/Flap.tsx` | The split-flap animation for a changing word |
| `src/Panel.tsx` | The wheel of alternatives, centered on the selected word |
| `src/tokens.ts` | Tokenizer and the edit operations (replace a span, accept a minimal rewrite, carry word ids across typing) |
| `src/api.ts` | Client for the endpoint (plain, streamed, and batch requests) and the Datamuse thesaurus |
| `src/clarity.ts` | The Hemingway-style analysis: reading grade, hard sentences, adverbs, passive voice, wordy phrases and their plainer forms |
| `src/ClarityBar.tsx` | The readout under the text, and the **Tighten** suggestion |
| `src/pads.ts` | Saving and loading pads |
| `src/PadsMenu.tsx` | The **Pads** list in the top bar |
| `src/knobs.ts` | Speed settings and their defaults |
| `src/KnobsMenu.tsx` | The **Speed** menu |
| `server/sentence.ts` | The prompts (alternates, batch, readback, complete, tighten) and the model call |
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
