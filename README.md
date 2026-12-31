# OpenAlex MCP App

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25474339.svg)](https://doi.org/10.5281/zenodo.25474339)

An MCP server for [OpenAlex](https://openalex.org), the open catalog of scholarly works, authors, institutions, journals, publishers and funders, with interactive views for hosts that support [MCP Apps](https://modelcontextprotocol.io).

Ask your assistant to search the literature, look up a paper, follow its citations, find related work, profile an author, institution, journal, publisher, funder or subject, count works by year, author, publisher, open access status and more, get a one-call overview of a set of works, check a reference list for works that don't exist or have been retracted, read a paper's open peer reviews, export results to Zotero or a screening tool, build a thorough search from words and OpenAlex keywords, or run a query written in OpenAlex's own query language. In hosts that render MCP Apps, such as Claude Desktop and claude.ai, each answer also appears as a view with result cards, charts and paging. In hosts that don't, such as Claude Code, the same tools work as ordinary text tools.

> OpenAlex also publishes its own official connector for Claude (`https://mcp.openalex.org/mcp`, listed as **OpenAlex** in Claude's connector directory). Each person signs in to it with their own OpenAlex account and budget, and it can correct your own author profile, which this project cannot. This project's difference is the visual views and that you host it yourself.

## Tools

| Tool | What it does |
|---|---|
| `openalex_search_works` | Search works by keyword or by meaning (`mode: "semantic"`), with OpenAlex filters and sorting |
| `openalex_get_work` | One work by OpenAlex ID, DOI, PMID or PMCID: authors with affiliations, full abstract, topics |
| `openalex_get_citations` | Works that cite a given work, with citations per year |
| `openalex_get_references` | Works a given work cites, in the order of its reference list |
| `openalex_get_related_works` | Works OpenAlex judges to be on a similar subject to a given work |
| `openalex_search_authors` | Search author profiles |
| `openalex_get_author` | One author by OpenAlex ID or ORCID: metrics, affiliation history, topics |
| `openalex_get_author_works` | An author's works, with filters and sorting |
| `openalex_search_institutions` | Search institutions |
| `openalex_get_institution` | One institution by OpenAlex ID or ROR: metrics, topics, related institutions |
| `openalex_get_institution_works` | An institution's works, with filters and sorting |
| `openalex_search_sources` | Search journals, repositories and conferences; compare open access status and article processing charges |
| `openalex_get_source` | One source by OpenAlex ID or ISSN: publisher, access, metrics, topics, yearly output |
| `openalex_search_publishers` | Search publishers, to get an ID for filtering works or journals by publisher |
| `openalex_get_publisher` | One publisher by OpenAlex ID or ROR: parent publisher, metrics, yearly output, largest journals |
| `openalex_search_topics` | Search OpenAlex's subject topics, to get an ID for filtering works by subject |
| `openalex_get_topic` | One topic by OpenAlex ID: place in the subject hierarchy, keywords, yearly output, neighbouring topics |
| `openalex_search_funders` | Search research funders, to get an ID for filtering works by funder |
| `openalex_get_funder` | One funder by OpenAlex ID or ROR: metrics, awards, funded works per year |
| `openalex_group_works` | Count works by year, type, open access status, author, institution, country, journal, publisher, funder, subject, keyword, language and more |
| `openalex_analyze_works` | One-call overview of a set of works: total, mean and median citations, field-weighted impact, output per year, open access share, leading fields, authors, institutions, countries, journals and funders, international co-authorship, most cited works |
| `openalex_resolve_references` | Check up to 100 references (DOIs, PMIDs, PMCIDs or citations in any style) against OpenAlex: wrong DOIs, titles, authors and years, references that cannot be found, and retracted, withdrawn or removed works; see [Checking references](#checking-references) |
| `openalex_get_reviews` | Open peer reviews linked to a work, with their text where the publisher serves it (eLife, Review Commons) |
| `openalex_query` | Run a query written in OQL, OpenAlex's query language: several numbers at once, two-way breakdowns, thresholds, and lists of authors, institutions, publishers or funders |
| `openalex_find_keywords` | Find the OpenAlex keywords that fit a topic, from key phrases or a description, with each keyword's most cited works |
| `openalex_keyword_search` | Thorough search in parts: each part matches on its words or on chosen keywords. Reports what each piece contributes, returns a random sample, and can test the search against papers you already know are relevant |
| `openalex_snowball_works` | Citation chasing from up to 50 seed works: the works they cite and the works that cite them, repeats and seeds removed, ranked by how many seeds each is linked to |
| `openalex_export_works` | Export works as RIS, BibTeX or CSV, from a list of IDs or a search, with duplicates removed |
| `openalex_read_docs` | Read a page of OpenAlex's documentation (the query language, filtering, searching, grouping), whole or one section, so the model can look up syntax |

All tools are read-only.

List tools return 10 results by default (up to 100 with `limit`). Use `page` for the first 10,000 results, or `cursor` to go further on the tools that list works. Semantic search returns at most 50 results and accepts only some filters; the tool description lists them.

Tools that list works take `detail: "brief"`, which leaves out abstracts and topics and returns about half the text. Use it when titles, authors, dates and IDs are enough.

`openalex_search_works` can re-rank its results: with `rerank: true`, OpenAlex reorders the best 100 keyword matches by how well each answers the query. It is off by default because it doubles the cost of a search ($0.002 instead of $0.001).

Tools that search or count works end with the query written in OQL, OpenAlex's query language. Paste it into the OQL tab at openalex.org to rerun the search or export the full results.

`openalex_group_works` takes short names for what to count by, such as `year`, `author`, `publisher`, `keyword` or `top_10_percent`, as well as raw OpenAlex field names; the tool description lists them.

## Requirements

- Node.js 22
- An OpenAlex API key. It is free: create one at <https://openalex.org/settings/api>.

The server runs without a key, but OpenAlex then gives it a small daily budget shared with everyone on the same IP address. On a shared host that budget is usually already spent. With a key you get your own, larger daily budget. Looking up a single record by ID is free; searches and lists are metered. The topic and publisher profiles each add one small metered request (for yearly output and for the list of journals); if it fails, the profile is returned without that part.

Two tools make several requests per call:

- `openalex_analyze_works` makes 14: about $0.0014 with a filter alone, about $0.014 with a keyword query.
- `openalex_resolve_references` costs $0.001 for each citation, so a list of 100 costs 10 cents. A bare DOI, PMID, PMCID or OpenAlex ID is free. Without a key, see [Checking references](#checking-references).

`openalex_get_reviews` costs $0.0002 to list a work's reviews. Review text from eLife and Review Commons is fetched from those publishers and is free. Setting `paid_text` also downloads the full text OpenAlex stores for reviews from other publishers, at $0.01 each and at most 5 per call. That stored text is unreliable: in testing it was the review itself in one download of four, and otherwise the reviewed article or an empty file. The tool discards text that is not the review, but the charge still applies.

`openalex_keyword_search` takes `seeds`: up to 25 papers already known to be relevant. It reports how many the search retrieves and, for each one it misses, which part of the search the paper fails or whether a filter excluded it, with that paper's OpenAlex keywords as candidates to add. A search that misses known papers is missing unknown ones too. The check adds 2 requests, plus 1 per part when a seed is missed.

`openalex_find_keywords` costs $0.001 per phrase and about $0.0001 per keyword returned; giving it a description adds $0.01. `openalex_keyword_search` makes up to 3 requests per part plus 3, around 1 cent for a two-part search.

`openalex_export_works` costs about $0.0001 per 100 records, or $0.001 per 100 with a keyword query.

`openalex_query` costs the same as the equivalent search. A query OpenAlex refuses is free, and the error says how to fix it. OQL is under active development at OpenAlex, so its syntax can change.

## Install

```bash
git clone https://github.com/SMABoundless/openalex-mcp-app.git
cd openalex-mcp-app
npm install
npm run build
```

## Use with Claude Desktop

Add this to `claude_desktop_config.json` (on macOS: `~/Library/Application Support/Claude/`), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "openalex": {
      "command": "node",
      "args": ["/absolute/path/to/openalex-mcp-app/dist/server/index.js"],
      "env": {
        "OPENALEX_API_KEY": "your-key"
      }
    }
  }
}
```

## Use with Claude Code

```bash
claude mcp add openalex --env OPENALEX_API_KEY=your-key -- node /absolute/path/to/openalex-mcp-app/dist/server/index.js
```

## Run over HTTP

```bash
TRANSPORT=http PORT=3000 OPENALEX_API_KEY=your-key npm start
```

Started like this, the server listens on `127.0.0.1` and answers only this computer. It refuses requests addressed to any other name and requests from web pages or browser extensions, so a page open in your browser cannot use it.

Once `MCP_AUTH_TOKEN` or OAuth is set (see below), it listens on every network interface, so that other computers can reach it. Set `HOST` to choose the address yourself. Without a secret or OAuth, the server will not start on an address other computers can reach, or on Render.

The MCP endpoint is `POST /mcp`, and `GET /health` reports status. `render.yaml` and the `Dockerfile` deploy it to [Render](https://render.com); set `OPENALEX_API_KEY` in the service's environment settings, not in `render.yaml`.

### Protecting a remote server

Every search is charged to your OpenAlex budget, so a server other computers can reach needs OAuth or a secret. Set `MCP_AUTH_TOKEN` to a long random value to enable shared-secret access to `/mcp`:

```bash
openssl rand -hex 32    # generates a suitable secret
```

Clients then present the secret in one of two ways:

- **Header**, for clients that can send one: `Authorization: Bearer <secret>`. In Claude Code:

  ```bash
  claude mcp add --transport http openalex https://your-server.example/mcp --header "Authorization: Bearer <secret>"
  ```

- **URL**, for clients that only accept an address and cannot send a header: `https://your-server.example/mcp?key=<secret>`. Treat that whole address as the secret: anyone you share it with can use the server.

In shared-secret-only mode, requests without the right secret get a 401. `/health` stays open so the host can check the service is up. On Render, set `MCP_AUTH_TOKEN` in the service's environment settings.

### Connect ChatGPT with OAuth

OAuth is optional and applies to the whole HTTP endpoint, including tool discovery.
This app is the **resource server**. An external OAuth authorization server handles
login, consent, PKCE, and token issuance. No login page or client secret is hosted here.
The stdio transport is unchanged.

1. Choose an authorization server with OAuth or OpenID Connect discovery, authorization
   code flow with PKCE S256, and support for the MCP `resource` parameter. Register
   the exact public MCP URL as a distinct API audience. Grant `openalex:read` only to
   approved accounts. Use signed JWT access tokens (RS256 or ES256) with `iss`, `aud`,
   `exp`, `sub` and a space-delimited `scope` claim. Opaque tokens are unsupported.
   Use a separate audience for ID tokens. Configure refresh tokens if needed.
2. Set these four environment variables together on a staging HTTP service.
   Copy the issuer (including any trailing slash) and public signing key URL from
   the provider's discovery document. Replace the examples with your own values.

   | Variable | Example |
   |---|---|
   | `MCP_OAUTH_RESOURCE` | `https://your-server.example/mcp` |
   | `MCP_OAUTH_ISSUER` | `https://login.example.org/` |
   | `MCP_OAUTH_JWKS_URI` | `https://login.example.org/.well-known/jwks.json` |
   | `MCP_OAUTH_SUBJECTS` | `user-123,user-456` (exact provider subject IDs) |

3. Keep `MCP_AUTH_TOKEN` set while migrating. Existing clients with that secret
   retain independent access, including users outside the OAuth allowlist.
   Remove it only once all clients use OAuth. Partial OAuth settings stop HTTP
   startup. Removing **all** OAuth settings and the shared secret opens public
   access. For rollback, verify the shared secret is set before clearing OAuth.
4. After deploying, check `GET /.well-known/oauth-protected-resource/mcp` for
   the intended resource and issuer. An anonymous POST to `/mcp` should return
   401 with a Bearer challenge pointing to the root metadata document.
   The service retrieves public keys from the configured JWKS URL when validating tokens.
5. In ChatGPT Plugins choose **Add custom MCP server**, enter the public MCP URL
   and select **OAuth**. Use the provider's supported registration method.
   For a predefined client, enter its details in ChatGPT and allowlist the
   exact callback URL shown by ChatGPT in the provider. Never include a shared
   secret in the plugin URL. Follow the [OpenAI authentication guide](https://developers.openai.com/plugins/build/auth).
6. Sign in as an approved user. Confirm the tool list includes
   `openalex_snowball_works` and try `openalex_search_works` with
   “curiosity in higher education”. Check that an unapproved account cannot
   search. Test a legacy client before rolling out to production.

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `OPENALEX_API_KEY` | Your OpenAlex API key | none (shared budget) |
| `MCP_AUTH_TOKEN` | Shared secret for HTTP clients, independent of OAuth | none (this computer only, unless OAuth is configured) |
| `TRANSPORT` | `stdio` or `http` | `stdio` |
| `HOST` | Address the HTTP transport listens on | `127.0.0.1`, or `0.0.0.0` once `MCP_AUTH_TOKEN` or OAuth is set |
| `PORT` | Port for the HTTP transport | `3000` |
| `FULL_TEXT_LINKS` | Where "Full text" links go: `libkey`, `resolver` or `off` | `libkey`, or `resolver` when `LINK_RESOLVER_URL` is set |
| `LIBKEY_LIBRARY_ID` | Your library's LibKey number, to skip LibKey's "choose your library" step | none |
| `LINK_RESOLVER_URL` | Your library's link resolver or proxy; see [Full-text links](#full-text-links) | none |
| `FULL_TEXT_LINK_NAME` | What the link's destination is called, e.g. `Example University Library` | `LibKey`, or `library link resolver` |
| `VIEWS_START` | How views first appear: `folded` to one labelled line, or `open`; see [Folding views](#folding-views) | `folded` |

## Links, full text and copying

- **Links open through the host.** Views run in a sandboxed frame, so a click on any link is handed to the host application to open. If the host refuses, the view shows the address with a copy button.
- **Full text.** Each work has a "Full text" link that sends the reader to a copy through a library. By default it goes to [LibKey](https://libkey.io) and names no library; see [Full-text links](#full-text-links) to point it at your own library, or to turn it off. It is a plain link: nothing is loaded or sent until someone clicks it.
- **Copy buttons** on queries, DOIs and IDs. The server declares the `clipboardWrite` permission the sandbox requires; where a host withholds it, the button reports that the copy failed.

## Folding views

A conversation that runs several searches fills with views. So each view starts folded to one line, and opens when it is clicked:

```
▸ WORKS  Search: “open access citation advantage”   1,234 works · showing 1–25   Show
▸ WORKS  Reference check   12 references · 9 found · 2 to check   [1 retracted] [1 not found]   Show
```

- **The line says what is inside:** the kind of record, what was asked for, the headline result, and a badge for anything that should not be missed, such as a retracted work or a search that found nothing.
- **Click anywhere on the line** to open the view, and again to fold it. With a keyboard, Tab to the line and press Enter or Space. A long view has a second `Hide` button at its foot.
- **Folding loses nothing.** Ticked works and the page reached are still there when the view is opened again.
- **The export view starts open,** since its purpose is its download button. A view that failed to load shows its error in full.
- **To start every view open,** set `VIEWS_START=open` where you set `OPENALEX_API_KEY`. The setting belongs to the installation, not to each reader.

Where the host allows a view to store a little data, a view remembers whether its reader opened it, for when the host loads the conversation again. Where it does not, the view goes back to how it started.

## Expanding a view

Three views hold more than fits comfortably in a conversation: the summary of a set of works (`openalex_analyze_works`), the grouped counts (`openalex_group_works`) and snowballing (`openalex_snowball_works`). Each has an `Expand` button at the top right of the open view.

- **`Expand` shows the view in the whole window;** `Exit full view` puts it back in the conversation. Nothing is fetched again, and ticked works stay ticked.
- **`Hide` on an expanded view** puts it back in the conversation, folded.
- **The button appears only where the host can do it.** A host that shows views inline only gets no button, and the view works as before.
- **Expanded, the grouped counts put the chart beside the table** when the window is wide enough, and the summary's rankings spread over more columns.

The server tells the host which views can be expanded on the view's resource (`_meta.ui.availableDisplayModes`), and the view says the same when it connects, for hosts that read only that.

## Full-text links

The "Full text" link appears on result cards, in a single work's view and text, and as a column in CSV exports. Four settings, all optional, decide where it goes. Set them where you set `OPENALEX_API_KEY`: the `env` block of your MCP client's configuration, or the environment of the HTTP service.

| You want | Set | A work's link becomes |
|---|---|---|
| LibKey, each reader choosing their own library (the default) | nothing | `https://libkey.io/10.7717/peerj.4375` |
| LibKey for one library | `LIBKEY_LIBRARY_ID=603` | `https://libkey.io/libraries/603/10.7717/peerj.4375` |
| Your library's link resolver | `LINK_RESOLVER_URL=https://resolver.example.edu/openurl` | that address with an OpenURL request for the work added |
| Your library's proxy, or any other address | `LINK_RESOLVER_URL=https://ezproxy.example.edu/login?url=https://doi.org/{doi}` | the address with the work's details filled in |
| No full-text link | `FULL_TEXT_LINKS=off` | none; the DOI and open access links remain |

- **LibKey** is a service libraries subscribe to. With no library number, a reader picks their library the first time and LibKey remembers it in their browser. Your library's number is the one after `/libraries/` in the LibKey or BrowZine addresses your library uses; ask your library if you cannot find it. LibKey links need a DOI, so works without one have no link.
- **A link resolver** (Alma or Primo, SFX, 360 Link, EBSCO Full Text Finder and others) takes an [OpenURL](https://en.wikipedia.org/wiki/OpenURL). Give its base address with no placeholders, and the app adds the work's DOI, PMID, title, journal, year, volume, issue, first page and first author's family name, as far as it knows them. A base address that already has a query, such as `...?vid=01EX:VIEW`, keeps it. A resolver can find a work by its title, so works without a DOI get a link too.
- **A template** is an address with placeholders in braces: `{doi}`, `{doi_url}` (the whole `https://doi.org/...` address, encoded for use as a query value), `{pmid}`, `{title}`, `{journal}`, `{year}`, `{author}`, `{volume}`, `{issue}`, `{page}` and `{openalex_id}`. A work that lacks something the template asks for gets no link.
- **The name** in `FULL_TEXT_LINK_NAME` is what readers see, as in "Full text through your library (Example University Library)".
- **`FULL_TEXT_LINKS`** is only needed to turn links off, or to use LibKey while `LINK_RESOLVER_URL` is set.

In Claude Desktop, for example:

```json
"env": {
  "OPENALEX_API_KEY": "your-key",
  "LINK_RESOLVER_URL": "https://resolver.example.edu/openurl",
  "FULL_TEXT_LINK_NAME": "Example University Library"
}
```

A setting the app cannot use (a library number that is not a number, an address that is not `http` or `https`, an unknown placeholder) is ignored, and the server says so in its log when it starts. In CSV exports the column is `full_text_libkey` for LibKey and `full_text_link` for a resolver, and is left out when links are off.

The setting belongs to the installation, not to each reader: everyone who uses one server gets the same kind of link. A shared HTTP server for people at different institutions is best left on the default.

## Exporting

`openalex_export_works` writes a file of up to 500 works as RIS (Zotero, EndNote, Mendeley, Covidence, Rayyan), BibTeX or CSV. Choose the works by a list of OpenAlex IDs, DOIs, PMIDs or PMCIDs, or by a search. A filter can name a set by its relation to a work, such as `cited_by:W2741809807` for a paper's reference list or `cites:W2741809807` for the works citing it.

- The view offers the file for download through the host, and a button to copy its text. A file under 20,000 characters is also returned as text, for clients without views.
- Repeats are removed by DOI, then OpenAlex ID, and listed. A preprint and its published version are separate OpenAlex records with different DOIs, so both are kept.
- Author names arrive from OpenAlex as one string and are turned into "Surname, Given" by rule: the last word, plus particles such as "van der" or "De", with "Groth P" read as family name first. A group's name ("The RESPOND Study Group") is kept whole, by the words that mark a group. The rule is wrong for some names, for example a family name of two words with nothing joining them ("Federico García Lorca"), and a group with no such word in its name.
- OpenAlex's machine-assigned keywords are not exported as keywords, so they are not mistaken for the authors' own.
- The counts cover identification only. Screening and inclusion numbers for a PRISMA diagram come from the screening tool.

### Choosing works in a view

Every view that lists works (search results, citing works, references, related works, an author's or institution's works, and query results) has a checkbox on each card and a bar above the list:

- Tick the works you want. Ticks are kept while you page, so works can be collected from several pages, up to 500.
- `Select page` ticks everything on the page; `Clear` unticks everything.
- `RIS`, `BibTeX` and `CSV` export the ticked works and ask the host to save the file. If the host cannot save it, the view offers the file's text to copy.
- `Copy IDs` copies the ticked works' OpenAlex IDs, one per line.

The keyword search's random sample and the set summary's "Most Cited" list have the same checkboxes and bar, with `Select all` in place of `Select page`. They hold only the works shown: to export a whole set, ask for an export of the search.

The reference checker has them too, on every reference that matched a work. Its select button is `Select found and likely`: it leaves out possible matches, which may be the wrong work, and works flagged as retracted, withdrawn or removed. Those can still be ticked by hand.

The buttons call `openalex_export_works` with the ticked IDs, so the file is the same as one asked for in conversation. In a host that does not let views call tools, the export buttons are not shown and `Copy IDs` remains.

## Checking references

`openalex_resolve_references` takes references as printed, in any style, and gives each a status, the matching work, and what the reference gets wrong. With an API key, citations go to OpenAlex's own [reference check](https://help.openalex.org/api/checking-references), up to 100 in a call.

- **Found is not the same as right.** A work can be found although the reference gives another paper's DOI or the wrong year. Each error is shown beside the status: "DOI belongs to another work", "Title differs", "Authors differ", "Year differs".
- **Not found does not prove a reference is invented.** Books, reports and older works are less well covered.
- **Retracted, withdrawn and removed works are flagged.** OpenAlex hides these from ordinary searches; this tool asks for them.
- **A bare identifier is only looked up,** since there is nothing to compare it with. That is free.

This app also has a simpler check of its own. It is used when no key is set (up to 25 references a call), and for any citation OpenAlex's check fails on or does not accept. The result then says which references it covered and why. It notices an identifier that leads to a differently titled work, but it can miss a wrong title, author or year when the identifier is right. It is free for references with an identifier; a citation without one costs $0.001 to $0.003. If OpenAlex's check fails on a long list, at most 25 citations without an identifier are searched for in one call, and the rest are marked as not checked.

Privacy: OpenAlex passes the citations it checks through an AI model run by an outside provider. It says that neither keeps them, except that their words can stay in an error log for up to 30 days. To keep a list away from that provider, check it by bare DOIs, or run the server without a key.

## Snowballing

`openalex_snowball_works` starts from works already known to be relevant (the seeds, up to 50, by OpenAlex ID, DOI, PMID or PMCID). It gathers the works they cite and the works that cite them, removes repeats and the seeds themselves, and puts first the works linked to the most seeds. A work tied to several seeds is likely to belong with them whatever words it uses, so this finds works a keyword search misses.

- `direction` takes both ways (the default), `backward` or `forward`. `min_seeds` keeps only the better connected, and `limit` sets how many come back in full (100 by default, up to 500).
- `year`, `types` and `filter` (any OpenAlex filter) are applied by OpenAlex before anything is read. That matters for a heavily cited seed: each seed contributes at most `citations_per_seed` citing works (1,000 by default, up to 10,000), the most cited or, with `citing_order: "newest"`, the newest. A filter spends that allowance on works that qualify.
- What is read is held for an hour. Changing the direction, `min_seeds` or `limit`, or adding seeds, reads only what is new. A call stops starting new seeds after 35 seconds, or when the day's OpenAlex budget would not cover the next one, and says how many are waiting; asking again carries on.
- The reply ends with each direction as one query in OQL, what the call cost, and a paragraph for a review's methods section saying what was searched, when, from what and with what limits.
- In the view, buttons change the direction, years, types and `min_seeds`; ticked candidates can be exported or added to the seeds for another round, which is how to go more than one step out.

Limits:

- OpenAlex holds no reference list for about one work in five. The reply names the seeds this affects; their references need checking by hand or in another index. A citing work whose own reference list is missing cannot be found either.
- A preprint and its published version are separate OpenAlex records, so both can appear.
- Retracted and withdrawn works are not left out; they are marked.
- OpenAlex records no purpose or weight for a citation, so every link counts the same.

Cost: $0.0001 for every 200 links read. A seed with 1,000 citing works costs about $0.0005, and 50 such seeds about 3 cents. It works without a key, within the small shared daily budget.

## Other services contacted

Besides OpenAlex (`api.openalex.org`, and `content.openalex.org` for stored text), the server contacts four hosts.

`openalex_read_docs` fetches documentation pages from `help.openalex.org`. It sends no key and no parameters, keeps each page in memory for a day, and stores no copy in this repository.

The other three are contacted only from `openalex_get_reviews` with `include_text`, and are sent nothing but a review's DOI:

- `prod--epp.elifesciences.org`, for the text of eLife reviews
- `doi.org` and `eeb.embo.org`, for the text of Review Commons reviews

## Visual style

The views share a house style with [ReviewSeed](https://reviewseed.library.northwestern.edu), so that they are recognisable as part of the same family of tools.

- **The family style** is ReviewSeed's own design: warm off-white paper with white cards, near-black ink, Fraunces for titles, Inter for text, JetBrains Mono for small labels and code, nearly square corners, no shadows, small upper-case section labels, and a near-black box for queries. A dark variant follows the host.
- **One accent colour per app.** `--app-accent` and `--app-accent-soft` at the top of `ui/shared/styles/base.css` are the only values an app sets, in light and dark. This app uses ReviewSeed's blue. Buttons, links, the header marker and the main charts follow it; authors, sources, institutions, topics and funders each keep one of the family's other muted hues.
- **Accessibility.** Every text colour meets WCAG AA contrast (4.5:1) on the background it is used on, in both themes, and `test/contrast.test.ts` reads the stylesheet and fails if a pairing drops below that. No text is smaller than 11px except the 10px marker in the header. Screen readers and keyboard-only use have not been tested.
- **Fonts:** Fraunces, Inter and JetBrains Mono, each under the SIL Open Font License. Subsets are bundled into every view, because views run in a sandboxed frame that cannot load fonts from the network. The licences are in `ui/shared/fonts/`.
- **No logos:** the views carry neither OpenAlex's nor ReviewSeed's mark. Each opens with a marker naming the kind of record shown and the words "Unofficial app · data from OpenAlex". This project is not affiliated with or endorsed by OpenAlex (OurResearch).

## How results are returned

Each tool result has two parts:

- **Text** for the model: concise markdown, capped at 50,000 characters. Result lists carry a shortened abstract and the first few authors; `openalex_get_work` returns the full record.
- **Structured data** for the view: the same results as JSON, in `structuredContent`.

When the daily budget is nearly used up, the text ends with a note saying how much is left and when it resets. Errors say whether the budget is spent, the request was rate-limited, the key was rejected, or the ID was not found.

## Development

```bash
npm run dev             # rebuild server and views on change
npm run build           # type-check the views, then build server and views
npm test                # unit tests and end-to-end tests; offline, a few seconds
npm run typecheck:test  # type-check the tests and scripts, which neither npm test nor the build does
npm run test:live       # tests against the real OpenAlex API; needs OPENALEX_API_KEY, costs about three cents
npm run preview         # writes dist/preview/*.html: each view with made-up data, to open in a browser
```

`npm test`, `npm run typecheck:test` and `npm run build` also run on GitHub for every pull request and every push to `main`, on Node 22 and 24. Dependabot proposes dependency updates weekly; a major update of the MCP SDK or ext-apps needs a check in Claude Desktop before merging, because nothing automated exercises the sandboxed frame the views run in.

Layout:

- `server/` — the MCP server. `tools/` registers the tools, `instructions.ts` is what a client reads on connecting, `services/openalex-client.ts` talks to the API, `services/format-utils.ts`, `services/format-entities.ts`, `services/format-analysis.ts` and `services/format-query.ts` shape results, `services/references.ts` matches citations to works, `services/export.ts` writes RIS, BibTeX and CSV, `services/keywords.ts` builds keyword searches, `services/snowball.ts` ranks the works linked to a set of seeds, `services/docs.ts` fetches and splits documentation pages, and `services/review-text.ts` fetches review text.
- `server/output-types.ts` — the shape of each tool's structured data. The server and the views both import it, so a renamed field fails the build.
- `ui/` — one Preact view per tool, each built into a single HTML file under `dist/ui/`. `ui/shared/styles/base.css` holds the design tokens and the app's accent colour.
- `test/` — unit tests for the pure logic (`test/*.test.ts`); end-to-end tests in `test/integration/`, where a real MCP client calls the real server and OpenAlex is replaced by canned replies; and `test/live/`, run by hand against the real API. There are no tests of the views themselves.

## Citing

To cite the app, use the DOI [10.5281/zenodo.25474339](https://doi.org/10.5281/zenodo.25474339), which always resolves to the latest release; each release on [Zenodo](https://doi.org/10.5281/zenodo.25474339) also has a DOI of its own. GitHub's "Cite this repository" button gives the same record from [CITATION.cff](CITATION.cff).

## License

MIT; see [LICENSE](LICENSE). The bundled fonts keep their own licences, in `ui/shared/fonts/`.
