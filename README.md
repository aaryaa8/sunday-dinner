# Sunday Dinner

Michelle's Sunday family dinners in San Francisco, one block print a week.
The page lives at [michellesundaydinner.aaryaakamdar.com](https://michellesundaydinner.aaryaakamdar.com).

## How a dinner gets onto the page

1. Anyone opens `/add/` on any phone or computer and fills in the date, the menu and, if they like, a count of people and bottles and a short note. Nobody needs an account.
2. The form posts to a small Google Apps Script, `relay/Code.gs`. It checks the post, turns away bots and dates that already have a dinner, and passes the dinner to GitHub as a `repository_dispatch` event. The GitHub key stays in the script, out of sight.
3. GitHub Actions (`.github/workflows/site.yml`) runs `scripts/add_dinner.py`. An image model draws one dish from the menu, `pipeline/printstep.py` turns the drawing into a slate block print in the manner of the fish on Michelle's table runner, and the dinner and its print are committed to `data/dinners.json` and `public/prints/`.
4. The same run builds the page with `scripts/build.mjs` and publishes it on GitHub Pages. The whole trip takes about three minutes.

The form's first box, "Tell us about the dinner", takes a line or two in plain words. The relay sends it to a small OpenAI model, which fills in the form's fields for the person to check before sending (relay script property `OPENAI_API_KEY`). On Sunday nights the relay also emails Michelle her link, unless that Sunday is already on the page (script property `REMINDER_TO`, started once with `setUpReminder`).

Michelle's link, `/add/#<FORM_KEY>`, can also change a dinner that is already on the page, ask for a new print, or remove the dinner with its print. The site makes at most six prints a day, counted in `data/prints-made.json`.

## Settings

- **GitHub repository secret** `OPENAI_API_KEY`: the image model's key. A monthly spending limit on that account keeps the cost bounded.
- **GitHub Pages**: source "GitHub Actions", custom domain `michellesundaydinner.aaryaakamdar.com`, with a DNS CNAME record from `michellesundaydinner` to `aaryaa8.github.io`.
- **Apps Script properties**: `GITHUB_TOKEN` (a fine-grained token for this repository only, with Contents read and write) and `FORM_KEY`. The script is deployed as a web app that runs as its owner and that anyone can reach; its URL goes in `RELAY` at the top of the script in `public/add/index.html`.

## Working on it

```bash
node scripts/build.mjs          # builds dist/ from data/dinners.json
python3 -m http.server -d dist  # look at it on localhost:8000
```

`python3 pipeline/make_print.py --help` remakes a print by hand.
